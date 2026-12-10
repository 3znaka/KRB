/** Какие кольца получает triangulatePolygon для #726 после новой классификации. */
const m = await import('file:///C:/GitHub/KRB/js/vectorTileWorkerCode.js');
const src = m.createWorkerCode('data:x', 'data:y');
const names = ['function pointInRingXZ', 'function dedupRing', 'function ringArea', 'function orientRing', 'function isEdgeOnTileBoundary', 'function isVertexOnTileBoundary', 'function pushTriangle', 'function triangulatePolygon', 'function extrudeBuilding'];
const idxs = names.map(s => src.indexOf(s)).filter(i => i >= 0);
const body = src.slice(Math.min(...idxs), src.indexOf('function createLinePositions'));
// Подменяем triangulatePolygon, чтобы логировать входы.
const instrumented = body.replace('function triangulatePolygon(outer, holes, eps) {',
  'function triangulatePolygon(outer, holes, eps) { globalThis.__tpLog = { outerN: outer.length, holeN: holes.length, holes: holes.map(h => h.length) };');
const earcutMod = await import('file:///C:/GitHub/KRB/js/js_TP/earcut.js');
const mod = new Function('earcut', instrumented + '; return { extrudeBuilding };')(earcutMod.default);

const { VectorTile, Protobuf } = await import('file:///C:/GitHub/KRB/js/js_TP/tpb.js');
const ts = (2 * 20037508.342789244) / (1 << 14);
const eps = ts * 0.5 / 4096;
const toLocal = (g) => g.map(r => r.map(p => ({ x: (p.x / 4095 - 0.5) * ts, z: (p.y / 4095 - 0.5) * ts })));
const lay = new VectorTile(new Protobuf(await (await fetch('https://storage.mwsapis.ru/b-winzaf/pbf/14/9903/5120.pbf')).arrayBuffer())).layers['building'];
const f = lay.feature(726);
const rings = toLocal(f.loadGeometry());
mod.extrudeBuilding(rings, f.properties.render_height, f.properties.render_min_height ?? 0, eps, false, ts / 2, ts / 2);
console.log('входы triangulatePolygon:', JSON.stringify(globalThis.__tpLog));
console.log('исходные кольца: outer', rings[0].length, 'hole', rings[1].length);
