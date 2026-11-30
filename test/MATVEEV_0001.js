// Константы
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
const PI = Math.PI;
const HALF_PI = Math.PI / 2;
const K3 = 4;

// ── Прямые формулы ──────────────────────────────────────────────
// L — долгота от центрального меридиана (рад), F — широта (рад).
// x_forward — координата широты (Northing на фото), y_forward — долготы (Easting).
function x_forward(L, F) {
    if (Math.abs(F) < 1e-9) return 0;
    const rho = K3 / Math.tan(F);
    const delta = (L * Math.sin(F)) / K3;
    return rho + F - rho * Math.cos(delta);
}

function y_forward(L, F) {
    if (Math.abs(F) < 1e-9) return L;
    const rho = K3 / Math.tan(F);
    const delta = (L * Math.sin(F)) / K3;
    return rho * Math.sin(delta);
}

// ── Обратные формулы ────────────────────────────────────────────
// Разделение переменных. Из y = ρ·sin δ и δ = L·sinF/K, ρ = K/tanF:
//   sin δ = y·tanF/K  ⇒  δ = asin(y·tanF/K)  ⇒  L = δ·K/sinF.
// Подставляем L(F) в x_forward и получаем одномерное уравнение по F,
// которое решаем бисекцией (устойчиво, без зависимости от стартового приближения).
function L_of_F(Y0, F) {
    if (Math.abs(F) < 1e-9) return Y0;          // предел F→0: y = L
    const s = Math.tan(F) * Y0 / K3;            // sin δ
    if (Math.abs(s) > 1) return NaN;            // y недостижим при этом F
    return Math.asin(s) * K3 / Math.sin(F);
}

function residual_F(X0, Y0, F) {
    const L = L_of_F(Y0, F);
    if (!Number.isFinite(L)) return NaN;
    return x_forward(L, F) - X0;
}

/**
 * Решает x_forward(L,F)=X0, y_forward(L,F)=Y0 для X0, Y0 ≥ 0.
 * Возвращает { L, F } или null.
 */
function solveAbs(X0, Y0) {
    if (X0 < 1e-12 && Y0 < 1e-12) return { L: 0, F: 0 };

    // Сканируем F, ищем смену знака невязки, затем бисекция.
    const N = 2000;
    let prevF = 1e-9;
    let prevR = residual_F(X0, Y0, prevF);
    for (let i = 1; i <= N; i++) {
        const F = HALF_PI * i / (N + 1);
        const r = residual_F(X0, Y0, F);
        if (Number.isFinite(prevR) && Number.isFinite(r) && prevR * r <= 0) {
            let a = prevF, b = F, fa = prevR;
            for (let k = 0; k < 80; k++) {
                const m = (a + b) / 2;
                const fm = residual_F(X0, Y0, m);
                if (!Number.isFinite(fm)) break;
                if (fa * fm <= 0) b = m;
                else { a = m; fa = fm; }
            }
            const F0 = (a + b) / 2;
            return { L: L_of_F(Y0, F0), F: F0 };
        }
        prevF = F;
        prevR = r;
    }
    return null;
}

function makeProjection(lon0, scaleA, scaleB, swap) {
    function forward(latDeg, lonDeg) {
        const L = Math.abs(lonDeg - lon0) * D2R;
        const F = Math.abs(latDeg) * D2R;

        const x0 = x_forward(L, F) * scaleA; // Northing
        const y0 = y_forward(L, F) * scaleB; // Easting

        const xN = latDeg < 0 ? -x0 : x0;
        const xE = lonDeg < lon0 ? -y0 : y0;

        return swap ? [xE, xN] : [xN, xE];
    }

    function inverse(x, y) {
        const xN = swap ? y : x; // Northing
        const xE = swap ? x : y; // Easting

        const sol = solveAbs(Math.abs(xN) / scaleA, Math.abs(xE) / scaleB);
        if (!sol) return [NaN, NaN];

        const latDeg = (xN < 0 ? -sol.F : sol.F) * R2D;
        let lon = lon0 + (xE < 0 ? -sol.L : sol.L) * R2D;
        while (lon > 180) lon -= 360;
        while (lon < -180) lon += 360;

        return [Math.max(-90, Math.min(90, latDeg)), lon];
    }

    return { forward, inverse };
}

// --- Настройки проекции ---
const LON0 = 0;
const SCALE_A = 1;
const SCALE_B = 1;
const SWAP_AXES = true;

const { forward: forwardUnit, inverse: inverseUnit } = makeProjection(LON0, SCALE_A, SCALE_B, SWAP_AXES);

// Выход в метрах (радиус WGS-84), как у обычных CRS.
const R_M = 6378137;
const forward = (lat, lon) => { const [x, y] = forwardUnit(lat, lon); return [x * R_M, y * R_M]; };
const inverse = (x, y) => inverseUnit(x / R_M, y / R_M);

let maxX = 0, maxY = 0;
for (let lat = -90; lat <= 90; lat += 5) {
    for (let lon = -180; lon <= 180; lon += 5) {
        const [x, y] = forward(lat, lon);
        if (Number.isFinite(x)) maxX = Math.max(maxX, Math.abs(x));
        if (Number.isFinite(y)) maxY = Math.max(maxY, Math.abs(y));
    }
}

const EXT_X = SWAP_AXES ? maxY : maxX;
const EXT_Y = SWAP_AXES ? maxX : maxY;
const HALF_X = (EXT_X || K3 * 10) * 1.15;
const HALF_Y = (EXT_Y || K3 * 10) * 1.15;

export default {
    code: 'MATVEEV:0001',
    formula: [
        (lat, lon) => forward(lat, lon)[0],
        (lat, lon) => forward(lat, lon)[1],
        (x, y) => inverse(x, y)[0],
        (x, y) => inverse(x, y)[1],
    ],
    options: {
        halfExtentX: HALF_X,
        halfExtentY: HALF_Y,
        maxAbsCoord: Math.max(HALF_X, HALF_Y) * 1.5,
        wrapsLongitude: false,
    },
};
