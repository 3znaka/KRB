/**
 * Инвариант для 3D-зданий с дырами: площадь крыши (top) должна равняться
 * площади внешнего контура минус площади дыр. Если крыша покрывает дыру —
 * это и есть «паразитная крыша».
 */
const m = await import('file:///C:/GitHub/KRB/js/vectorTileWorkerCode.js');
const src = m.createWorkerCode('data:x', 'data:y');
const a = src.indexOf('function dedupRing');
const b = src.indexOf('function createLinePositions');
// вырезаем нужный кусок воркера: все функции геометрии зданий
const body = src.slice(src.indexOf('function pointInRingsXZ') >= 0 ? src.indexOf('function pointInRingsXZ') : a, b);
const earcutMod = await import('file:///C:/GitHub/KRB/js/js_TP/earcut.js');
const mod = new Function('earcut', body + '; return { extrudeBuilding, ringArea };')(earcutMod.default);

const { VectorTile, Protobuf } = await import('file:///C:/GitHub/KRB/js/js_TP/tpb.js');
const lon = 37.6212, lat = 55.7553, z = 14, n = 2 ** z;
const cx = Math.floor((lon + 180) / 360 * n);
const cy = Math.floor((1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * n);
const ts = (2 * 20037508.342789244) / (1 << z);
const eps = ts * 0.5 / 4096;
const toLocal = (g) => g.map(r => r.map(p => ({ x: (p.x / 4095 - 0.5) * ts, z: (p.y / 4095 - 0.5) * ts })));
const absArea = (ring) => Math.abs(ring.reduce((s, p, i, arr) => s + p.x * arr[(i + 1) % arr.length].z - arr[i].x * p.z, 0) / 2);
function pointInRingLocal(px, pz, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i].x, zi = ring[i].z, xj = ring[j].x, zj = ring[j].z;
        if (((zi > pz) !== (zj > pz)) && (px < (xj - xi) * (pz - zi) / (zj - zi) + xi)) inside = !inside;
    }
    return inside;
}

let checked = 0, bad = 0;
const examples = [];
for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    const x = cx + dx, y = cy + dy;
    const r = await fetch(`https://storage.mwsapis.ru/b-winzaf/pbf/${z}/${x}/${y}.pbf`);
    if (!r.ok) continue;
    const lay = new VectorTile(new Protobuf(await r.arrayBuffer())).layers['building'];
    if (!lay) continue;
    for (let i = 0; i < lay.length; i++) {
        const f = lay.feature(i);
        if (f.type !== 3) continue;
        const g = f.loadGeometry();
        if (g.length < 2) continue;
        const rings = toLocal(g);
        const h = f.properties.render_height ?? 0;
        const mh = f.properties.render_min_height ?? 0;
        if (h <= 0) continue;
        // Настоящая дыра — кольцо, ВСЕ вершины которого внутри внешнего контура.
        // Кольца вне контура — отдельные полигоны фичи (MultiPolygon), их не вычитаем.
        const outerR = rings[0];
        const trueHoles = rings.slice(1).filter(r => r.every(p => pointInRingLocal(p.x, p.z, outerR)));
        if (trueHoles.length === 0) continue;
        const separate = rings.slice(1).filter(r => !trueHoles.includes(r));
        if (separate.length) { /* отдельные полигоны фичи учитываем в ожидаемой площади */ }
        const ringsForCheck = [outerR, ...trueHoles];
        const geo = mod.extrudeBuilding(ringsForCheck, h, mh, eps, false, ts / 2, ts / 2);
        if (!geo) continue;
        // Площадь крыши: треугольники с нормалью вверх на высоте h.
        let roofArea = 0;
        const P = geo.positions;
        for (let t = 0; t < P.length; t += 9) {
            const ay = P[t + 1], by = P[t + 4], cy2 = P[t + 7];
            if (Math.abs(ay - h) > 1e-6 || Math.abs(by - h) > 1e-6 || Math.abs(cy2 - h) > 1e-6) continue;
            const ax = P[t], az = P[t + 2], bx = P[t + 3], bz = P[t + 5], cx2 = P[t + 6], cz = P[t + 8];
            roofArea += Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx2 - ax)) / 2;
        }
        const expected = absArea(ringsForCheck[0]) - ringsForCheck.slice(1).reduce((s, r) => s + absArea(r), 0);
        checked++;
        const diff = roofArea - expected;
        if (Math.abs(diff) > Math.max(1e-3, expected * 0.01)) {
            bad++;
            if (examples.length < 8) examples.push({ tile: `${x}/${y}`, i, rings: rings.length, expected: expected.toFixed(1), roof: roofArea.toFixed(1), extra: diff.toFixed(1) });
        }
    }
}
console.log(`зданий с дырами проверено: ${checked}`);
console.log(`крыша не совпадает с (контур − дыры): ${bad}`);
for (const e of examples) console.log(' ', JSON.stringify(e));
