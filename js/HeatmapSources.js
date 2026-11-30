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
export function distortionField(projection, opts = {}) {
    const metric = opts.metric ?? 'total';
    const omegaRef = opts.omegaRef ?? 45;
    const dOpts = { dLonDeg: opts.dLonDeg, dLatDeg: opts.dLatDeg };
    return (lon, lat) => {
        const r = distortionAt(projection, lon, lat, dOpts);
        if (!r)
            return null;
        switch (metric) {
            case 'area': return Math.abs(r.p - 1);
            case 'angles': return r.omega;
            case 'shape': return Math.abs(r.k - 1);
            case 'scale': return r.p;
            case 'm': return r.m;
            case 'n': return r.n;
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
export const DISTORTION_METRIC_LABELS = {
    area: 'Искажение площади',
    angles: 'Искажение углов',
    shape: 'Искажение форм',
    scale: 'Масштаб площади',
    m: 'Масштаб по меридиану',
    n: 'Масштаб по параллели',
    total: 'Общая степень искажения',
};
/**
 * Плотность маркеров как непрерывное поле (kernel density estimation).
 *
 * Для каждой точки поля складываем вклад всех маркеров с учётом расстояния
 * (по гаверсинусу, в километрах) и веса. Результат — «популярность» места.
 *
 * Это типичная задача тепловой карты: города, происшествия, продажи.
 */
export function pointsField(points, opts = {}) {
    const radius = opts.radiusKm ?? 300;
    const kernel = opts.kernel ?? 'gaussian';
    const areaWeighted = opts.areaWeighted !== false;
    const R = 6371; // км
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
    const valueAt = (lon, lat) => {
        let sum = 0;
        const cosLat = Math.cos(lat * Math.PI / 180);
        for (const p of pts) {
            // Быстрый отсев: точки далеко по долготе с учётом сжатия
            // параллелей не могут попасть в радиус.
            const dLon = Math.abs(p.lon - lon);
            if (dLon > 180)
                continue;
            const quick = dLon * 111 * Math.max(0.01, cosLat);
            if (quick > radius * 1.5)
                continue;
            const d = haversineKm(p.lon, p.lat, lon, lat, R);
            if (d > radius)
                continue;
            let k;
            if (kernel === 'linear')
                k = 1 - d / radius;
            else if (kernel === 'constant')
                k = 1;
            else
                k = Math.exp(-0.5 * (d / (radius / 2)) ** 2);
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
            if (v > peak)
                peak = v;
        }
    }
    return (lon, lat) => {
        const v = valueAt(lon, lat);
        if (opts.normalize !== false && peak > 0)
            return v / peak;
        return v;
    };
}
/** Расстояние по сфере (км). */
function haversineKm(lon1, lat1, lon2, lat2, R) {
    const p = Math.PI / 180;
    const dLat = (lat2 - lat1) * p;
    let dLon = (lon2 - lon1) * p;
    if (dLon > Math.PI)
        dLon -= 2 * Math.PI;
    if (dLon < -Math.PI)
        dLon += 2 * Math.PI;
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * p) * Math.cos(lat2 * p) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
/**
 * Тепловая карта по полигонам (choropleth, но как непрерывное поле).
 *
 * Внутри каждого полигона значение постоянное, на границах — при
 * `featherKm > 0` плавный переход наружу. Годится для карт
 * «по районам/странам/муниципалитетам».
 */
export function polygonsField(polygons, opts = {}) {
    const outside = opts.outside === undefined ? null : opts.outside;
    const feather = opts.featherKm ?? 0;
    const R = 6371;
    // Предвычисляем bbox каждого полигона.
    const items = polygons.map(pg => {
        let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
        for (const [lon, lat] of pg.ring) {
            if (lon < minLon)
                minLon = lon;
            if (lon > maxLon)
                maxLon = lon;
            if (lat < minLat)
                minLat = lat;
            if (lat > maxLat)
                maxLat = lat;
        }
        return { pg, minLon, maxLon, minLat, maxLat };
    });
    return (lon, lat) => {
        let best = null;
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
                if (d < bestDist) {
                    bestDist = d;
                    best = it.pg;
                }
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
function pointInRing(lon, lat, ring) {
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
function isInHoles(lon, lat, holes) {
    if (!holes)
        return false;
    for (const h of holes)
        if (pointInRing(lon, lat, h))
            return true;
    return false;
}
/** Приближённое расстояние от точки до контура (км) по сферической формуле. */
function distanceToRingKm(lon, lat, ring, R) {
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
        if (d < best)
            best = d;
    }
    return best;
}
