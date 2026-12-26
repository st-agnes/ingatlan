/** Real MapLibre + real pickers, with isolated background tiles and canonical
 * synthetic display fixtures. Address/search membership data is never replaced. */
import assert from 'node:assert/strict';
import {mkdir, readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {getLocation, searchLocations, locations, MAX_SEARCH_LOCATIONS, expandLocationSelections} from '../dist/locations.js';
import {neighborhoods} from '../dist/neighborhoods-data.js';
import {editorField, editorSave, editorStep, choosePropertyType,fillRoomBound} from './editor-browser-helpers.mjs';
import {mockMapTiles} from './map-browser-network.mjs';

const modulePath = process.env.PLAYWRIGHT_MODULE;
const playwrightUrl = modulePath ? (modulePath.startsWith('file:') ? modulePath : pathToFileURL(resolve(modulePath)).href) : new URL('../.local/browser-tests/node_modules/playwright/index.mjs', import.meta.url).href;
const {chromium} = await import(playwrightUrl);
const origin = new URL(process.argv[2] || 'http://127.0.0.1:3000').origin;
const viewports = [{name: 'desktop', width: 1280, height: 900, touch: false}, {name: 'tablet', width: 800, height: 1100, touch: true}, {name: 'mobile', width: 390, height: 844, touch: true}];
const version = 'a'.repeat(64), labelVersion = 'isolated-map-labels-v1';
const city = getLocation('city:Debrecen'), otherCity = getLocation('city:Szeged'), solymar = getLocation('city:Solymár');
const quarter = (city, name) => getLocation(neighborhoods.find(item => item.city === city && item.name === name).id);
const central = quarter('Debrecen', 'Belváros'), venkert = quarter('Debrecen', 'Vénkert'), sestakert = quarter('Debrecen', 'Sestakert'), tocoskert = quarter('Debrecen', 'Tócóskert'), cityGardens = quarter('Debrecen', 'City Gardens lakópark'), szeged = quarter('Szeged', 'Belváros');
const buda = quarter('Budapest', 'Buda'), pest = quarter('Budapest', 'Pest'), budapestWard = quarter('Budapest', 'V. kerület'), belvaros = quarter('Budapest', 'Belváros'), ward = getLocation('district:Budapest:5');
const rectangle = (west, south, east, north) => [[[west, south], [east, south], [east, north], [west, north], [west, south]]];
const makeFeature = (location, bbox) => ({type: 'Feature', id: location.id, bbox, properties: {id: location.id, name: location.name || location.label, city: location.city, label: location.label, estimated: !!location.estimated}, geometry: {type: 'Polygon', coordinates: rectangle(...bbox)}});
const debrecenBounds = [21.59, 47.50, 21.65, 47.56], szegedBounds = [20.12, 46.23, 20.18, 46.29], budapestBounds = [18.95, 47.40, 19.25, 47.60], solymarBounds = [18.90, 47.57, 18.95, 47.60];
// MapLibre uses a 512-pixel world: zoom13 preserves the geographic overview
// that the old 256-pixel renderer displayed at zoom14.
// The first two polygons overlap. A named-label tap must identify the named
// place, including the larger region, instead of selecting the smallest shape.
const centralFeature = makeFeature(central, [21.614, 47.522, 21.626, 47.532]);
// The estate keeps its real catalogue anchor and tight real display bounds.
// Its tiny geometry is deliberately unlike the larger neighboring quarters.
const cityGardensFeature = makeFeature(cityGardens, [21.610427, 47.544192, 21.611992, 47.544637]);
const bulkTownBounds = ['Hajdúszoboszló', 'Hajdúböszörmény', 'Hajdúnánás', 'Hajdúsámson', 'Balmazújváros', 'Berettyóújfalu', 'Püspökladány', 'Derecske', 'Nádudvar'].map((name, index) => {
  const location = getLocation(`city:${name}`); assert.ok(location);
  const point = [21.60 + (index % 3) * .015, 47.51 + Math.floor(index / 3) * .015];
  return {location, point, bounds: [point[0] - .003, point[1] - .003, point[0] + .003, point[1] + .003]};
});
const polygons = [makeFeature(venkert, [21.602, 47.530, 21.620, 47.541]), makeFeature(sestakert, [21.608, 47.529, 21.628, 47.542]), makeFeature(tocoskert, [21.625, 47.520, 21.632, 47.525])];
const szegedFeature = makeFeature(szeged, [20.135, 46.245, 20.155, 46.265]);
const budapestPolygons = [makeFeature(buda, [18.95, 47.40, 19.08, 47.60]), makeFeature(pest, [19.08, 47.40, 19.25, 47.60]), makeFeature(budapestWard, [19.085, 47.48, 19.125, 47.52]), makeFeature(belvaros, [19.095, 47.49, 19.115, 47.51])];
// Include real catalogue IDs for the selection-limit fixture. Their synthetic
// points are outside the town viewport, exercising retained offscreen choices.
const extraLocations = neighborhoods.filter(item => item.city === 'Debrecen' && ![venkert.id, sestakert.id, tocoskert.id, central.id, cityGardens.id].includes(item.id)).slice(0, 49).map(item => getLocation(item.id));
assert.equal(extraLocations.length, 49);
const extras = extraLocations.map((location, index) => makeFeature(location, [21.80 + index * .002, 47.55, 21.801 + index * .002, 47.551]));
const allPolygons = [...polygons, centralFeature, cityGardensFeature, szegedFeature, ...budapestPolygons, ...extras];
const cityRows = [
  {city: 'Debrecen', bounds: debrecenBounds, file: `city-${'a'.repeat(20)}.json`, count: polygons.length + 2 + extras.length},
  {city: 'Szeged', bounds: szegedBounds, file: `city-${'b'.repeat(20)}.json`, count: 1},
  {city: 'Budapest', bounds: budapestBounds, file: `city-${'c'.repeat(20)}.json`, count: 4}
];
const manifest = {schemaVersion: 1, version, sourceSha256: 'd'.repeat(64), count: allPolygons.length, cities: cityRows, focus: {'city:Debrecen': debrecenBounds, 'city:Szeged': szegedBounds, 'city:Budapest': budapestBounds, 'city:Solymár': solymarBounds, ...Object.fromEntries(bulkTownBounds.map(row => [row.location.id, debrecenBounds])), [ward.id]: budapestPolygons[2].bbox, ...Object.fromEntries(allPolygons.map(item => [item.id, item.bbox]))}, attribution: ['Isolated synthetic map display fixture, never address/search data.']};
const hierarchy = {schemaVersion: 1, version: 'isolated-hierarchy-v1', mapVersion: version, sourceSha256: manifest.sourceSha256, count: manifest.count, policy: {minimumCoverage: .95, maximumChildAreaRatio: .8}, parents: {[budapestWard.id]: pest.id, [belvaros.id]: budapestWard.id}};
const labelPoints = new Map([
  [city.id, [21.596, 47.505]], [otherCity.id, [20.128, 46.236]], ['city:Budapest', [19.06, 47.405]], [solymar.id, [18.925, 47.585]],
  [central.id, [21.620, 47.527]], [venkert.id, [21.611, 47.535]], [sestakert.id, [21.619, 47.532]], [tocoskert.id, [21.628, 47.524]], [cityGardens.id, [21.6112193, 47.5443928]], [szeged.id, [20.145, 46.255]],
  ...bulkTownBounds.map(row => [row.location.id, row.point]), [buda.id, [19.015, 47.50]], [pest.id, [19.165, 47.50]], [budapestWard.id, [19.10, 47.515]], [ward.id, [19.10, 47.515]], [belvaros.id, [19.107, 47.495]]
]);
const visibilityPolicy = {version: '20261203-projected-scale-bands-v1', projection: 'web-mercator', tileSize: 512, zoomStep: .5, minVisibleZoomSpan: 2, maxMapZoom: 20.5, minCityDiameterPx: 40, minAreaDiameterPx: 110, maxDiameterPx: 1800};
function boundsDiameterAtZoom0(bounds) {
  const mercatorY = latitude => Math.log(Math.tan(Math.PI / 4 + latitude * Math.PI / 360)) / (2 * Math.PI);
  return Math.hypot((bounds[2] - bounds[0]) / 360, mercatorY(bounds[3]) - mercatorY(bounds[1])) * visibilityPolicy.tileSize;
}
const labelFeature = location => {
  const geometry = allPolygons.find(item => item.id === location.id);
  const coordinates = labelPoints.get(location.id) || [(geometry.bbox[0] + geometry.bbox[2]) / 2, (geometry.bbox[1] + geometry.bbox[3]) / 2];
  const minZoom = location.id === cityGardens.id ? 15.5 : bulkTownBounds.some(row => row.location.id === location.id) ? 16 : location.kind === 'city' ? 6 : [buda.id, pest.id].includes(location.id) ? 8 : location.id === belvaros.id ? 12 : 10;
  const bounds = geometry?.bbox || (location.id === ward.id ? budapestPolygons[2].bbox : towns.find(town => town.id === location.id)?.bounds);
  return {type: 'Feature', id: location.id, geometry: {type: 'Point', coordinates}, properties: {id: location.id, name: location.name || (location.kind === 'district' ? 'V. kerület' : location.city) || location.label, label: location.label, city: location.city, kind: location.kind, minZoom, maxZoom: location.id === cityGardens.id ? 19.5 : 20.5, diameterAtZoom0: boundsDiameterAtZoom0(bounds), priority: location.id === 'city:Budapest' ? 0 : location.kind === 'city' ? 10 : [buda.id, pest.id].includes(location.id) ? 50 : location.id === ward.id ? 65 : location.id === budapestWard.id ? 70 : location.id === belvaros.id ? 120 : 100, boundaryId: location.id === ward.id ? budapestWard.id : location.id}};
};
const towns = [[city, debrecenBounds, 'e'], [otherCity, szegedBounds, 'f'], [getLocation('city:Budapest'), budapestBounds, '1'], [solymar, solymarBounds, '2'], ...bulkTownBounds.map((row, index) => [row.location, row.bounds, (index + 3).toString(16)])].map(([location, bounds, hex]) => ({id: location.id, file: `town-${hex.repeat(20)}.json`, bounds}));
const labels = {schemaVersion: 2, version: labelVersion, mapVersion: version, sourceSha256: manifest.sourceSha256, municipalitiesSha256: 'e'.repeat(64), namedNodesSha256: 'f'.repeat(64), displayOnly: true, visibilityPolicy, coverage: {type: 'Polygon', coordinates: rectangle(16, 45.5, 23.1, 48.8)}, type: 'FeatureCollection', features: [...allPolygons.map(item => labelFeature(getLocation(item.id))), ...towns.map(item => labelFeature(getLocation(item.id))), labelFeature(ward)], towns, districtBoundaries: {[ward.id]: budapestWard.id}};
labels.count = labels.features.length;
const owner = {id: '10000000-0000-4000-8000-000000000001', name: 'Térképes Anna', email: 'map-browser@example.test', phone: '', accountType: 'private'};
const searchId = '20000000-0000-4000-8000-000000000001', propertyId = '30000000-0000-4000-8000-000000000001';
const labelLayers = ['otthonra-place-labels'];
const interact = (viewport, locator) => viewport.touch ? locator.tap() : locator.click();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const mapZoom = map => map.locator('.location-map-canvas').evaluate(element => element.__mapBrowserInstance.getZoom());
const mapCenter = map => map.locator('.location-map-canvas').evaluate(element => {const center = element.__mapBrowserInstance.getCenter(); return [center.lng, center.lat];});
const inputChips = landing => landing ? '#landing-location-chips' : '#location-chips';
const chip = (page, id, landing = false) => page.locator(`${inputChips(landing)} [data-remove-location="${id}"]`);

async function waitMapPaint(map, expectedZoom) {
  await map.locator('.location-map-canvas').evaluate((element, expectedZoom) => new Promise((resolve, reject) => {
    const deadline = performance.now() + 15000;
    function check() {
      const map = element.__mapBrowserInstance, status = element.closest('.location-map').querySelector('.location-map-status')?.textContent || '';
      if (map && performance.now() - (element.__mapBrowserLastMove || 0) > 220 && !map.isMoving() && map.loaded() && (expectedZoom === undefined || Math.abs(map.getZoom() - expectedZoom) < .01) && !status.includes('betöltése')) {resolve(); return;}
      if (performance.now() > deadline) {reject(new Error('Map did not finish its viewport: ' + JSON.stringify({zoom: map?.getZoom(), status, loaded: map?.loaded()}))); return;}
      requestAnimationFrame(check);
    }
    check();
  }), expectedZoom);
}
async function zoom(map, viewport, direction) {
  await waitMapPaint(map); const before = await mapZoom(map);
  await interact(viewport, map.locator(`.maplibregl-ctrl-zoom-${direction}`));
  await waitMapPaint(map, before + (direction === 'in' ? 1 : -1));
}
async function zoomTo(map, viewport, level) {
  // Geographic fit intentionally produces fractional zoom. Arrange this
  // synthetic fixture at an exact starting level through the public camera
  // API, retaining its center; subsequent steps exercise the actual controls.
  // This keeps target labels inside the same fixture viewport on every device.
  const startingZoom = await mapZoom(map), arrangedZoom = Math.round(startingZoom);
  if (Math.abs(startingZoom - arrangedZoom) > 1e-8) {
    await map.locator('.location-map-canvas').evaluate((element, zoom) => element.__mapBrowserInstance.jumpTo({zoom}), arrangedZoom);
    await waitMapPaint(map, arrangedZoom);
  }
  for (let step = 0; step < 16; step++) {
    const current = await mapZoom(map);
    if (Math.abs(current - level) < .01) {await waitMapPaint(map, level); return;}
    await zoom(map, viewport, current < level ? 'in' : 'out');
  }
  assert.ok(Math.abs(await mapZoom(map) - level) < .01, 'Real zoom controls must reach the requested level');
}
async function centerTarget(map, id) {
  // Arrange the isolated fixture before interacting, keeping the named glyph
  // away from real attribution controls and the wizard's sticky navigation.
  await map.locator('.location-map-canvas').evaluate((element, center) => element.__mapBrowserInstance.jumpTo({center}), labelPoints.get(id));
  await waitMapPaint(map); await waitLabel(map, id);
}
async function assertCenter(map, expected, message) {
  const actual = await mapCenter(map);
  assert.ok(actual.every((value, index) => Math.abs(value - expected[index]) < .005), message + ': ' + JSON.stringify({actual, expected}));
}
async function placeState(map) {
  return map.locator('.location-map-canvas').evaluate((element, layers) => {
    const map = element.__mapBrowserInstance, liveLayers = layers.filter(id => map.getLayer(id));
    const rendered = liveLayers.length ? map.queryRenderedFeatures(undefined, {layers: liveLayers}) : [];
    const style = map.getStyle(), data = style.sources['otthonra-places']?.data;
    return {rendered: [...new Set(rendered.map(feature => feature.properties.id || feature.id))], candidates: typeof data === 'object' ? data.features.map(feature => ({id: feature.id, coordinates: feature.geometry.coordinates, minZoom: feature.properties.minZoom, maxZoom: feature.properties.maxZoom, diameterAtZoom0: feature.properties.diameterAtZoom0, textAnchor: feature.properties.textAnchor})) : [], layers: style.layers};
  }, labelLayers);
}
async function waitLabel(map, id) {
  await map.locator('.location-map-canvas').evaluate((element, {id, layers}) => new Promise((resolve, reject) => {
    const deadline = performance.now() + 15000;
    function check() {
      const map = element.__mapBrowserInstance, available = layers.filter(layer => map?.getLayer(layer));
      if (available.length && map.queryRenderedFeatures(undefined, {layers: available}).some(feature => (feature.properties.id || feature.id) === id)) {resolve(); return;}
      if (performance.now() > deadline) {reject(new Error('Canonical label is not rendered: ' + id + ', zoom ' + map?.getZoom())); return;}
      requestAnimationFrame(check);
    }
    check();
  }), {id, layers: labelLayers});
}
async function clickLabel(map, id, viewport, {slop = false} = {}) {
  const canvas = map.locator('canvas.maplibregl-canvas'); await canvas.scrollIntoViewIfNeeded(); await waitLabel(map, id);
  const position = await map.locator('.location-map-canvas').evaluate((element, {id, layers, slop}) => {
    const map = element.__mapBrowserInstance, available = layers.filter(layer => map.getLayer(layer));
    const feature = map.queryRenderedFeatures(undefined, {layers: available}).find(feature => (feature.properties.id || feature.id) === id);
    const anchor = map.project(feature.geometry.coordinates), width = element.clientWidth, height = element.clientHeight;
    const canvas = map.getCanvas(), rectangle = canvas.getBoundingClientRect();
    const unobscured = point => document.elementFromPoint(rectangle.left + point[0], rectangle.top + point[1]) === canvas;
    const xs = [0, -4, 4, -8, 8, -12, 12, -20, 20, -32, 32, -48, 48, -64, 64, -96, 96, -128, 128], ys = [0, -4, 4, -8, 8, -12, 12, -18, 18, -24, 24, -32, 32, -40, 40];
    for (const dy of ys) for (const dx of xs) {
      const point = [anchor.x + dx, anchor.y + dy];
      if (point[0] < 4 || point[1] < 4 || point[0] > width - 4 || point[1] > height - 4 || !unobscured(point)) continue;
      const hits = map.queryRenderedFeatures(point, {layers: available});
      if (hits.length && hits.every(hit => (hit.properties.id || hit.id) === id)) {
        if (!slop) return {x: point[0], y: point[1]};
        // Find a point just outside the glyph hitbox, within the mobile tap
        // tolerance, to verify the actual screen-space forgiving hit logic.
        for (const delta of [[0, -6], [0, 6], [-6, 0], [6, 0]]) {
          const outside = [point[0] + delta[0], point[1] + delta[1]];
          if (unobscured(outside) && !map.queryRenderedFeatures(outside, {layers: available}).length) return {x: outside[0], y: outside[1]};
        }
      }
    }
    throw new Error('No unambiguous rendered-label hit point for ' + id);
  }, {id, layers: labelLayers, slop});
  await (viewport.touch ? canvas.tap({position}) : canvas.click({position}));
}
async function renderedLabelBox(map, id) {
  await waitMapPaint(map); await waitLabel(map, id);
  return map.locator('.location-map-canvas').evaluate((element, {id, layers}) => {
    const map = element.__mapBrowserInstance, available = layers.filter(layer => map.getLayer(layer));
    const feature = map.queryRenderedFeatures(undefined, {layers: available}).find(feature => (feature.properties.id || feature.id) === id);
    // Rendered features have passed through MapLibre's vector-tile grid, whose
    // harmless subpixel coordinate quantization varies with source zoom. The
    // canonical GeoJSON remains the exact geographic anchor we must preserve.
    const source = map.getStyle().sources['otthonra-places'].data;
    const canonical = typeof source === 'object' && source.features.find(item => (item.properties.id || item.id) === id);
    if (!canonical) throw new Error('The rendered place lost its canonical source point: ' + id);
    const anchor = map.project(canonical.geometry.coordinates), renderedAnchor = map.project(feature.geometry.coordinates);
    if (Math.hypot(anchor.x - renderedAnchor.x, anchor.y - renderedAnchor.y) > 1) throw new Error('Rendered place differs from its canonical geographic anchor: ' + id);
    const hasLabel = (x, y) => map.queryRenderedFeatures([x, y], {layers: available}).some(hit => (hit.properties.id || hit.id) === id);
    let seed;
    for (const dy of [0, -4, 4, -8, 8, -16, 16, -24, 24, -32, 32]) {
      for (const dx of [0, -8, 8, -16, 16, -32, 32, -64, 64]) if (hasLabel(anchor.x + dx, anchor.y + dy)) {seed = [anchor.x + dx, anchor.y + dy]; break;}
      if (seed) break;
    }
    if (!seed) throw new Error('Cannot measure the real rendered symbol: ' + id);
    function edge(x, y, dx, dy) {
      let inside = 0, outside = 1;
      while (outside < 512 && hasLabel(x + outside * dx, y + outside * dy)) {inside = outside; outside *= 2;}
      for (let step = 0; step < 12; step++) {
        const middle = (inside + outside) / 2;
        if (hasLabel(x + middle * dx, y + middle * dy)) inside = middle; else outside = middle;
      }
      return [x + inside * dx, y + inside * dy];
    }
    const left = edge(...seed, -1, 0)[0], right = edge(...seed, 1, 0)[0], middleX = (left + right) / 2;
    const top = edge(middleX, seed[1], 0, -1)[1], bottom = edge(middleX, seed[1], 0, 1)[1];
    return {coordinates: canonical.geometry.coordinates, textAnchor: canonical.properties.textAnchor, offset: [middleX - anchor.x, (top + bottom) / 2 - anchor.y], width: right - left, height: bottom - top, selected: map.getFeatureState({source: 'otthonra-places', id}).selected === true, zoom: map.getZoom()};
  }, {id, layers: labelLayers});
}
function assertSameLabelBox(actual, expected, message) {
  assert.deepEqual(actual.coordinates, expected.coordinates, message + ': geographic point');
  assert.equal(actual.textAnchor, expected.textAnchor, message + ': fixed text anchor');
  for (const key of ['width', 'height']) assert.ok(Math.abs(actual[key] - expected[key]) <= 1.25, `${message}: ${key} changed ${expected[key]} -> ${actual[key]}`);
  assert.ok(actual.offset.every((value, index) => Math.abs(value - expected.offset[index]) <= 1.25), message + ': symbol moved relative to its geographic point ' + JSON.stringify({actual: actual.offset, expected: expected.offset}));
}
async function beginLabelTrace(map) {
  await map.locator('.location-map-canvas').evaluate((element, {features, layers}) => {
    const map = element.__mapBrowserInstance, trace = [];
    const sample = () => {
      const rendered = new Set(map.queryRenderedFeatures(undefined, {layers}).map(feature => feature.properties.id || feature.id));
      const source = map.getStyle().sources['otthonra-places']?.data;
      const candidates = new Map((source?.features || []).map(feature => [feature.id, feature.geometry.coordinates]));
      trace.push({zoom: map.getZoom(), labels: features.map(feature => {
        const point = map.project(feature.geometry.coordinates);
        return {id: feature.id, rendered: rendered.has(feature.id), coordinates: candidates.get(feature.id),
          interior: point.x > 40 && point.x < element.clientWidth - 40 && point.y > 40 && point.y < element.clientHeight - 40};
      })});
    };
    map.on('render', sample); sample(); element.__mapBrowserLabelTrace = {trace, sample};
  }, {features: labels.features, layers: labelLayers});
}
async function endLabelTrace(map) {
  return map.locator('.location-map-canvas').evaluate(element => {
    const {trace, sample} = element.__mapBrowserLabelTrace;
    sample(); element.__mapBrowserInstance.off('render', sample); delete element.__mapBrowserLabelTrace;
    return trace;
  });
}
function assertStableLabelTrace(trace, message, {fixedZoom = false} = {}) {
  assert.ok(trace.length >= 3, message + ': inspect actual intermediate renderer frames');
  const canonical = new Map(labels.features.map(feature => [feature.id, feature.geometry.coordinates]));
  let retained = 0;
  for (let index = 1; index < trace.length; index++) {
    const previous = new Map(trace[index - 1].labels.map(label => [label.id, label]));
    for (const label of trace[index].labels) {
      if (label.coordinates) assert.deepEqual(label.coordinates, canonical.get(label.id), message + ': canonical anchor ' + label.id);
      const before = previous.get(label.id);
      if (before.rendered && before.interior && label.interior) {
        retained++;
        assert.ok(label.rendered, message + ': an interior name disappeared between renderer frames: ' + JSON.stringify({id: label.id, beforeZoom: trace[index - 1].zoom, zoom: trace[index].zoom}));
      }
      if (fixedZoom && before.interior && label.interior && !before.rendered) assert.equal(label.rendered, false, message + ': a new name appeared away from the viewport edges: ' + label.id);
    }
  }
  assert.ok(retained > 2, message + ': the motion must retain existing interior names');
}
async function dragMap(page, map, viewport, pixels) {
  const canvas = map.locator('canvas.maplibregl-canvas'); await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox(), x = box.x + box.width * .75, y = box.y + box.height * .55;
  if (viewport.touch) {
    const session = await page.context().newCDPSession(page);
    try {
      await session.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x, y}]});
      for (let step = 1; step <= 12; step++) {
        await session.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: x - pixels * step / 12, y}]});
        await page.evaluate(() => new Promise(requestAnimationFrame));
      }
      await delay(200);
      await session.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    } finally {await session.detach();}
  } else {
    await page.mouse.move(x, y); await page.mouse.down();
    for (let step = 1; step <= 12; step++) {
      await page.mouse.move(x - pixels * step / 12, y);
      await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    await delay(200); await page.mouse.up();
  }
  await waitMapPaint(map);
}
async function pickerGeometry(page, {landing = false} = {}) {
  return page.locator(landing ? '.landing-map-search-layout' : '#location-picker.location-search-layout').evaluate(layout => {
    const rect=element=>{const box=element.getBoundingClientRect();return {left:box.left,top:box.top,right:box.right,bottom:box.bottom,width:box.width,height:box.height};};
    const field=layout.querySelector('.multi-location-field'),map=rect(layout.querySelector('.search-location-map')),outer=rect(layout);
    return {map,field:rect(field),input:rect(layout.querySelector('input[role="combobox"]')),chips:[...field.querySelectorAll('.location-chip')].map(rect),mapTop:map.top-outer.top,outerRight:outer.right,overflow:document.documentElement.scrollWidth>innerWidth+1};
  });
}
async function assertPickerLayout(page, viewport, options = {}) {
  const geometry = await pickerGeometry(page, options);
  // The editor's vertical topic menu takes its own column: tablet editors
  // intentionally stack the map, while the full-width landing stays beside it.
  const sideBySide = options.landing ? viewport.width >= 768 : viewport.width >= 941;
  if (sideBySide) {
    assert.ok(geometry.map.left >= geometry.field.right + 8, 'Wide search controls sit to the left of the map');
    assert.ok(geometry.map.top <= geometry.field.bottom, 'The map starts beside the text controls');
    assert.ok(geometry.map.width >= 200, 'The side-by-side map retains a usable viewport');
  } else {
    assert.ok(geometry.map.top >= geometry.field.bottom, 'Narrow columns keep their map below the growing text field');
    if (viewport.width >= 768) assert.ok(geometry.map.width >= 200, 'The stacked tablet editor map retains a usable viewport');
  }
  assert.ok(geometry.chips.every(chip=>chip.left>=geometry.field.left-1&&chip.right<=geometry.field.right+1&&chip.top>=geometry.field.top-1&&chip.bottom<=geometry.field.bottom+1),'Every selected place fits inside the field');
  assert.ok(geometry.input.left>=geometry.field.left-1&&geometry.input.right<=geometry.field.right+1&&geometry.input.bottom<=geometry.field.bottom+1,'The editable query stays inside the same field');
  assert.ok(geometry.input.width>=Math.min(120,geometry.field.width-24),'The query retains usable typing space');
  assert.ok(geometry.map.right <= geometry.outerRight + 1&&!geometry.overflow, 'The responsive picker does not overflow horizontally');
  return geometry;
}

