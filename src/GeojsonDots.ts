/**
 * Точечный способ для векторных фич GeoJSONLayer (точки, полилинии, полигоны).
 *
 * Чистая геометрия без зависимости от слоя: генерирует позиции точек в координатах
 * CRS фичи (как и GeoTiff dots). Построение облака — в GeojsonDotsMixin.
 *
 * Правила распределения:
 *  - LineString/MultiLineString: точки равномерно вдоль периметра с шагом `spacing`.
 *  - Polygon/MultiPolygon: точки равномерно внутри контура (сетка, отбор по
 *    точке-в-полигоне), плотность задаётся `spacing` или `count`.
 *  - Point: два режима —
 *      * 'density' — точки на концентрических кольцах вокруг центра с шагом `spacing`
 *        (точка через каждые N единиц CRS/метров);
 *      * 'radius'  — точки внутри круга радиуса `radius`, плотнее к центру
 *        (радиальное распределение: r = R * sqrt(u) * (1 - k) + ..., см. ниже).
 *    Если режим не задан — `mode: 'auto'`: режим и параметры выбираются автоматически
 *    по весу точки (`weight`) и величине значения `value` (см. autoPointDots).
 */

/** Двумерная точка в координатах CRS. */
export type Pt = [number, number];

/** Детерминированный генератор (mulberry32) — результат воспроизводим между загрузками. */
export function makeDotsRng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Сид по строке (для стабильности точек фичи между перерисовками). */
export function hashSeed(s: string): number {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
}

/** Точка внутри полигона с дырами (even-odd по всем кольцам). rings[0] — внешний. */
export function pointInRings(x: number, y: number, rings: Pt[][]): boolean {
    let inside = false;
    for (const ring of rings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const xi = ring[i][0], yi = ring[i][1];
            const xj = ring[j][0], yj = ring[j][1];
            if (((yi > y) !== (yj > y)) &&
                (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) {
                inside = !inside;
            }
        }
    }
    return inside;
}

/** Площадь кольца (знаковая, для оценки размера полигона). */
export function ringArea(ring: Pt[]): number {
    let a = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
    }
    return Math.abs(a) / 2;
}

/** Ограничивающий прямоугольник набора колец. */
export function ringsBBox(rings: Pt[][]): [number, number, number, number] {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const ring of rings) for (const [x, y] of ring) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    return [minX, minY, maxX, maxY];
}

/**
 * Равномерно вдоль полилинии (или периметра кольца, если closed) с шагом `spacing`.
 * Точки начинаются с первой вершины; на стыках сегментов шаг сохраняется.
 */
export function sampleAlongLine(coords: Pt[], spacing: number, closed = false): Pt[] {
    const out: Pt[] = [];
    if (!(spacing > 0) || coords.length < 2) return out;
    const pts = closed ? [...coords, coords[0]] : coords;
    out.push([pts[0][0], pts[0][1]]);
    let carry = 0; // пройденная длина от последней поставленной точки
    for (let i = 0; i < pts.length - 1; i++) {
        const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
        const segLen = Math.hypot(x1 - x0, y1 - y0);
        if (segLen === 0) continue;
        let d = spacing - carry; // расстояние до следующей точки от начала сегмента
        while (d <= segLen) {
            const t = d / segLen;
            out.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]);
            d += spacing;
        }
        carry = segLen - (d - spacing);
    }
    return out;
}

/** Суммарная длина полилинии. */
export function lineLength(coords: Pt[]): number {
    let L = 0;
    for (let i = 1; i < coords.length; i++) {
        L += Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]);
    }
    return L;
}

/**
 * Точки внутри полигона с плотностью, заданной шагом `spacing` (сетка, точка в
 * центре ячейки, отбор по точке-в-полигоне). Детерминированно: случайный сдвиг
 * внутри ячейки по сиду `seed` — убирает «решётку», но результат стабилен.
 */
export function sampleInsidePolygon(rings: Pt[][], spacing: number, seed = 1, jitter = 0.5): Pt[] {
    const out: Pt[] = [];
    if (!(spacing > 0) || !rings.length || !rings[0].length) return out;
    const [minX, minY, maxX, maxY] = ringsBBox(rings);
    const rnd = makeDotsRng(seed);
    for (let y = minY + spacing / 2; y < maxY; y += spacing) {
        for (let x = minX + spacing / 2; x < maxX; x += spacing) {
            const px = x + (rnd() - 0.5) * spacing * jitter;
            const py = y + (rnd() - 0.5) * spacing * jitter;
            if (pointInRings(px, py, rings)) out.push([px, py]);
        }
    }
    return out;
}

/**
 * Оценка шага сетки для полигона по числу точек `count`: spacing = sqrt(area / count).
 */
export function spacingForCount(area: number, count: number): number {
    if (!(count > 0) || !(area > 0)) return 0;
    return Math.sqrt(area / count);
}

/* ------------------------------------------------------------------ */
/* Точка (Point)                                                        */
/* ------------------------------------------------------------------ */

export type PointDotsMode = 'density' | 'radius' | 'auto';

export interface PointDotsOptions {
    /** Режим: 'density' — кольца с шагом spacing; 'radius' — внутри радиуса; 'auto' — выбирает сама. */
    mode?: PointDotsMode;
    /** Шаг между точками, единицы CRS (для 'density'; метры для геокоординат — см. unitsPerMeter). */
    spacing?: number;
    /** Радиус зоны, единицы CRS (для 'radius'). */
    radius?: number;
    /** Число точек (для 'radius' — суммарно; для 'auto' — ориентир). */
    count?: number;
    /** Вес одной точки (ед. явления на точку) — для 'auto' и для выбора числа точек. */
    weight?: number;
    /** Значение (объём) явления у точки — для 'auto' (count = value / weight). */
    value?: number;
    /** Сид для детерминированности. */
    seed?: number;
}

