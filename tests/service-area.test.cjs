const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../dist/service-area.js'), 'utf8');

// Runs service-area.js against a stub Leaflet and returns the options it
// passed to L.map(). `coarse` is what matchMedia('(pointer: coarse)') reports.
async function mapOptions({coarse, matchMedia = true}) {
  let options;
  const layer = () => ({addTo() { return this; }, bindTooltip() {}, on() {}, getBounds() { return {}; }});
  const L = {
    map(element, opts) {
      options = opts;
      return {attributionControl: {setPrefix() {}}, fitBounds() {}, invalidateSize() {}};
    },
    tileLayer: layer, geoJSON: layer, circleMarker: layer
  };
  const elements = {
    '#coverage-map': {dataset: {}},
    '#map-fallback': {hidden: false},
    '.map-reset': {hidden: true, addEventListener() {}}
  };
  const geo = {features: [{geometry: {type: 'Polygon'}}]};
  const window = {L};
  if (matchMedia) window.matchMedia = query => ({matches: query === '(pointer: coarse)' && coarse});
  const context = {
    window, L,
    document: {querySelector: selector => elements[selector] ?? null},
    fetch: async url => ({ok: true, json: async () => (url.endsWith('.geojson') ? geo : [])}),
    ResizeObserver: class { observe() {} },
    console
  };
  vm.runInNewContext(source, context);
  for (let i = 0; i < 20 && !options; i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(options, 'L.map() was not called');
  assert.equal(elements['#coverage-map'].dataset.error, undefined);
  return options;
}

test('a swipe on a touch screen scrolls the page instead of panning the map', async () => {
  const options = await mapOptions({coarse: true});
  assert.equal(options.dragging, false);
  assert.equal(options.scrollWheelZoom, false);
  assert.equal(options.zoomControl, true);
});

test('mouse users can still drag the map', async () => {
  const options = await mapOptions({coarse: false});
  assert.equal(options.dragging, true);
  assert.equal(options.scrollWheelZoom, false);
});

test('browsers without matchMedia keep map dragging', async () => {
  const options = await mapOptions({coarse: false, matchMedia: false});
  assert.equal(options.dragging, true);
});