async function outlineIds(map) {
  return map.locator('.location-map-canvas').evaluate(element => {
    const source = element.__mapBrowserInstance.getStyle().sources['otthonra-outlines']?.data;
    return typeof source === 'object' ? source.features.map(feature => feature.id || feature.properties.id).sort() : [];
  });
}
async function assertOutline(map, id, present = true) {
  // Acknowledged selection schedules bounded geometry loading separately from
  // the immediate text state; wait for that actual source acknowledgement.
  await map.locator('.location-map-canvas').evaluate((element, {id, present}) => new Promise((resolve, reject) => {
    const deadline = performance.now() + 15000;
    function check() {
      const data = element.__mapBrowserInstance.getStyle().sources['otthonra-outlines']?.data;
      const has = typeof data === 'object' && data.features.some(feature => (feature.id || feature.properties.id) === id);
      if (!!has === present) return resolve();
      if (performance.now() > deadline) return reject(new Error('Selected outline did not settle: ' + id + ' expected ' + present));
      requestAnimationFrame(check);
    }
    check();
  }), {id, present});
  await waitMapPaint(map);
  const state = await map.locator('.location-map-canvas').evaluate((element, id) => {
    const map = element.__mapBrowserInstance, style = map.getStyle(), source = style.sources['otthonra-outlines']?.data;
    const feature = typeof source === 'object' && source.features.find(feature => (feature.id || feature.properties.id) === id);
    return {present: !!feature, polygonal: feature && ['Polygon', 'MultiPolygon'].includes(feature.geometry.type), layers: style.layers.filter(layer => layer.source === 'otthonra-outlines')};
  }, id);
  assert.equal(state.present, present, `Only selected in-view areas may have an outline (${id})`);
  assert.ok(state.layers.some(layer => layer.type === 'line'), 'Selected boundaries use a real MapLibre line layer');
  assert.ok(state.layers.every(layer => layer.type === 'line'), 'No selected/unselected/focused polygon fill may paint over the map');
  if (present) assert.equal(state.polygonal, true);
}
async function clickEmptyInterior(map, viewport) {
  const canvas = map.locator('canvas.maplibregl-canvas'); await canvas.scrollIntoViewIfNeeded();
  const position = await map.locator('.location-map-canvas').evaluate((element, layers) => {
    const map = element.__mapBrowserInstance, available = layers.filter(layer => map.getLayer(layer));
    for (const point of [[21.606, 47.531], [21.613, 47.5304], [21.605, 47.533], [21.618, 47.540]]) {
      const p = map.project(point);
      if (p.x < 15 || p.x > element.clientWidth - 15 || p.y < 15 || p.y > element.clientHeight - 15) continue;
      if (!map.queryRenderedFeatures([[p.x - 12, p.y - 12], [p.x + 12, p.y + 12]], {layers: available}).length) return {x: p.x, y: p.y};
    }
    throw new Error('No empty interior target in the isolated overlapping polygon fixture');
  }, labelLayers);
  await (viewport.touch ? canvas.tap({position}) : canvas.click({position}));
}
async function tapUncoveredMapBackground(page, map, viewport) {
  const canvas = map.locator('canvas.maplibregl-canvas'); await canvas.scrollIntoViewIfNeeded();
  const point = await map.locator('.location-map-canvas').evaluate((element, layers) => {
    const instance = element.__mapBrowserInstance, canvas = instance.getCanvas(), rectangle = canvas.getBoundingClientRect();
    const available = layers.filter(layer => instance.getLayer(layer));
    for (const fractionY of [.85, .7, .55, .4, .25]) for (const fractionX of [.5, .75, .25]) {
      const x = rectangle.width * fractionX, y = rectangle.height * fractionY;
      const screenX = rectangle.left + x, screenY = rectangle.top + y;
      if (screenX < 8 || screenY < 8 || screenX > innerWidth - 8 || screenY > innerHeight - 8
        || document.elementFromPoint(screenX, screenY) !== canvas) continue;
      if (!instance.queryRenderedFeatures([[x - 12, y - 12], [x + 12, y + 12]], {layers: available}).length) return {x: screenX, y: screenY};
    }
    throw new Error('No visible unobscured map background outside the selection popup and label hit areas');
  }, labelLayers);
  // Use the verified screen point so a locator's automatic scroll cannot move
  // the popup over the chosen target between hit testing and the actual tap.
  if (viewport.touch) await page.touchscreen.tap(point.x, point.y); else await page.mouse.click(point.x, point.y);
}
async function assertSourceLink(page, {landing = false} = {}) {
  assert.equal(await page.locator('.landing-location-source,#location-picker .location-source,#location-picker .neighborhood-source,#street-source').count(), 0);
  if (landing) assert.equal(await page.locator('.landing-map-footer a').getAttribute('href'), '/THIRD-PARTY-NOTICES.txt');
  else assert.equal(await page.locator('.form-sources-footer').count(), 0, 'Form topics must not render a per-step sources footer');
}

