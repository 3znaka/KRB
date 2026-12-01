// @ts-nocheck
/**
 * Оценка искажений картографической проекции в точке.
 *
 * Считает классические характеристики искажений (Тиссо / Каврайский):
 *
 *   m — частный масштаб длин по меридиану (в долях главного масштаба),
 *   n — частный масштаб длин по параллели (в долях главного масштаба),
 *   θ — угол между меридианом и параллелью на карте (на поверхности — 90°),
 *   ε = |θ − 90°| — искажение этого угла,
 *   p = m·n·cos ε — искажение площади,
 *   ω = 2·arcsin((a−b)/(a+b)) — наибольшее искажение углов (Омега),
 *   a, b — наибольший и наименьший главные масштабы (полуоси эллипса искажений),
 *   k = a/b — искажение форм,
 *   α0 — угол, под которым направление наибольшего масштаба наклонено
 *        к меридиану (для построения эллипсов искажений).
 *
 * Все масштабы безразмерные и выражены в долях главного масштаба:
 *   m = 1 — длина по меридиану не искажена, m = 2 — растянута вдвое и т.д.
 *
 * Как это считается. В точке (lon, lat) берётся якобиан проекции
 * J = ∂(x, y)/∂(λ, φ) численным дифференцированием (центральные разности),
 * а эталонные производные берутся у идеального отображения эллипсоида:
 *
 *   ∂x₀/∂λ = N(φ)·cosφ,   ∂y₀/∂φ = M(φ),
 *
 * где N и M — радиусы кривизны первого вертикала и меридиана. Это длины
 * дуг параллели и меридиана на единицу угла (радиан), то есть натуральные
 * величины, с которыми в картографии сравнивают длины на карте.
 * Поэтому m и n = 1 там, где проекция ничего не искажает, для любых
 * проекций и любых эллипсоидов.
 *
 * Дальше по формулам, связывающим метрику с главными масштабами:
 *
 *   E = (∂x/∂λ)² + (∂y/∂λ)²        F = (∂x/∂λ)(∂x/∂φ) + (∂y/∂λ)(∂y/∂φ)
 *   G = (∂x/∂φ)² + (∂y/∂φ)²
 *
 *   p = √(E·G − F²) / (N·cosφ·M)                (относительная площадь)
 *   ω = 2·arcsin(√((E+G)² − 4·(E·G − F²)) / √(E·G − F²))  в упрощённом виде;
 *
 * ниже используется стандартная система:
 *
 *   m² = E / (M²)  … фактически через h, k, θ:
 *   h = √G / M          (по меридиану)
 *   k = √E / (N·cosφ)   (по параллели)
 *   sinθ = p                        (относительная площадь)
 *   a² + b² = h² + k²
 *   a·b     = h·k·sinθ
 *
 * чего достаточно для a, b, ω и k.
 *
 * Кода: модуль не тянет ни Three.js, ни DOM — им можно пользоваться в воркере,
 * при генерации тепловых карт и при построении изолиний.
 *
 * @module Distortion
 */

/** Полярный радиус почти вырожденной широты: на самом полюсе cosφ → 0. */
const MIN_COS_LAT = 1e-12;

/** Шаг численного дифференцирования по долготе, градусы. */
const DEFAULT_DLON_DEG = 1e-4;

/** Шаг численного дифференцирования по широте, градусы. */
const DEFAULT_DLAT_DEG = 1e-4;

/**
 * Результат оценки искажений в точке проекции.
 */
export interface DistortionResult {
    /** Долгота точки, градусы. */
    lon: number;
    /** Широта точки, градусы. */
    lat: number;

