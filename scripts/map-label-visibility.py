#!/usr/bin/env python3
"""Deterministic, viewport-independent map label visibility, built offline.

Every accepted boundary gets one contiguous run of half-zoom cohorts. Neither
the viewport, tile loading, nor the order of panning can change that run. The
only geometry used here is the original-vertex minimum-circle diameter supplied
by build-neighborhood-map.py and the existing verified interior label anchor.
"""
import json
import math
from collections import defaultdict
from pathlib import Path

FONT_METRICS = json.loads(Path(__file__).with_name('map-label-font-metrics.json').read_text())
POLICY = {
    'version': '20261203-projected-scale-bands-v1',
    'projection': 'web-mercator', 'tileSize': 512,
    'zoomStep': 0.5, 'minVisibleZoomSpan': 2, 'maxMapZoom': 20.5,
    'minCityDiameterPx': 40, 'minAreaDiameterPx': 110, 'maxDiameterPx': 1800,
    'minZoom': 6, 'maxZoom': 20.5, 'unplacedZoom': 21,
    'diameterMethod': 'GEOSMinimumBoundingCircle_r on all original polygon vertices',
    'priority': ['priority ascending', 'diameterAtZoom0 descending', 'id ascending'],
    'collision': {
        'font': 'Noto Sans Regular', 'fontSha256': FONT_METRICS['sourceSha256'],
        'textSize': 14, 'textPrefix': '+ ', 'prefixFontScale': 0.85,
        'textMaxWidth': 13, 'textLineHeight': 1.2, 'textLetterSpacing': 0,
        'textPadding': 5, 'textHaloWidth': 2.5,
        'cityAnchor': 'bottom', 'cityOffset': [0, -0.65],
        'areaAnchor': 'top', 'areaOffset': [0, 0.65],
        'fixedAnchorAlternatives': ['default', 'left', 'right', 'opposite-vertical'],
        'anchorOffsets': {'top': [0, 0.65], 'bottom': [0, -0.65], 'left': [0.65, 0], 'right': [-0.65, 0]},
        'anchorSelection': ['longest contiguous run', 'earliest start', 'alternative preference'],
        'cityBroadAreaReservation': {
            'rule': 'Trim the city prefix only when its default box would leave a same-city broad area no fixed-anchor run of the minimum span.',
            'cityMaximum': 'broad area raw maxZoom minus minVisibleZoomSpan',
            'guard': 'The city prefix must still retain minVisibleZoomSpan; all size bounds remain unchanged.',
        },
        'collisionRelaxation': {
            'scope': 'Only labels without a collision-free run; clean schedules remain fixed.',
            'span': 'minVisibleZoomSpan',
            'selection': ['fewest intersecting boundary/cohort pairs', 'least midpoint overlap area',
                          'earliest start', 'anchor preference'],
            'order': 'The same fixed priority; earlier fallback boxes constrain later fallback scoring.',
        },
        'boxMethod': 'outward-rounded unwrapped advances; conservative legal-break line count',
        'intervalMethod': 'analytic AABB intersection over each complete half-zoom cohort',
    },
}
COHORTS = tuple(POLICY['minZoom'] + index * POLICY['zoomStep']
                for index in range(round((POLICY['maxZoom'] - POLICY['minZoom']) / POLICY['zoomStep'])))
MINIMUM_COHORTS = round(POLICY['minVisibleZoomSpan'] / POLICY['zoomStep'])


def project(point):
    """Normalized, north-down Web Mercator; scale at zoom z is 512 * 2**z."""
    longitude, latitude = point
    latitude = max(-85.0511287798066, min(85.0511287798066, latitude))
    return ((longitude + 180) / 360,
            (1 - math.asinh(math.tan(math.radians(latitude))) / math.pi) / 2)


def raw_band(diameter, kind):
    """Round inward: the *whole* cohort must obey both pixel-size bounds."""
    if not math.isfinite(diameter) or diameter <= 0:
        raise ValueError('Every map label needs a positive finite projected diameter.')
    minimum = POLICY['minCityDiameterPx'] if kind == 'city' else POLICY['minAreaDiameterPx']
    start = max(POLICY['minZoom'], math.ceil(math.log2(minimum / diameter) * 2 - 1e-10) / 2)
    end = min(POLICY['maxZoom'], math.floor(math.log2(POLICY['maxDiameterPx'] / diameter) * 2 + 1e-10) / 2)
    return start, end