function gate() {let release; const promise = new Promise(resolve => {release = resolve;}); return {promise, release};}
async function readyMap(page, selector) {
  const map = page.locator(selector); await map.locator('.location-map-canvas.maplibregl-map').waitFor();
  // Landing refreshes may replace a canvas while it is loading. Inspect the
  // current connected canvas on each frame, never a detached element handle.
  await page.evaluate(selector => new Promise((resolve, reject) => {
    const deadline = performance.now() + 15000;
    let previous, replacements = 0;
    function check() {
      const host = document.querySelector(selector), element = host?.querySelector('.location-map-canvas.maplibregl-map');
      if (previous && previous !== element) replacements++;
      previous = element;
      const actual = element?.isConnected ? element.__mapBrowserInstance : null;
      const layerReady = !!actual?.getLayer('otthonra-place-labels');
      const status = element?.closest('.location-map')?.querySelector('.location-map-status')?.textContent || '';
      if (host?.isConnected && layerReady && performance.now() - (element.__mapBrowserLastMove || 0) > 220 && !actual.isMoving() && actual.loaded() && !status.includes('betöltése')) {resolve(); return;}
      if (performance.now() > deadline) {reject(new Error('The current real MapLibre label layer did not mount and paint: ' + JSON.stringify({selector, connected: !!element?.isConnected, layerReady, replacements}))); return;}
      requestAnimationFrame(check);
    }
    check();
  }), selector);
  const box = await map.locator('canvas.maplibregl-canvas').boundingBox();
  assert.ok(box && box.width > 200 && box.height > 100, 'The real WebGL canvas must retain its map viewport, independently of global icon CSS');
  return map;
}
async function openLandingMap(page, viewport) {
  await page.goto(`${origin}/#landing`, {waitUntil: 'domcontentloaded'});
  await page.locator('#landing-open-map').waitFor();
  assert.equal(await page.locator('#landing-location-map,.maplibregl-map').count(), 0, 'The ordinary landing never mounts an interactive map');
  await interact(viewport, page.locator('#landing-open-map'));
  await page.locator('#map-search-page').waitFor();
  assert.equal(new URL(page.url()).hash, '#map-search');
  assert.equal(await page.locator('.landing-search-card,.landing-property-card,.landing-hero,#hosted-auth-form').count(), 0, 'The dedicated map page contains the picker and map rather than the landing or authentication forms');
  const map = await readyMap(page, '#landing-location-map');
  assert.doesNotMatch(await map.innerText(), /Települést|kiválasztott helyek körvonala/i);
  return map;
}
async function chooseText(page, viewport, id, value, {landing = false} = {}) {
  const prefix = landing ? 'landing-location' : 'location'; await page.locator(`#${prefix}-input`).fill(value);
  const item = page.locator(`#${prefix}-options [data-location-id="${id}"]`); await item.waitFor(); await interact(viewport, item);
}
async function removeChip(page, viewport, id, {landing = false} = {}) {
  await interact(viewport, chip(page, id, landing));
}

async function openEditor(page, viewport, kind = 'search') {
  await page.goto(`${origin}/#${kind === 'property' ? 'properties' : 'searches'}`, {waitUntil: 'domcontentloaded'});
  await interact(viewport, page.locator(`.page-heading [data-action="new"][data-kind="${kind}"]`)); await page.locator('#onboarding-page #entity-form').waitFor();
}

