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

// Метрика карты на поверхности: g_ij = Jᵀ J в ортонормированном базисе (меридиан, параллель).
// Главные направления ищутся как собственные векторы g.
function metric(proj, lat, lon, h = 1e-6) {
    const P = (la, lo) => proj.fromLonLat([lo, la]);
    const c = P(lat, lon);
    const dLam = [(P(lat, lon + h)[0] - c[0]) / (h * D2R), (P(lat, lon + h)[1] - c[1]) / (h * D2R)];
    const dPhi = [(P(lat + h, lon)[0] - c[0]) / (h * D2R), (P(lat + h, lon)[1] - c[1]) / (h * D2R)];
    const E = dLam[0] ** 2 + dLam[1] ** 2;   // вдоль параллели
    const G = dPhi[0] ** 2 + dPhi[1] ** 2;   // вдоль меридиана
    const F = dLam[0] * dPhi[0] + dLam[1] * dPhi[1];
    return { E, F, G };
}

for (const lat of [0, 20, 60]) {
    const { E, F, G } = metric(oblique, lat, 0);
    // Собственные значения матрицы [[E,F],[F,G]] — здесь базис (параллель, меридиан)
    const tr = E + G, det = E * G - F * F;
    const l1 = tr / 2 + Math.sqrt(tr * tr / 4 - det);
    const l2 = tr / 2 - Math.sqrt(tr * tr / 4 - det);
    // Собственный вектор для l1: в базисе (параллель=e_lon, меридиан=e_lat)
    // (E - l1)·v_lon + F·v_lat = 0
    let vLon, vLat;
    if (Math.abs(F) > 1e-20) {
        vLon = F; vLat = l1 - E;
    } else {
        vLon = E >= G ? 1 : 0; vLat = E >= G ? 0 : 1;
    }
    // Угол от меридиана: alpha = atan2(|vLon|, |vLat|)
    const alphaDeg = Math.atan2(Math.abs(vLon), Math.abs(vLat)) * 180 / Math.PI;
    const r = distortionAt(oblique, 0, lat);
    console.log(`lat=${lat}: eig(a)=${Math.sqrt(l1).toFixed(4)} eig(b)=${Math.sqrt(l2).toFixed(4)} | α0 eig=${alphaDeg.toFixed(3)}° | модуль a=${r.a.toFixed(4)} b=${r.b.toFixed(4)} α0=${r.alpha0.toFixed(3)}°`);
}