def text_box(name, kind, anchor=None):
    """Conservative fixed pixel box relative to its one selected text anchor.

    The full unwrapped width bounds every possible wrapped line. Each glyph
    advance is rounded outward, and the prefix is measured at full size (the
    browser draws it at 0.85). For text longer than 13em, a line for every legal
    word/punctuation break bounds every choice of balanced wrapping. Short
    text remains one line. This intentionally does not depend on a live font
    service, browser canvas, or a particular viewport/tile's shaping result.
    """
    text, size = '+ ' + name, POLICY['collision']['textSize']
    advances = FONT_METRICS['advances']
    try:
        # MapLibre glyph advances are quantized on its 24px glyph grid before
        # the fixed text-size scale. Round outward at both stages.
        width = math.ceil(sum(math.ceil(advances[character] * 24 / FONT_METRICS['unitsPerEm']) * size / 24
                              for character in text))
    except KeyError as error:
        raise ValueError('Regenerate pinned map font metrics for character: ' + repr(error.args[0])) from error
    if width <= POLICY['collision']['textMaxWidth'] * size:
        lines = 1
    else:
        # MapLibre's Latin line breaking accepts these punctuation boundaries,
        # as well as spaces. The prefix's own break is included conservatively.
        lines = 1 + sum(character in ' \t\n\r&()+-/\u00ad\u00b7\u200b\u2010\u2013\u2027'
                        for character in text[:-1])
    height = lines * size * POLICY['collision']['textLineHeight']
    padding = POLICY['collision']['textPadding'] + POLICY['collision']['textHaloWidth']
    anchor = anchor or ('bottom' if kind == 'city' else 'top')
    offset = 0.65 * size
    if anchor == 'bottom':
        return -width / 2 - padding, -offset - height - padding, width / 2 + padding, -offset + padding
    if anchor == 'top':
        return -width / 2 - padding, offset - padding, width / 2 + padding, offset + height + padding
    if anchor == 'left':
        return offset - padding, -height / 2 - padding, offset + width + padding, height / 2 + padding
    if anchor == 'right':
        return -offset - width - padding, -height / 2 - padding, -offset + padding, height / 2 + padding
    raise ValueError('Unsupported fixed map text anchor: ' + str(anchor))


def interval_conflict(left, right, start_zoom, end_zoom):
    """Whether two fixed boxes intersect at *any* scale in the cohort.

    For each axis, delta*scale must lie in
    [right.minimum-left.maximum, right.maximum-left.minimum]. Intersecting
    those two solved scale intervals catches collisions between the endpoints
    too. Closed endpoints are conservative for adjacent half-open cohorts.
    """
    low, high = POLICY['tileSize'] * 2 ** start_zoom, POLICY['tileSize'] * 2 ** end_zoom
    for axis in (0, 1):
        delta = left['point'][axis] - right['point'][axis]
        minimum = right['box'][axis] - left['box'][axis + 2]
        maximum = right['box'][axis + 2] - left['box'][axis]
        if delta == 0:
            if not minimum <= 0 <= maximum:
                return False
        else:
            first, last = sorted((minimum / delta, maximum / delta))
            low, high = max(low, first), min(high, last)
            if low > high:
                return False
    return low <= high


def longest_run(available):
    """Longest run, ties to its earlier (coarser) start; no later reranking."""
    best = None
    start = None
    for index in range(len(available) + 1):
        if index < len(available) and available[index]:
            if start is None:
                start = index
        elif start is not None:
            if index - start >= MINIMUM_COHORTS and (best is None or index - start > best[1] - best[0]):
                best = (start, index)
            start = None
    return best


