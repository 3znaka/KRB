/**
 * Independent verification of Distortion.ts:computeAlpha0().
 *
 * Definition (Tissot / textbook):
 *   scale(u) = |S · J⁻¹ · u|,  S = diag(groundLam, groundPhi),
 *   J = [[xLam, xPhi], [yLam, yPhi]], u = unit direction IN THE MAP PLANE.
 *   alpha0 = angle between the u of greatest scale and the meridian image dP/dφ.
 *   Equivalent: max over unit u of uᵀ T u with T = (J⁻¹)ᵀ S² J⁻¹ (symmetric, PSD).
 *
 * Run: node test/alpha0_probe.mjs
 */
import { distortionAt } from '../js/Distortion.js';

const A = 6378137;
const D2R = Math.PI / 180;

// ---------------------------------------------------------------- projections
const oblique = {
    ellipsoid: { a: A, b: A, e2: 0 },
    fromLonLat: ([lon, lat]) => {
        const x = A * lon * D2R * 2.0;
        const y = A * lat * D2R * 1.0;
        return [x + 0.6 * y, y];
    },
};
const plateCarree = {
    ellipsoid: { a: A, b: A, e2: 0 },
    fromLonLat: ([lon, lat]) => [A * lon * D2R, A * lat * D2R],
};
const mercator = {
    ellipsoid: { a: A, b: A, e2: 0 },
    fromLonLat: ([lon, lat]) => {
        const phi = lat * D2R;
        return [A * lon * D2R, A * Math.log(Math.tan(Math.PI / 4 + phi / 2))];
    },
};

// ------------------------------------------------------------ small 2x2 toolkit
const mul = (P, Q) => [
    [P[0][0] * Q[0][0] + P[0][1] * Q[1][0], P[0][0] * Q[0][1] + P[0][1] * Q[1][1]],
    [P[1][0] * Q[0][0] + P[1][1] * Q[1][0], P[1][0] * Q[0][1] + P[1][1] * Q[1][1]],
];
const T_of = (M) => [[M[0][0], M[1][0]], [M[0][1], M[1][1]]];

/** Eigen-decomposition of a symmetric 2x2. Layout-independent for symmetric T. */
function eigen2(T) {
    const [[t00, t01], [t10, t11]] = T;
    const tr = t00 + t11;
    const detT = t00 * t11 - t01 * t10;
    const disc = Math.max(0, tr * tr / 4 - detT);
    const lMax = tr / 2 + Math.sqrt(disc);
    const lMin = tr / 2 - Math.sqrt(disc);
    let u, v;
    if (Math.abs(t01) > Math.abs(t10)) { u = lMax - t11; v = t01; }
    else { u = t01; v = lMax - t00; }
    const n = Math.hypot(u, v);
    return { lMax, lMin, e: n > 0 ? [u / n, v / n] : [0, 1] };
}

/** Angle between unit vector e and the meridian image, folded to 0..90 deg. */
function angleToMeridian(e, xPhi, yPhi) {
    const mn = Math.hypot(xPhi, yPhi);
    const c = Math.abs((e[0] * xPhi + e[1] * yPhi) / mn);
    return Math.acos(Math.min(1, Math.max(-1, c))) * 180 / Math.PI;
}

/** T = (J⁻¹)ᵀ S² J⁻¹ by explicit products — the authoritative maximizer. */
function eigTruth(J, S) {
    const [[a, b], [c, d]] = J;
    const det = a * d - b * c;
    const Ji = [[d / det, -b / det], [-c / det, a / det]];
    const S2 = [[S[0] * S[0], 0], [0, S[1] * S[1]]];
    const T = mul(mul(T_of(Ji), S2), Ji);
    return { T, ...eigen2(T) };
}

/** Brute force on the map plane: scan ψ, maximize scale = 1/|S·J⁻¹·u|. */
function bruteForce(J, S, xPhi, yPhi, stepDeg = 0.01) {
    const [[a, b], [c, d]] = J;
    const det = a * d - b * c;
    const Ji = [[d / det, -b / det], [-c / det, a / det]];
    const merAng = Math.atan2(yPhi, xPhi);
    let best = Infinity, bestPsi = 0;
    for (let psi = 0; psi <= 180 + 1e-9; psi += stepDeg) {
        const th = merAng + psi * D2R;
        const u = [Math.cos(th), Math.sin(th)];
        const p = [Ji[0][0] * u[0] + Ji[0][1] * u[1], Ji[1][0] * u[0] + Ji[1][1] * u[1]];
        // натуральная длина на единицу длины карты = 1/масштаб:
        // максимум масштаба ⇔ МИНИМУМ этой величины.
        const nat = Math.hypot(S[0] * p[0], S[1] * p[1]);
        if (nat < best) { best = nat; bestPsi = psi; }
    }
    const f = Math.abs(((bestPsi % 180) + 180) % 180);
    return { alpha0: Math.min(f, 180 - f), natLen: best };
}