    /** Частный масштаб длин по меридиану, в долях главного масштаба. */
    m: number;
    /** Частный масштаб длин по параллели, в долях главного масштаба. */
    n: number;
    /** Наибольший главный масштаб (большая полуось эллипса искажений). */
    a: number;
    /** Наименьший главный масштаб (малая полуось). */
    b: number;
    /** Угол между меридианом и параллелью на карте, градусы. В идеале 90°. */
    theta: number;
    /** Искажение угла между меридианом и параллелью: ε = |θ − 90°|, градусы. */
    epsilon: number;
    /** Наибольшее искажение углов ω = 2·arcsin((a−b)/(a+b)), градусы. */
    omega: number;
    /** Искажение площади p = m·n·sin(θ) = a·b. 1 — без искажения. */
    p: number;
    /** Искажение форм k = a/b. 1 — без искажения. */
    k: number;
    /**
     * Угол от меридиана (на карте — от оси «север») до направления
     * НАИБОЛЬШЕГО масштаба a, градусы в диапазоне 0..90.
     * 0° — большая полуось эллипса вдоль меридиана, 90° — вдоль параллели.
     * Для конформных проекций (эллипс — окружность) значение условно.
     */
    alpha0: number;
    /** Отклонение локального масштаба (√p) от единицы, в процентах. */
    areaPercent: number;
    /** Отклонение ω от нуля в градусах, уже в градусах (совпадает с omega). */
    omegaDeg: number;
    /** Радиус кривизны меридиана M(φ), метры. */
    M: number;
    /** Радиус кривизны первого вертикала N(φ), метры. */
    N: number;
    /** cos φ (для построения эллипса искажений в экранных единицах). */
    cosLat: number;
}

/** Проекция в формате, который понимает модуль: lon/lat → x/y. */
export interface DistortionProjection {
    /** Экземпляр проекции KRB (Projection / FormulaProjection / ScaledProjection). */
    fromLonLat(coord: number[]): number[];
    /** Эллипсоид проекции, если есть. */
    ellipsoid?: { a: number; b: number; e2: number };
    /** Или просто радиус сферы. */
    meanRadius?: number;
    code?: string;
}

export interface DistortionOptions {
    /** Шаг дифференцирования по долготе, градусы. По умолчанию 1e-4. */
    dLonDeg?: number;
    /** Шаг дифференцирования по широте, градусы. По умолчанию 1e-4. */
    dLatDeg?: number;
    /**
     * Задать эллипсоид вручную. По умолчанию берётся у проекции,
     * иначе WGS84.
     */
    ellipsoid?: { a: number; b?: number; e2?: number };
}

/** Параметры эллипсоида по умолчанию (WGS84). */
const WGS84_A = 6378137;
const WGS84_E2 = 0.0066943799901413165;

/**
 * Радиусы кривизны эллипсоида на геодезической широте.
 * @param phiRad Широта в радианах.
 */
function curvatureRadii(phiRad: number, a: number, e2: number): { M: number; N: number } {
    const s = Math.sin(phiRad);
    const w = 1 - e2 * s * s;
    const N = a / Math.sqrt(w);
    const M = (a * (1 - e2)) / (w * Math.sqrt(w));
    return { M, N };
}

/**
 * Достаёт (a, e²) из проекции или из аргумента options.
 */
function resolveEllipsoid(proj: DistortionProjection | null, options: DistortionOptions): { a: number; e2: number } {
    const manual = options.ellipsoid;
    const src = manual ?? proj?.ellipsoid;
    let a = NaN;
    let e2 = NaN;
    if (src) {
        a = src.a;
        if ((src as any).e2 != null) {
            e2 = (src as any).e2;
        } else if ((src as any).b != null && src.a > 0) {
            const f = (src.a - (src as any).b) / src.a;
            e2 = 2 * f - f * f;
        }
    }
    if (!(a > 0)) {
        a = proj?.meanRadius > 0 ? proj.meanRadius : WGS84_A;
        e2 = 0;                                     // сфера, если без параметров
    }
    if (!Number.isFinite(e2)) {
        e2 = proj?.ellipsoid?.e2 ?? (proj?.meanRadius > 0 ? 0 : WGS84_E2);
    }
    return { a, e2 };
}

/**
 * Оценка искажений проекции в точке (lon, lat).
 *
 * Возвращает `null`, если проекция в этой точке не определена
 * (NaN-координаты, полюс, где параллель вырождается в точку, и т.п.).
 *
 * @param proj  Проекция с методом `fromLonLat([lon, lat]) → [x, y]`.
 * @param lon   Долгота, градусы.
 * @param lat   Широта, градусы.
 * @param options Шаги дифференцирования и (необязательно) эллипсоид.
 */
