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
import { eiryReduced, eiryHistorical, eiryKavraisky, jordanAllDirections, jordanKavraiskyAllDirections, klingach, konusova } from './DistortionCriteria.js';
import { distortionAt } from './Distortion.js';
import { limitValue } from './DistortionField.js';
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
    const mode = opts.clamp ?? 'saturate';
    const angleMax = opts.angleMax ?? ANGLE_MAX_DEFAULT;
    const dOpts = { dLonDeg: opts.dLonDeg, dLatDeg: opts.dLatDeg };
    return (lon, lat) => {
        const r = distortionAt(projection, lon, lat, dOpts);
        if (!r)
            return null;
        switch (metric) {
            // Частный масштаб в точке: h = √(m·n) = √p. 1 — без искажения,
            // меньше 1 — сжатие, больше 1 — растяжение.
            case 'scale': return limitValue(Math.sqrt(Math.max(0, r.p)), scaleMax, mode);
            case 'm': return limitValue(r.m, scaleMax, mode);
            case 'n': return limitValue(r.n, scaleMax, mode);
            case 'angles': return limitValue(r.omega, angleMax, mode);
            // Критерии оптимальности (учебник): локальные меры по главным масштабам a, b.
            case 'eiry-reduced': return eiryReduced(r.a, r.b);
            case 'eiry-historical': return eiryHistorical(r.a, r.b);
            case 'eiry-kavraisky': return eiryKavraisky(r.a, r.b);
            case 'klingach': return klingach(r.a, r.b);
            case 'konusova': return konusova(r.a, r.b) * 180 / Math.PI;
            case 'jordan-all': return jordanAllDirections(r.a, r.b);
            case 'jordan-kavraisky': return jordanKavraiskyAllDirections(r.a, r.b);
            case 'shape': return Math.abs(r.k - 1);
            // Устаревшая эмпирическая метрика (отношение площадей −1). Оставлена для совместимости;
            // клампится, иначе у полюсов даёт сотни тысяч и растягивает шкалу.
            case 'area': return Math.min(scaleMax * scaleMax, Math.abs(r.p - 1));
            case 'total': {
                // Смешиваем искажение масштаба и углов. Углы клампятся, масштаб — тоже.
                const h = limitValue(Math.sqrt(Math.max(0, r.p)), scaleMax, mode);
                const dh = h - 1;
                const dw = limitValue(r.omega, angleMax, mode) / omegaRef;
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
 * Обратно взвешенные значения (IDW): значение в точке — средневзвешенное значений
 * точек в радиусе, вес = 1 / d^power. Точки без значения трактуются как вес 1.
 *
 * В отличие от KDE (плотность), IDW интерполирует *значение* атрибута: например,
 * среднюю температуру по метеостанциям. Точка с нулевым расстоянием отдаёт своё значение.
 */
/**
 * Радиус по умолчанию для IDW: среднее расстояние до ближайшего соседа × 2.5.
 * Точки перекрываются, и поле покрывает карту, а не островки вокруг точек.
 */
export function defaultIdwRadiusKm(points) {
    const pts = points.filter(p => Number.isFinite(p.lon) && Number.isFinite(p.lat));
    if (pts.length < 2)
        return 300;
    let sum = 0;
    for (const a of pts) {
        let best = Infinity;
        for (const b of pts) {
            if (a === b)
                continue;
            const d = haversineKm(a.lon, a.lat, b.lon, b.lat, 6371);
            if (d < best)
                best = d;
        }
        sum += best;
    }
    return Math.max(50, (sum / pts.length) * 2.5);
}
export function idwField(points, opts = {}) {
    const pts = points
        .filter(p => p && Number.isFinite(p.lon) && Number.isFinite(p.lat))
        .map(p => ({ lon: p.lon, lat: p.lat, v: Number.isFinite(p.weight) ? p.weight : 1 }));
    if (!pts.length)
        return () => null;
    const power = opts.power ?? 2;
    const R = 6371;
    // Классический Shepard: w_i = 1 / d^p, участвуют ВСЕ точки (как в QGIS по умолчанию).
    // Растр заполняется везде, где есть хоть одна точка; null — только при пустом наборе.
    // При d → 0 вес стремится к бесконечности, поэтому u(x) = u_i (формула из основания).
    return (lon, lat) => {
        let num = 0, den = 0;
        for (const p of pts) {
            const d = haversineKm(p.lon, p.lat, lon, lat, R);
            if (d < 1e-9)
                return p.v; // u(x) = u_i при d = 0
            const w = 1 / Math.pow(d, power);
            num += w * p.v;
            den += w;
        }
        return den > 0 ? num / den : null;
    };
}
/**
 * Накопление (count): суммарный вес точек в каждой ячейке квадратной сетки
 * размером `cellKm`. Ячейки — в градусах по широте и долготе с поправкой на cos(lat),
 * поэтому не вытягиваются у полюсов. Значение — сумма весов в ячейке, без сглаживания.
 */
export function countField(points, opts = {}) {
    const cellM = (opts.cellKm ?? 50) * 1000;
    // Квадратные ячейки в МЕТРАХ: переводим координаты в метрическую проекцию
    // (equirectangular, масштаб от средней широты данных) и режем её сеткой cellM × cellM.
    // Тогда ячейки — квадраты в проекции, а не трапеции из-за широты.
    const R = 6371000;
    const latRef = points.length ? points.reduce((s, p) => s + p.lat, 0) / points.length : 0;
    const kx = (Math.PI / 180) * R * Math.cos(latRef * Math.PI / 180);
    const ky = (Math.PI / 180) * R;
    const keyOf = (lon, lat) => {
        const cx = Math.floor((lon * kx) / cellM);
        const cy = Math.floor((lat * ky) / cellM);
        return `${cx}:${cy}`;
    };
    // density: ρ̂(c) = v̂(c) / S_c, S_c = cellM² (м²) → приводим к км² (÷1e6).
    const areaKm2 = (cellM * cellM) / 1e6;
    const scale = opts.density ? 1 / areaKm2 : 1;
    const cells = new Map();
    for (const p of points) {
        if (!p || !Number.isFinite(p.lon) || !Number.isFinite(p.lat))
            continue;
        const w = Number.isFinite(p.weight) ? p.weight : 1;
        const k = keyOf(p.lon, p.lat);
        cells.set(k, (cells.get(k) ?? 0) + w);
    }
    if (!cells.size)
        return () => null;
    // Пустая ячейка внутри охвата — ноль, а не null: накопление по определению нулевое.
    return (lon, lat) => {
        const v = cells.get(keyOf(lon, lat));
        return (v === undefined ? 0 : v) * scale;
    };
}
/**
 * Шестиугольная агрегация (hexbin): суммарный вес точек по шестиугольным ячейкам
 * «острой вершиной вверх» размером `cellKm` (расстояние между центрами соседей).
 * Для каждого узла возвращается сумма весов ячейки, в которую попадает узел.
 */
export function hexbinField(points, opts = {}) {
    const r = (opts.cellKm ?? 50) * 1000; // радиус шестиугольника, метры
    const aggregate = opts.aggregate ?? 'sum';
    const R = 6371000;
    // Проекция: локальная equirectangular в метрах относительно среднего масштаба
    // (cos широты берём от центра данных), чтобы гекс-сетка была единой для всех точек.
    const latRef = points.length
        ? points.reduce((s, p) => s + p.lat, 0) / points.length
        : 0;
    const kx = (Math.PI / 180) * R * Math.cos(latRef * Math.PI / 180);
    const ky = (Math.PI / 180) * R;
    const toXY = (lon, lat) => [lon * kx, lat * ky];
    // Pointy-top: решётка центров (вашей формулой), обратно — пиксель → (j, k).
    // x_c = 3/2·r·j, y_c = √3·r·(k + ½(j mod 2))  — здесь j — колонка, k — строка.
    // Обратное: j = round(x / (3/2·r)); k = round(y/(√3·r) − ½(j mod 2)).
    // Точное гексагональное отнесение — по ближайшему центру среди соседних кандидатов.
    const colOf = (x) => Math.round(x / (1.5 * r));
    const cellKeyOf = (x, y) => {
        const j0 = colOf(x);
        let best = '', bestD = Infinity;
        for (let j = j0 - 1; j <= j0 + 1; j++) {
            const xc = 1.5 * r * j;
            const kc = Math.round(y / (Math.sqrt(3) * r) - 0.5 * ((j % 2 + 2) % 2));
            for (let k = kc - 1; k <= kc + 1; k++) {
                const yc = Math.sqrt(3) * r * (k + 0.5 * ((j % 2 + 2) % 2));
                const d = (x - xc) ** 2 + (y - yc) ** 2;
                if (d < bestD) {
                    bestD = d;
                    best = `${j}:${k}`;
                }
            }
        }
        return best;
    };
    const keyOf = (lon, lat) => {
        const [x, y] = toXY(lon, lat);
        return cellKeyOf(x, y);
    };
    const sum = new Map();
    const cnt = new Map();
    for (const p of points) {
        if (!p || !Number.isFinite(p.lon) || !Number.isFinite(p.lat))
            continue;
        const w = Number.isFinite(p.weight) ? p.weight : 1;
        const k = keyOf(p.lon, p.lat);
        sum.set(k, (sum.get(k) ?? 0) + w);
        cnt.set(k, (cnt.get(k) ?? 0) + 1);
    }
    if (!sum.size)
        return () => null;
    // v̂(h): 'sum' — Σ w_i; 'count' — Σ 1[p_i ∈ h]; 'mean' — Σ w_i / Σ 1.
    const valueOf = (k) => {
        const s = sum.get(k);
        if (s === undefined)
            return undefined;
        if (aggregate === 'count')
            return cnt.get(k);
        if (aggregate === 'mean')
            return s / cnt.get(k);
        return s;
    };
    return (lon, lat) => {
        const v = valueOf(keyOf(lon, lat));
        return v === undefined ? 0 : v; // пустой гексагон — ноль, не null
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
