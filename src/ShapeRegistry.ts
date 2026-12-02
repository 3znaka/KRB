/**
 * Единый реестр векторных форм точечных объектов.
 *
 * Используется:
 *  - GeoJSONLayer (декларативно: properties.shape, стиль point.cases) → Marker через SVG data-URL;
 *  - PointCloud / точечный способ (DotsLayerConfig.shape) → GLSL SDF в шейдере.
 *
 * Все формы определены в нормализованных координатах [-0.5..0.5] относительно центра,
 * что позволяет одной геометрией питать и SVG, и фрагментный шейдер.
 */

/** Имена форм, которые доступны пользователю. */
export const SHAPE_NAMES = ['circle', 'square', 'triangle', 'star', 'plus'] as const;
export type ShapeName = typeof SHAPE_NAMES[number];

/**
 * Совместимые алиасы (историческое имя → каноническое).
 * `diamond` и `cross` сохранены для облака точек (старый DotsLayerConfig.shape).
 */
export const SHAPE_ALIASES: Record<string, ShapeName> = {
    cross: 'plus',
    rect: 'square',
    rectangle: 'square',
    triangle_up: 'triangle',
};

/** Нормализует имя формы (алиасы, регистр). Возвращает null, если формы нет. */
export function resolveShapeName(name: unknown): ShapeName | null {
    if (typeof name !== 'string') return null;
    const key = name.trim().toLowerCase();
    if ((SHAPE_NAMES as readonly string[]).includes(key)) return key as ShapeName;
    return SHAPE_ALIASES[key] ?? null;
}

/** Совместимость: `diamond` — отдельная форма облака (ромб), в маркерах — квадрат на 45°. */
export const LEGACY_DIAMOND = 'diamond' as const;

export interface ShapeStyle {
    /** Размер стороны квадрата, px. */
    size: number;
    fill: string;
    fillOpacity?: number;
    stroke?: string;
    strokeWidth?: number;
    strokeOpacity?: number;
    /** Паттерн штриха: [dash, gap, ...] в px. */
    dash?: number[];
    /** Поворот в градусах (вокруг центра). */
    rotation?: number;
    opacity?: number;
}

// ---------------------------------------------------------------------
// SVG-геометрия (в координатах viewBox 0..100)
// ---------------------------------------------------------------------

/** Контур формы в координатах 0..100 (SVG-фрагмент, без обёртки). */
const SVG_PATH: Record<ShapeName, string> = {
    circle:   '<circle cx="50" cy="50" r="46"/>',
    square:   '<rect x="6" y="6" width="88" height="88"/>',
    triangle: '<polygon points="50,6 96,90 4,90"/>',
    star:     '<polygon points="' + starPoints(50, 50, 46, 19, 5) + '"/>',
    // «+» — плоский контур из 12 вершин: единый path, чтобы обводка шла по всему силуэту.
    plus:     '<polygon points="38,4 62,4 62,38 96,38 96,62 62,62 62,96 38,96 38,62 4,62 4,38 38,38"/>',
};

function starPoints(cx: number, cy: number, rOuter: number, rInner: number, points: number): string {
    const out: string[] = [];
    for (let i = 0; i < points * 2; i++) {
        const r = i % 2 === 0 ? rOuter : rInner;
        const a = (Math.PI / points) * i - Math.PI / 2;
        out.push(`${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`);
    }
    return out.join(' ');
}

/** Нормализованные опции (в px) → SVG. Размер квадрата = size. */
export function shapeToSvg(name: ShapeName, style: ShapeStyle): string {
    const s = Math.max(1, style.size);
    const sw = Math.max(0, style.strokeWidth ?? 0);
    const rot = style.rotation ?? 0;
    // Холст — по описанной окружности фигуры (s·√2/2) плюс половина обводки:
    // тогда любой поворот и обводка не обрезаются краями SVG.
    const R = s * Math.SQRT2 / 2 + sw / 2;
    const box = Math.ceil(2 * R);
    const c = box / 2;                    // центр холста
    const scale = s / 100;
    // Фигура 0..100 масштабируется в s и центрируется на c.
    const pad = c - s / 2;
    const fillOp = style.fillOpacity ?? 1;
    const strokeOp = style.strokeOpacity ?? 1;

    const dash = style.dash && style.dash.length
        ? ` stroke-dasharray="${style.dash.join(' ')}"` : '';
    const stroke = style.stroke && sw > 0
        ? ` stroke="${style.stroke}" stroke-width="${(sw / scale).toFixed(2)}" stroke-opacity="${strokeOp}" stroke-linejoin="round"${dash}`
        : ' stroke="none"';

    const body = SVG_PATH[name]
        .replace(/<(\w+)/, `<$1 fill="${style.fill}" fill-opacity="${fillOp}"${stroke}`);

    // Поворот вокруг центра холста (он же центр фигуры), затем сдвиг и масштаб фигуры.
    const transform = `rotate(${rot} ${c} ${c}) translate(${pad} ${pad}) scale(${scale})`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${box}" height="${box}" ` +
        `viewBox="0 0 ${box} ${box}" opacity="${style.opacity ?? 1}">` +
        `<g transform="${transform}">${body}</g></svg>`;
}

