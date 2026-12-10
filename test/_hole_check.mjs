/** Проверка: треугольник с треугольной дырой — покрывает ли триангуляция дыру? */
const m = await import('file:///C:/GitHub/KRB/js/vectorTileWorkerCode.js');
const src = m.createWorkerCode('data:x', 'data:y');
const earcutMod = await import('file:///C:/GitHub/KRB/js/js_TP/earcut.js');
const earcut = earcutMod.default;

// Внешний треугольник и дыра внутри него
const outer = [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 50, z: 100 }];
const hole = [{ x: 40, z: 20 }, { x: 60, z: 20 }, { x: 50, z: 40 }];

const verts = [];
const holeIdx = [];
[outer, hole].forEach((ring, idx) => {
    if (idx > 0) holeIdx.push(verts.length / 2);
    ring.forEach(p => verts.push(p.x, p.z));
});
const idx = earcut(verts, holeIdx, 2);

function triArea(a, b, c) {
    return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
}
let total = 0;
for (let k = 0; k < idx.length; k += 3) {
    const a = [verts[idx[k] * 2], verts[idx[k] * 2 + 1]];
    const b = [verts[idx[k + 1] * 2], verts[idx[k + 1] * 2 + 1]];
    const c = [verts[idx[k + 2] * 2], verts[idx[k + 2] * 2 + 1]];
    total += triArea(a, b, c);
}
const outerArea = triArea([0, 0], [100, 0], [50, 100]);
const holeArea = triArea([40, 20], [60, 20], [50, 40]);
console.log('треугольников:', idx.length / 3);
console.log('площадь покрытия:', total.toFixed(1), '| ожидаемо (outer − hole):', (outerArea - holeArea).toFixed(1));
console.log('корректно вырезана дыра:', Math.abs(total - (outerArea - holeArea)) < 0.5);
