#!/usr/bin/env python3
"""Offline map visibility regressions; no browser, network or font parser."""
import copy
import importlib.util
import math
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


visibility = load('map_label_visibility_tests', 'scripts/map-label-visibility.py')
builder = load('map_label_builder_tests', 'scripts/build-neighborhood-map.py')


def geographic(x, y):
    return [x * 360 - 180, math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y))))]


def label(identity, name='Quarter', kind='neighborhood', point=(19, 47), diameter=None, priority=100, boundary=None):
    return {'type': 'Feature', 'id': identity,
            'properties': {'id': identity, 'name': name, 'city': 'Fixture', 'kind': kind,
                           'priority': priority, 'boundaryId': boundary or identity,
                           'diameterAtZoom0': diameter or 110 / 2 ** 10},
            'geometry': {'type': 'Point', 'coordinates': list(point)}}


class NativeVersionTests(unittest.TestCase):
    def test_explicit_native_library_path_is_used_without_system_fallback(self):
        native = SimpleNamespace(GEOSversion=mock.Mock(return_value=b'3.13.1-CAPI-1.19.2'))
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / 'libgeos_c-fixture.so'
            path.touch()
            with mock.patch.dict(builder.os.environ, {builder.GEOS_LIBRARY_ENV: str(path)}), \
                    mock.patch.object(builder.ctypes, 'CDLL', return_value=native) as load_library, \
                    mock.patch.object(builder.ctypes.util, 'find_library') as system_lookup:
                self.assertIs(builder.load_geos_library(), native)
                load_library.assert_called_once_with(str(path))
                system_lookup.assert_not_called()

    def test_old_native_version_fails_before_it_can_churn_generated_chunks(self):
        native = SimpleNamespace(GEOSversion=mock.Mock(return_value=b'3.12.1-CAPI-1.18.1'))
        with mock.patch.dict(builder.os.environ, {}, clear=True), \
                mock.patch.object(builder.ctypes.util, 'find_library', return_value='libgeos_c.so.1'), \
                mock.patch.object(builder.ctypes, 'CDLL', return_value=native):
            with self.assertRaisesRegex(SystemExit, 'require GEOS 3.13.1; found 3.12.1'):
                builder.load_geos_library()

    def test_invalid_override_never_falls_back_to_another_library(self):
        for path in ['relative/libgeos_c.so', '/does-not-exist/libgeos_c.so']:
            with mock.patch.dict(builder.os.environ, {builder.GEOS_LIBRARY_ENV: path}), \
                    mock.patch.object(builder.ctypes.util, 'find_library') as system_lookup:
                with self.assertRaisesRegex(SystemExit, 'existing absolute'):
                    builder.load_geos_library()
                system_lookup.assert_not_called()


class MinimumCircleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.geos = builder.Geos()

    @classmethod
    def tearDownClass(cls):
        cls.geos.close()

    def test_equilateral_triangle_uses_exact_circle_not_bbox_or_average(self):
        normalized = [[0.5, 0.5], [0.502, 0.5], [0.501, 0.5 + math.sqrt(3) * 0.001], [0.5, 0.5]]
        geometry = {'type': 'Polygon', 'coordinates': [[geographic(*point) for point in normalized]]}
        actual = self.geos.diameter_at_zoom_zero(geometry)
        self.assertAlmostEqual(actual, 1024 * 0.002 / math.sqrt(3), places=10)
        self.assertNotAlmostEqual(actual, 512 * math.hypot(0.002, math.sqrt(3) * 0.001), places=3)

    def test_every_multipart_vertex_is_used_without_moving_anchor(self):
        rings = [
            [[0.5, 0.5], [0.501, 0.5], [0.501, 0.501], [0.5, 0.501], [0.5, 0.5]],
            [[0.51, 0.5], [0.511, 0.5], [0.511, 0.501], [0.51, 0.501], [0.51, 0.5]],
        ]
        geometry = {'type': 'MultiPolygon', 'coordinates': [[[geographic(*point) for point in ring]] for ring in rings]}
        before = copy.deepcopy(geometry)
        diameter = self.geos.diameter_at_zoom_zero(geometry)
        self.assertAlmostEqual(diameter, 512 * math.hypot(0.011, 0.001), places=10)
        self.assertEqual(geometry, before)

    def test_projection_is_north_down_and_has_512_pixel_world(self):
        self.assertEqual(visibility.project([0, 0]), (0.5, 0.5))
        self.assertLess(visibility.project([0, 47])[1], 0.5)
        self.assertAlmostEqual((visibility.project([1, 0])[0] - 0.5) * 512, 512 / 360)