export function distortionAt(
    proj: DistortionProjection | null,
    lon: number,
    lat: number,
    options: DistortionOptions = {}
): DistortionResult | null {
    if (!proj || typeof proj.fromLonLat !== 'function') return null;
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
    if (Math.abs(lat) >= 90) return null;           // полюс: параллель — точка, n не определён

    const dLon = options.dLonDeg ?? DEFAULT_DLON_DEG;
    const dLat = options.dLatDeg ?? DEFAULT_DLAT_DEG;

    // Якобиан численно, центральными разностями в градусах.
    // [x, y] в единицах проекции; d/dλ, d/dφ — на градус.
    // Для производных берём проекцию БЕЗ клампа широты: иначе за пределом домена
    // (Меркатор, ±85.05°) разность по широте вырождается в ноль.
    const fwd = typeof (proj as any).fromLonLatUnclamped === 'function'
        ? (ll: [number, number]) => (proj as any).fromLonLatUnclamped(ll)
        : (ll: [number, number]) => proj.fromLonLat(ll);
    const pLonLo = fwd([lon - dLon, lat]);
    const pLonHi = fwd([lon + dLon, lat]);
    const pLatLo = fwd([lon, lat - dLat]);
    const pLatHi = fwd([lon, lat + dLat]);

    if (!pLonLo || !pLonHi || !pLatLo || !pLatHi) return null;
    for (const p of [pLonLo, pLonHi, pLatLo, pLatHi]) {
        if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
    }

    const dLonRad = (dLon * 2) * Math.PI / 180;
    const dLatRad = (dLat * 2) * Math.PI / 180;

    // Производные по РАДИАНАМ (длины на карте на радиан).
    const xLam = (pLonHi[0] - pLonLo[0]) / dLonRad;
    const yLam = (pLonHi[1] - pLonLo[1]) / dLonRad;
    const xPhi = (pLatHi[0] - pLatLo[0]) / dLatRad;
    const yPhi = (pLatHi[1] - pLatLo[1]) / dLatRad;

    const { a: ellA, e2 } = resolveEllipsoid(proj, options);
    const phiRad = lat * Math.PI / 180;
    const { M, N } = curvatureRadii(phiRad, ellA, e2);
    const cosLat = Math.cos(phiRad);
    if (Math.abs(cosLat) < MIN_COS_LAT) return null;

    // Эталонные длины на поверхности Земли на радиан.
    const groundLam = N * cosLat;   // дуга параллели на радиан долготы
    const groundPhi = M;            // дуга меридиана на радиан широты

    // Частные масштабы (безразмерные, в долях главного).
    const xScale = xLam / groundLam;   // масштаб вдоль параллели
    const yScale = yPhi / groundPhi;   // масштаб вдоль меридиана (при осевых координатах)
    const m = Math.hypot(xPhi / groundPhi, yPhi / groundPhi);   // по меридиану
    const n = Math.hypot(xLam / groundLam, yLam / groundLam);   // по параллели

    // Косинус угла между направлениями меридиана и параллели на карте.
    const dot = (xLam * xPhi + yLam * yPhi);
    const denomTheta = (m * groundPhi) * (n * groundLam);
    const cosTheta = denomTheta > 0 ? dot / denomTheta : 0;
    const thetaRad = Math.acos(Math.max(-1, Math.min(1, cosTheta)));
    const theta = thetaRad * 180 / Math.PI;
    const epsilon = Math.abs(theta - 90);

    // Площадь: отношение элемента площади карты к элементу на эллипсоиде.
    const areaMap = Math.abs(xLam * yPhi - xPhi * yLam);
    const areaGround = groundLam * groundPhi;
    const p = areaGround > 0 ? areaMap / areaGround : NaN;

    // Главные масштабы из системы:
    //   a² + b² = m² + n²
    //   a·b     = p
    const sumSq = m * m + n * n;
    const ab = p;
    const disc = Math.max(0, sumSq * sumSq - 4 * ab * ab);
    const a2 = (sumSq + Math.sqrt(disc)) / 2;
    const b2 = (sumSq - Math.sqrt(disc)) / 2;
    const aMaj = Math.sqrt(Math.max(0, a2));
    const bMin = Math.sqrt(Math.max(0, b2));

    // Конформная проекция: a = b с точностью до численного шума. Порог убирает
    // паразитный ω ≈ 1e-6° и k ≈ 1 + 1e-8, которые дают конечные разности.
    const asb = aMaj + bMin;
    const ellipRatio = asb > 0 ? (aMaj - bMin) / asb : 0;
    // Порог 1e-7: численный шум центральных разностей даёт (a−b)/(a+b) ~1e-8
    // даже у строго конформной проекции. Настоящие искажения углов
    // (ω > 1e-5°) этот порог не затрагивает.
    const isConformal = Math.abs(ellipRatio) < 1e-7;

    const omega = bMin > 0
        ? 2 * Math.asin(Math.max(-1, Math.min(1, isConformal ? 0 : ellipRatio))) * 180 / Math.PI
        : NaN;
    const formK = bMin > 0 ? (isConformal ? 1 : aMaj / bMin) : NaN;

    // Направление наибольшего масштаба: угол α0 между меридианом и осью a.
    // Считается по СЫРОЙ метрике карты (E, F, G), а не по нормированным m, n:
    // нормировка к эллипсоиду сжимает оси по-разному в разных широтах и
    // поворачивает главные направления.
    const alpha0 = computeAlpha0(xLam, yLam, xPhi, yPhi, groundLam, groundPhi);

    const areaPercent = Number.isFinite(p) ? (Math.sqrt(Math.abs(p)) - 1) * 100 : NaN;

    return {
        lon,
        lat,
        m,
        n,
        a: aMaj,
        b: bMin,
        theta,
        epsilon,
        omega,
        p,
        k: formK,
        alpha0,
        areaPercent,
        omegaDeg: omega,
        M,
        N,
        cosLat,
    };
}

