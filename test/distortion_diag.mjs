import { distortionAt } from '../js/Distortion.js';
const A = 6378137, D2R = Math.PI / 180;

const equirect = { ellipsoid: { a: A, b: A, e2: 0 }, fromLonLat: ([lon, lat]) => [A * lon * D2R, A * lat * D2R] };
const merc = { ellipsoid: { a: A, b: A, e2: 0 }, fromLonLat: ([lon, lat]) => [A * lon * D2R, A * Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2))] };

for (const lat of [0, 30]) {
    const h = 1e-4 * D2R;
    const c = equirect.fromLonLat([0, lat]);
    const xl = equirect.fromLonLat([-1e-4, lat]), xh = equirect.fromLonLat([1e-4, lat]);
    const yl = equirect.fromLonLat([0, lat - 1e-4]), yh = equirect.fromLonLat([0, lat + 1e-4]);
    const xLam = (xh[0] - xl[0]) / (2 * h), yLam = (xh[1] - xl[1]) / (2 * h);
    const xPhi = (yh[0] - yl[0]) / (2 * h), yPhi = (yh[1] - yl[1]) / (2 * h);
    const E = xLam * xLam + yLam * yLam, G = xPhi * xPhi + yPhi * yPhi, F = xLam * xPhi + yLam * yPhi;
    const r = distortionAt(equirect, 0, lat);
    console.log(`equirect lat=${lat}: xLam=${xLam.toExponential(3)} yLam=${yLam.toExponential(3)} xPhi=${xPhi.toExponential(3)} yPhi=${yPhi.toExponential(3)}`);
    console.log(`   E=${E.toExponential(4)} G=${G.toExponential(4)} F=${F.toExponential(4)} a=${r.a.toFixed(6)} b=${r.b.toFixed(6)} α0=${r.alpha0.toFixed(3)}`);
}

for (const lat of [0, 45, 60]) {
    const r = distortionAt(merc, 0, lat);
    console.log(`merc lat=${lat}: a=${r.a.toExponential(12)} b=${r.b.toExponential(12)} (a-b)/(a+b)=${((r.a - r.b) / (r.a + r.b)).toExponential(3)} ω=${r.omega.toExponential(3)}`);
}