class VisibilityTests(unittest.TestCase):
    def test_raw_band_rounds_inward_and_caps_map_zoom(self):
        self.assertEqual(visibility.raw_band(110 / 2 ** 10, 'neighborhood'), (10, 14))
        self.assertEqual(visibility.raw_band(40 / 2 ** 6, 'city'), (6, 11))
        self.assertEqual(visibility.raw_band(110 / 2 ** 19, 'district'), (19, 20.5))
        for invalid in [0, -1, math.inf, math.nan]:
            with self.assertRaises(ValueError):
                visibility.raw_band(invalid, 'city')

    def test_analytic_pair_test_finds_conflict_between_cohort_endpoints(self):
        left = {'point': (1, 1), 'box': (0, 0, 100, 100)}
        right = {'point': (0, 0), 'box': (700, 800, 800, 900)}
        self.assertFalse(visibility.interval_conflict(left, right, 0, 0))
        self.assertFalse(visibility.interval_conflict(left, right, 1, 1))
        self.assertTrue(visibility.interval_conflict(left, right, 0, 1))

    def test_coincident_city_and_quarter_opposite_anchors_both_survive(self):
        features = [label('city:Fixture', 'Fixture', 'city', diameter=40 / 2 ** 6, priority=10), label('quarter')]
        _, audit = visibility.assign_visibility(features)
        self.assertEqual(audit['placedFeatureCount'], 2)
        self.assertEqual([(f['properties']['minZoom'], f['properties']['maxZoom']) for f in features], [(6, 11), (10, 14)])
        self.assertFalse(visibility.interval_conflict(
            {'point': (0, 0), 'box': visibility.text_box('Fixture', 'city')},
            {'point': (0, 0), 'box': visibility.text_box('Quarter', 'neighborhood')}, 10, 10.5))

    def test_boundary_aliases_reserve_once_and_have_identical_schedule(self):
        features = [label('district:1', 'I. kerület', kind='district', boundary='quarter:1', priority=65),
                    label('quarter:1', 'I. kerület', boundary='quarter:1', priority=70)]
        _, audit = visibility.assign_visibility(features)
        self.assertEqual((audit['boundaryCount'], audit['placedBoundaryCount'], audit['placedFeatureCount']), (1, 1, 2))
        self.assertEqual([(f['properties']['minZoom'], f['properties']['maxZoom']) for f in features], [(10, 14), (10, 14)])
        features[1]['geometry']['coordinates'][0] += 0.001
        with self.assertRaises(ValueError):
            visibility.assign_visibility(features)

    def test_fixed_priority_diameter_then_id_is_independent_of_input_order(self):
        candidates = [label('b'), label('a'), label('larger', diameter=1.5 * 110 / 2 ** 10)]
        forward, backward = copy.deepcopy(candidates), list(reversed(copy.deepcopy(candidates)))
        policy, audit = visibility.assign_visibility(forward)
        visibility.assign_visibility(backward)
        schedule = lambda items: {f['id']: (f['properties']['minZoom'], f['properties']['maxZoom']) for f in items}
        self.assertEqual(schedule(forward), schedule(backward))
        self.assertLess(schedule(forward)['larger'][0], 21)
        self.assertEqual(schedule(forward)['a'], (10, 14))
        self.assertEqual(schedule(forward)['b'], (12, 14))
        self.assertEqual(audit['unplacedFeatureCount'], 0)
        self.assertEqual(audit['relaxedFeatureCount'], 1)
        self.assertEqual([row['id'] for row in audit['relaxed']], ['b'])
        self.assertEqual(audit['relaxed'][0]['conflictCohortPairs'], 2)
        self.assertEqual({f['id']: f['properties']['textAnchor'] for f in forward},
                         {'larger': 'top', 'a': 'bottom', 'b': 'top'})
        self.assertEqual(policy['minVisibleZoomSpan'], 2)

    def test_overlap_fallback_preserves_clean_schedules_and_stays_inside_size_band(self):
        clean = [label('a'), label('larger', diameter=1.5 * 110 / 2 ** 10)]
        visibility.assign_visibility(clean)
        expected = {f['id']: copy.deepcopy(f['properties']) for f in clean}
        features = [label('b'), label('a'), label('larger', diameter=1.5 * 110 / 2 ** 10)]
        before = {f['id']: copy.deepcopy(f['geometry']) for f in features}
        _, audit = visibility.assign_visibility(features)
        for feature in features:
            p = feature['properties']
            self.assertEqual(feature['geometry'], before[feature['id']])
            if p['id'] in expected:
                self.assertEqual(p, expected[p['id']])
            else:
                self.assertTrue(p['collisionRelaxed'])
                low, high = visibility.raw_band(p['diameterAtZoom0'], p['kind'])
                self.assertGreaterEqual(p['minZoom'], low)
                self.assertLessEqual(p['maxZoom'], high)
                self.assertEqual(p['maxZoom'] - p['minZoom'], 2)
        self.assertEqual(audit['relaxedBoundaryCount'], 1)

    def test_later_overlap_fallbacks_consider_previously_reserved_fallback_boxes(self):
        features = [label('c'), label('b'), label('a'), label('larger', diameter=1.5 * 110 / 2 ** 10)]
        _, audit = visibility.assign_visibility(features)
        by_id = {feature['id']: feature for feature in features}
        c, b = by_id['c']['properties'], by_id['b']['properties']
        self.assertTrue(c['collisionRelaxed'] and b['collisionRelaxed'])
        def descriptor(feature):
            p = feature['properties']
            return {'point': visibility.project(feature['geometry']['coordinates']),
                    'box': visibility.text_box(p['name'], p['kind'], p['textAnchor'])}
        costs, prior_fallback_costs = 0, 0
        for zoom in visibility.COHORTS:
            if c['minZoom'] <= zoom < c['maxZoom']:
                for identity in ['larger', 'a', 'b']:
                    prior = by_id[identity]['properties']
                    if prior['minZoom'] <= zoom < prior['maxZoom'] and visibility.interval_conflict(
                            descriptor(by_id['c']), descriptor(by_id[identity]), zoom, zoom + 0.5):
                        costs += 1
                        prior_fallback_costs += identity == 'b'
        reported = next(row for row in audit['relaxed'] if row['id'] == 'c')['conflictCohortPairs']
        self.assertEqual(reported, costs)
        self.assertEqual(prior_fallback_costs, 0)
        self.assertLessEqual(c['maxZoom'], b['minZoom'])
        without_b = [label('c'), label('a'), label('larger', diameter=1.5 * 110 / 2 ** 10)]
        visibility.assign_visibility(without_b)
        counterfactual = without_b[0]['properties']
        self.assertEqual((counterfactual['minZoom'], counterfactual['maxZoom']), (12, 14))
        self.assertNotEqual((c['minZoom'], c['maxZoom']), (counterfactual['minZoom'], counterfactual['maxZoom']))

    def test_fixed_alternative_anchor_preserves_close_coarse_parent_labels(self):
        features = [
            label('city:Budapest', 'Budapest', 'city', point=(19.0546939, 47.4919178), diameter=0.638805381916032, priority=0),
            label('buda', 'Buda', point=(19.0417582, 47.4938673), diameter=0.5197358994547612, priority=50),
            label('pest', 'Pest', point=(19.0529846, 47.4942216), diameter=0.5604931618362283, priority=50),
        ]
        before = [copy.deepcopy(f['geometry']) for f in features]
        _, audit = visibility.assign_visibility(features)
        self.assertEqual(audit['unplacedFeatureCount'], 0)
        self.assertEqual(audit['cityBroadAreaReservations'], [
            {'id': 'city:Budapest', 'rawMaxZoom': 11, 'reservedMaxZoom': 9.5, 'areaIds': ['buda', 'pest']},
        ])
        self.assertEqual([f['geometry'] for f in features], before)
        for feature in features:
            p = feature['properties']
            self.assertGreaterEqual(p['maxZoom'] - p['minZoom'], 2)
            self.assertIn(p['textAnchor'], ['top', 'bottom', 'left', 'right'])
        for left in features:
            for right in features:
                if left['id'] >= right['id']:
                    continue
                a, b = left['properties'], right['properties']
                start, end = max(a['minZoom'], b['minZoom']), min(a['maxZoom'], b['maxZoom'])
                if start < end:
                    self.assertFalse(visibility.interval_conflict(
                        {'point': visibility.project(left['geometry']['coordinates']),
                         'box': visibility.text_box(a['name'], a['kind'], a['textAnchor'])},
                        {'point': visibility.project(right['geometry']['coordinates']),
                         'box': visibility.text_box(b['name'], b['kind'], b['textAnchor'])}, start, end))

    def test_city_prefix_is_unchanged_when_areas_have_later_size_deadlines(self):
        features = [label('city:Debrecen', 'Debrecen', 'city', diameter=0.637455292348816, priority=10),
                    label('belvaros', 'Belváros', diameter=0.03308739867559223)]
        _, audit = visibility.assign_visibility(features)
        self.assertEqual(audit['cityBroadAreaReservations'], [])
        self.assertEqual((features[0]['properties']['minZoom'], features[0]['properties']['maxZoom']), (6, 11))

    def test_short_final_zoom_run_is_retained_as_search_only_sentinel(self):
        features = [label('tiny', diameter=110 / 2 ** 19)]
        _, audit = visibility.assign_visibility(features)
        self.assertEqual((features[0]['properties']['minZoom'], features[0]['properties']['maxZoom']), (21, 21))
        self.assertEqual(audit['unplaced'][0]['reason'], 'size-band-shorter-than-minimum')
        self.assertEqual(features[0]['id'], 'tiny')

    def test_one_run_only_with_earliest_tie_and_no_narrow_flashes(self):
        self.assertEqual(visibility.longest_run([True] * 4 + [False] + [True] * 4), (0, 4))
        self.assertEqual(visibility.longest_run([True] * 3 + [False] + [True] * 5), (4, 9))
        self.assertIsNone(visibility.longest_run([True] * 3))

    def test_pinned_font_metrics_cover_names_and_long_wrapped_names_conservatively(self):
        short = visibility.text_box('Nagyerdő', 'neighborhood')
        long = visibility.text_box('Hosszú külterületi városrész és lakópark', 'neighborhood')
        self.assertGreater(long[2] - long[0], short[2] - short[0])
        self.assertGreater(long[3] - long[1], short[3] - short[1])
        with self.assertRaisesRegex(ValueError, 'font metrics'):
            visibility.text_box('Missing \u2603', 'city')


if __name__ == '__main__':
    unittest.main()