def reserve_city_prefixes(groups):
    """Leave room for very broad areas that the city label alone would starve.

    A region whose deadline lies within two zooms of its city's deadline cannot
    simply wait for the full city band to end. Only trim a city if every fixed
    area-anchor alternative would lack a two-zoom run against its default box,
    and only when the city retains a two-zoom prefix itself. All calculations
    stay inside both original size bands; no tiny area is promoted early.
    """
    cities = {group['city']: group for group in groups if group['kind'] == 'city'}
    reservations = defaultdict(list)
    for group in groups:
        if group['kind'] == 'city' or group['city'] not in cities:
            continue
        city = cities[group['city']]
        deadline = group['raw'][1] - POLICY['minVisibleZoomSpan']
        if not (group['raw'][1] - group['raw'][0] >= POLICY['minVisibleZoomSpan']
                and city['raw'][0] + POLICY['minVisibleZoomSpan'] <= deadline < city['raw'][1]):
            continue
        city_box = {'point': city['point'], 'box': city['variants'][0][1]}
        feasible = False
        for _, box in group['variants']:
            candidate = {'point': group['point'], 'box': box}
            available = [
                group['raw'][0] <= zoom and zoom + POLICY['zoomStep'] <= group['raw'][1]
                and not (city['raw'][0] <= zoom < city['raw'][1]
                         and interval_conflict(candidate, city_box, zoom, zoom + POLICY['zoomStep']))
                for zoom in COHORTS
            ]
            if longest_run(available):
                feasible = True
                break
        if not feasible:
            reservations[city['id']].append((deadline, group['id']))
    audit = []
    for city in cities.values():
        if city['id'] in reservations:
            maximum = min(value[0] for value in reservations[city['id']])
            audit.append({'id': city['id'], 'rawMaxZoom': city['raw'][1], 'reservedMaxZoom': maximum,
                          'areaIds': sorted(identity for _, identity in reservations[city['id']])})
            city['raw'] = (city['raw'][0], maximum)
    return sorted(audit, key=lambda row: row['id'])


def midpoint_overlap(left, right, zoom):
    """Pixel overlap at a cohort midpoint, used only to break fallback ties."""
    scale = POLICY['tileSize'] * 2 ** (zoom + POLICY['zoomStep'] / 2)
    dx, dy = ((left['point'][axis] - right['point'][axis]) * scale for axis in (0, 1))
    a, b = left['box'], right['box']
    width = max(0, min(a[2] + dx, b[2]) - max(a[0] + dx, b[0]))
    height = max(0, min(a[3] + dy, b[3]) - max(a[1] + dy, b[1]))
    return width * height


