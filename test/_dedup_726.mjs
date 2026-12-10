/** Промежуточные шаги extrudeBuilding для #726: dedup, area, родители. */
const m = await import('file:///C:/GitHub/KRB/js/vectorTileWorkerCode.js');
const src = m.createWorkerCode('data:x', 'data:y');
const names = ['function pointInRingXZ', 'function dedupRing', 'function ringArea', 'function orientRing', 'function isEdgeOnTileBoundary', 'function isVertexOnTileBoundary', 'function pushTriangle', 'function triangulatePolygon', 'function extrudeBuilding'];
const idxs = names.map(s => src.indexOf(s)).filter(i => i >= 0);
const body = src.slice(Math.min(...idxs), src.indexOf('function createLinePositions'));
const mod = new Function('earcut', body + '; return { dedupRing, ringArea, pointInRingXZ };')((await import('file:///C:/GitHub/KRB/js/js_TP/earcut.js')).default);
const { VectorTile, Protobuf } = await import('file:///C:/GitHub/KRB/js/js_TP/tpb.js');
const ts = (2 * 20037508.342789244) / (1 << 14);
const eps = ts * 0.5 / 4096;
const toLocal = (g) => g.map(r => r.map(p => ({ x: (p.x / 4095 - 0.5) * ts, z: (p.y / 4095 - 0.5) * ts })));
const lay = new VectorTile(new Protobuf(await (await fetch('https://storage.mwsapis.ru/b-winzaf/pbf/14/9903/5120.pbf')).arrayBuffer())).layers['building'];
const rings = toLocal(lay.feature(726).loadGeometry());
const cleaned = rings.map(r => mod.dedupRing(r, eps));
console.log('после dedupRing: outer', cleaned[0].length, 'hole', cleaned[1].length, '| ringArea:', cleaned.map(r => mod.ringArea(r).toFixed(1)).join(', '));
console.log('eps =', eps.toExponential(3));
// лежит ли вершина дыры внутри внешнего
const inside = cleaned[1].every(p => mod.pointInRingXZ(p.x, p.z, cleaned[0]));
console.log('дыра целиком внутри контура:', inside);
const someIn = cleaned[1].filter(p => mod.pointInRingXZ(p.x, p.z, cleaned[0])).length;
console.log('вершин дыры внутри контура:', someIn, '/', cleaned[1].length);