async function fixture(browser, viewport, {authenticated = false, realStyle = false, realCatalogue = false, coincidentLabels = false, sizeBands = false, sideAnchors = false} = {}) {
  const context = await browser.newContext({viewport: {width: viewport.width, height: viewport.height}, hasTouch: viewport.touch, reducedMotion: 'reduce'});
  let frozenStyle;
  if (realStyle) {
    frozenStyle = JSON.parse(await readFile(new URL('../dist/data/map/style.json', import.meta.url), 'utf8'));
    // Keep the actual Liberty vector layers and filters. Removing only external
    // raster/glyph/sprite dependencies isolates the style-compatibility test;
    // MapLibre still decodes a real vector tile and compiles every place filter.
    delete frozenStyle.glyphs; delete frozenStyle.sprite;
    const vectors = new Set(Object.entries(frozenStyle.sources).filter(([, source]) => source.type === 'vector').map(([id]) => id));
    frozenStyle.sources = Object.fromEntries(Object.entries(frozenStyle.sources).filter(([id]) => vectors.has(id)));
    frozenStyle.layers = frozenStyle.layers.filter(layer => !layer.source || vectors.has(layer.source));
  }
  await mockMapTiles(context, frozenStyle ? {style: frozenStyle, vectorFixture: true} : {});
  // ESM re-export wrapper instruments the real Map constructor only in tests.
  // Selection still uses real WebGL-rendered symbol hit tests and real taps.
  await context.route('**/vendor/maplibre/maplibre-gl.mjs*', async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.has('map-browser-original')) return route.continue();
    url.searchParams.set('map-browser-original', '1');
    return route.fulfill({status: 200, contentType: 'text/javascript', body: `export * from ${JSON.stringify(url.href)}; import {Map as OriginalMap} from ${JSON.stringify(url.href)}; export class Map extends OriginalMap { constructor(options) { super({...options, fadeDuration:0}); options.container.__mapBrowserInstance=this; options.container.__mapBrowserErrors=[]; this.on('error',event=>options.container.__mapBrowserErrors.push(event.error?.message||String(event.error))); options.container.__mapBrowserLastMove=performance.now(); this.on('moveend',()=>{options.container.__mapBrowserLastMove=performance.now();}); } }`});
  });
  await context.route('https://fonts.googleapis.com/**', route => route.abort()); await context.route('https://fonts.gstatic.com/**', route => route.abort());
  await context.route('https://get.geojs.io/**', route => route.fulfill({status: 200, contentType: 'application/json', body: '{"country_code":"XX"}'}));
  await context.route(`${origin}/runtime-config.js`, route => route.fulfill({status: 200, contentType: 'text/javascript', body: 'globalThis.OTTHONRA_CONFIG=Object.freeze({mode:"api",environment:"test"});'}));
  if (authenticated) await context.addInitScript(origin => localStorage.setItem('otthonra.api', JSON.stringify({baseUrl: origin, token: 'map-browser-session'})), origin);
  const server = {mapNetworkRequests: [], requests: [], writes: [], errors: [], unhandled: [], failCity: null, holdCity: null, hold: null, townDelay: 0, activeTownRequests: 0, maxTownRequests: 0, searches: [{id: searchId, ownerId: owner.id, title: 'Meglévő keresésem', city: 'Debrecen', locationIds: [city.id], locations: [city], type: 'Lakás', maxPrice: 90000000, minArea: 40, minRooms: 1, conditions: [], buildings: [], floors: [], balcony: false, elevator: false}], properties: [{id: propertyId, ownerId: owner.id, title: 'Meglévő otthonom', city: 'Debrecen', locationId: city.id, type: 'Lakás', price: 60000000, area: 60, rooms: 2, wholeRooms: 2, halfRooms: 0, images: [], addressDetails: {street: 'Böszörményi út', streetId: 'street:aae22ff8e2d0fa698c0291dc', houseNumber: '12', postalCode: '4027'}}], active: {kind: 'search', id: searchId}};
  const activeTownRequests = new Set();
  context.on('request', request => {
    if (/tiles\.openfreemap\.org|\/data\/map\//.test(request.url())) server.mapNetworkRequests.push(request.url());
    if (!/\/data\/map\/town-[a-f0-9]+\.json$/.test(new URL(request.url()).pathname)) return;
    activeTownRequests.add(request); server.activeTownRequests = activeTownRequests.size;
    server.maxTownRequests = Math.max(server.maxTownRequests, activeTownRequests.size);
  });
  const finishedTown = request => {activeTownRequests.delete(request); server.activeTownRequests = activeTownRequests.size;};
  context.on('requestfinished', finishedTown); context.on('requestfailed', finishedTown);
  await context.route(`${origin}/data/map/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/data/map/style.json') return route.fallback();
    server.requests.push(path);
    if (realCatalogue) return route.continue();
    const reply = async (value, status = 200) => {try {await route.fulfill({status, contentType: 'application/json', body: JSON.stringify(value)});} catch (error) {if (!/closed|handled|abort|intercept|disposed/i.test(String(error))) throw error;}};
    if (path === '/data/map/index.json') return reply(manifest);
    if (path === '/data/map/hierarchy.json') return reply(hierarchy);
    if (path === '/data/map/labels.json') {
      if (!coincidentLabels && !sizeBands && !sideAnchors) return reply(labels);
      const modified = structuredClone(labels);
      if (coincidentLabels) for (const feature of modified.features) if ([city.id, central.id].includes(feature.id)) feature.geometry.coordinates = [21.622989, 47.527651];
      if (sideAnchors) for (const feature of modified.features) if ([venkert.id, sestakert.id].includes(feature.id)) {
        feature.geometry.coordinates = labelPoints.get(venkert.id);
        feature.properties.textAnchor = feature.id === venkert.id ? 'left' : 'right';
      }
      if (sizeBands) for (const feature of modified.features) {
        // These isolated precomputed bands model a town, a large quarter and
        // a tiny estate. Other catalogue points stay in the complete source.
        const band = feature.id === city.id ? [6, 11.5] : feature.id === venkert.id ? [12, 16] : feature.id === cityGardens.id ? [15.5, 19.5] : [21, 21];
        [feature.properties.minZoom, feature.properties.maxZoom] = band;
      }
      return reply(modified);
    }
    const row = cityRows.find(item => path.endsWith(item.file)), town = towns.find(item => path.endsWith(item.file));
    const selected = row?.city || (town && getLocation(town.id).city);
    if (!selected) {server.unhandled.push(path); return reply({message: 'Unknown isolated map fixture'}, 404);}
    if (server.holdCity === selected && row && server.hold) await server.hold.promise;
    if (server.failCity === selected && row) {
      const retried = await route.request().frame().evaluate(city => globalThis.__mapBrowserGeometryRetryCity === city, selected);
      if (!retried) return reply({message: 'Temporary geometry failure'}, 503);
      server.failCity = null;
    }
    if (row) return reply({type: 'FeatureCollection', version, city: selected, features: selected === 'Debrecen' ? [...polygons, centralFeature, cityGardensFeature, ...extras] : selected === 'Budapest' ? budapestPolygons : [szegedFeature]});
    if (server.townDelay) await delay(server.townDelay);
    return reply({...makeFeature(getLocation(town.id), town.bounds), version: labelVersion, mapVersion: version});
  });
  await context.route(`${origin}/api/**`, async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.slice(4), method = request.method();
    const json = (data, status = 200) => route.fulfill({status, contentType: 'application/json', body: JSON.stringify(data)});
    if (path === '/public/landing') return json({regions: [], region: null, scope: 'national', searches: [], properties: []});
    if (path === '/locations') return json({items: searchLocations(url.searchParams.get('q') || '', 12, {kind: url.searchParams.get('kind') || 'search'})});
    if (path === '/streets') return json({items: []});
    if (path === '/me') return json({...owner, credits: 100, unreadNotificationCount: 0});
    if (path === '/me/entities') return json({properties: server.properties, searchRequests: server.searches, active: server.active, decisions: [], reportedOwnerIds: [], reportedEntities: []});
    if (path === '/credits/ledger' || path === '/matches') return json([]);
    if (path === '/feedback/pending') return json({feedbackPrompt: null});
    if (path === '/test/feedback-scenario') return json({available: false});
    if (path === '/feed') return json({active: server.active, items: [], stage: 'empty', hasApproximate: false});
    if (path === '/me/active' && method === 'PUT') {server.active = request.postDataJSON(); return json(server.active);}
    if (path === '/searches' && method === 'POST') {
      const body = request.postDataJSON(), saved = {...body, id: '20000000-0000-4000-8000-000000000002', ownerId: owner.id, locations: body.locationIds.map(getLocation).filter(Boolean)};
      server.writes.push(body); server.searches.push(saved); return json(saved, 201);
    }
    server.unhandled.push(method + ' ' + path); return json({message: 'Unexpected isolated map API route'}, 404);
  });
  const page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => server.errors.push(error.message));
  page.on('request', request => {if (new URL(request.url()).pathname.endsWith('neighborhoods.json.gz')) server.errors.push('The map requested complete server search geometry.');});
  return {context, page, server, frozenStyle};
}
async function inspect(f, viewport, name, run) {
  try {await run(); assert.deepEqual(f.server.unhandled, []); assert.deepEqual(f.server.errors, []);} catch (error) {
    const diagnostic = await f.page.locator('.location-map-canvas').evaluateAll(canvases => canvases.map(canvas => {
      const map = canvas.__mapBrowserInstance, style = map?.getStyle();
      return {zoom: map?.getZoom(), center: map?.getCenter(), status: canvas.closest('.location-map').querySelector('.location-map-status')?.textContent, sources: Object.keys(style?.sources || {}), rendered: map && ['otthonra-place-labels'].filter(id => map.getLayer(id)).flatMap(id => map.queryRenderedFeatures(undefined, {layers: [id]}).map(feature => ({id: feature.properties.id || feature.id, layer: id}))), outlines: style?.sources['otthonra-outlines']?.data};
    })).catch(() => []);
    console.error(`Map failure diagnostics ${name} ${viewport.name}: ${JSON.stringify(diagnostic)}`);
    await mkdir(resolve('.local/browser-tests/screenshots'), {recursive: true});
    await f.page.screenshot({path: resolve('.local/browser-tests/screenshots', `neighborhood-map-${name}-${viewport.name}-failure.png`), fullPage: true}).catch(() => {}); throw error;
  } finally {f.server.hold?.release(); await f.context.close();}
}

async function landingSelection(browser, viewport) {
  const f = await fixture(browser, viewport), {page, server} = f;
  await inspect(f, viewport, 'landing', async () => {
    await page.goto(`${origin}/#landing`, {waitUntil:'domcontentloaded'});await page.locator('#landing-results[aria-busy="false"]').waitFor();
    assert.deepEqual(server.mapNetworkRequests, [], 'The ordinary landing makes no map provider or geometry requests before an explicit map action');
    const map = await openLandingMap(page, viewport);
    assert.equal(await map.locator('.location-map-status').textContent(), '', 'The ready map shows no visible-place count or zoom hint');
    assert.deepEqual(await outlineIds(map), [], 'An unselected map shows labels with no area outlines');
    const labelFormat=await map.locator('.location-map-canvas').evaluate(element=>element.__mapBrowserInstance.getLayoutProperty('otthonra-place-labels','text-field'));assert.ok(JSON.stringify(labelFormat).includes('+ '),'Every selectable label carries a visible, constant click indicator');
    assert.equal(server.requests.filter(path => /\/(city|town)-/.test(path)).length, 0, 'A country view never downloads all area geometry');
    assert.match(await map.locator('.maplibregl-ctrl-attrib').innerText(), /OpenStreetMap/); await assertSourceLink(page, {landing: true});
    await chooseText(page, viewport, city.id, 'Debrecen', {landing: true}); await assertOutline(map, city.id);
    await interact(viewport,page.locator('#map-search-back'));await page.locator('#landing-open-map').waitFor();assert.equal(await page.locator('#landing-location-map').count(),0);assert.equal(await chip(page,city.id,true).count(),1,'Returning from the map retains its canonical location in the landing text picker');await interact(viewport,page.locator('#landing-open-map'));await readyMap(page,'#landing-location-map');await assertOutline(map,city.id);
    assert.equal(server.requests.filter(path => /\/city-/.test(path)).length, 0, 'Focusing a town does not fetch unselected quarter polygons');
    await removeChip(page, viewport, city.id, {landing: true}); await waitLabel(map, city.id); await clickLabel(map, city.id, viewport); await chip(page, city.id, true).waitFor({state: 'attached'});
    await zoomTo(map, viewport, 13); await waitLabel(map, venkert.id); await waitLabel(map, sestakert.id);
    await clickLabel(map, sestakert.id, viewport); await chip(page, sestakert.id, true).waitFor({state: 'attached'});
    assert.equal(await chip(page, venkert.id, true).count(), 0, 'A named tap selects that place even when its polygon is larger and overlaps another');
    assert.equal(await chip(page, city.id, true).count(), 0, 'Selecting a named quarter narrows the town filter');
    await assertOutline(map, sestakert.id); await assertOutline(map, venkert.id, false);
    assert.equal(await map.locator('.location-map-status').textContent(), '', 'Selecting a label adds its chip and outline without an extra status caption');
    assert.equal(await map.locator('.maplibregl-popup,.location-map-overlap').count(), 0, 'A label tap needs no secondary choice');
    const before = await page.locator('#landing-location-chips').innerText(); await clickEmptyInterior(map, viewport);
    assert.equal(await page.locator('#landing-location-chips').innerText(), before, 'Empty polygon interiors do not select arbitrary overlapping regions');
    await centerTarget(map, tocoskert.id);
    const toggleZoom = await mapZoom(map), toggleCenter = await mapCenter(map);
    const unselectedBox = await renderedLabelBox(map, tocoskert.id);
    await clickLabel(map, tocoskert.id, viewport, {slop: viewport.touch}); await chip(page, tocoskert.id, true).waitFor({state: 'attached'}); await assertOutline(map, tocoskert.id);
    const selectedBox = await renderedLabelBox(map, tocoskert.id);
    assert.equal(selectedBox.selected, true, 'A real glyph tap updates selected paint state');
    assertSameLabelBox(selectedBox, unselectedBox, 'Selecting a label cannot move or resize its glyph hit box');
    await clickLabel(map, tocoskert.id, viewport); assert.equal(await chip(page, tocoskert.id, true).count(), 0); await assertOutline(map, tocoskert.id, false);
    assert.equal(await map.locator('.location-map-status').textContent(), '', 'Deselecting a label leaves the map status empty');
    const deselectedBox = await renderedLabelBox(map, tocoskert.id);
    assert.equal(deselectedBox.selected, false);
    assertSameLabelBox(deselectedBox, unselectedBox, 'Deselecting restores the original label at its original point');
    await clickLabel(map, tocoskert.id, viewport); await chip(page, tocoskert.id, true).waitFor({state: 'attached'});
    await zoom(map, viewport, 'in'); const zoomedBox = await renderedLabelBox(map, tocoskert.id);
    assertSameLabelBox(zoomedBox, unselectedBox, 'Zooming keeps the selected name at the same size and offset from its canonical point');
    await zoom(map, viewport, 'out'); assertSameLabelBox(await renderedLabelBox(map, tocoskert.id), unselectedBox, 'Returning to a zoom level restores the same label placement');
    assert.equal(await mapZoom(map), toggleZoom, 'Repeated label taps cannot double-tap zoom'); await assertCenter(map, toggleCenter, 'Label toggles retain the camera');
    await mkdir(resolve('.local/browser-tests/screenshots'), {recursive: true});
    await page.locator('.landing-map-search-layout').screenshot({path: resolve('.local/browser-tests/screenshots', `neighborhood-map-labels-${viewport.name}.png`)});
    await page.screenshot({path:resolve('.local/browser-tests/screenshots',`landing-map-page-${viewport.name}.png`)});
    await removeChip(page, viewport, sestakert.id, {landing: true}); await assertOutline(map, sestakert.id, false);
    await chooseText(page, viewport, otherCity.id, 'Szeged', {landing: true}); await waitLabel(map, szeged.id); await clickLabel(map, szeged.id, viewport); await chip(page, szeged.id, true).waitFor({state: 'attached'});
    await assertOutline(map, szeged.id); await assertOutline(map, tocoskert.id, false);
    await assertPickerLayout(page, viewport, {landing: true});
    await zoomTo(map, viewport, 7); await waitMapPaint(map);
    assert.ok(!((await placeState(map)).rendered.includes(venkert.id)), 'Distant views do not display every small label');
    assert.equal(new Set(server.requests.filter(path => /\/city-/.test(path))).size, 2, 'Only selected quarter cities have geometry loaded');
    console.log(`Neighborhood map landing ${viewport.name}: real label hits, selected-only outlines, town choice, overlap identity, forgiving touch, repeat removal, camera and lazy geometry passed.`);
  });
}
async function disjointZoomLevels(browser, viewport) {
  const f = await fixture(browser, viewport), {page} = f;
  await inspect(f, viewport, 'disjoint-levels', async () => {
    const map = await openLandingMap(page, viewport);
    await chooseText(page, viewport, city.id, 'Debrecen', {landing: true}); await waitMapPaint(map); const center = await mapCenter(map);
    const naturalZoom = await mapZoom(map);
    assert.ok(Math.abs(naturalZoom - Math.round(naturalZoom)) > .01, 'Natural geographic fit supplies a genuine fractional-zoom regression fixture');
    await zoom(map, viewport, 'in');
    assert.ok(Math.abs(await mapZoom(map) - (naturalZoom + 1)) < .01, 'A real zoom button preserves the natural fractional component');
    await zoom(map, viewport, 'out');
    assert.ok(Math.abs(await mapZoom(map) - naturalZoom) < .01, 'Opposite real zoom controls return to the original fractional fit');
    await assertCenter(map, center, 'Fractional control steps must retain the geographic center');
    for (const level of [10, 11, 13]) {
      await zoomTo(map, viewport, level); await assertCenter(map, center, `Zoom ${level} keeps the selected eastern city centered`);
      const state = await placeState(map), peers = state.candidates.filter(item => polygons.some(feature => feature.id === item.id));
      assert.deepEqual(peers.map(item => item.id).sort(), polygons.map(item => item.id).sort(), 'All adjacent peers remain available in the stable point source');
      assert.ok(peers.every(item => item.minZoom === 10 && item.maxZoom === 20.5), 'This overlapping-band fixture retains every peer\'s supplied eligibility range');
      for (const feature of polygons) await assertOutline(map, feature.id, false);
    }
    for (const feature of polygons) await waitLabel(map, feature.id);
    console.log(`Neighborhood map adjacent quarters ${viewport.name}: overlapping supplied bands, stable text placement, eastern camera and no unselected outlines passed.`);
  });
}
async function stablePanLabels(browser, viewport) {
  const f = await fixture(browser, viewport), {page} = f;
  await inspect(f, viewport, 'stable-pan-labels', async () => {
    const map = await openLandingMap(page, viewport);
    await chooseText(page, viewport, city.id, 'Debrecen', {landing: true}); await zoomTo(map, viewport, 13);
    await centerTarget(map, venkert.id); await clickLabel(map, venkert.id, viewport); await chip(page, venkert.id, true).waitFor({state: 'attached'}); await assertOutline(map, venkert.id);
    // Put the next eastern name just beyond the canvas. Its already-loaded
    // point must enter naturally during a real drag, without a source rebuild
    // replacing labels that remain inside the working viewport.
    await map.locator('.location-map-canvas').evaluate((element, coordinates) => {
      const map = element.__mapBrowserInstance, point = map.project(coordinates);
      const center = map.unproject([point.x - element.clientWidth / 2 - 80, point.y - 85]);
      map.jumpTo({center});
    }, labelPoints.get(tocoskert.id));
    await waitMapPaint(map); await waitLabel(map, venkert.id);
    const arranged = await map.locator('.location-map-canvas').evaluate((element, coordinates) => {
      const point = element.__mapBrowserInstance.project(coordinates);
      return {x: point.x, width: element.clientWidth};
    }, labelPoints.get(tocoskert.id));
    assert.ok(arranged.x > arranged.width + 70 && arranged.x < arranged.width + 90, 'The regression starts with the eastern label outside the visible canvas');
    const state = await placeState(map), candidates = state.candidates;
    assert.ok(candidates.some(feature => feature.id === tocoskert.id), 'An offscreen edge name is prepared in the label source before panning');
    assert.ok(!state.rendered.includes(tocoskert.id), 'The complete eastern glyph begins beyond the visible canvas');
    const beforeBox = await renderedLabelBox(map, venkert.id), beforeCenter = await mapCenter(map), beforeZoom = await mapZoom(map);
    await beginLabelTrace(map); await dragMap(page, map, viewport, 160); const trace = await endLabelTrace(map);
    assertStableLabelTrace(trace, 'Panning at a fixed zoom', {fixedZoom: true});
    assert.ok((await mapCenter(map))[0] > beforeCenter[0] + .001, 'The physical canvas drag actually pans east');
    assert.ok(Math.abs((await mapZoom(map)) - beforeZoom) < .001, 'Dragging preserves the zoom level');
    await waitLabel(map, tocoskert.id); await waitLabel(map, venkert.id);
    assert.deepEqual((await placeState(map)).candidates, candidates, 'Panning retains the prepared source and its canonical order');
    assertSameLabelBox(await renderedLabelBox(map, venkert.id), beforeBox, 'Panning keeps the selected name at the same offset from its geographic point');
    assert.equal(await chip(page, venkert.id, true).count(), 1, 'Panning retains the exact selected location');
    assert.equal((await renderedLabelBox(map, venkert.id)).selected, true, 'Selected label styling survives the pan');
    console.log(`Neighborhood map stable pan ${viewport.name}: physical drag, prepared edge labels, uninterrupted interior names and selected geographic placement passed.`);
  });
}
async function stableFractionalZoomLabels(browser, viewport) {
  const f = await fixture(browser, viewport), {page} = f;
  await inspect(f, viewport, 'stable-fractional-labels', async () => {
    const map = await openLandingMap(page, viewport);
    await chooseText(page, viewport, city.id, 'Debrecen', {landing: true});
    await map.locator('.location-map-canvas').evaluate(element => element.__mapBrowserInstance.jumpTo({center: [21.614, 47.522], zoom: 9.875}));
    await waitMapPaint(map, 9.875); await waitLabel(map, city.id);
    assert.ok(!((await placeState(map)).rendered.includes(venkert.id)), 'The sweep begins below the quarter-name threshold');
    const beforeCenter = await mapCenter(map), beforeBox = await renderedLabelBox(map, city.id), candidates = (await placeState(map)).candidates; await beginLabelTrace(map);
    for (let step = 0; step <= 8; step++) {
      const level = 10 + step / 8;
      // The software renderer can spend more than 100 ms on a single frame.
      // Give the first threshold approach time to produce genuine intermediate
      // renders; the trace below still requires one strictly below zoom 10.
      const duration = step === 0 ? 2000 : 300;
      await map.locator('.location-map-canvas').evaluate((element, {zoom, duration}) => element.__mapBrowserInstance.easeTo({zoom, duration, essential: true}), {zoom: level, duration});
      await waitMapPaint(map, level);
      for (const id of [city.id, venkert.id, sestakert.id, tocoskert.id, central.id]) await waitLabel(map, id);
    }
    const trace = await endLabelTrace(map); assertStableLabelTrace(trace, 'Zooming through small fractional steps');
    assert.deepEqual((await placeState(map)).candidates, candidates, 'Zoom eligibility changes retain the prepared source and its canonical order');
    assert.ok(trace.some(frame => frame.zoom > 9.875 && frame.zoom < 10), 'The trace includes the real animated approach to the semantic threshold');
    assert.ok(trace.every((frame, index) => !index || frame.zoom >= trace[index - 1].zoom - 1e-8), 'The tested camera only zooms inward');
    await assertCenter(map, beforeCenter, 'Small zoom steps preserve the selected city center');
    assert.equal(await chip(page, city.id, true).count(), 1, 'Revealing close quarter names retains the selected town identity');
    const afterBox = await renderedLabelBox(map, city.id);
    assert.equal(afterBox.selected, true, 'The selected town remains rendered beside its newly revealed quarters');
    assertSameLabelBox(afterBox, beforeBox, 'Small zoom steps preserve the selected town glyph size and geographic offset');
    console.log(`Neighborhood map fractional labels ${viewport.name}: crowded peer names, every intermediate render, monotonic reveal and selected-town stability passed.`);
  });
}
async function geometrySizeZoomBands(browser, viewport) {
  const f = await fixture(browser, viewport, {sizeBands: true}), {page} = f;
  await inspect(f, viewport, 'geometry-size-bands', async () => {
    const map = await openLandingMap(page, viewport);
    const atZoom = async (zoom, id) => {
      await map.locator('.location-map-canvas').evaluate((element, camera) => element.__mapBrowserInstance.jumpTo(camera), {zoom, center: labelPoints.get(id)});
      await waitMapPaint(map, zoom);
      return placeState(map);
    };
    const absent = async (id, message) => assert.ok(!(await placeState(map)).rendered.includes(id), message);
    await chooseText(page, viewport, city.id, 'Debrecen', {landing: true});
    await atZoom(11.499, city.id); await waitLabel(map, city.id);
    const candidates = (await placeState(map)).candidates;
    assert.ok(candidates.some(feature => feature.id === cityGardens.id), 'The tiny estate is already present in the complete country-wide point source');
    assert.ok(candidates.every(feature => Number.isFinite(feature.diameterAtZoom0) && feature.diameterAtZoom0 > 0), 'Every source label retains its projected geometry diameter');
    assert.ok(candidates.every(feature => feature.minZoom === 21 && feature.maxZoom === 21 || feature.maxZoom - feature.minZoom >= 2), 'Every visible precomputed band spans at least two zoom units');
    const band = id => {const feature = candidates.find(feature => feature.id === id); return [feature.minZoom, feature.maxZoom];};
    assert.deepEqual(band(city.id), [6, 11.5]); assert.deepEqual(band(venkert.id), [12, 16]); assert.deepEqual(band(cityGardens.id), [15.5, 19.5]);
    assert.ok(candidates.find(feature => feature.id === cityGardens.id).diameterAtZoom0 < candidates.find(feature => feature.id === venkert.id).diameterAtZoom0 / 5, 'The estate fixture is geometrically much smaller than the large quarter');

    await atZoom(11.5, city.id); await absent(city.id, 'The centered town label disappears at its exclusive maximum zoom');
    assert.equal(await chip(page, city.id, true).count(), 1, 'Hiding a selected town label retains its canonical selection'); await assertOutline(map, city.id);
    await atZoom(10.5, city.id); await waitLabel(map, city.id);
    assert.equal((await renderedLabelBox(map, city.id)).selected, true, 'A selected town name reappears within its band without changing selection');

    await atZoom(11.999, venkert.id); await absent(venkert.id, 'The centered large quarter stays hidden below its minimum zoom');
    await atZoom(12, venkert.id); await waitLabel(map, venkert.id);
    const largeBox = await renderedLabelBox(map, venkert.id);
    await clickLabel(map, venkert.id, viewport); await chip(page, venkert.id, true).waitFor({state: 'attached'}); await assertOutline(map, venkert.id);
    assertSameLabelBox(await renderedLabelBox(map, venkert.id), largeBox, 'Selecting an eligible large quarter only changes its paint');
    for (const zoom of [12.5, 13.5, 14.5, 15.999]) {
      await atZoom(zoom, venkert.id); await waitLabel(map, venkert.id);
      assertSameLabelBox(await renderedLabelBox(map, venkert.id), largeBox, 'The large quarter keeps its glyph placement throughout its finite zoom band');
    }
    await atZoom(16, venkert.id); await absent(venkert.id, 'A selected large quarter disappears at its exclusive maximum zoom');
    assert.equal(await chip(page, venkert.id, true).count(), 1); await assertOutline(map, venkert.id);
    await atZoom(11.5, venkert.id); await absent(venkert.id, 'Selection cannot force a large quarter below its minimum zoom');
    assert.equal(await chip(page, venkert.id, true).count(), 1); await assertOutline(map, venkert.id);
    await atZoom(12, venkert.id); await waitLabel(map, venkert.id);
    assert.equal((await renderedLabelBox(map, venkert.id)).selected, true, 'The exact selected quarter reappears when its band becomes eligible again');

    await atZoom(11.5, cityGardens.id); await absent(cityGardens.id, 'Tiny City Gardens stays hidden in a Debrecen-wide view');
    await atZoom(15.499, cityGardens.id); await absent(cityGardens.id, 'The centered estate remains hidden immediately below its geometry-size threshold');
    await atZoom(15.5, cityGardens.id); await waitLabel(map, cityGardens.id);
    const estateBox = await renderedLabelBox(map, cityGardens.id);
    await clickLabel(map, cityGardens.id, viewport); await chip(page, cityGardens.id, true).waitFor({state: 'attached'}); await assertOutline(map, cityGardens.id);
    assertSameLabelBox(await renderedLabelBox(map, cityGardens.id), estateBox, 'Selecting the eligible estate only changes its paint');
    for (const zoom of [16, 17, 18, 19.499]) {
      await atZoom(zoom, cityGardens.id); await waitLabel(map, cityGardens.id);
      assertSameLabelBox(await renderedLabelBox(map, cityGardens.id), estateBox, 'The estate remains visible and geographically fixed across its four-zoom band');
    }
    await atZoom(19.5, cityGardens.id); await absent(cityGardens.id, 'The selected estate disappears at its exclusive maximum zoom');
    assert.equal(await chip(page, cityGardens.id, true).count(), 1); await assertOutline(map, cityGardens.id);
    await atZoom(20.5, cityGardens.id); await absent(cityGardens.id, 'A selected estate remains hidden beyond its scale band');
    assert.equal(await map.locator('.location-map-canvas').evaluate(element => element.__mapBrowserInstance.getMaxZoom()), 20.5, 'The real map can reach the complete zoom-20.5 detail limit');
    await atZoom(15.499, cityGardens.id); await absent(cityGardens.id, 'Selection cannot force the tiny estate into an ineligible wider view');
    assert.equal(await chip(page, cityGardens.id, true).count(), 1); await assertOutline(map, cityGardens.id);
    await atZoom(17, cityGardens.id); await waitLabel(map, cityGardens.id);
    assert.equal((await renderedLabelBox(map, cityGardens.id)).selected, true, 'The exact estate selection reappears inside its band');
    assert.deepEqual((await placeState(map)).candidates, candidates, 'Zooming and selecting keep every prepared point, diameter, band and canonical source order');
    console.log(`Neighborhood map scale bands ${viewport.name}: delayed tiny estate, fractional inclusive/exclusive boundaries, finite broad/close bands, retained selections/outlines and stable source passed.`);
  });
}
/** A label entering/leaving the bottom edge must not resize its own viewport.
 * The old public flex layout let the rendered-name footer change canvas height,
 * which alternately hid/revealed this same glyph and never reached idle. */
async function zoomViewportQuiescence(browser, viewport) {
  const f = await fixture(browser, viewport, {sizeBands: true}), {page} = f;
  await inspect(f, viewport, 'zoom-viewport-quiescence', async () => {
    const map = await openLandingMap(page, viewport), surface = map.locator('.location-map-canvas');
    assert.equal(await map.locator('.location-map-list,.location-map-options,.location-map-option').count(), 0, 'The map has no rendered-place list or footer whose content could change its viewport');
    await surface.evaluate((element, center) => {
      const instance = element.__mapBrowserInstance;
      instance.jumpTo({center, zoom: 12.5});
      // Arrange the sole eligible quarter glyph just inside the bottom edge at
      // its final zoom, while starting below its actual generated minimum.
      const edgeCenter = instance.unproject([element.clientWidth / 2, 20]);
      instance.jumpTo({center: edgeCenter, zoom: 11.75});
    }, labelPoints.get(venkert.id));
    await waitMapPaint(map, 11.75);
    await surface.evaluate(element => {
      const instance = element.__mapBrowserInstance, resize = instance.resize.bind(instance);
      const stats = {resizeCalls: 0, renders: 0, idle: 0, samples: []};
      instance.resize = (...args) => {stats.resizeCalls++; return resize(...args);};
      const render = () => {stats.renders++; stats.samples.push({at: performance.now(), height: element.getBoundingClientRect().height, backingHeight: instance.getCanvas().height, loaded: instance.loaded()});};
      instance.on('render', render); instance.on('idle', () => stats.idle++);
      element.__mapZoomQuiescence = stats;
      instance.easeTo({zoom: 12.5, duration: 280, essential: true});
    });
    await delay(1400);
    const first = await surface.evaluate(element => ({...element.__mapZoomQuiescence, samples: undefined}));
    await delay(420);
    const settled = await surface.evaluate(element => {
      const instance = element.__mapBrowserInstance, stats = element.__mapZoomQuiescence, gl = instance.getCanvas().getContext('webgl2');
      return {resizeCalls: stats.resizeCalls, renders: stats.renders, idle: stats.idle,
        heights: [...new Set(stats.samples.filter(row => row.at >= performance.now() - 650).map(row => row.height))],
        loaded: instance.loaded(), moving: instance.isMoving(), contextLost: gl?.isContextLost(),
        width: instance.getCanvas().width, height: instance.getCanvas().height};
    });
    assert.ok(settled.resizeCalls - first.resizeCalls <= 1, 'Zoom must stop triggering canvas resize after the camera settles: ' + JSON.stringify({first, settled}));
    assert.ok(settled.renders - first.renders <= 2, 'The map must not keep rendering a blank feedback loop after zoom: ' + JSON.stringify({first, settled}));
    assert.ok(settled.heights.length <= 1, 'Rendered label changes cannot alternate the settled canvas height: ' + JSON.stringify(settled));
    assert.equal(settled.moving, false); assert.equal(settled.loaded, true); assert.ok(settled.idle >= 1);
    assert.equal(settled.contextLost, false); assert.ok(settled.width > 0 && settled.height > 0);
    const transient = await map.evaluate(element => {
      const canvas = element.querySelector('.location-map-canvas'), status = element.querySelector('.location-map-status'), retry = element.querySelector('.location-map-retry');
      const previous = {text: status.textContent, hidden: retry.hidden}, height = () => canvas.getBoundingClientRect().height;
      const before = height();
      status.textContent = 'A háttértérkép egy része most nem érhető el. A helynevekre továbbra is kattinthatsz.';
      retry.hidden = false; const error = height(); retry.hidden = previous.hidden; status.textContent = previous.text;
      return {before, error, restored: height()};
    });
    assert.ok(Math.abs(transient.error - transient.before) <= 1 && Math.abs(transient.restored - transient.before) <= 1,
      'Status wrapping and retry visibility cannot resize the drawable map: ' + JSON.stringify(transient));
    await centerTarget(map, venkert.id); await waitLabel(map, venkert.id);
    const canvas = map.locator('canvas.maplibregl-canvas'), rectangle = await canvas.boundingBox();
    const x = rectangle.x + rectangle.width / 2, y = rectangle.y + rectangle.height / 2;
    if (viewport.touch) {
      const session = await page.context().newCDPSession(page);
      try {
        await session.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: x - 24, y}, {x: x + 24, y}]});
        for (let step = 1; step <= 8; step++) {
          const radius = 24 + step * 4;
          await session.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: x - radius, y}, {x: x + radius, y}]});
          await page.evaluate(() => new Promise(requestAnimationFrame));
        }
        await session.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
      } finally {await session.detach();}
    } else {
      await canvas.focus(); await page.mouse.move(x, y); await page.mouse.wheel(0, -180);
    }
    await waitMapPaint(map); await waitLabel(map, venkert.id);
    await clickLabel(map, venkert.id, viewport); await chip(page, venkert.id, true).waitFor({state: 'attached'}); await assertOutline(map, venkert.id);
    assert.deepEqual(await surface.evaluate(element => element.__mapBrowserErrors), [], 'Real wheel/pinch zoom and edge transitions must not lose the renderer');
    console.log(`Neighborhood map zoom quiescence ${viewport.name}: edge-label transition, bounded resize/render work, stable status/retry geometry and real wheel/pinch zoom passed.`);
  });
}