/**
 * Угол α0 между направлением наибольшего масштаба и меридианом,
 * измеренный В ПЛОСКОСТИ КАРТЫ.
 *
 * Частный масштаб в направлении единичного вектора u (в плоскости карты)
 * равен |S·J⁻¹·u|, где J — якобиан карты, S = diag(N·cosφ, M) — метрика
 * поверхности Земли. Квадрат масштаба — квадратичная форма
 *
 *     Q(u) = uᵀ · (J⁻¹)ᵀ S² J⁻¹ · u,
 *
 * а её максимум — наибольшее собственное значение матрицы T = (J⁻¹)ᵀ S² J⁻¹.
 * Собственный вектор этого значения и есть направление наибольшего масштаба;
 * угол между ним и образом меридиана на карте — искомый α0.
 *
 * Именно так эллипс искажений ориентируется «от касательной к меридиану»
 * в картографии: угол берётся в плоскости карты, а не в параметрических
 * координатах (иначе при косых сетках угол получается неверным).
 *
 * @returns Угол от меридиана до оси наибольшего масштаба, градусы 0..90.
 *          При вырожденном якобиане — 0.
 */
function computeAlpha0(
    xLam: number, yLam: number,
    xPhi: number, yPhi: number,
    groundLam: number, groundPhi: number,
): number {
    // J = [[xLam, xPhi], [yLam, yPhi]]
    const det = xLam * yPhi - xPhi * yLam;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-300) return 0;
    if (!Number.isFinite(groundLam) || !Number.isFinite(groundPhi)
        || !(groundLam > 0) || !(groundPhi > 0)) return 0;

    // J⁻¹ = 1/det · [[yPhi, −xPhi], [−yLam, xLam]]
    const i00 = yPhi / det, i01 = -xPhi / det;
    const i10 = -yLam / det, i11 = xLam / det;

    // S² = diag(groundLam², groundPhi²).
    const sl = groundLam * groundLam;
    const sp = groundPhi * groundPhi;

    // (J⁻¹)ᵀ S² = [[i00·sl, i10·sp], [i01·sl, i11·sp]] — транспонирование ЗДЕСЬ,
    // иначе произведение несимметрично и «собственные значения» теряют смысл.
    const a00 = i00 * sl, a01 = i10 * sp;
    const a10 = i01 * sl, a11 = i11 * sp;

    // T = (J⁻¹)ᵀ S² J⁻¹  (симметричная).
    const t00 = a00 * i00 + a01 * i10;
    const t01 = a00 * i01 + a01 * i11;
    const t11 = a10 * i01 + a11 * i11;

    const tt = (t00 + t11) / 2;
    const detT = t00 * t11 - t01 * t01;
    const disc = Math.sqrt(Math.max(0, tt * tt - detT));
    // ВНИМАНИЕ: T = (S·J⁻¹)ᵀ (S·J⁻¹) содержит 1/scale² — потому что S·J⁻¹
    // переводит метры карты в МЕТРЫ НА ПОВЕРХНОСТИ, то есть 1/масштаб.
    // Значит наибольший масштаб — у МИНИМАЛЬНОГО собственного значения.
    const lSel = tt - disc;

    // Собственный вектор для lSel: (t00 − λ)·u + t01·v = 0.
    let u: number, v: number;
    const scaleT = Math.max(Math.abs(t00), Math.abs(t11), Math.abs(t01));
    if (Math.abs(t01) > 1e-12 * scaleT) {
        u = t01;
        v = lSel - t00;
    } else {
        // Сетка ортогональна на карте (t01 ≈ 0): главная ось совпадает
        // с одной из осей сетки — берём ту, где масштаб больше.
        u = t00 <= t11 ? 1 : 0;
        v = t00 <= t11 ? 0 : 1;
    }
    const cn = Math.hypot(u, v);
    if (!(cn > 0)) return 0;
    u /= cn;
    v /= cn;

    // Направление меридиана на карте — образ вектора ∂/∂φ.
    const mNorm = Math.hypot(xPhi, yPhi);
    if (!(mNorm > 0)) return 0;
    const cosA = (u * xPhi + v * yPhi) / mNorm;
    const deg = Math.acos(Math.max(-1, Math.min(1, Math.abs(cosA)))) * 180 / Math.PI;
    return Number.isFinite(deg) ? deg : 0;
}

