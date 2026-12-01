/**
 * Geodesy.ts — чистые геодезические метрики (без состояния и без зависимости от карты).
 *
 * Модель: сфера со средним радиусом WGS-84 (R ≈ 6 371 008.8 м). Погрешность
 * относительно эллипсоида — до ~0.5 %, чего достаточно для тултипов, подписей и
 * картограмм. Единицы: длины — метры, площади — квадратные метры.
 *
 * Все функции принимают координаты в WGS-84 `[lon, lat]` в градусах.
 */

/** Средний радиус Земли по WGS-84 (IUGG), м. */
export const EARTH_RADIUS_M = 6371008.8;

export type LonLat = [number, number];

const DEG = Math.PI / 180;

/** Расстояние по большому кругу между двумя точками (формула гаверсинусов), м. */
export function haversineDistance(a: LonLat, b: LonLat): number {
    const φ1 = a[1] * DEG, φ2 = b[1] * DEG;
    const dφ = (b[1] - a[1]) * DEG;
    const dλ = (b[0] - a[0]) * DEG;
    const h = Math.sin(dφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(dλ / 2) ** 2;
    return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Длина ломаной по большим кругам, м.
 * @param closed — учитывать ли замыкающее ребро (для колец полигона).
 */
export function pathLength(points: ReadonlyArray<LonLat>, closed = false): number {
    const n = points.length;
    if (n < 2) return 0;
    let total = 0;
    for (let i = 0; i < n - 1; i++) total += haversineDistance(points[i], points[i + 1]);
    if (closed && n >= 3) total += haversineDistance(points[n - 1], points[0]);
    return total;
}

/**
 * Площадь кольца на сфере, м² (знак не важен — берётся модуль).
 * Формула Chamberlain & Duquette (сферический избыток через площадь «проекции»).
 * Кольцо может быть как замкнутым (первая == последняя), так и нет.
 */
export function ringArea(ring: ReadonlyArray<LonLat>): number {
    const n = ring.length;
    if (n < 3) return 0;
    let sum = 0;
    for (let i = 0; i < n; i++) {
        const p1 = ring[i];
        const p2 = ring[(i + 1) % n];
        sum += (p2[0] - p1[0]) * DEG * (2 + Math.sin(p1[1] * DEG) + Math.sin(p2[1] * DEG));
    }
    return Math.abs(sum * EARTH_RADIUS_M * EARTH_RADIUS_M / 2);
}

/**
 * Площадь полигона с дырами, м². Внешнее кольцо — `rings[0]`, остальные — дыры,
 * вычитаются. Вырожденные кольца (< 3 точек) пропускаются.
 */
export function polygonArea(rings: ReadonlyArray<ReadonlyArray<LonLat>>): number {
    if (!rings.length) return 0;
    let area = ringArea(rings[0]);
    for (let r = 1; r < rings.length; r++) area -= ringArea(rings[r]);
    return Math.max(0, area);
}

/**
 * Метрики GeoJSON-геометрии в метрах и м². `toWgs84` переводит одну координату
 * исходной CRS в [lon, lat] (или null). Возвращает пустой объект для типов,
 * которым метрики не положены (точки и т.п.).
 */
export function geometryMetrics(
    geometry: { type: string; coordinates: any },
    toWgs84: (pt: number[]) => LonLat | null,
): Record<string, number> {
    const conv = (ring: number[][]): LonLat[] => {
        const out: LonLat[] = [];
        for (const p of ring) {
            const ll = toWgs84(p);
            if (ll) out.push(ll);
        }
        return out;
    };
    switch (geometry.type) {
        case 'LineString':
            return { calcLength: pathLength(conv(geometry.coordinates), false) };
        case 'MultiLineString':
            return { calcLength: (geometry.coordinates as number[][][]).reduce(
                (s, line) => s + pathLength(conv(line), false), 0) };
        case 'Polygon': {
            const rings = (geometry.coordinates as number[][][]).map(conv);
            return { calcArea: polygonArea(rings), calcPerimeter: polygonPerimeter(rings) };
        }
        case 'MultiPolygon': {
            let area = 0, perimeter = 0;
            for (const poly of geometry.coordinates as number[][][][]) {
                const rings = poly.map(conv);
                area += polygonArea(rings);
                perimeter += polygonPerimeter(rings);
            }
            return { calcArea: area, calcPerimeter: perimeter };
        }
        default:
            return {};
    }
}

/**
 * Периметр полигона, м: сумма длин всех колец (внешнего и дыр), каждое замкнуто.
 */
export function polygonPerimeter(rings: ReadonlyArray<ReadonlyArray<LonLat>>): number {
    let total = 0;
    for (const ring of rings) {
        if (ring.length < 2) continue;
        total += pathLength(ring, true);
    }
    return total;
}