async function fixedSideAnchorLabels(browser, viewport) {
  const f = await fixture(browser, viewport, {sideAnchors: true}), {page} = f;
  await inspect(f, viewport, 'fixed-side-anchors', async () => {
    const map = await openLandingMap(page, viewport);
    await chooseText(page, viewport, city.id, 'Debrecen', {landing: true}); await zoomTo(map, viewport, 13); await centerTarget(map, venkert.id);
    const left = await renderedLabelBox(map, venkert.id), right = await renderedLabelBox(map, sestakert.id), candidates = (await placeState(map)).candidates;
    assert.equal(left.textAnchor, 'left'); assert.equal(right.textAnchor, 'right');
    assert.ok(left.offset[0] - left.width / 2 > 0, 'A left-anchored glyph lies to the right of its geographic point');
    assert.ok(right.offset[0] + right.width / 2 < 0, 'A right-anchored glyph lies to the left of its geographic point');
    assert.ok(Math.abs(left.offset[1]) < 2 && Math.abs(right.offset[1]) < 2, 'Side anchors keep both glyphs vertically centered on their common geographic point');
    for (const id of [venkert.id, sestakert.id]) {await clickLabel(map, id, viewport); await chip(page, id, true).waitFor({state: 'attached'});}
    await dragMap(page, map, viewport, 60);
    assertSameLabelBox(await renderedLabelBox(map, venkert.id), left, 'Selecting and physically panning preserves the fixed left anchor');
    assertSameLabelBox(await renderedLabelBox(map, sestakert.id), right, 'Selecting and physically panning preserves the fixed right anchor');
    assert.deepEqual((await placeState(map)).candidates, candidates, 'Fixed side anchors and canonical source order survive selection and pan');
    console.log('Neighborhood map fixed anchors desktop: opposite real glyph hits, horizontal offsets, paint-only selection and physical pan passed.');
  });
}
async function realCatalogueScaleBands(browser, viewport) {
  const catalogue = JSON.parse(await readFile(new URL('../dist/data/map/labels.json', import.meta.url), 'utf8'));
  const estate = catalogue.features.find(feature => feature.id === cityGardens.id), broad = catalogue.features.find(feature => feature.id === quarter('Debrecen', 'Józsa').id);
  const f = await fixture(browser, viewport, {realCatalogue: true}), {page} = f;
  await inspect(f, viewport, 'real-catalogue-scale-bands', async () => {
    const map = await openLandingMap(page, viewport);
    await chooseText(page, viewport, city.id, 'Debrecen', {landing: true}); await waitMapPaint(map); await waitLabel(map, city.id);
    const naturalZoom = await mapZoom(map), candidates = (await placeState(map)).candidates;
    assert.ok(naturalZoom < estate.properties.minZoom, 'The real whole-Debrecen geographic fit is below the tiny estate band');
    assert.ok(!(await placeState(map)).rendered.includes(cityGardens.id), 'Real City Gardens is absent from the natural whole-Debrecen view');
    assert.ok(candidates.some(feature => feature.id === cityGardens.id), 'The actual national source already contains the offscreen/ineligible estate');
    await mkdir(resolve('.local/browser-tests/screenshots'), {recursive: true});
    await page.locator('.landing-map-search-layout').screenshot({path: resolve('.local/browser-tests/screenshots', `neighborhood-map-real-catalogue-whole-debrecen-${viewport.name}.png`)});
    const camera = async feature => {
      const zoom = feature.properties.minZoom + 1;
      await map.locator('.location-map-canvas').evaluate((element, camera) => element.__mapBrowserInstance.jumpTo(camera), {center: feature.geometry.coordinates, zoom});
      await waitMapPaint(map, zoom); await waitLabel(map, feature.id);
    };
    assert.ok(broad.properties.diameterAtZoom0 > estate.properties.diameterAtZoom0 * 5, 'The real broad neighborhood has a much larger projected geometry');
    await camera(broad); assert.ok(!(await placeState(map)).rendered.includes(cityGardens.id), 'The real larger neighborhood appears while the tiny estate is still ineligible');
    await camera(estate); const before = await renderedLabelBox(map, cityGardens.id);
    await clickLabel(map, cityGardens.id, viewport); await chip(page, cityGardens.id, true).waitFor({state: 'attached'}); await assertOutline(map, cityGardens.id);
    assertSameLabelBox(await renderedLabelBox(map, cityGardens.id), before, 'Selecting the actual generated estate changes paint while preserving its fixed geographic glyph');
    assert.deepEqual((await placeState(map)).candidates, candidates, 'Actual national source coordinates, bands and fixed anchors survive camera and selection changes');
    await page.locator('.landing-map-search-layout').screenshot({path: resolve('.local/browser-tests/screenshots', `neighborhood-map-real-catalogue-city-gardens-${viewport.name}.png`)});
    console.log(`Neighborhood map real catalogue ${viewport.name}: natural Debrecen fit, broad-neighborhood/estate scale difference, actual eligible estate glyph tap and screenshots passed.`);
  });
}
async function budapestZoomLevels(browser, viewport) {
  const f = await fixture(browser, viewport), {page, server} = f;
  await inspect(f, viewport, 'budapest-levels', async () => {
    const map = await openLandingMap(page, viewport);
    await chooseText(page, viewport, 'city:Budapest', 'Budapest', {landing: true}); await zoomTo(map, viewport, 8); await waitLabel(map, buda.id); await waitLabel(map, pest.id);
    const state = await placeState(map); assert.ok(!state.rendered.includes(ward.id) && !state.rendered.includes(belvaros.id), 'Distant Budapest offers broad named halves before finer names');
    const coarseZoom = await mapZoom(map), coarseCenter = await mapCenter(map);
    await clickLabel(map, buda.id, viewport); await chip(page, buda.id, true).waitFor({state: 'attached'}); assert.equal(await chip(page, 'city:Budapest', true).count(), 0);
    // An unfinished request may correctly be aborted by the next selection.
    // Establish an acknowledged, validated cache entry before asserting reuse.
    await assertOutline(map, buda.id);
    const cachedCityReads = server.requests.filter(path => path.endsWith(cityRows[2].file)).length;
    assert.ok(cachedCityReads >= 1, 'The cache checkpoint must follow an actual completed geometry read');
    await clickLabel(map, pest.id, viewport); await chip(page, pest.id, true).waitFor({state: 'attached'});
    assert.equal(await mapZoom(map), coarseZoom); await assertCenter(map, coarseCenter, 'Selecting named city halves retains camera');
    await assertOutline(map, buda.id); await assertOutline(map, pest.id);
    await zoomTo(map, viewport, 10); await waitLabel(map, ward.id); await clickLabel(map, ward.id, viewport); await chip(page, ward.id, true).waitFor({state: 'attached'});
    assert.equal(await chip(page, pest.id, true).count(), 0, 'A district name narrows the selected containing Pest area'); assert.equal(await chip(page, buda.id, true).count(), 1);
    await assertOutline(map, ward.id); await assertOutline(map, pest.id, false);
    await zoomTo(map, viewport, 12); await waitLabel(map, belvaros.id); await clickLabel(map, belvaros.id, viewport); await chip(page, belvaros.id, true).waitFor({state: 'attached'});
    assert.equal(await chip(page, ward.id, true).count(), 0, 'A child removes the selected district alias of its containing polygon'); assert.equal(await chip(page, buda.id, true).count(), 1);
    await assertOutline(map, belvaros.id); await assertOutline(map, ward.id, false);
    assert.equal(await map.locator('.maplibregl-popup,.location-map-overlap').count(), 0);
    assert.equal(server.requests.filter(path => path.endsWith(cityRows[2].file)).length, cachedCityReads, 'After acknowledged geometry loading, new Budapest selections and zoom levels reuse the cached city chunk');
    await removeChip(page, viewport, buda.id, {landing: true}); await chooseText(page, viewport, buda.id, 'Buda (Budapest)', {landing: true}); await waitLabel(map, buda.id); await assertOutline(map, buda.id);
    await chooseText(page, viewport, ward.id, 'Budapest V. kerület', {landing: true}); await waitLabel(map, ward.id); await assertOutline(map, ward.id);
    await removeChip(page, viewport, belvaros.id, {landing: true}); await chooseText(page, viewport, belvaros.id, 'Belváros (Budapest)', {landing: true}); await waitLabel(map, belvaros.id); await assertOutline(map, belvaros.id);
    console.log(`Neighborhood map Budapest ${viewport.name}: named broad halves, finer district/quarter names, canonical aliases, selected-only outlines, parent narrowing and text focus passed.`);
  });
}
async function ownedWizard(browser, viewport) {
  const f = await fixture(browser, viewport, {authenticated: true}), {page, server} = f;
  await inspect(f, viewport, 'owned', async () => {
    await openEditor(page, viewport);  const map = await readyMap(page, '#search-location-map');
    await assertPickerLayout(page, viewport);
    await chooseText(page, viewport, solymar.id, 'Solymár'); await chooseText(page, viewport, city.id, 'Debrecen'); await zoomTo(map, viewport, 13); await centerTarget(map, tocoskert.id); await clickLabel(map, tocoskert.id, viewport); await chip(page, tocoskert.id).waitFor({state: 'attached'});
    assert.equal(await chip(page, city.id).count(), 0); assert.equal(await chip(page, solymar.id).count(), 1); assert.equal(await page.locator('#location-chips .location-chip').count(), 2);
    assert.notEqual(await page.evaluate(() => document.activeElement?.id), 'location-input', 'Map taps never summon the mobile keyboard'); await assertSourceLink(page); await assertOutline(map, tocoskert.id);
    await clickLabel(map, tocoskert.id, viewport); assert.equal(await chip(page, tocoskert.id).count(), 0); assert.equal(await chip(page, solymar.id).count(), 1); await assertOutline(map, tocoskert.id, false); await clickLabel(map, tocoskert.id, viewport);
    await page.evaluate(() => {globalThis.__mapEditorNode = document.getElementById('search-location-map');});
    await choosePropertyType(page, 'Lakás', locator => interact(viewport, locator));await (await editorField(page, '#f-maxPrice')).fill('90'); await (await editorField(page, '#f-minArea')).fill('40'); await fillRoomBound(page,'minRooms','1',locator=>interact(viewport,locator)); await editorStep(page, 0);
    assert.equal(await page.evaluate(() => globalThis.__mapEditorNode === document.getElementById('search-location-map')), true); await assertOutline(map, tocoskert.id);
    await editorSave(page, locator => interact(viewport, locator)); await page.getByRole('heading', {name: 'Elkészült a keresésed.', exact: true}).waitFor();
    assert.deepEqual(server.writes[0].locationIds, [solymar.id, tocoskert.id]); assert.equal(server.writes[0].maxPrice, 90000000); assert.equal(server.writes.length, 1); assert.deepEqual(server.active, {kind: 'search', id: searchId});
    await interact(viewport, page.locator('.search-created-actions [data-action="close"]')); await openEditor(page, viewport, 'property');
    assert.equal(await page.locator('#search-location-map,.location-map-canvas').count(), 0, 'Exact address forms do not mount the search-only map'); await interact(viewport, page.locator('#onboarding-page [data-action="editor-cancel"]').first());await page.locator('#entity-form').waitFor({state:'detached'});
    console.log(`Neighborhood map wizard ${viewport.name}: label toggles, retained other choices, canonical save, mounted backward steps, keyboard isolation and cleanup passed.`);
  });
}
async function anonymousDraft(browser, viewport) {
  const f = await fixture(browser, viewport), {page} = f;
  await inspect(f, viewport, 'draft', async () => {
    const landing = await openLandingMap(page, viewport);
    await chooseText(page, viewport, city.id, 'Debrecen', {landing: true}); await zoomTo(landing, viewport, 13); await centerTarget(landing, tocoskert.id); await clickLabel(landing, tocoskert.id, viewport); assert.equal(await chip(page, city.id, true).count(), 0);
    await interact(viewport, page.locator('#landing-search-form button[type="submit"]')); await page.locator('#onboarding-page #entity-form').waitFor(); await choosePropertyType(page, 'Lakás', locator => interact(viewport, locator)); await editorStep(page, 0, locator => interact(viewport, locator)); const map = await readyMap(page, '#search-location-map');
    await centerTarget(map, tocoskert.id); await assertSourceLink(page); await assertOutline(map, tocoskert.id);
    await clickLabel(map, tocoskert.id, viewport); assert.equal(await chip(page, tocoskert.id).count(), 0); await assertOutline(map, tocoskert.id, false);
    await page.waitForFunction(async id => {const draft = (await import('/onboarding.js')).loadDraft(); return draft && !draft.data.locationIds.includes(id);}, tocoskert.id);
    await clickLabel(map, tocoskert.id, viewport); await chooseText(page, viewport, sestakert.id, 'Sestakert'); await waitLabel(map, sestakert.id); await assertOutline(map, sestakert.id);
    await page.waitForFunction(async ids => {const draft = (await import('/onboarding.js')).loadDraft(); return ids.every(id => draft?.data?.locationIds?.includes(id));}, [tocoskert.id, sestakert.id]);
    await page.reload({waitUntil: 'domcontentloaded'}); await readyMap(page, '#search-location-map'); assert.equal(await page.locator('#location-chips .location-chip').count(), 2); assert.equal(await page.locator('#f-type').inputValue(), 'Lakás');
    await interact(viewport, page.locator('[data-action="landing"]').first()); await page.locator('#landing-open-map').waitFor(); assert.equal(await page.locator('.maplibregl-map').count(),0); await openLandingMap(page, viewport); assert.equal(await page.locator('#landing-location-chips .location-chip').count(), 0); assert.equal(await page.locator('#search-location-map').count(), 0);
    console.log(`Neighborhood map draft ${viewport.name}: named selections/removals persist through guest wizard, text focus, reload and picker cleanup passed.`);
  });
}
async function failuresAndStaleReads(browser, viewport) {
  const f = await fixture(browser, viewport), {page, server} = f;
  await inspect(f, viewport, 'network', async () => {
    const map = await openLandingMap(page, viewport); await chooseText(page, viewport, city.id, 'Debrecen', {landing: true}); await zoomTo(map, viewport, 13);
    // Keep every automatic geometry read failed until the real Retry click.
    // Capture runs before the application's click handler starts its request.
    await map.evaluate((element, city) => element.addEventListener('click', event => {
      if (event.target.closest('.location-map-retry')) globalThis.__mapBrowserGeometryRetryCity = city;
    }, {capture: true}), 'Debrecen');
    server.failCity = 'Debrecen'; await clickLabel(map, venkert.id, viewport); const retry = map.locator('.location-map-retry'); await retry.waitFor();
    assert.equal(await chip(page, venkert.id, true).count(), 1, 'Geometry failures retain the acknowledged selection'); await waitLabel(map, sestakert.id);
    await interact(viewport, retry); await assertOutline(map, venkert.id); assert.equal(await retry.isVisible(), false);
    await page.reload({waitUntil: 'domcontentloaded'}); const newMap = await readyMap(page, '#landing-location-map'); await chooseText(page, viewport, city.id, 'Debrecen', {landing: true}); await zoomTo(newMap, viewport, 13);
    server.holdCity = 'Debrecen'; server.hold = gate(); const before = server.requests.length; await clickLabel(newMap, venkert.id, viewport);
    for (let index = 0; index < 80 && !server.requests.slice(before).some(path => path.endsWith(cityRows[0].file)); index++) await delay(25);
    assert.ok(server.requests.slice(before).some(path => path.endsWith(cityRows[0].file)), 'The delayed selected-outline request actually began');
    await chooseText(page, viewport, otherCity.id, 'Szeged', {landing: true}); await waitLabel(newMap, szeged.id); await assertOutline(newMap, otherCity.id);
    server.hold.release(); server.hold = null; await delay(350); await assertOutline(newMap, venkert.id, false);
    assert.ok(!((await placeState(newMap)).rendered.includes(venkert.id)), 'Late old-city data cannot repaint the new camera');
    await page.locator('#landing-location-input').fill('Debrecen'); await page.locator('#landing-location-options [data-location-id]').first().waitFor(); await interact(viewport, newMap.locator('.location-map-heading'));
    assert.equal(await page.locator('#landing-location-options').isHidden(), true); assert.equal(await page.locator('#landing-location-input').inputValue(), 'Debrecen');
    await f.context.route('https://tiles.openfreemap.org/test-map-tiles/**', route => route.fulfill({status: 503, contentType: 'text/plain', body: 'Isolated background tile outage'})); await zoom(newMap, viewport, 'in');
    await page.waitForFunction(() => document.querySelector('#landing-location-map .location-map-status')?.textContent.includes('háttértérkép'));
    assert.equal(await newMap.locator('.location-map-list,.location-map-options').count(), 0, 'A background outage does not introduce a rendered-place list');
    const input = page.locator('#landing-location-input'); await input.fill('Belváros Szeged');
    await page.locator(`#landing-location-options [data-location-id="${szeged.id}"]`).waitFor();
    await input.press('ArrowDown'); await input.press('Enter'); await chip(page, szeged.id, true).waitFor({state: 'attached'});
    await chip(page, szeged.id, true).press('Enter');
    assert.equal(await chip(page, szeged.id, true).count(), 0, 'Keyboard autocomplete and chip removal remain usable during a background outage');
    console.log('Neighborhood map network desktop: failed outline retry, retained labels/text, stale response fences, outside dismissal, keyboard toggles and background outage passed.');
  });
}
async function narrowingAtLimit(browser, viewport) {
  const f = await fixture(browser, viewport, {authenticated: true}), {page, server} = f;
  await inspect(f, viewport, 'limit', async () => {
    const mappedTowns=new Set(towns.map(town=>town.id));
    const others = [...extraLocations.map(item => item.id),...locations.filter(item=>item.kind==='city'&&!mappedTowns.has(item.id)).slice(0,MAX_SEARCH_LOCATIONS-1-extraLocations.length).map(item=>item.id)]; server.searches[0].locationIds = [city.id, ...others]; server.searches[0].locations = server.searches[0].locationIds.map(getLocation);
    await page.goto(`${origin}/#searches`, {waitUntil: 'domcontentloaded'}); await interact(viewport, page.locator(`[data-action="edit"][data-kind="search"][data-id="${searchId}"]`)); const map = await readyMap(page, '#search-location-map'); await zoomTo(map, viewport, 13); await centerTarget(map, tocoskert.id);
    assert.equal(await page.locator('#location-chips .location-chip').count(), MAX_SEARCH_LOCATIONS); await clickLabel(map, tocoskert.id, viewport);
    assert.equal(await page.locator('#location-chips .location-chip').count(), MAX_SEARCH_LOCATIONS); assert.equal(await chip(page, city.id).count(), 0); assert.equal(await chip(page, tocoskert.id).count(), 1); assert.equal(await page.locator('#location-error').innerText(), '');
    await removeChip(page, viewport, others[0]); await chooseText(page, viewport, city.id, 'Debrecen'); await zoomTo(map, viewport, 13); await centerTarget(map, tocoskert.id); assert.equal(await page.locator('#location-chips .location-chip').count(), MAX_SEARCH_LOCATIONS);
    await clickLabel(map, tocoskert.id, viewport); assert.equal(await page.locator('#location-chips .location-chip').count(), MAX_SEARCH_LOCATIONS-1); assert.equal(await chip(page, tocoskert.id).count(), 0); assert.equal(await chip(page, city.id).count(), 1);
    await clickLabel(map, tocoskert.id, viewport); assert.equal(await page.locator('#location-chips .location-chip').count(), MAX_SEARCH_LOCATIONS-1); assert.equal(await chip(page, city.id).count(), 0); assert.equal(await chip(page, tocoskert.id).count(), 1); assert.equal(await chip(page, others[1]).count(), 1);
    console.log('Neighborhood map limit desktop: named replacement at200, exact removal, retained offscreen choices and re-add narrowing passed.');
  });
}

