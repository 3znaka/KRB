// @ts-nocheck
/**
 * Источники данных для тепловых карт: функции `value(lon, lat) → number|null`.
 *
 * Тепловая карта не завязана на конкретный тип данных: слой `HeatmapLayer`
 * принимает любую функцию, возвращающую число для точки. Здесь собраны
 * готовые источники для типовых задач:
 *
 *  - `distortionField` — искажения проекции (площадь, углы, форма);
 *  - `pointsField`     — плотность маркеров (KD-подобная сетка, ядра);
 *  - `polygonsField`   — агрегаты по полигонам (значение внутри контура).
 *
 * Любой из них можно передать в `HeatmapLayer` или скомбинировать.
 *
 * @module HeatmapSources
 */

import { distortionAt } from './Distortion.js';

/** Функция поля: значение в точке или `null` (нет данных). */
export type FieldFn = (lon: number, lat: number) => number | null;

/** Проекция в формате `Distortion.distortionAt`. */
export interface ProjectionLike {
    fromLonLat(coord: number[]): number[];
    ellipsoid?: any;
    meanRadius?: number;
    code?: string;
}

/* ================================================================
   Искажения проекций
   ================================================================ */

/**
 * Какая характеристика искажения берётся как «значение» тепловой карты.
 *
 * - `area`   — искажение площади, насколько локальный масштаб площади
 *              отличается от 1. Считается как `|p − 1|`, т.е. 0 — нет искажений.
 *              Берём отклонение от единицы, а не само `p`: у равновеликих
 *              проекций `p = 1` по всему полю, и карта была бы равномерной.
 * - `angles` — наибольшее искажение углов ω, градусы (0 — конформно).
 * - `shape`  — искажение форм `|k − 1|` (0 — конформно).
 * - `scale`  — отклонение масштаба площади от 1 (то же, что `area`, но по `p`).
 * - `m`      — масштаб по меридиану.
 * - `n`      — масштаб по параллели.
 * - `total`  — обобщённая степень искажения: комбинация площади и углов,
 *              `sqrt((p−1)² + (ω/ω_ref)²)`, нормированная так, чтобы
 *              равнопромежуточные и конформные проекции были различимы.
 */
export type DistortionMetric = 'area' | 'angles' | 'shape' | 'scale' | 'm' | 'n' | 'total';

export interface DistortionFieldOptions {
    /** Какая характеристика искажения. По умолчанию `total`. */
    metric?: DistortionMetric;
    /** Опорное значение ω для `total`, градусы. По умолчанию 45. */
    omegaRef?: number;
    /** Собственные шаги дифференцирования в `distortionAt`. */
    dLonDeg?: number;
    dLatDeg?: number;
}

/**
 * Источник поля искажений для заданной проекции.
 *
 * Значение `null` означает, что проекция в точке не определена
 * (за пределами домена, на полюсе).
 *
 * @param projection Проекция (с `fromLonLat`).
 * @param opts Какая метрика искажения считается.
 * @returns Функция поля.
 */
export function distortionField(
    projection: ProjectionLike | null,
    opts: DistortionFieldOptions = {},
): FieldFn {
    const metric = opts.metric ?? 'total';
    const omegaRef = opts.omegaRef ?? 45;
    const dOpts = { dLonDeg: opts.dLonDeg, dLatDeg: opts.dLatDeg };

    return (lon: number, lat: number): number | null => {
        const r = distortionAt(projection, lon, lat, dOpts);
        if (!r) return null;
        switch (metric) {
            case 'area':   return Math.abs(r.p - 1);
            case 'angles': return r.omega;
            case 'shape':  return Math.abs(r.k - 1);
            case 'scale':  return r.p;
            case 'm':      return r.m;
            case 'n':      return r.n;
            case 'total': {
                // Смешиваем искажение площади и углов в единую меру.
                // √((p−1)² + (ω/ω_ref)²): 0 — идеальная проекция,
                // растёт и при растяжении площади, и при искривлении углов.
                const da = r.p - 1;
                const dw = r.omega / omegaRef;
                return Math.sqrt(da * da + dw * dw);
            }
            default: return null;
        }
    };
}