/**
 * Распределение точек вокруг центра по «кольцам» с шагом `spacing`.
 * На каждом кольце r = k*spacing точек примерно 2πr/spacing, равномерно по углу.
 * Центр всегда ставится первой точкой.
 */
export function densityDots(center: Pt, spacing: number, maxRadius: number): Pt[] {
    const out: Pt[] = [[center[0], center[1]]];
    if (!(spacing > 0) || !(maxRadius > 0)) return out;
    for (let r = spacing; r <= maxRadius + 1e-9; r += spacing) {
        const n = Math.max(1, Math.round((2 * Math.PI * r) / spacing));
        const phase = (r / spacing) * 0.5; // сдвиг кольца, чтобы не было ровных спиц
        for (let i = 0; i < n; i++) {
            const a = phase + (2 * Math.PI * i) / n;
            out.push([center[0] + r * Math.cos(a), center[1] + r * Math.sin(a)]);
        }
    }
    return out;
}

/**
 * Точки внутри круга радиуса R, плотность падает к краю: радиальное распределение
 * с плотностью ~ 1/r (как у «точечного» фона диаграммы). count — общее число точек.
 * Радиус выбирается как R * sqrt(u) для равномерного по площади, а к центру
 * сгущение обеспечивается переходом r = R * u^p, p > 1 → больше точек у центра.
 */
export function radialDots(center: Pt, radius: number, count: number, seed = 1, power = 1.6): Pt[] {
    const out: Pt[] = [];
    if (!(radius > 0) || !(count > 0)) return out;
    const rnd = makeDotsRng(seed);
    for (let i = 0; i < count; i++) {
        const u = rnd();
        // r/R = u^power: при power > 1 значения смещаются к нулю → плотнее у центра.
        const r = radius * Math.pow(u, power);
        const a = rnd() * 2 * Math.PI;
        out.push([center[0] + r * Math.cos(a), center[1] + r * Math.sin(a)]);
    }
    return out;
}

/**
 * Автоматический выбор параметров для точки, когда пользователь ничего не задал.
 * Логика: число точек n = value / weight (ограничено разумным диапазоном);
 * радиус зоны R выбирается так, чтобы плотность на единицу площади была визуально
 * адекватной: R = sqrt(n * cellArea / π), где cellArea — площадь на одну точку
 * (по умолчанию 1/4 квадрата базового масштаба baseSpacing).
 * Режим: при n ≤ 12 — 'density' (кольца читаются как «единичные» точки);
 * иначе — 'radius' (равномерная плотная зона с сгущением к центру).
 */
export function autoPointDots(
    center: Pt,
    opts: { weight?: number; value?: number; baseSpacing: number; seed?: number },
): { mode: 'density' | 'radius'; spacing: number; radius: number; count: number } {
    const weight = opts.weight && opts.weight > 0 ? opts.weight : 1;
    const value = opts.value && opts.value > 0 ? opts.value : weight * 10;
    let count = Math.round(value / weight);
    count = Math.min(Math.max(count, 1), 5000);
    const base = opts.baseSpacing > 0 ? opts.baseSpacing : 1;
    if (count <= 12) {
        // Немного точек — кольца с базовым шагом, радиус по числу колец.
        return { mode: 'density', spacing: base, radius: base * Math.max(1, Math.sqrt(count)), count };
    }
    // Плотная зона: площадь на точку ~ (base)^2 / 4 → радиус по плотности.
    const cellArea = (base * base) / 4;
    const radius = Math.sqrt((count * cellArea) / Math.PI);
    return { mode: 'radius', spacing: base, radius, count };
}

/**
 * Полный набор точек для Point-фичи по опциям (без авто — если mode явный).
 * baseSpacing — базовый шаг (единицы CRS), используется при auto и как дефолт.
 */
export function pointDots(center: Pt, o: PointDotsOptions, baseSpacing: number, seedKey = 0): Pt[] {
    const seed = o.seed ?? (seedKey || 1);
    let mode: PointDotsMode = o.mode ?? 'auto';
    if (mode === 'auto') {
        // Если задан явно spacing или radius — выбираем по ним, иначе — полностью авто.
        if (o.radius != null && o.spacing == null) mode = 'radius';
        else if (o.spacing != null && o.radius == null) mode = 'density';
        else {
            const a = autoPointDots(center, { weight: o.weight, value: o.value, baseSpacing, seed });
            if (a.mode === 'density') return densityDots(center, a.spacing, a.radius);
            return radialDots(center, a.radius, a.count, seed);
        }
    }
    if (mode === 'density') {
        const spacing = o.spacing && o.spacing > 0 ? o.spacing : baseSpacing;
        const maxR = o.radius && o.radius > 0 ? o.radius : spacing * 3;
        return densityDots(center, spacing, maxR);
    }
    // radius: число точек — count, иначе value/weight, иначе по плотности базового шага.
    const R = o.radius && o.radius > 0 ? o.radius : baseSpacing * 3;
    let count: number;
    if (o.count && o.count > 0) count = Math.round(o.count);
    else if (o.value && o.value > 0) count = Math.round(o.value / (o.weight && o.weight > 0 ? o.weight : 1));
    else count = Math.round((Math.PI * R * R) / ((baseSpacing * baseSpacing) / 4));
    return radialDots(center, R, Math.min(Math.max(count, 1), 50000), seed);
}