/**
 * Оценка искажений для набора точек (сетка или произвольный список).
 *
 * Полезно для построения тепловых карт: одна точка на ячейку.
 *
 * @param proj Проекция.
 * @param lons, lats Массивы долгот и широт одинаковой длины.
 */
export function distortionsAt(
    proj: DistortionProjection | null,
    lons: number[],
    lats: number[],
    options: DistortionOptions = {}
): (DistortionResult | null)[] {
    const out: (DistortionResult | null)[] = [];
    const n = Math.min(lons.length, lats.length);
    for (let i = 0; i < n; i++) {
        out.push(distortionAt(proj, lons[i], lats[i], options));
    }
    return out;
}

/**
 * Сетка долгот/широт для тепловой карты.
 *
 * @param lonMin, lonMax, latMin, latMax Границы в градусах.
 * @param countLon, countLat Количество точек по каждой оси (≥ 2).
 */
export function buildGrid(
    lonMin: number, lonMax: number, latMin: number, latMax: number,
    countLon: number, countLat: number
): { lons: number[]; lats: number[] } {
    const nx = Math.max(2, Math.floor(countLon));
    const ny = Math.max(2, Math.floor(countLat));
    const lons: number[] = [];
    const lats: number[] = [];
    for (let j = 0; j < ny; j++) {
        const lat = latMin + (latMax - latMin) * j / (ny - 1);
        for (let i = 0; i < nx; i++) {
            const lon = lonMin + (lonMax - lonMin) * i / (nx - 1);
            lons.push(lon);
            lats.push(lat);
        }
    }
    return { lons, lats };
}

/**
 * Параметры эллипса искажений (Тиссо) для рисования.
 *
 * Возвращает полуоси в единицах «радиус = 1 в масштабе главного» и угол
 * поворота от меридиана — то, что нужно для `ctx.ellipse()` или Canvas.
 * В системе координат карты: ось Y направлена на север (к меридиану).
 */
export function tissotEllipse(res: DistortionResult): {
    /** Полуось наибольшего масштаба a. */
    a: number;
    /** Полуось наименьшего масштаба b. */
    b: number;
    /** Угол поворота большой оси от оси Y (меридиана), радианы. */
    rotationRad: number;
    /** Площадь эллипса (π·a·b) — равна p·π для окружности радиуса 1. */
    area: number;
} | null {
    if (!res) return null;
    const { a, b, alpha0 } = res;
    if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(alpha0)) return null;
    return {
        a,
        b,
        rotationRad: alpha0 * Math.PI / 180,
        area: Math.PI * a * b,
    };
}

/**
 * Текстовое описание искажений — удобно для подписей и проверок.
 */
export function describeDistortion(res: DistortionResult | null): string {
    if (!res) return 'искажения не определены';
    const f = (v: number, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : '—');
    return [
        `m=${f(res.m)}`, `n=${f(res.n)}`,
        `p=${f(res.p)}`, `ω=${f(res.omega, 2)}°`,
        `k=${f(res.k)}`, `a=${f(res.a)}`, `b=${f(res.b)}`,
    ].join(' ');
}
