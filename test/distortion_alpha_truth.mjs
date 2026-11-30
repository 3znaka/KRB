import { distortionAt } from '../js/Distortion.js';
const A = 6378137, D2R = Math.PI / 180;

const oblique = {
    ellipsoid: { a: A, b: A, e2: 0 },
    fromLonLat: ([lon, lat]) => {
        const x = A * lon * D2R * 2.0;
        const y = A * lat * D2R * 1.0;
        return [x + 0.6 * y, y];
    },
};

// Определение по учебнику: в ТОЧКЕ КАРТЫ берём направление (угол ψ от положительной оси Y —
// то есть от образа меридиана), идём по карте на малый шаг, переводим обратно в (lon,lat)
// через обратное преобразование, меряем натуральную длину на сфере. Максимум отношения.
// Для простоты: раз мы знаем прямые производные, строим обратную локально.
function localInverse(proj, lat0, lon0, h = 1e-7) {
    const P = (la, lo) => proj.fromLonLat([lo, la]);
    const c = P(lat0, lon0);
    const dLam = [(P(lat0, lon0 + h)[0] - c[0]) / h, (P(lat0, lon0 + h)[1] - c[1]) / h];
    const dPhi = [(P(lat0 + h, lon0)[0] - c[0]) / h, (P(lat0 + h, lon0)[1] - c[1]) / h];
    // solve J·[dλ,dφ] = dCart
    const det = dLam[0] * dPhi[1] - dPhi[0] * dLam[1];
    return (dcx, dcy) => [
        (dcx * dPhi[1] - dPhi[0] * dcy) / det,
        (dLam[0] * dcy - dcx * dLam[1]) / det,
    ];
}
const inv = localInverse(oblique, 0, 0);

for (const lat of [0, 20, 60]) {
    const h = 1e-7;
    const P = (la, lo) => oblique.fromLonLat([lo, la]);
    const c = P(lat, 0);
    const dPhi = [(P(lat + h, 0)[0] - c[0]) / h, (P(lat + h, 0)[1] - c[1]) / h];
    const merDirAngle = Math.atan2(dPhi[0], dPhi[1]); // угол образа меридиана в плоскости карты
    const I = localInverse(oblique, lat, 0);

    let bestRatio = -1, bestPsi = 0;
    const step = 0.05;
    for (let deg = 0; deg <= 180; deg += step) {
        const psi = deg * D2R;
        // направление в плоскости карты с углом psi от образа меридиана
        const dx = Math.sin(merDirAngle + psi), dy = Math.cos(merDirAngle + psi);
        const [dLamV, dPhiV] = I(dx, dy);
        // натуральная длина: на сфере R·λcosφ и R·φ
        const nat = Math.hypot(dLamV * Math.cos(lat * D2R), dPhiV);
        const mapLen = 1;
        const ratio = nat / mapLen; // больше nat при той же длине карты = больше сжатие карты
        if (ratio > bestRatio) { bestRatio = ratio; bestPsi = deg; }
    }
    // карта растянута там, где nat мал (масштаб карты/натурален велик)
    // Масштаб = длина_карты/натуральн. Ищем МАКСИМУМ масштаба => МИНИМУМ nat.
    let minNat = Infinity, maxScaleDeg = 0;
    for (let deg = 0; deg <= 180; deg += step) {
        const psi = deg * D2R;
        const dx = Math.sin(merDirAngle + psi), dy = Math.cos(merDirAngle + psi);
        const [dLamV, dPhiV] = I(dx, dy);
        const nat = Math.hypot(dLamV * Math.cos(lat * D2R), dPhiV);
        if (nat < minNat) { minNat = nat; maxScaleDeg = deg; }
    }
    const r = distortionAt(oblique, 0, lat);
    console.log(`lat=${lat}: α0(модуль)=${r.alpha0.toFixed(3)}°  α0(перебор по max масштаба)=${maxScaleDeg.toFixed(2)}°`);
}