/** Паттерн штриха: "4 2" / "4,2" / [4, 2] → [4, 2]. Пустой или некорректный → undefined. */
export function parseDash(raw: unknown): number[] | undefined {
    let arr: number[] | null = null;
    if (Array.isArray(raw)) arr = raw.map(Number);
    else if (typeof raw === 'string') arr = raw.split(/[\s,]+/).filter(Boolean).map(Number);
    if (!arr || !arr.length || arr.some(v => !Number.isFinite(v) || v < 0)) return undefined;
    return arr;
}

/** Цвет в CSS-строку: число 0xRRGGBB → '#rrggbb', строка — как есть. */
export function toCssColor(c: string | number | undefined | null): string | undefined {
    if (c == null) return undefined;
    if (typeof c === 'number') return '#' + (c & 0xffffff).toString(16).padStart(6, '0');
    return c;
}

const iconCache = new Map<string, string>();
const ICON_CACHE_LIMIT = 512;

/**
 * SVG-форма → data-URL для Marker.iconUrl. Результат кэшируется по параметрам,
 * поэтому тысячи одинаковых маркеров порождают одну строку.
 */
export function shapeToDataUrl(name: ShapeName, style: ShapeStyle): string {
    const key = JSON.stringify([name, style]);
    const hit = iconCache.get(key);
    if (hit) return hit;
    const svg = shapeToSvg(name, style);
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    if (iconCache.size >= ICON_CACHE_LIMIT) iconCache.clear();
    iconCache.set(key, url);
    return url;
}

// ---------------------------------------------------------------------
// GLSL SDF для PointCloud (координаты [-0.5..0.5])
// ---------------------------------------------------------------------

/** Числовой код формы для атрибута `shape` шейдера. Порядок — как в SHAPE_SDF_GLSL. */
export const SHAPE_CODES_REGISTRY: Record<ShapeName, number> = {
    circle: 0,
    square: 1,
    triangle: 2,
    star: 3,
    plus: 4,
};
/** Код ромба (только для облака точек, legacy `diamond`). */
export const SHAPE_CODE_DIAMOND = 5;

/**
 * GLSL-функция расстояния до контура формы `shapeDistance(p, code)`.
 * Вставляется во фрагментный шейдер PointCloud.
 */
export const SHAPE_SDF_GLSL = /* glsl */ `
    float shapeDistance(vec2 p, float shape) {
        if (shape < 0.5) {
            return length(p) - 0.5;                          // circle
        } else if (shape < 1.5) {
            vec2 d = abs(p) - vec2(0.5);                     // square
            return max(d.x, d.y);
        } else if (shape < 2.5) {
            // triangle, вершина вверх
            return max(abs(p.x) * 1.732 + p.y, -2.0 * p.y) * 0.5 - 0.25;
        } else if (shape < 3.5) {
            // star: 5 лучей, полярная аппроксимация контура
            float a = atan(p.y, p.x) + 1.5707963;            // старт с вершины вверх
            float seg = 6.2831853 / 10.0;
            float m = mod(a + seg * 0.5, seg) - seg * 0.5;   // симметрия сектора
            float r = length(p);
            float rOuter = 0.5, rInner = 0.2;
            // радиус контура звезды в данном направлении (линейная интерполяция между R и r)
            float t = abs(m) / (seg * 0.5);
            float rc = mix(rInner, rOuter, 1.0 - t);
            return r - rc;
        } else if (shape < 4.5) {
            // plus: объединение двух полос
            vec2 a = abs(p);
            float bar = 0.16;
            float horiz = max(a.x - 0.5, a.y - bar);
            float vert  = max(a.x - bar, a.y - 0.5);
            return min(horiz, vert);
        } else {
            // diamond (legacy): ромб
            return abs(p.x) + abs(p.y) - 0.5;
        }
    }
`;

