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
import { eiryReduced, eiryHistorical, eiryAllDirections, eiryKavraisky, jordanAllDirections, jordanArea, jordanKavraiskyAllDirections, chebyshevLog, } from './DistortionCriteria.js';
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
/**
 * Верхние пределы по умолчанию. За ними картография уже не работает, и без предела
 * одно значение у полюса растягивает шкалу на всю карту. Значения выше предела
 * клампятся к нему (а не становятся пустотой).
 */
export const SCALE_MAX_DEFAULT = 10; // частный масштаб: до 10× растяжения
export const ANGLE_MAX_DEFAULT = 90; // искажение углов, градусы
/**
 * Поле искажений с кэшем на грубой сетке. Значения считаются на сетке `coarse × coarse`
 * по `bounds` один раз, а в произвольной точке — билинейная интерполяция.
 * Нужна, потому что критерии по направлениям (интеграл по азимуту) дороги:
 * считать их в каждом узле тепловой карты — минуты работы.
 */
export function distortionField(projection, opts = {}) {
    const exact = distortionFieldExact(projection, opts);
    const coarse = opts.coarse ?? 90;
    const b = opts.bounds ?? { lonMin: -180, lonMax: 180, latMin: -89.9, latMax: 89.9 };
    const W = Math.max(2, Math.floor(coarse * 2)), H = Math.max(2, Math.floor(coarse));
    // Узлы грубой сетки: строки от юга к северу, как в HeatmapGrid.
    const vals = new Float64Array(W * H);
    const dLon = (b.lonMax - b.lonMin) / (W - 1);
    const dLat = (b.latMax - b.latMin) / (H - 1);
    for (let y = 0; y < H; y++) {
        const lat = b.latMin + y * dLat;
        for (let x = 0; x < W; x++) {
            const v = exact(b.lonMin + x * dLon, lat);
            vals[y * W + x] = (v === null || !Number.isFinite(v)) ? NaN : v;
        }
    }
    return (lon, lat) => {
        if (!Number.isFinite(lon) || !Number.isFinite(lat))
            return null;
        if (lon < b.lonMin || lon > b.lonMax || lat < b.latMin || lat > b.latMax)
            return null;
        const fx = (lon - b.lonMin) / dLon, fy = (lat - b.latMin) / dLat;
        const x0 = Math.min(W - 2, Math.floor(fx)), y0 = Math.min(H - 2, Math.floor(fy));
        const tx = fx - x0, ty = fy - y0;
        const v00 = vals[y0 * W + x0], v10 = vals[y0 * W + x0 + 1];
        const v01 = vals[(y0 + 1) * W + x0], v11 = vals[(y0 + 1) * W + x0 + 1];
        if (Number.isNaN(v00) || Number.isNaN(v10) || Number.isNaN(v01) || Number.isNaN(v11))
            return null;
        return (1 - ty) * ((1 - tx) * v00 + tx * v10) + ty * ((1 - tx) * v01 + tx * v11);
    };
}
/** Поле искажений в точке (без кэша) — для точного расчёта и проверок. */
export function distortionFieldExact(projection, opts = {}) {
    const metric = opts.metric ?? 'total';
    const omegaRef = opts.omegaRef ?? 45;
    const scaleMax = opts.scaleMax ?? SCALE_MAX_DEFAULT;
    const angleMax = opts.angleMax ?? ANGLE_MAX_DEFAULT;
    const dOpts = { dLonDeg: opts.dLonDeg, dLatDeg: opts.dLatDeg };
    return (lon, lat) => {
        const r = distortionAt(projection, lon, lat, dOpts);
        if (!r)
            return null;
        switch (metric) {
            // Частный масштаб в точке: h = √(m·n) = √p. 1 — без искажения,
            // меньше 1 — сжатие, больше 1 — растяжение.
            case 'scale': return Math.min(scaleMax, Math.sqrt(Math.max(0, r.p)));
            case 'm': return Math.min(scaleMax, r.m);
            case 'n': return Math.min(scaleMax, r.n);
            case 'angles': return Math.min(angleMax, r.omega);
            // Критерии оптимальности (учебник): локальные меры по главным масштабам a, b.
            case 'eiry-reduced': return eiryReduced(r.a, r.b);
            case 'eiry-historical': return eiryHistorical(r.a, r.b);
            case 'eiry-all': return eiryAllDirections(r.a, r.b);
            case 'eiry-kavraisky': return eiryKavraisky(r.a, r.b);
            case 'jordan-all': return jordanAllDirections(r.a, r.b);
            case 'jordan-area': return jordanArea(r.a, r.b);
            case 'jordan-kavraisky': return jordanKavraiskyAllDirections(r.a, r.b);
            case 'chebyshev': return chebyshevLog(r.a, r.b);
            case 'shape': return Math.abs(r.k - 1);
            // Устаревшая эмпирическая метрика (отношение площадей −1). Оставлена для совместимости;
            // клампится, иначе у полюсов даёт сотни тысяч и растягивает шкалу.
            case 'area': return Math.min(scaleMax * scaleMax, Math.abs(r.p - 1));
            case 'total': {
                // Смешиваем искажение масштаба и углов. Углы клампятся, масштаб — тоже.
                const h = Math.min(scaleMax, Math.sqrt(Math.max(0, r.p)));
                const dh = h - 1;
                const dw = Math.min(angleMax, r.omega) / omegaRef;
                return Math.sqrt(dh * dh + dw * dw);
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
    const softness = Math.min(1, Math.max(0, opts.softness ?? 0.5));
    // Крутизна гаусса: 0 → почти плоско (a→0), 1 → узкий пик.
    const a = 0.5 + 6 * softness;
    const gaussEdge = Math.exp(-a); // значение гаусса на радиусе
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
            const t = d / radius; // 0 в центре, 1 на радиусе
            let k;
            if (kernel === 'linear') {
                k = 1 - t;
            }
            else if (kernel === 'constant') {
                k = 1;
            }
            else {
                // Гаусс, сдвинутый и нормированный так, что на радиусе он строго 0:
                // нет обрыва — край гаснет плавно.
                k = (Math.exp(-a * t * t) - gaussEdge) / (1 - gaussEdge);
            }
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
/**
 * Суммарная заливка полигонов: значение в точке = сумма весов всех полигонов,
 * которые её покрывают (с учётом дыр). Полигон — «огромный маркер» произвольной формы.
 */
export function polygonCoverField(polygons) {
    const items = polygons.map(pg => {
        const outer = pg.rings[0] ?? [];
        let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
        for (const [lon, lat] of outer) {
            if (lon < minLon)
                minLon = lon;
            if (lon > maxLon)
                maxLon = lon;
            if (lat < minLat)
                minLat = lat;
            if (lat > maxLat)
                maxLat = lat;
        }
        return { outer, holes: pg.rings.slice(1), w: pg.weight, minLon, maxLon, minLat, maxLat };
    });
    return (lon, lat) => {
        let sum = 0, hit = false;
        for (const it of items) {
            if (lon < it.minLon || lon > it.maxLon || lat < it.minLat || lat > it.maxLat)
                continue;
            if (pointInRing(lon, lat, it.outer) && !isInHoles(lon, lat, it.holes)) {
                sum += it.w;
                hit = true;
            }
        }
        return hit ? sum : null;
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
