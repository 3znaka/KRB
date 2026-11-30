import { distortionAt, describeDistortion } from '../js/Distortion.js';

const A = 6378137, E2 = 0.0066943799901413165;
const D2R = Math.PI / 180;
const M = (phi) => { const s = Math.sin(phi), w = 1 - E2 * s * s; return A * (1 - E2) / (w * Math.sqrt(w)); };
const N = (phi) => { const s = Math.sin(phi), w = 1 - E2 * s * s; return A / Math.sqrt(w); };

// --- Эталонные проекции ---
// 1) Сферический Меркатор (EPSG:3857): x=R·λ, y=R·ln(tan(π/4+φ/2)), R = a
const R = A;
const merc = {
    ellipsoid: { a: A, b: A, e2: 0 },
    fromLonLat: ([lon, lat]) => [R * lon * D2R, R * Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2))],
};

// 2) Равнопромежуточная цилиндрическая (Plate Carrée) в метрах: x=R·λ, y=R·φ
const equirect = {
    ellipsoid: { a: A, b: A, e2: 0 },
    fromLonLat: ([lon, lat]) => [R * lon * D2R, R * lat * D2R],
};

// 3) Псевдоцилиндрическая Eckert IV — для проверки неконформной, но корректной проекции
const eckertIV = (() => {
    const eckIV = (lat, lon) => {
        const f = lat * D2R, l = lon * D2R;
        const theta0 = f / 2;
        let theta = theta0;
        for (let i = 0; i < 20; i++) {
            const ct = Math.cos(theta), st = Math.sin(theta);
            const d = (theta + st * ct + 2 * st - (2 + Math.PI / 2) * Math.sin(f)) / 2;
            theta -= d / 2;
            if (Math.abs(d) < 1e-12) break;
        }
        const ct = Math.cos(theta), st = Math.sin(theta);
        const x = 2 * Math.SQRT2 / Math.sqrt(4 + Math.PI) * l * (1 + ct);
        const y = 2 * Math.sqrt(4 + Math.PI) / Math.sqrt(4 + Math.PI) * (theta + st) / Math.sqrt(4 + Math.PI);
        return [x, y * Math.sqrt(4 + Math.PI) / 2 * 1];
    };
    return { ellipsoid: { a: 1, b: 1, e2: 0 }, fromLonLat: ([lon, lat]) => eckIV(lat, lon) };
})();