function jacobian(proj, lon, lat, h = 1e-5) {
    const P = (lo, la) => proj.fromLonLat([lo, la]);
    const lo = P(lon - h, lat), hi = P(lon + h, lat);
    const la = P(lon, lat - h), lb = P(lon, lat + h);
    const dRad = 2 * h * D2R;
    return {
        xLam: (hi[0] - lo[0]) / dRad, yLam: (hi[1] - lo[1]) / dRad,
        xPhi: (lb[0] - la[0]) / dRad, yPhi: (lb[1] - la[1]) / dRad,
    };
}

/**
 * CORRECTED computeAlpha0 — same signature, degrees 0..90.
 * Only change: T = (J⁻¹)ᵀ S² J⁻¹ must be symmetric, so on the left we need
 * i00/i10 in row 0 and i01/i11 in row 1 (i.e. (J⁻¹)ᵀ S², not J⁻¹ S²).
 */
function computeAlpha0Fixed(xLam, yLam, xPhi, yPhi, groundLam, groundPhi) {
    const det = xLam * yPhi - xPhi * yLam;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-300) return 0;
    if (!Number.isFinite(groundLam) || !Number.isFinite(groundPhi)) return 0;
    if (!(groundLam > 0) || !(groundPhi > 0)) return 0;

    // J⁻¹ = 1/det · [[yPhi, −xPhi], [−yLam, xLam]]
    const i00 = yPhi / det, i01 = -xPhi / det;
    const i10 = -yLam / det, i11 = xLam / det;

    const sl = groundLam * groundLam;
    const sp = groundPhi * groundPhi;

    // (J⁻¹)ᵀ S² = [[i00·sl, i10·sp], [i01·sl, i11·sp]], then × J⁻¹ → symmetric T.
    const a00 = i00 * sl, a01 = i10 * sp;
    const a10 = i01 * sl, a11 = i11 * sp;

    const t00 = a00 * i00 + a01 * i10;
    const t01 = a00 * i01 + a01 * i11;
    const t11 = a10 * i01 + a11 * i11;
    const t10 = t01;                       // symmetric

    const tt = (t00 + t11) / 2;
    const detT = t00 * t11 - t10 * t01;
    const lMax = tt + Math.sqrt(Math.max(0, tt * tt - detT));

    // Eigenvector of lMax from the well-conditioned row.
    let u, v;
    if (Math.abs(t01) > Math.abs(t10)) { u = lMax - t11; v = t01; }
    else { u = t01; v = lMax - t00; }
    const cn = Math.hypot(u, v);
    if (!(cn > 0)) return 0;
    u /= cn; v /= cn;
    return angleToMeridian([u, v], xPhi, yPhi);
}

/** Verbatim copy of the CURRENT module algebra, for side-by-side comparison. */
function computeAlpha0Current(xLam, yLam, xPhi, yPhi, groundLam, groundPhi) {
    const det = xLam * yPhi - xPhi * yLam;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-300) return 0;
    if (!(groundLam > 0) || !(groundPhi > 0)) return 0;
    const i00 = yPhi / det, i01 = -xPhi / det;
    const i10 = -yLam / det, i11 = xLam / det;
    const sl = groundLam * groundLam, sp = groundPhi * groundPhi;
    const k00 = i00 * sl, k10 = i10 * sl;
    const k01 = i01 * sp, k11 = i11 * sp;
    const t00 = k00 * i00 + k01 * i10;
    const t01 = k00 * i01 + k01 * i11;
    const t10 = k10 * i00 + k11 * i10;
    const t11 = k10 * i01 + k11 * i11;
    const tt = (t00 + t11) / 2;
    const detT = t00 * t11 - t01 * t10;
    const lMax = tt + Math.sqrt(Math.max(0, tt * tt - detT));
    let u, v;
    if (Math.abs(t01) > 1e-12 * Math.max(1, Math.abs(t00), Math.abs(t11))) { u = t01; v = lMax - t00; }
    else { u = t00 >= t11 ? 1 : 0; v = t00 >= t11 ? 0 : 1; }
    const cn = Math.hypot(u, v);
    if (!(cn > 0)) return 0;
    u /= cn; v /= cn;
    return angleToMeridian([u, v], xPhi, yPhi);
}