/** Подписи метрик — для легенды и UI. */
export const DISTORTION_METRIC_LABELS: Record<DistortionMetric, string> = {
    area: 'Искажение площади',
    angles: 'Искажение углов',
    shape: 'Искажение форм',
    scale: 'Масштаб площади',
    m: 'Масштаб по меридиану',
    n: 'Масштаб по параллели',
    total: 'Общая степень искажения',
};

/* ================================================================
   Маркеры (точечные объекты)
   ================================================================ */

export interface HeatPoint {
    lon: number;
    lat: number;
    /** Вес точки (по умолчанию 1). */
    weight?: number;
}

export interface PointsFieldOptions {
    /**
     * Радиус влияния точки, километры. По умолчанию 300.
     * Значение задаёт, насколько широко размазывается точка.
     */
    radiusKm?: number;
    /** Функция ядра. По умолчанию гауссова. */
    kernel?: 'gaussian' | 'linear' | 'constant';
    /** Нормировать так, чтобы максимум был 1. По умолчанию true. */
    normalize?: boolean;
    /**
     * Приводить площадь к «настоящей»: у каждой клетки сетки учитывается
     * её реальная площадь, чтобы у полюсов плотность не завышалась.
     * По умолчанию true.
     */
    areaWeighted?: boolean;
}

/**
 * Плотность маркеров как непрерывное поле (kernel density estimation).
 *
 * Для каждой точки поля складываем вклад всех маркеров с учётом расстояния
 * (по гаверсинусу, в километрах) и веса. Результат — «популярность» места.
 *
 * Это типичная задача тепловой карты: города, происшествия, продажи.
 */
export function pointsField(points: HeatPoint[], opts: PointsFieldOptions = {}): FieldFn {
    const radius = opts.radiusKm ?? 300;
    const kernel = opts.kernel ?? 'gaussian';
    const areaWeighted = opts.areaWeighted !== false;
    const R = 6371;                                     // км

    // Предвычисляем веса и широтные поправки.
    const pts = points
        .filter(p => p && Number.isFinite(p.lon) && Number.isFinite(p.lat))
        .map(p => ({
            lon: p.lon,
            lat: p.lat,
            w: Number.isFinite(p.weight) ? p.weight : 1,
        }));

    // Максимум для нормировки считаем один раз по сетке точек
    // (грубая оценка на подвыборке, чтобы не гонять O(P²)).
    let peak = 0;

    const valueAt = (lon: number, lat: number): number => {
        let sum = 0;
        const cosLat = Math.cos(lat * Math.PI / 180);
        for (const p of pts) {
            // Быстрый отсев: точки далеко по долготе с учётом сжатия
            // параллелей не могут попасть в радиус.
            const dLon = Math.abs(p.lon - lon);
            if (dLon > 180) continue;
            const quick = dLon * 111 * Math.max(0.01, cosLat);
            if (quick > radius * 1.5) continue;

            const d = haversineKm(p.lon, p.lat, lon, lat, R);
            if (d > radius) continue;

            let k;
            if (kernel === 'linear') k = 1 - d / radius;
            else if (kernel === 'constant') k = 1;
            else k = Math.exp(-0.5 * (d / (radius / 2)) ** 2);
            sum += p.w * k;
        }
        if (areaWeighted && cosLat > 1e-6) {
            // У полюсов клетки сетки в реальности уже: делим на cos,
            // чтобы плотность не раздувалась.
            sum /= Math.max(0.02, cosLat);
        }
        return sum;
    };

    if (opts.normalize !== false && pts.length > 0) {
        // Оценка пика: берём несколько точек и их окрестности.
        const sample = pts
            .filter((_, i) => i % Math.max(1, Math.floor(pts.length / 40)) === 0)
            .slice(0, 40);
        for (const p of sample) {
            const v = valueAt(p.lon, p.lat);
            if (v > peak) peak = v;
        }
    }

    return (lon: number, lat: number): number | null => {
        const v = valueAt(lon, lat);
        if (opts.normalize !== false && peak > 0) return v / peak;
        return v;
    };
}

/** Расстояние по сфере (км). */
function haversineKm(lon1: number, lat1: number, lon2: number, lat2: number, R: number): number {
    const p = Math.PI / 180;
    const dLat = (lat2 - lat1) * p;
    let dLon = (lon2 - lon1) * p;
    if (dLon > Math.PI) dLon -= 2 * Math.PI;
    if (dLon < -Math.PI) dLon += 2 * Math.PI;
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * p) * Math.cos(lat2 * p) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/* ================================================================
   Полигоны
   ================================================================ */

