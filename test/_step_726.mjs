/** Пошагово: что extrudeBuilding строит для одного здания с дырой (#726 тайла 9903/5120). */
const m = await import('file:///C:/GitHub/KRB/js/vectorTileWorkerCode.js');
const src = m.createWorkerCode('data:x', 'data:y');
const startIdx = Math.min(...['function pointInRingXZ', 'function dedupRing', 'function ringArea', 'function orientRing', 'function isEdgeOnTileBoundary', 'function isVertexOnTileBoundary', 'function pushTriangle', 'function triangulatePolygon', 'function extrudeBuilding'].map(s => src.indexOf(s)).filter(i => i >= 0));
const endIdx = src.indexOf('function createLinePositions');
const body = src.slice(startIdx, endIdx);
const earcutMod = await import('file:///C:/GitHub/KRB/js/js_TP/earcut.js');
const mod = new Function('earcut', body + '; return { extrudeBuilding, ringArea, triangulatePolygon };')(earcutMod.default);

const { VectorTile, Protobuf } = await import('file:///C:/GitHub/KRB/js/js_TP/tpb.js');
const ts = (2 * 20037508.342789244) / (1 << 14);
const eps = ts * 0.5 / 4096;
const toLocal = (g) => g.map(r => r.map(p => ({ x: (p.x / 4095 - 0.5) * ts, z: (p.y / 4095 - 0.5) * ts })));
const lay = new VectorTile(new Protobuf(await (await fetch('https://storage.mwsapis.ru/b-winzaf/pbf/14/9903/5120.pbf')).arrayBuffer())).layers['building'];
const f = lay.feature(726);
const rings = toLocal(f.loadGeometry());
const h = f.properties.render_height, mh = f.properties.render_min_height ?? 0;
const absA = (r) => Math.abs(r.reduce((s, p, i, a) => s + p.x * a[(i + 1) % a.length].z - a[i].x * p.z, 0) / 2);
console.log('кольца:', rings.map((r, k) => `#${k} pts=${r.length} area=${absA(r).toFixed(1)}`).join(' | '));
console.log('высота h=', h, 'mh=', mh, 'ожидаемая крыша =', (absA(rings[0]) - rings.slice(1).reduce((s, r) => s + absA(r), 0)).toFixed(1));

// Прямой вызов triangulatePolygon по классифицированным кольцам
const tri = mod.triangulatePolygon(rings[0], rings.slice(1), eps);
if (tri) {
    let a = 0;
    for (let k = 0; k < tri.indices.length; k += 3) {
        const p = (i) => [tri.vertices[i * 2], tri.vertices[i * 2 + 1]];
        const A = p(tri.indices[k]), B = p(tri.indices[k + 1]), C = p(tri.indices[k + 2]);
        a += Math.abs((B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0])) / 2;
    }
    console.log('triangulatePolygon: треугольников', tri.indices.length / 3, 'площадь покрытия', a.toFixed(1));
} else console.log('triangulatePolygon: null');

const geo = mod.extrudeBuilding(rings, h, mh, eps, false, ts / 2, ts / 2);
const P = geo.positions;
let roofA = 0, roofN = 0;
for (let t = 0; t < P.length; t += 9) {
    if (Math.abs(P[t + 1] - h) > 1e-6 || Math.abs(P[t + 4] - h) > 1e-6 || Math.abs(P[t + 7] - h) > 1e-6) continue;
    roofN++;
    roofA += Math.abs((P[t + 3] - P[t]) * (P[t + 8] - P[t + 2]) - (P[t + 5] - P[t + 2]) * (P[t + 6] - P[t])) / 2;
}
console.log('extrudeBuilding крыша: треугольников', roofN, 'площадь', roofA.toFixed(1));