async function realLibertyStyle(browser, viewport) {
  const f = await fixture(browser, viewport, {realStyle: true}), {page} = f;
  await inspect(f, viewport, 'real-liberty-style', async () => {
    const map = await openLandingMap(page, viewport);
    await chooseText(page, viewport, city.id, 'Debrecen', {landing: true}); await zoomTo(map, viewport, 13); await waitLabel(map, venkert.id);
    const state = await map.locator('.location-map-canvas').evaluate(element => {
      const map = element.__mapBrowserInstance, style = map.getStyle();
      return {errors: element.__mapBrowserErrors, places: style.layers.filter(layer => layer['source-layer'] === 'place'), decoded: map.querySourceFeatures('openmaptiles', {sourceLayer: 'place'}).map(feature => feature.properties.name), rendered: map.queryRenderedFeatures().map(feature => feature.properties.name)};
    });
    assert.deepEqual(state.errors, [], 'The frozen Liberty vector style and converted filters must compile without map errors');
    const expectedLayers = f.frozenStyle.layers.filter(layer => layer['source-layer'] === 'place');
    assert.ok(expectedLayers.length > 3, 'This smoke uses the actual multi-layer Liberty place style');
    assert.deepEqual(state.places.map(layer => layer.id), expectedLayers.map(layer => layer.id), 'Real basemap place layers are preserved');
    assert.ok(state.places.every(layer => JSON.stringify(layer.filter).includes('within')), 'Each place layer retains its filter plus the HU duplicate-label exclusion');
    assert.ok(state.decoded.includes('Browser-only basemap quarter'), 'The test must decode a real MVT place feature before checking suppression');
    // Remove canonical symbols briefly so their collision boxes cannot make a
    // broken HU filter look successful. Then use the real original Liberty
    // filter as a positive control before restoring the production filter.
    await map.locator('.location-map-canvas').evaluate((element, layers) => {
      for (const id of layers) element.__mapBrowserInstance.setLayoutProperty(id, 'visibility', 'none');
    }, labelLayers);
    await waitMapPaint(map);
    const maskedNames = await map.locator('.location-map-canvas').evaluate(element => element.__mapBrowserInstance.queryRenderedFeatures().map(feature => feature.properties.name));
    assert.ok(!maskedNames.includes('Browser-only basemap quarter'), 'The HU filter excludes the point independently of canonical-label collisions');
    const originalFilter = expectedLayers.find(layer => layer.id === 'label_other').filter;
    await map.locator('.location-map-canvas').evaluate((element, filter) => element.__mapBrowserInstance.setFilter('label_other', filter), originalFilter);
    await waitMapPaint(map);
    const unmaskedNames = await map.locator('.location-map-canvas').evaluate(element => element.__mapBrowserInstance.queryRenderedFeatures().map(feature => feature.properties.name));
    assert.ok(unmaskedNames.includes('Browser-only basemap quarter'), 'The original Liberty filter can actually render the vector point as a positive control');
    await map.locator('.location-map-canvas').evaluate((element, {filter, layers}) => {
      const map = element.__mapBrowserInstance; map.setFilter('label_other', filter);
      for (const id of layers) map.setLayoutProperty(id, 'visibility', 'visible');
    }, {filter: state.places.find(layer => layer.id === 'label_other').filter, layers: labelLayers});
    await waitMapPaint(map); await waitLabel(map, venkert.id);
    await clickLabel(map, venkert.id, viewport); await chip(page, venkert.id, true).waitFor({state: 'attached'}); await assertOutline(map, venkert.id);
    assert.deepEqual(await map.locator('.location-map-canvas').evaluate(element => element.__mapBrowserErrors), []);
    await map.locator('.location-map-canvas').evaluate((element, layers) => {
      const instance = element.__mapBrowserInstance;
      for (const id of layers) instance.setLayoutProperty(id, 'visibility', 'none');
      instance.jumpTo({center: [19.1, 48.1], zoom: 7});
    }, labelLayers);
    await waitMapPaint(map, 7);
    const countries = await map.locator('.location-map-canvas').evaluate(element => {
      const instance = element.__mapBrowserInstance;
      return {decoded: instance.querySourceFeatures('openmaptiles', {sourceLayer: 'place'}).map(feature => feature.properties.name_en),
        rendered: instance.queryRenderedFeatures(undefined, {layers: ['label_country_1', 'label_country_2', 'label_country_3']}).map(feature => feature.properties.name_en),
        filter: instance.getFilter('label_country_2')};
    });
    assert.ok(countries.decoded.includes('Hungary') && countries.decoded.includes('Slovakia'), 'The real MVT fixture must decode both the Hungarian and foreign country names');
    assert.ok(!countries.rendered.includes('Hungary'), 'The Hungary basemap label is suppressed');
    assert.ok(countries.rendered.includes('Slovakia'), 'Other countries remain visible outside the Hungarian coverage');
    const countryOriginal = expectedLayers.find(layer => layer.id === 'label_country_2').filter;
    await map.locator('.location-map-canvas').evaluate((element, filter) => element.__mapBrowserInstance.setFilter('label_country_2', filter), countryOriginal);
    await waitMapPaint(map, 7);
    const originalCountries = await map.locator('.location-map-canvas').evaluate(element => element.__mapBrowserInstance.queryRenderedFeatures(undefined, {layers: ['label_country_2']}).map(feature => feature.properties.name_en));
    assert.ok(originalCountries.includes('Hungary') && originalCountries.includes('Slovakia'), 'The original Liberty country filter must actually draw both decoded countries as a positive control');
    await map.locator('.location-map-canvas').evaluate((element, filter) => element.__mapBrowserInstance.setFilter('label_country_2', filter), countries.filter);
    await waitMapPaint(map, 7);
    assert.ok(!(await map.locator('.location-map-canvas').evaluate(element => element.__mapBrowserInstance.queryRenderedFeatures(undefined, {layers: ['label_country_2']}).map(feature => feature.properties.name_en))).includes('Hungary'));
    console.log('Neighborhood map real Liberty desktop: actual vector-layer filters, MVT decoding, HU place/country suppression, foreign country preservation and canonical label click passed.');
  });
}
async function allSelectedTownOutlines(browser, viewport) {
  const f = await fixture(browser, viewport, {authenticated: true}), {page, server} = f;
  await inspect(f, viewport, 'all-selected-towns', async () => {
    const ids = bulkTownBounds.map(row => row.location.id);
    server.searches[0].locationIds = ids; server.searches[0].locations = ids.map(getLocation); server.townDelay = 150;
    await page.goto(`${origin}/#searches`, {waitUntil: 'domcontentloaded'});
    await interact(viewport, page.locator(`[data-action="edit"][data-kind="search"][data-id="${searchId}"]`)); const map = await readyMap(page, '#search-location-map');
    for (const id of ids) await assertOutline(map, id);
    assert.deepEqual(await outlineIds(map), [...ids].sort(), 'All nine in-view selected town outlines render, beyond the eight-entry cache budget');
    assert.equal(new Set(server.requests.filter(path => /\/town-/.test(path))).size, 9, 'All nine separate selected geometry files were actually requested');
    assert.ok(server.maxTownRequests > 1, 'The isolated slow responses exercise concurrent requests');
    assert.ok(server.maxTownRequests <= 4, 'Selected geometry loading keeps at most four live requests');
    assert.equal(await page.locator('#location-chips .location-chip').count(), 9);
    console.log('Neighborhood map selected towns desktop: all nine selected boundaries, four-request concurrency and canonical selections passed.');
  });
}
async function coincidentCityAndQuarter(browser, viewport) {
  const f = await fixture(browser, viewport, {coincidentLabels: true}), {page} = f;
  await inspect(f, viewport, 'coincident-city-quarter', async () => {
    const map = await openLandingMap(page, viewport);
    await chooseText(page, viewport, city.id, 'Debrecen', {landing: true}); await removeChip(page, viewport, city.id, {landing: true}); await zoomTo(map, viewport, 8);
    await waitLabel(map, city.id); assert.ok(!((await placeState(map)).rendered.includes(central.id)), 'The distant city name appears before the coincident quarter');
    await clickLabel(map, city.id, viewport); await chip(page, city.id, true).waitFor({state: 'attached'}); await zoomTo(map, viewport, 13);
    await waitLabel(map, central.id); await waitLabel(map, city.id);
    // Fixed opposite-side anchors keep a city and exact same-point quarter
    // independently visible/clickable, without selection-dependent placement.
    await clickLabel(map, central.id, viewport); await chip(page, central.id, true).waitFor({state: 'attached'});
    assert.equal(await chip(page, city.id, true).count(), 0, 'The actual quarter glyph narrows the selected whole city even with identical point coordinates');
    await assertOutline(map, central.id); await assertOutline(map, city.id, false);
    await clickLabel(map, central.id, viewport); assert.equal(await chip(page, central.id, true).count(), 0); await assertOutline(map, central.id, false);
    console.log('Neighborhood map coincident names desktop: production priorities, far city, close exact-coordinate quarter, separate glyph hits and narrowing passed.');
  });
}