let fails = 0;
const check = (name, got, want, tol, unit = '') => {
    const d = Math.abs(got - want);
    const rel = want !== 0 ? d / Math.abs(want) : d;
    const ok = Number.isFinite(got) && (rel < tol || d < tol);
    if (!ok) fails++;
    console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${name}: got=${got?.toFixed(6)} want=${want.toFixed(6)} (Δ=${d.toExponential(2)}${unit})`);
};

console.log('1) Меркатор (сфера) — конформная: m=n, p=m², ω=0, k=1');
for (const lat of [0, 30, 45, 60, 75]) {
    const r = distortionAt(merc, 0, lat);
    const expected = 1 / Math.cos(lat * D2R);   // масштаб Меркатора
    console.log(` lat=${lat}: ${describeDistortion(r)}`);
    check(`  m(≈n)`, r.m, expected, 1e-6);
    check(`  n`, r.n, expected, 1e-6);
    check(`  p=m²`, r.p, expected * expected, 1e-6);
    check(`  ω=0`, r.omega, 0, 1e-6);
    check(`  k=1`, r.k, 1, 1e-6);
    check(`  θ=90`, r.theta, 90, 1e-6);
}

console.log('\n2) Plate Carrée — равнопромежуточная: m=1, n=1/cosφ, p=n, ω>0, k=n');
for (const lat of [0, 30, 45, 60]) {
    const r = distortionAt(equirect, 0, lat);
    const nExp = 1 / Math.cos(lat * D2R);
    console.log(` lat=${lat}: ${describeDistortion(r)}`);
    check(`  m=1`, r.m, 1, 1e-6);
    check(`  n`, r.n, nExp, 1e-6);
    check(`  p=n`, r.p, nExp, 1e-6);
    check(`  a=n, b=1`, r.a, nExp, 1e-6);
    check(`  b=1`, r.b, 1, 1e-6);
    // ω = 2·asin((a−b)/(a+b))
    const wExp = 2 * Math.asin((nExp - 1) / (nExp + 1)) * 180 / Math.PI;
    check(`  ω`, r.omega, wExp, 1e-6);
    // Здесь n = 1/cosφ > m = 1: карта РАСТЯГИВАЕТ параллель, значит наибольший
    // масштаб направлен вдоль параллели ⇒ α0 = 90° от меридиана.
    if (lat !== 0) check(`  α0=90 (a вдоль параллели)`, r.alpha0, 90, 1e-5);
}

console.log('\n3) Внутренняя согласованность: p = a·b, ω по a,b, k = a/b');
for (const [name, proj, lat, lon] of [
    ['merc', merc, 50, 10], ['equirect', equirect, 50, 10], ['eckIV', eckertIV, 40, 60],
]) {
    const r = distortionAt(proj, lon, lat);
    if (!r) { console.log(`  ${name}: null`); fails++; continue; }
    const pCheck = Math.abs(r.p - r.a * r.b) / r.p;
    const wCheck = Math.abs(r.omega - 2 * Math.asin((r.a - r.b) / (r.a + r.b)) * 180 / Math.PI);
    const kCheck = Math.abs(r.k - r.a / r.b) / r.k;
    console.log(`  ${name} @(${lon},${lat}): p=${r.p.toFixed(6)} a·b=${(r.a * r.b).toFixed(6)} | ω=${r.omega.toFixed(4)} k=${r.k.toFixed(4)}`);
    if (pCheck > 1e-5) { fails++; console.log('   FAIL p≠a·b'); }
    if (wCheck > 1e-5) { fails++; console.log('   FAIL ω'); }
    if (kCheck > 1e-5) { fails++; console.log('   FAIL k'); }
}

console.log(`\nИтого FAIL: ${fails}`);

// 4) α0 независимым перебором: в плоскости карты берём единичное направление u
//    под углом ψ от образа меридиана, считаем масштаб |S·J⁻¹·u| и ищем МАКСИМУМ.
console.log('\n4) α0 (перебором; угол максимума масштаба от образа меридиана):');
const oblique = {
    ellipsoid: { a: A, b: A, e2: 0 },
    // Косая "проекция": растяжение + сдвиг, чтобы эллипс был повёрнут
    fromLonLat: ([lon, lat]) => {
        const x = A * lon * D2R * 2.0;   // растяжение по долготе
        const y = A * lat * D2R * 1.0;
        return [x + 0.6 * y, y];          // сдвиг поворачивает эллипс
    },
};
let worstAlpha = 0;
for (const lat of [-60, -20, 0, 20, 60]) {
    const r = distortionAt(oblique, 0, lat);
    if (!r) continue;

    const h = 1e-5;
    const P = (la, lo) => oblique.fromLonLat([lo, la]);
    const dLamP = [(P(lat, h)[0] - P(lat, -h)[0]) / (2 * h * D2R), (P(lat, h)[1] - P(lat, -h)[1]) / (2 * h * D2R)];
    const dPhiP = [(P(lat + h, 0)[0] - P(lat - h, 0)[0]) / (2 * h * D2R), (P(lat + h, 0)[1] - P(lat - h, 0)[1]) / (2 * h * D2R)];
    const det = dLamP[0] * dPhiP[1] - dPhiP[0] * dLamP[1];
    const Ji = [[dPhiP[1] / det, -dPhiP[0] / det], [-dLamP[1] / det, dLamP[0] / det]];

    const phi = lat * D2R;
    const S = [A * Math.cos(phi), A];                 // длины дуг на радиан
    const merAng = Math.atan2(dPhiP[1], dPhiP[0]);    // угол образа меридиана

    // Натуральная длина на единицу длины карты = 1/масштаб.
    // Наибольший масштаб ⇒ МИНИМУМ этой величины.
    let best = Infinity, bestDeg = 0;
    for (let d = 0; d <= 180; d += 0.01) {
        const th = merAng + d * D2R;
        const ux = Math.cos(th), uy = Math.sin(th);
        const pL = Ji[0][0] * ux + Ji[0][1] * uy;
        const pP = Ji[1][0] * ux + Ji[1][1] * uy;
        const nat = Math.hypot(S[0] * pL, S[1] * pP);
        if (nat < best) { best = nat; bestDeg = d; }
    }
    let truth = bestDeg % 180;
    if (truth > 90) truth = 180 - truth;

    const d = Math.abs(r.alpha0 - truth);
    worstAlpha = Math.max(worstAlpha, d);
    console.log(`  lat=${lat}: α0=${r.alpha0.toFixed(3)}°  перебор=${truth.toFixed(3)}°  Δ=${d.toExponential(2)}`);
}
console.log(worstAlpha < 0.05 ? '  α0 OK' : '  α0 FAIL');