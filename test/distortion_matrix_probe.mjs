// Ручная проверка матричного произведения T = (J⁻¹)ᵀ S² J⁻¹
const A = 6378137, D2R = Math.PI / 180;
const lat = 30, lon = 0;
const phi = lat * D2R;

// Косая проекция
const P = ([lo, la]) => { const x = A * lo * D2R * 2.0; const y = A * la * D2R * 1.0; return [x + 0.6 * y, y]; };
const h = 1e-6;
const dL = [(P([lon + h, lat])[0] - P([lon - h, lat])[0]) / (2 * h * D2R), (P([lon + h, lat])[1] - P([lon - h, lat])[1]) / (2 * h * D2R)];
const dP_ = [(P([lon, lat + h])[0] - P([lon, lat - h])[0]) / (2 * h * D2R), (P([lon, lat + h])[1] - P([lon, lat - h])[1]) / (2 * h * D2R)];
const xLam = dL[0], yLam = dL[1], xPhi = dP_[0], yPhi = dP_[1];

function mul(m1, m2) { // 2x2 * 2x2
    return [
        [m1[0][0] * m2[0][0] + m1[0][1] * m2[1][0], m1[0][0] * m2[0][1] + m1[0][1] * m2[1][1]],
        [m1[1][0] * m2[0][0] + m1[1][1] * m2[1][0], m1[1][0] * m2[0][1] + m1[1][1] * m2[1][1]],
    ];
}
function T2(m) { return [[m[0][0], m[1][0]], [m[0][1], m[1][1]]]; }

const J = [[xLam, xPhi], [yLam, yPhi]];
const det = xLam * yPhi - xPhi * yLam;
const Jinv = [[yPhi / det, -xPhi / det], [-yLam / det, xLam / det]];

// Проверка J·Jinv = I
const I = mul(J, Jinv);
console.log('J·J⁻¹ =', I.map(r => r.map(v => v.toFixed(6))));

const groundLam = A * Math.cos(phi), groundPhi = A;
const S2 = [[groundLam * groundLam, 0], [0, groundPhi * groundPhi]];

// T = (J⁻¹)ᵀ S² J⁻¹
const T = mul(mul(T2(Jinv), S2), Jinv);
console.log('T =', T.map(r => r.map(v => v.toExponential(4))));

// Собственные значения и вектор
const tr = (T[0][0] + T[1][1]) / 2;
const detT = T[0][0] * T[1][1] - T[0][1] * T[1][0];
const lMax = tr + Math.sqrt(Math.max(0, tr * tr - detT));
const lMin = tr - Math.sqrt(Math.max(0, tr * tr - detT));
console.log('λmax =', lMax.toExponential(6), ' λmin =', lMin.toExponential(6));
console.log('  ⇒ a = √λmax =', Math.sqrt(lMax).toFixed(6), ' b = √λmin =', Math.sqrt(lMin).toFixed(6), '(масштабы)');

// Собственный вектор λmax: (T00−λ)u + T01 v = 0
const t01 = T[0][1], t00 = T[0][0], t11 = T[1][1];
let u, v;
if (Math.abs(t01) > 1e-12 * Math.max(1, Math.abs(t00), Math.abs(t11))) { u = t01; v = lMax - t00; }
else { u = t00 >= t11 ? 1 : 0; v = t00 >= t11 ? 0 : 1; }
const cn = Math.hypot(u, v); u /= cn; v /= cn;
console.log('eigvec(max) =', u.toFixed(6), v.toFixed(6));

// Угол от образа меридиана (dP/dφ) до этого вектора
const mNorm = Math.hypot(xPhi, yPhi);
const cosA = (u * xPhi + v * yPhi) / mNorm;
const deg = Math.acos(Math.max(-1, Math.min(1, Math.abs(cosA)))) * 180 / Math.PI;
console.log('α0 =', deg.toFixed(3));

// Эталон: перебор
function scaleAt(psi) {
    const merAng = Math.atan2(xPhi, yPhi);
    const ang = merAng + psi;
    const ux = Math.sin(ang), uy = Math.cos(ang);
    // J⁻¹·u
    const dLv = Jinv[0][0] * ux + Jinv[0][1] * uy;
    const dPv = Jinv[1][0] * ux + Jinv[1][1] * uy;
    return Math.hypot(dLv * groundLam, dPv * groundPhi);
}
let best = -1, bestDeg = 0;
for (let d = 0; d <= 180; d += 0.01) { const s = scaleAt(d * D2R); if (s > best) { best = s; bestDeg = d; } }
console.log('α0 (перебор) =', bestDeg.toFixed(3), ' max scale =', best.toFixed(6));