async function responsiveSelections(browser, viewport) {
  for (const landing of [true, false]) {
    const f = await fixture(browser, viewport, {authenticated: !landing}), {page, server} = f;
    await inspect(f, viewport, landing ? 'responsive-landing' : 'responsive-wizard', async () => {
      const ids = [city.id, solymar.id, otherCity.id, 'city:Budapest', bulkTownBounds[0].location.id, bulkTownBounds[1].location.id];
      if (landing) await openLandingMap(page, viewport);
      else {
        server.searches[0].locationIds = [city.id]; server.searches[0].locations = [city];
        await page.goto(`${origin}/#searches`, {waitUntil: 'domcontentloaded'});
        await interact(viewport, page.locator(`[data-action="edit"][data-kind="search"][data-id="${searchId}"]`));
      }
      const map = await readyMap(page, landing ? '#landing-location-map' : '#search-location-map');
      if (landing) await chooseText(page, viewport, city.id, 'Debrecen', {landing});
      const chips = page.locator(inputChips(landing)),query=page.locator(landing?'#landing-location-input':'#location-input');
      const initial = await assertPickerLayout(page, viewport, {landing});
      assert.equal(await chips.locator('[data-location-selection-toggle],.location-selection-more').count(),0,'Selections never require opening a disclosure');
      assert.equal(await chip(page, city.id, landing).isVisible(), true);
      for (const id of ids.slice(1)) await chooseText(page, viewport, id, getLocation(id).city, {landing});
      await waitMapPaint(map);
      const filled = await assertPickerLayout(page, viewport, {landing});
      assert.equal(await chips.locator('[data-remove-location]').count(), ids.length, 'All canonical selections remain directly removable');
      assert.ok(Math.abs(initial.field.width-filled.field.width)<=1,'Adding places preserves the field width');
      assert.ok(filled.field.height>initial.field.height,'Overflowing choices add rows downward inside the field');
      const sideBySide=landing?viewport.width>=768:viewport.width>=941;
      if(sideBySide)assert.ok(Math.abs(initial.mapTop-filled.mapTop)<=1,'A growing sidebar does not move its neighboring map');
      else assert.ok(filled.mapTop>initial.mapTop,'A stacked map follows the field as its rows grow');
      assert.ok(await chips.locator('.location-chip').evaluateAll(nodes=>nodes.every(node=>getComputedStyle(node).visibility==='visible')),'All choices remain visible without a popup');
      await query.fill('Megmaradó keresés');await query.evaluate(input=>input.setSelectionRange(3,3));
      await interact(viewport, chip(page, solymar.id, landing));
      assert.equal(await chip(page, solymar.id, landing).count(),0);
      assert.equal(await query.inputValue(),'Megmaradó keresés','Removing a place preserves typed query text');
      assert.equal(await query.evaluate(element=>element===document.activeElement),true,'Removal returns focus to the editable query');assert.equal(await query.evaluate(element=>element.selectionStart),3,'Removing a selection preserves the typed query caret');
      await query.press('Escape');
      assert.equal(await chips.locator('[data-remove-location]').count(),ids.length-1,'Escape leaves every selection available');
      await tapUncoveredMapBackground(page,map,viewport);
      assert.equal(await chips.locator('[data-remove-location]').count(),ids.length-1,'An outside map interaction does not hide selections');
      const alternate = viewport.width === 800 ? {width: 1280, height: 900} : {width: 800, height: 1100};
      await page.setViewportSize(alternate); await assertPickerLayout(page, alternate, {landing});
      assert.equal(await chips.locator('[data-remove-location]').count(), ids.length - 1, 'Responsive layout changes preserve every remaining choice');
      await page.setViewportSize({width: viewport.width, height: viewport.height}); await assertPickerLayout(page, viewport, {landing});
      for (const id of ids.filter(id => id !== city.id && id !== solymar.id)) await interact(viewport, chip(page, id, landing));
      assert.equal(await chips.locator('[data-remove-location]').count(),1);
      assert.equal(await chip(page,city.id,landing).isVisible(),true);
      const reduced=await assertPickerLayout(page,viewport,{landing});
      assert.ok(reduced.field.height<filled.field.height,'Removing choices gives their rows back to the page');
      assert.equal(await query.inputValue(),'Megmaradó keresés');
      assert.equal(await chips.locator('[data-location-selection-toggle],.location-selection-more').count(),0);
      console.log(`Neighborhood map responsive ${landing ? 'landing' : 'wizard'} ${viewport.name}: fixed field width, downward wrapping, direct removal, editable query, resize and context-specific map layout passed.`);
    });
  }
}