def assign_visibility(features):
    """Mutate label properties only; return policy and a complete placement audit."""
    by_boundary = defaultdict(list)
    for feature in features:
        by_boundary[feature['properties']['boundaryId']].append(feature)
    groups = []
    for identity, aliases in sorted(by_boundary.items()):
        aliases.sort(key=lambda feature: feature['id'])
        first = aliases[0]
        points = {tuple(feature['geometry']['coordinates']) for feature in aliases}
        diameters = {feature['properties']['diameterAtZoom0'] for feature in aliases}
        if len(points) != 1 or len(diameters) != 1:
            raise ValueError('Boundary aliases must share one diameter and verified anchor: ' + identity)
        diameter = first['properties']['diameterAtZoom0']
        kind = 'city' if any(feature['properties']['kind'] == 'city' for feature in aliases) else 'neighborhood'
        anchors = ('bottom', 'left', 'right', 'top') if kind == 'city' else ('top', 'left', 'right', 'bottom')
        variants = []
        for anchor in anchors:
            boxes = [text_box(feature['properties']['name'], feature['properties']['kind'], anchor) for feature in aliases]
            box = (min(value[0] for value in boxes), min(value[1] for value in boxes),
                   max(value[2] for value in boxes), max(value[3] for value in boxes))
            variants.append((anchor, box))
        groups.append({'id': identity, 'aliases': aliases, 'point': project(first['geometry']['coordinates']),
                       'diameter': diameter, 'variants': variants, 'raw': raw_band(diameter, kind), 'kind': kind,
                       'city': first['properties']['city'],
                       'priority': min(feature['properties']['priority'] for feature in aliases)})
    city_reservations = reserve_city_prefixes(groups)
    groups.sort(key=lambda group: (group['priority'], -group['diameter'], group['id']))
    reach = max(abs(value) for group in groups for _, box in group['variants'] for value in box) if groups else 1
    cell_pixels = max(64, 2 * reach)
    buckets = [defaultdict(list) for _ in COHORTS]
    cells = [cell_pixels / (POLICY['tileSize'] * 2 ** zoom) for zoom in COHORTS]
    unplaced, relaxed, pending = [], [], []
    placed_boundaries, relaxed_boundaries = 0, 0

    def nearby(group, index):
        cell = cells[index]
        column, row = (math.floor(value / cell) for value in group['point'])
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                yield from buckets[index].get((column + dx, row + dy), ())

    def reserve(group, run, anchor, box, collision_relaxed=False):
        group['box'] = box
        minimum, maximum = COHORTS[run[0]], COHORTS[run[1] - 1] + POLICY['zoomStep']
        for index in range(*run):
            cell = cells[index]
            key = tuple(math.floor(value / cell) for value in group['point'])
            buckets[index][key].append(group)
        for feature in group['aliases']:
            properties = feature['properties']
            properties['minZoom'], properties['maxZoom'] = minimum, maximum
            properties['textAnchor'] = anchor
            properties['collisionRelaxed'] = collision_relaxed

    for group in groups:
        best = None
        for preference, (anchor, box) in enumerate(group['variants']):
            group['box'] = box
            available = []
            for index, zoom in enumerate(COHORTS):
                if zoom < group['raw'][0] or zoom + POLICY['zoomStep'] > group['raw'][1]:
                    available.append(False)
                    continue
                conflict = any(interval_conflict(group, prior, zoom, zoom + POLICY['zoomStep'])
                               for prior in nearby(group, index))
                available.append(not conflict)
            run = longest_run(available)
            if run:
                score = (run[1] - run[0], -run[0], -preference)
                if best is None or score > best[0]:
                    best = (score, run, anchor, box)
        run = best[1] if best else None
        anchor, group['box'] = (best[2], best[3]) if best else group['variants'][0]
        if run:
            placed_boundaries += 1
            reserve(group, run, anchor, group['box'])
        elif group['raw'][1] - group['raw'][0] >= POLICY['minVisibleZoomSpan']:
            pending.append(group)
        else:
            for feature in group['aliases']:
                properties = feature['properties']
                properties['minZoom'] = properties['maxZoom'] = POLICY['unplacedZoom']
                properties['textAnchor'], properties['collisionRelaxed'] = anchor, False
                unplaced.append({key: properties[key] for key in ('id', 'boundaryId', 'name', 'city', 'kind')})
                unplaced[-1]['reason'] = 'size-band-shorter-than-minimum'

    # Keep every clean assignment untouched. Only the previously blocked groups
    # get one fixed, minimum-span window with the fewest conflicts. Reserve each
    # fallback before scoring the next, so overlap is localized rather than
    # silently disabling collision handling for the complete registry.
    for group in pending:
        best = None
        for preference, (anchor, box) in enumerate(group['variants']):
            group['box'] = box
            costs = []
            for index, zoom in enumerate(COHORTS):
                if zoom < group['raw'][0] or zoom + POLICY['zoomStep'] > group['raw'][1]:
                    costs.append(None)
                    continue
                conflicts = [prior for prior in nearby(group, index)
                             if interval_conflict(group, prior, zoom, zoom + POLICY['zoomStep'])]
                costs.append((len(conflicts), sum(midpoint_overlap(group, prior, zoom) for prior in conflicts)))
            for start in range(len(COHORTS) - MINIMUM_COHORTS + 1):
                window = costs[start:start + MINIMUM_COHORTS]
                if any(cost is None for cost in window):
                    continue
                pairs = sum(cost[0] for cost in window)
                overlap = math.fsum(cost[1] for cost in window)
                score = (pairs, overlap, start, preference)
                if best is None or score < best[0]:
                    best = (score, (start, start + MINIMUM_COHORTS), anchor, box)
        if best is None:
            raise ValueError('An eligible collision-blocked label lost its minimum-span size band: ' + group['id'])
        score, run, anchor, box = best
        reserve(group, run, anchor, box, collision_relaxed=True)
        placed_boundaries += 1
        relaxed_boundaries += 1
        for feature in group['aliases']:
            properties = feature['properties']
            relaxed.append({key: properties[key] for key in ('id', 'boundaryId', 'name', 'city', 'kind',
                                                             'minZoom', 'maxZoom', 'textAnchor')})
            relaxed[-1]['conflictCohortPairs'] = score[0]
            relaxed[-1]['overlapAreaPx2'] = score[1]
    unplaced.sort(key=lambda value: value['id'])
    relaxed.sort(key=lambda value: value['id'])
    audit = {'boundaryCount': len(groups), 'placedBoundaryCount': placed_boundaries,
             'unplacedBoundaryCount': len(groups) - placed_boundaries,
             'placedFeatureCount': len(features) - len(unplaced), 'unplacedFeatureCount': len(unplaced),
             'relaxedBoundaryCount': relaxed_boundaries, 'relaxedFeatureCount': len(relaxed), 'relaxed': relaxed,
             'cityBroadAreaReservations': city_reservations, 'unplaced': unplaced}
    return POLICY, audit
