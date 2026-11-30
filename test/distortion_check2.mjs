import { distortionAt } from '../js/Distortion.js';
const A = 6378137, E2 = 0.0066943799901413165, D2R = Math.PI / 180;
const M = (p) => { const s = Math.sin(p), w = 1 - E2 * s * s; return A * (1 - E2) / (w * Math.sqrt(w)); };
const N = (p) => { const s = Math.sin(p), w = 1 - E2 * s * s; return A / Math.sqrt(w); };

// Эллипсоидальный Меркатор с классической константой (для проверки интегральных формул)
const mercEll = {
    ellipsoid: { a: A, e2: E2 },
    fromLonLat: ([lon, lat]) => {
        const phi = lat * D2R, e = Math.sqrt(E2);
        const y = A * Math.log(Math.tan(Math.PI / 4 + phi / 2) * Math.pow((1 - e * Math.sin(phi)) / (1 + e * Math.sin(phi)), e / 2));
        return [A * lon * D2R, y];
    },
};

console.log('Эллипсоидальный Меркатор (конформная ⇒ m=n, p=m², ω=0):');
for (const lat of [0, 30, 45, 60, 75]) {
    const r = distortionAt(mercEll, 0, lat);
    const mExp = (N(lat * D2R) * Math.cos(lat * D2R)) / (A * Math.cos(lat * D2R)); // = N/a
    console.log(` lat=${lat}: m=${r.m.toFixed(6)} n=${r.n.toFixed(6)} m_exp=${mExp.toFixed(6)} p=${r.p.toFixed(6)} m²=${(mExp*mExp).toFixed(6)} ω=${r.omega.toExponential(2)} α0=${r.alpha0.toFixed(3)}`);
}

// α0: проверка на псевдоцилиндрической, где оси не вдоль сетки
console.log('\nα0 для Plate Carrée: по соглашению (угол от меридиана до оси a):');
const equirect = { ellipsoid: { a: A, b: A, e2: 0 }, fromLonLat: ([lon, lat]) => [A * lon * D2R, A * lat * D2R] };
for (const lat of [30, 60]) {
    const r = distortionAt(equirect, 0, lat);
    console.log(` lat=${lat}: m=${r.m.toFixed(4)} n=${r.n.toFixed(4)} a=${r.a.toFixed(4)} b=${r.b.toFixed(4)} α0=${r.alpha0.toFixed(3)}° (a — вдоль параллели ⇒ 90°)`);
}