async function agglomerationSelection(browser, viewport) {
  const f=await fixture(browser,viewport,{authenticated:true}),{page,server}=f;
  await inspect(f,viewport,'agglomeration',async()=>{
    const group='area:Debrecen',member='city:Hajdúsámson',unrelated='city:Solymár';
    server.searches[0].locationIds=[group,unrelated];server.searches[0].locations=[group,unrelated].map(getLocation);
    await page.goto(`${origin}/#searches`,{waitUntil:'domcontentloaded'});
    await interact(viewport,page.locator(`[data-action="edit"][data-kind="search"][data-id="${searchId}"]`));
    const map=await readyMap(page,'#search-location-map');
    assert.equal(await page.locator('#location-chips .location-chip').count(),2,'Unedited groups remain compact in the picker');
    await zoomTo(map,viewport,17);await centerTarget(map,member);await assertOutline(map,member);
    const selected=await map.locator('.location-map-canvas').evaluate((element,id)=>element.__mapBrowserInstance.getFeatureState({source:'otthonra-places',id}).selected,member);
    assert.equal(selected,true,'A member label is selected through its compact agglomeration');
    await clickLabel(map,member,viewport);
    const expected=expandLocationSelections([group,unrelated]).filter(id=>id!==member).sort();
    assert.deepEqual((await page.locator('#location-chips [data-remove-location]').evaluateAll(nodes=>nodes.map(node=>node.dataset.removeLocation))).sort(),expected);
    await assertOutline(map,member,false);await clickLabel(map,member,viewport);await assertOutline(map,member);
    assert.equal(await chip(page,group).count(),0,'Adding a removed town back retains concrete editable choices');
    assert.equal(await chip(page,unrelated).count(),1,'Map group edits preserve unrelated choices');
    console.log(`Neighborhood map agglomeration ${viewport.name}: selected member label/outline, materialized removal and restoration passed.`);
  });
}

async function readOnlyListingMap(browser,viewport){
  const f=await fixture(browser,viewport),{page}=f;
  await inspect(f,viewport,'readonly-listing',async()=>{
    await page.goto(`${origin}/#landing`,{waitUntil:'domcontentloaded'});await page.locator('#landing-results[aria-busy="false"]').waitFor();
    await page.evaluate(async()=>{
      document.getElementById('app').innerHTML='<main class="listing-location-page"><div id="readonly-listing-map" style="height:600px"></div></main>';
      const [{createLocationMap},{getLocation}]=await Promise.all([import('/location-map.js'),import('/locations.js')]);
      window.__readonlyListingMap=createLocationMap(document.getElementById('readonly-listing-map'),{selectedIds:['area:Debrecen','city:Solymár'],getLocation,readOnly:true});
    });
    const map=await readyMap(page,'#readonly-listing-map');
    for(const id of [city.id,'city:Hajdúsámson',solymar.id])await assertOutline(map,id);
    const framed=await map.locator('.location-map-canvas').evaluate((element,{boxes})=>{
      const map=element.__mapBrowserInstance,bounds=map.getBounds();
      return {allVisible:boxes.every(box=>bounds.contains([box[0],box[1]])&&bounds.contains([box[2],box[3]])),text:map.getLayoutProperty('otthonra-place-labels','text-field')};
    },{boxes:[debrecenBounds,solymarBounds]});
    assert.equal(framed.allVisible,true,'A read-only map initially frames every chosen region, including an unrelated town');
    assert.deepEqual(framed.text,['get','name'],'Read-only labels do not offer an add affordance');
    assert.equal(await map.locator('.location-map-list,.location-map-options').count(),0,'Read-only maps have no location-choice list');
    const transientHeights=await map.evaluate(element=>{
      const canvas=element.querySelector('.location-map-canvas'),status=element.querySelector('.location-map-status'),retry=element.querySelector('.location-map-retry'),previous=status.textContent;
      const height=()=>canvas.getBoundingClientRect().height,empty=height();
      status.textContent='A kiválasztott helyszínek körvonalának betöltése folyamatban van. '.repeat(5);
      const loading=height(),message=status.getBoundingClientRect().height;retry.hidden=false;const error=height();
      retry.hidden=true;status.textContent=previous;return{empty,loading,error,restored:height(),message};
    });
    assert.ok(transientHeights.message>18,'The real loading overlay has measurable multiline content');
    for(const state of ['loading','error','restored'])assert.ok(Math.abs(transientHeights[state]-transientHeights.empty)<=1,`${state} status must not change canvas height or start a resize/fetch cycle`);
    const settledHeight=(await map.locator('.location-map-canvas').boundingBox()).height;
    await centerTarget(map,city.id);await zoomTo(map,viewport,17);await clickLabel(map,city.id,viewport);await assertOutline(map,city.id);
    assert.ok(Math.abs((await map.locator('.location-map-canvas').boundingBox()).height-settledHeight)<=1,'Loading and clearing read-only map status preserves canvas height, avoiding resize/fetch loops');
    assert.doesNotMatch(await map.innerText(),/hozzáadva|eltávolítva|sikerült hozzáadni/,'Viewing a public listing never edits the viewer\'s search selection');
    await page.evaluate(()=>window.__readonlyListingMap.destroy());
    console.log('Neighborhood map readonly desktop: all selected regions framed, group member boundaries and non-mutating labels passed.');
  });
}

async function propertyPointPicker(browser,viewport){
  const f=await fixture(browser,viewport),{page,server}=f;
  await inspect(f,viewport,'property-point',async()=>{
    await page.goto(`${origin}/#landing`,{waitUntil:'domcontentloaded'});await page.locator('#landing-results[aria-busy="false"]').waitFor();
    await page.evaluate(async()=>{
      document.getElementById('app').innerHTML='<main style="padding:16px"><div id="private-property-point"></div></main>';
      const [{mountPropertyPointPicker},{getLocation}]=await Promise.all([import('/location-map.js'),import('/locations.js')]);
      window.__propertyPinChanges=[];window.__propertyPinFactory=mountPropertyPointPicker;
      window.__propertyPinPicker=mountPropertyPointPicker(document.getElementById('private-property-point'),{location:getLocation('city:Debrecen'),onChange:point=>window.__propertyPinChanges.push(point)});
    });
    const picker=page.locator('#private-property-point');await picker.locator('.property-point-center').waitFor({state:'visible'});
    await page.waitForFunction(()=>!document.querySelector('.property-point-center')?.disabled);await waitMapPaint(picker);
    assert.equal(await picker.locator('input').count(),0,'A property pin map has no search input');
    assert.equal(await picker.locator('.property-point-marker').count(),0,'Opening the map never invents a chosen coordinate');
    assert.equal(await page.evaluate(()=>window.__propertyPinPicker.getPoint()),null);
    const town=await mapCenter(picker);assert.ok(town[0]>21.59&&town[0]<21.65&&town[1]>47.50&&town[1]<47.56,'The selected municipality frames the initial view');
    await interact(viewport,picker.locator('.property-point-center'));assert.equal(await picker.locator('.property-point-marker').count(),1);
    const first=await page.evaluate(()=>window.__propertyPinPicker.getPoint());assert.ok(first.latitude&&first.longitude);
    const canvas=picker.locator('.maplibregl-canvas'),box=await canvas.boundingBox(),x=box.width*.64,y=box.height*.42;
    await picker.locator('.location-map-canvas').evaluate(element=>element.__mapBrowserInstance.once('click',event=>{window.__propertyPinClick={latitude:event.lngLat.lat,longitude:event.lngLat.lng,point:{x:event.point.x,y:event.point.y}};}));
    if(viewport.touch)await page.touchscreen.tap(box.x+x,box.y+y);else await page.mouse.click(box.x+x,box.y+y);
    await page.waitForFunction(()=>window.__propertyPinChanges.length===2);
    const clicked=await page.evaluate(()=>window.__propertyPinPicker.getPoint()),expected=await page.evaluate(()=>window.__propertyPinClick);assert.ok(Math.abs(expected.point.x-x)<=1&&Math.abs(expected.point.y-y)<=1,'MapLibre receives the actual pointer position, allowing native subpixel rounding');assert.ok(Math.abs(clicked.latitude-expected.latitude)<1e-7&&Math.abs(clicked.longitude-expected.longitude)<1e-7,'Click/touch places the pin at the actual geographic point');assert.equal(await picker.locator('.property-point-marker').count(),1);
    if(!viewport.touch){
      const pin=await picker.locator('.property-point-marker').boundingBox();await page.mouse.move(pin.x+pin.width/2,pin.y+pin.height/2);await page.mouse.down();await page.mouse.move(pin.x+pin.width/2+45,pin.y+pin.height/2+25,{steps:6});await page.mouse.up();
      await page.waitForFunction(()=>window.__propertyPinChanges.length===3);const dragged=await page.evaluate(()=>window.__propertyPinPicker.getPoint());assert.notDeepEqual(dragged,clicked,'Dragging the existing marker updates its coordinate');assert.equal(await picker.locator('.property-point-marker').count(),1);
    }
    const retained=await page.evaluate(()=>{const value=window.__propertyPinPicker.getPoint();window.__propertyPinPicker.dispose();window.__propertyPinPicker=window.__propertyPinFactory(document.getElementById('private-property-point'),{location:'city:Debrecen',point:value,onChange:point=>window.__propertyPinChanges.push(point)});value.latitude=0;return window.__propertyPinPicker.getPoint();});
    await page.waitForFunction(()=>!document.querySelector('.property-point-center')?.disabled);await waitMapPaint(picker);
    assert.equal(await picker.locator('.property-point-marker').count(),1);assert.deepEqual(await page.evaluate(()=>window.__propertyPinPicker.getPoint()),retained,'A previously chosen point is restored without borrowing the caller object');
    assert.equal(await page.evaluate(()=>{const copy=window.__propertyPinPicker.getPoint();copy.longitude=0;return window.__propertyPinPicker.getPoint().longitude;}),retained.longitude,'getPoint returns a defensive snapshot');
    assert.equal(server.requests.filter(path=>/hierarchy|labels|city-|town-/.test(path)).length,0,'Placing a pin never downloads national labels or boundary geometry');
    const before=await page.evaluate(()=>window.__propertyPinChanges.length);
    await page.evaluate(()=>{window.__propertyPinPicker.setPoint(null);window.__propertyPinPicker.dispose();window.__propertyPinPicker.setPoint({latitude:47.5,longitude:19},{notify:true});});
    assert.equal(await picker.locator('.maplibregl-map,.property-point-marker').count(),0);assert.equal(await page.evaluate(()=>window.__propertyPinChanges.length),before,'A disposed map cannot mutate a draft');
    await page.evaluate(()=>{const value=window.__propertyPinFactory(document.getElementById('private-property-point'),{location:'city:Debrecen',onChange:point=>window.__propertyPinChanges.push(point)});value.dispose();});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.equal(await picker.locator('.maplibregl-map,.property-point-marker').count(),0,'A cancelled lazy boot cannot recreate the map');
    console.log(`Property point picker ${viewport.name}: municipal framing, no search/implicit pin, actual click/touch, single-marker drag, restored snapshots and disposed lazy lifecycle passed.`);
  });
}

const browser = await chromium.launch({headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? {executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE} : {}), args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader']}); let failed = 0;
try {
  for (const viewport of viewports) for (const test of [landingSelection, disjointZoomLevels, stablePanLabels, stableFractionalZoomLabels, geometrySizeZoomBands, zoomViewportQuiescence, budapestZoomLevels, ownedWizard, anonymousDraft, responsiveSelections, agglomerationSelection, propertyPointPicker]) try {await test(browser, viewport);} catch (error) {failed++; console.error(`${test.name} ${viewport.name}: ${error.stack || error}`);}
  for (const test of [failuresAndStaleReads, narrowingAtLimit, realLibertyStyle, allSelectedTownOutlines, coincidentCityAndQuarter, fixedSideAnchorLabels, readOnlyListingMap]) try {await test(browser, viewports[0]);} catch (error) {failed++; console.error(`${test.name} desktop: ${error.stack || error}`);}
  for (const viewport of viewports.filter(viewport => viewport.name !== 'tablet')) try {await realCatalogueScaleBands(browser, viewport);} catch (error) {failed++; console.error(`realCatalogueScaleBands ${viewport.name}: ${error.stack || error}`);}
} finally {await browser.close();}
if (failed) process.exitCode = 1;