const fmt = (v) => v.toFixed(4).padStart(8);

// ------------------------------------------------------------------- section A
console.log('='.repeat(71));
console.log('A. ALGEBRA — what matrix does the current code build?');
console.log('='.repeat(71));
{
    const { xLam, yLam, xPhi, yPhi } = jacobian(oblique, 0, 40);
    const S = [A * Math.cos(40 * D2R), A];
    const det = xLam * yPhi - xPhi * yLam;
    const i00 = yPhi / det, i01 = -xPhi / det, i10 = -yLam / det, i11 = xLam / det;
    console.log('  code builds  k00=i00*sl, k10=i10*sl, k01=i01*sp, k11=i11*sp');
    console.log('  laid out as [[k00,k01],[k10,k11]] this is  J⁻¹·S²  (NOT (J⁻¹)ᵀ·S²).');
    console.log('  then T_code = [[k00,k01],[k10,k11]] · J⁻¹ = J⁻¹ S² J⁻¹  — asymmetric.');
    console.log('  det(T) should be λmax·λmin (T PSD); as built it can be negative.');
    const t01 = i00 * S[0] ** 2 * i01 + i01 * S[1] ** 2 * i11;
    const t10 = i10 * S[0] ** 2 * i00 + i11 * S[1] ** 2 * i10;
    console.log(`  |t01 − t10| = ${Math.abs(t01 - t10).toExponential(3)}  (0 for a correct symmetric T)`);
}

// ------------------------------------------------------------------- section B
console.log('\n' + '='.repeat(71));
console.log('B. OBLIQUE projection, lon=0, sphere (e2=0)');
console.log('='.repeat(71));
console.log('   lat |  module |  truth | current-inline | fixed-inline');
console.log('  -----+---------+--------+-----------------+-------------');
const rowsB = [];
for (const lat of [0, 20, 40, 60]) {
    const { xLam, yLam, xPhi, yPhi } = jacobian(oblique, 0, lat);
    const S = [A * Math.cos(lat * D2R), A];
    const J = [[xLam, xPhi], [yLam, yPhi]];
    const mod = distortionAt(oblique, 0, lat).alpha0;
    const bf = bruteForce(J, S, xPhi, yPhi);
    const et = angleToMeridian(eigen2(eigTruth(J, S).T).e, xPhi, yPhi);
    const cur = computeAlpha0Current(xLam, yLam, xPhi, yPhi, S[0], S[1]);
    const fix = computeAlpha0Fixed(xLam, yLam, xPhi, yPhi, S[0], S[1]);
    rowsB.push({ lat, mod, bf: bf.alpha0, et, cur, fix });
    console.log(`   ${String(lat).padStart(3)} |${fmt(mod)} |${fmt(bf.alpha0)} |${fmt(cur).padStart(15)} |${fmt(fix).padStart(13)}`);
}
const maxErrFix = Math.max(...rowsB.map((r) => Math.abs(r.fix - r.bf)));
console.log(`  max |fixed − brute| = ${maxErrFix.toFixed(4)}°  (brute-force step 0.01°)`);

// ------------------------------------------------------------------- section C
console.log('\n' + '='.repeat(71));
console.log('C. SANITY — Plate Carrée and Mercator');
console.log('='.repeat(71));
for (const lat of [30, 45, 60]) {
    const r = distortionAt(plateCarree, 0, lat);
    const { xLam, yLam, xPhi, yPhi } = jacobian(plateCarree, 0, lat);
    const S = [A * Math.cos(lat * D2R), A];
    console.log(`  Plate Carrée lat=${lat}: alpha0=${r.alpha0.toFixed(4)} (want 90)  fixed=${computeAlpha0Fixed(xLam, yLam, xPhi, yPhi, S[0], S[1]).toFixed(4)}  m=${r.m.toFixed(6)} n=${r.n.toFixed(6)}`);
}
for (const lat of [30, 45, 60]) {
    const r = distortionAt(mercator, 0, lat);
    console.log(`  Mercator     lat=${lat}: alpha0=${r.alpha0.toFixed(4)} (circle → any, must not crash)  m=${r.m.toFixed(6)} n=${r.n.toFixed(6)}`);
}