export type Ring = [number, number][];

export interface HeatPolygon {
    /** Внешний контур: массив [lon, lat]. */
    ring: Ring;
    /** Значение для этого полигона. */
    value: number;
    /** Необязательные «дыры» (полигонов без значения). */
    holes?: Ring[];
}

export interface PolygonsFieldOptions {
    /**
     * Значение для точек вне всех полигонов. По умолчанию `null`
     * (прозрачный фон — на карте видны только сами полигоны).
     */
    outside?: number | null;
    /**
     * Сглаживать края в километрах: значение «растекается» наружу контура.
     * По умолчанию 0 — брать только строго внутри.
     */
    featherKm?: number;
}

/**
 * Тепловая карта по полигонам (choropleth, но как непрерывное поле).
 *
 * Внутри каждого полигона значение постоянное, на границах — при
 * `featherKm > 0` плавный переход наружу. Годится для карт
 * «по районам/странам/муниципалитетам».
 */
export function polygonsField(polygons: HeatPolygon[], opts: PolygonsFieldOptions = {}): FieldFn {
    const outside = opts.outside === undefined ? null : opts.outside;
    const feather = opts.featherKm ?? 0;
    const R = 6371;

    // Предвычисляем bbox каждого полигона.
    const items = polygons.map(pg => {
        let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
        for (const [lon, lat] of pg.ring) {
            if (lon < minLon) minLon = lon;
            if (lon > maxLon) maxLon = lon;
            if (lat < minLat) minLat = lat;
            if (lat > maxLat) maxLat = lat;
        }
        return { pg, minLon, maxLon, minLat, maxLat };
    });

    return (lon: number, lat: number): number | null => {
        let best: HeatPolygon | null = null;
        let bestDist = Infinity;

        for (const it of items) {
            // Точная проверка внутри контура.
            if (lon >= it.minLon && lon <= it.maxLon && lat >= it.minLat && lat <= it.maxLat) {
                if (pointInRing(lon, lat, it.pg.ring) && !isInHoles(lon, lat, it.pg.holes)) {
                    return it.pg.value;
                }
            }
            if (feather > 0) {
                const d = distanceToRingKm(lon, lat, it.pg.ring, R);
                if (d < bestDist) { bestDist = d; best = it.pg; }
            }
        }

        if (feather > 0 && best && bestDist <= feather) {
            // Линейный спад от контура наружу.
            const t = 1 - bestDist / feather;
            const base = outside ?? 0;
            return base + (best.value - base) * t;
        }
        return outside;
    };
}

/** Точка внутри замкнутого кольца (ray casting). */
function pointInRing(lon: number, lat: number, ring: Ring): boolean {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i][0], yi = ring[i][1];
        const xj = ring[j][0], yj = ring[j][1];
        if (((yi > lat) !== (yj > lat)) &&
            (lon < (xj - xi) * (lat - yi) / (yj - yi) + xi)) {
            inside = !inside;
        }
    }
    return inside;
}

function isInHoles(lon: number, lat: number, holes?: Ring[]): boolean {
    if (!holes) return false;
    for (const h of holes) if (pointInRing(lon, lat, h)) return true;
    return false;
}

/** Приближённое расстояние от точки до контура (км) по сферической формуле. */
function distanceToRingKm(lon: number, lat: number, ring: Ring, R: number): number {
    let best = Infinity;
    const p = Math.PI / 180;
    const cosLat = Math.cos(lat * p);
    for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        // Локальная плоская аппроксимация вокруг точки — достаточно для
        // малых расстояний и оценок.
        const ax = (a[0] - lon) * p * cosLat * R;
        const ay = (a[1] - lat) * p * R;
        const bx = (b[0] - lon) * p * cosLat * R;
        const by = (b[1] - lat) * p * R;
        const dx = bx - ax, dy = by - ay;
        const len2 = dx * dx + dy * dy;
        let t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        const d = Math.hypot(ax + dx * t, ay + dy * t);
        if (d < best) best = d;
    }
    return best;
}