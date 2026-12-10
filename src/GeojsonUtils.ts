/** Типы, константы и чистые хелперы для Geojson.ts и его миксинов. */
import type { MarkerOptions, IconSize } from './Marker.js';
import type { Marker3DOptions, Vec3, SizeSpec, PrimitiveType } from './Marker3D.js';
import type { Area3DOptions, Area3DFit } from './Area3D.js';
import type { PolylineOptions } from './Polyline.js';
import type { PolygonOptions } from './Polygon.js';
import type { Vector3DOptions, ArrowSizeMode } from './Vector3D.js';
import type { Diagram, DiagramOptions } from './Diagram.js';
import type { Diagram3D, Diagram3DSpawnOptions } from './Diagram3D.js';
import type { SpatialObject } from './SpatialObject.js';
import type { DiagramOrientation, LabelPosition } from './DiagramTypes.js';
import type { LegendOptions, LegendContext, DiagramLegendContext, DiagramLegendSpec } from './Legend.js';
import type { SpatialPosition } from './SpatialObject.js';
import type { PointCloud } from './PointCloud.js';
import type { ShapeName } from './ShapeRegistry.js';

/** Форма точечного объекта (канонические имена + legacy diamond/cross). */
export type DotShape = ShapeName | 'diamond' | 'cross';

/** Опции точечного способа для одной фичи (императивный путь: dotsToOptions). */
export interface DotsSpawnOptions {
    /** Вес точки (ед. явления на точку). */
    weight?: number;
    /** Значение/объём явления у объекта. */
    value?: number;
    /** Шаг между точками, единицы CRS (метры для геокоординат — см. GeojsonDotsMixin). */
    spacing?: number;
    /** Число точек (полигон — на весь контур; линия — на всю длину). */
    count?: number;
    /** Точка: 'density' | 'radius' | 'auto'. */
    mode?: 'density' | 'radius' | 'auto';
    /** Точка: радиус зоны, единицы CRS. */
    radius?: number;
    /** Сид (по умолчанию — хэш id/индекса фичи). */
    seed?: number;
    color?: string | number;
    colors?: (string | number)[];
    size?: number;
    shape?: DotShape;
    opacity?: number;
    altitude?: number;
    altitudeMode?: 'clampToGround' | 'absolute';
    minZoom?: number;
    maxZoom?: number;
    tooltip?: string;
    title?: string;
}

// =====================================================================
// GeoJSON types
// =====================================================================

export type GeoJSONCoord = SpatialPosition;
export type GeoJSONLineString = GeoJSONCoord[];
export type GeoJSONPolygon = GeoJSONCoord[][];
export type GeoJSONProperties = Record<string, any>;
export type Props = GeoJSONProperties;

export interface GeoJSONPointGeometry { type: 'Point'; coordinates: GeoJSONCoord; }
export interface GeoJSONLineStringGeometry { type: 'LineString'; coordinates: GeoJSONLineString; }
export interface GeoJSONMultiLineStringGeometry { type: 'MultiLineString'; coordinates: GeoJSONLineString[]; }
export interface GeoJSONPolygonGeometry { type: 'Polygon'; coordinates: GeoJSONPolygon; }
export interface GeoJSONMultiPolygonGeometry { type: 'MultiPolygon'; coordinates: GeoJSONPolygon[]; }

export type GeoJSONGeometry =
    | GeoJSONPointGeometry | GeoJSONLineStringGeometry | GeoJSONMultiLineStringGeometry
    | GeoJSONPolygonGeometry | GeoJSONMultiPolygonGeometry;

export interface GeoJSONFeature {
    type: 'Feature';
    geometry: GeoJSONGeometry;
    properties?: GeoJSONProperties | null;
    id?: string | number;
}
export interface GeoJSONFeatureCollection { type: 'FeatureCollection'; features: GeoJSONFeature[]; }
export type GeoJSONInput = GeoJSONFeatureCollection | GeoJSONFeature | GeoJSONGeometry;
export type DiagramSpawnOptions = Omit<DiagramOptions, 'position' | 'crs' | 'parentPolygon'>;

// =====================================================================
// Choropleth / color ranges
// =====================================================================

export interface ChoroplethConfig {
    value: string | ((props: Props) => number);
    colorRamp: string | any[];
    colorRampReverse?: boolean;
    classification?: 'equal' | 'quantile' | 'jenks' | 'logarithmic'
                   | 'stddev' | 'geometric' | 'arithmetic' | 'headtail' | number[];
    classes?: number;
    noDataColor?: string;
    pretty?: boolean;
    legend?: LegendOptions;
}

export interface ColorRange { min?: number; max?: number; color: string; }
export type ColorMapValue = string | ColorRange[];

// =====================================================================
// Layer configs
// =====================================================================

export interface Diagram3DLayerConfig {
    type?: string;
    fields: string[];
    unitM?: number | 'auto';
    maxHeightM?: number;
    minValueM?: number;
    barWidthM?: number;
    barDepthM?: number;
    gapM?: number;
    colorMap?: Record<string, ColorMapValue>;
    stroke?: string | number;
    /** @deprecated Используйте `stroke`. */
    strokeColor?: string | number;
    widthM?: number;
    /** @deprecated Используйте `widthM`. */
    strokeWidthM?: number;
    minZoom?: number;
    maxZoom?: number;
    altitude?: number;
    altitudeMode?: 'clampToGround' | 'absolute';
    unitValue?: number;
    maxCols?: number;
    primitiveType?: PrimitiveType;
    legend?: LegendOptions;
}

/**
 * Что рисуем: состав и форма диаграммы. Общая часть для слоя (`DiagramLayerConfig`)
 * и императивной легенды (`DiagramLegendSpec`), чтобы описывались один раз.
 */
export interface DiagramShapeConfig {
    /**
     * @desc Тип картодиаграммы. Для круговой — 'pie'.
     * @type string
     * @default 'bar'
     */
    type?: string;
    /**
     * @desc Поля свойств объекта, каждое даёт один сегмент (формат "Народ: число" или "поле").
     * @type string[]
     * @default -
     * @required
     */
    fields: string[];
    /**
     * @desc Масштаб диаграмм в пикселях на единицу величины. Смысл зависит от типа.
     * @applies { pie: "Радиус круга в пикселях: r = sqrt(сумма величин) · unitPx.", bar: "Высота самого длинного столбика в пикселях: h = значение · unitPx.", circle: "Диаметр круга в пикселях: d = 2 · sqrt(значение) · unitPx.", cube: "Ребро куба в пикселях: a = cbrt(значение) · unitPx.", coin: "Радиус монеты в пикселях: r = sqrt(номинал) · unitPx.", vienna: "Сторона квадрата сетки в пикселях; величина одного квадрата задаётся unitValue.", vienna_cubes: "Сторона квадрата сетки в пикселях; величина одного кубика задаётся unitValue." }
     * @type number | 'auto'
     * @default 1
     */
    unitPx?: number | 'auto';
    /**
     * @desc Альтернатива unitPx: сколько единиц величины укладывается в 1 пиксель.
     * @type number
     * @default -
     */
    valuePerPx?: number;
    /**
     * @desc Высота самого большого элемента в пикселях при unitPx: 'auto'.
     * @type number
     * @default 200
     */
    maxHeightPx?: number;
    /**
     * @desc Ориентация диаграмм.
     * @applies { bar: "Направление столбиков: 'vertical' — вертикальные, 'horizontal' — горизонтальные." }
     * @type 'horizontal' | 'vertical'
     * @default -
     */
    orientation?: DiagramOrientation;
    /**
     * @desc Соответствие сегмента и цвета: ключ "поле.значение" → цвет.
     * @type Record<string, ColorMapValue>
     * @default -
     */
    colorMap?: Record<string, ColorMapValue>;
    /**
     * @desc Ширина столбика в пикселях.
     * @applies { bar: "Ширина каждого столбика по поперечной оси в пикселях." }
     * @type number
     * @default -
     */
    barWidth?: number;
    /**
     * @desc Размеры сегментов, заданные вручную.
     * @type number[]
     * @default -
     */
    segmentSizes?: number[];
    /**
     * @desc Величина одного элемента диаграммы.
     * @applies { vienna: "Величина, которую представляет один квадрат сетки.", vienna_cubes: "Величина, которую представляет один кубик." }
     * @type number
     * @default -
     */
    unitValue?: number;
    /**
     * @desc Максимум колонок при раскладке.
     * @applies { vienna: "Максимальное число колонок сетки; лишние элементы переносятся на следующую строку.", vienna_cubes: "Максимальное число колонок сетки кубиков." }
     * @type number
     * @default -
     */
    maxCols?: number;
    /**
     * @desc Форма элементов.
     * @applies { vienna: "Форма ячеек сетки: квадраты или кружки.", coin: "Форма монет: круги или квадраты." }
     * @type 'square' | 'circle'
     * @default -
     */
    shape?: 'square' | 'circle';
    /**
     * @desc Проекция объёмных диаграмм.
     * @applies { vienna: "Проекция 3D-кубиков: косоугольная (oblique) или изометрическая (isometric)." }
     * @type 'oblique' | 'isometric'
     * @default -
     */
    projection?: 'oblique' | 'isometric';
    /**
     * @desc Номиналы монет для способа разменной монеты.
     * @applies { coin: "Номиналы монет, из которых набирается сумма каждого объекта." }
     * @type number[]
     * @default -
     */
    coins?: number[];
}

/**
 * Вид диаграмм на карте: подписи, обводка, сумма, видимость. Поверх состава
 * (`DiagramShapeConfig`) и легенды слой добавляет то, что видно на карте.
 */
export interface DiagramLayerConfig extends DiagramShapeConfig {
    /**
     * @desc Промежуток между элементами диаграмм в пикселях.
     * @type number
     * @default -
     */
    gap?: number;
    /**
     * @desc Внутренний отступ вокруг диаграмм в пикселях.
     * @type number
     * @default 4
     */
    padding?: number;
    /**
     * @desc Цвет обводки секторов.
     * @type string
     * @default '#333'
     */
    stroke?: string;
    /** @deprecated Используйте `stroke`. */
    strokeColor?: string;
    /**
     * @desc Толщина обводки секторов в пикселях.
     * @type number
     * @default 1
     */
    width?: number;
    /** @deprecated Используйте `width`. */
    strokeWidth?: number;
    /**
     * @desc Поле свойств, из которого берётся подпись диаграммы.
     * @type string
     * @default -
     */
    labelField?: string;
    /**
     * @desc Расположение подписи относительно диаграммы.
     * @type 'top' | 'bottom' | 'left' | 'right' | 'inside'
     * @default 'bottom'
     */
    labelPosition?: LabelPosition;
    /**
     * @desc Шрифт подписи в формате CSS.
     * @type string
     * @default '11px sans-serif'
     */
    labelFont?: string;
    /**
     * @desc Цвет подписи.
     * @type string
     * @default '#222'
     */
    labelColor?: string;
    /**
     * @desc Показывать сумму величин рядом с диаграммой.
     * @type boolean
     * @default false
     */
    showTotal?: boolean;
    /**
     * @desc Шрифт суммы в формате CSS.
     * @type string
     * @default -
     */
    totalFont?: string;
    /**
     * @desc Цвет подложки суммы.
     * @type string
     * @default -
     */
    totalBg?: string;
    /**
     * @desc Цвет текста суммы.
     * @type string
     * @default -
     */
    totalColor?: string;
    /**
     * @desc Цвет рамки подложки суммы.
     * @type string
     * @default -
     */
    totalBorder?: string;
    /**
     * @desc Скрывать диаграммы, не помещающиеся в видимую часть полигона.
     * @type boolean
     * @default true
     */
    fitToPolygon?: boolean;
    /**
     * @desc Порог показа при fitToPolygon: доля видимой части полигона, которую может занять диаграмма.
     * @type number
     * @default 0.5
     */
    minScreenScale?: number;
    /**
     * @desc Минимальный зум видимости диаграмм.
     * @type number
     * @default -
     */
    minZoom?: number;
    /**
     * @desc Максимальный зум видимости диаграмм.
     * @type number
     * @default -
     */
    maxZoom?: number;
    /**
     * @desc Настройки легенды диаграмм.
     * @type LegendOptions
     * @default -
     */
    legend?: LegendOptions;
}

/** Декларативная конфигурация точечного способа (см. GeojsonDotsMixin). */
export interface DotsLayerConfig {
    /** Поле свойств с объёмом/значением явления. */
    valueField?: string;
    /** Вес одной точки (ед. явления на точку). Не задан — авто. */
    weight?: number;
    /** Поле с весом точки (переопределяет weight). */
    weightField?: string;
    /** Шаг между точками, единицы CRS (метры для геокоординат — см. unit). */
    spacing?: number;
    /** Число точек на объект (альтернатива spacing). */
    count?: number;
    /** Точки: 'density' (кольца), 'radius' (зона), 'auto' (по весу и объёму). */
    mode?: 'density' | 'radius' | 'auto';
    /** Точки: радиус зоны, единицы CRS. */
    radius?: number;
    color?: string | number;
    size?: number;
    /** Форма точек: circle | square | triangle | star | plus (см. ShapeRegistry). */
    shape?: DotShape;
    opacity?: number;
    altitude?: number;
    altitudeMode?: 'clampToGround' | 'absolute';
    minZoom?: number;
    maxZoom?: number;
    /** Какие геометрии обрабатывать; по умолчанию все три. */
    geometries?: Array<'point' | 'line' | 'polygon'>;
}

// =====================================================================
// Style aliases / rules
// =====================================================================

export interface PointStyleAliases { icon?: string; }

/**
 * Векторная форма точечного объекта (маркер). Задаётся свойствами feature
 * (плоско: `shape`, `fill`, `stroke`, `stroke-width`, …) или через style.point.
 */
export interface PointShapeStyle {
    shape?: DotShape;
    size?: number;
    fill?: string | number; 'fill-color'?: string | number; 'fill-opacity'?: number;
    stroke?: string | number; 'stroke-color'?: string | number;
    'stroke-width'?: number; 'stroke-opacity'?: number;
    /** Паттерн штриха обводки, px: "4 2" или [4, 2]. */
    'stroke-dasharray'?: string | number[];
    rotation?: number;
    opacity?: number;
}

/** Алиасы свойств формы → канонические поля ShapeStyle. */
export const POINT_SHAPE_ALIASES: Record<string, string> = {
    fill: 'fill', 'fill-color': 'fill', 'fill-opacity': 'fillOpacity',
    stroke: 'stroke', 'stroke-color': 'stroke',
    'stroke-width': 'strokeWidth', 'stroke-opacity': 'strokeOpacity',
    'stroke-dasharray': 'dash',
    rotation: 'rotation', opacity: 'opacity',
};
export interface Marker3DStyleAliases { model?: string | null; }
export interface LineStyleAliases {
    stroke?: string | number; 'stroke-color'?: string | number;
    'stroke-width'?: number; 'stroke-opacity'?: number;
}
export interface PolygonStyleAliases extends LineStyleAliases {
    fill?: string | number; 'fill-color'?: string | number; 'fill-opacity'?: number;
}
export interface Area3DStyleAliases { model?: string | null; }
export interface VectorStyleAliases extends LineStyleAliases {
    'arrow-size'?: number; 'arrow-size-mode'?: ArrowSizeMode; 'height-scale'?: number;
}

export const POINT_ALIASES: Record<string, string> = { icon: 'iconUrl' };
export const MARKER3D_ALIASES: Record<string, string> = { model: 'modelUrl' };
export const LINE_ALIASES: Record<string, string> = {
    stroke: 'color', 'stroke-color': 'color', strokeColor: 'color',
    'stroke-width': 'width', strokeWidth: 'width',
    'stroke-opacity': 'opacity', strokeOpacity: 'opacity',
};
export const POLYGON_ALIASES: Record<string, string> = {
    fill: 'fill', 'fill-color': 'fill', 'fill-opacity': 'fillOpacity',
    fillColor: 'fill', fillOpacity: 'fillOpacity',
    stroke: 'stroke', 'stroke-color': 'stroke', strokeColor: 'stroke',
    'stroke-width': 'width', strokeWidth: 'width',
    'stroke-opacity': 'strokeOpacity',
};
export const AREA3D_ALIASES: Record<string, string> = { model: 'modelUrl' };
export const VECTOR_ALIASES: Record<string, string> = {
    ...LINE_ALIASES,
    'arrow-size': 'arrowSize',
    'arrow-size-mode': 'arrowSizeMode',
    'height-scale': 'heightScale',
};

const NUMERIC_OPTION_KEYS = new Set([
    'fillOpacity', 'strokeOpacity', 'strokeWidth', 'width', 'opacity', 'arrowSize',
    'heightScale', 'simplifyTolerance', 'simplifyZoomBucket',
]);

export interface StyleRule {
    fill?: string | number; 'fill-color'?: string | number; 'fill-opacity'?: number;
    fillColor?: string | number; fillOpacity?: number;
    stroke?: string | number; 'stroke-color'?: string | number;
    'stroke-width'?: number; 'stroke-opacity'?: number;
    strokeColor?: string | number; strokeWidth?: number; strokeOpacity?: number;
    color?: string | number; width?: number; opacity?: number;
    icon?: string; iconUrl?: string; iconSize?: IconSize;
    model?: string | null; modelUrl?: string | null;
    size?: SizeSpec | null; primitiveType?: PrimitiveType;
    title?: string; tooltip?: string;
    minZoom?: number; maxZoom?: number;
    altitude?: number; altitudeMode?: 'clampToGround' | 'absolute';
    anchor?: [number, number] | [number, number, number];
    arrowSize?: number; 'arrow-size'?: number;
    arrowSizeMode?: ArrowSizeMode; 'arrow-size-mode'?: ArrowSizeMode;
    heightScale?: number; 'height-scale'?: number;
    titleStart?: string; titleEnd?: string;
    simplify?: boolean; simplifyTolerance?: number; simplifyZoomBucket?: number;
    [key: string]: any;
}

/**
 * Диапазонное правило стиля: применяется, если числовое значение поля `by` попадает в [min, max).
 * Границы необязательны; min включается, max — нет (как в colorMap).
 */
export interface StyleRangeRule extends StyleRule { min?: number; max?: number; }

export interface StyleTypeConfig {
    cases?: Record<string, StyleRule>;
    /** Диапазоны по числовому полю `by`; проверяются, если точного совпадения в cases нет. */
    ranges?: StyleRangeRule[];
    default?: StyleRule;
}
export type StyleTypeKey = 'polygon' | 'line' | 'point' | 'area3D' | 'marker3D' | 'vector';
export interface StyleConfig extends StyleTypeConfig {
    by?: string;
    polygon?: StyleTypeConfig;
    line?: StyleTypeConfig;
    point?: StyleTypeConfig;
    area3D?: StyleTypeConfig;
    marker3D?: StyleTypeConfig;
    vector?: StyleTypeConfig;
}

// =====================================================================
// Filters
// =====================================================================

export type FeatureFilterSpec = Record<
    string,
    string | number | boolean | null | readonly (string | number | boolean | null)[]
>;
export type FeatureFilterInput =
    | string | FeatureFilterSpec | readonly unknown[]
    | ((feature: GeoJSONFeature) => boolean) | null;

const replaceEqOutsideStrings = (expr: string): string => {
    let out = '', i = 0, str: string | null = null;
    while (i < expr.length) {
        const ch = expr[i];
        if (str) {
            out += ch;
            if (ch === '\\' && i + 1 < expr.length) { out += expr[++i]; i++; continue; }
            if (ch === str) str = null;
            i++; continue;
        }
        if (ch === "'" || ch === '"' || ch === '`') { str = ch; out += ch; i++; continue; }
        if (ch === '=') {
            const prev = out[out.length - 1], next = expr[i + 1];
            if (prev === '<' || prev === '>' || prev === '!' || prev === '=' ||
                next === '=' || next === '>') { out += ch; i++; continue; }
            out += '==='; i++; continue;
        }
        out += ch; i++;
    }
    return out;
};

export const interpolate = (tpl: string, props: Record<string, any>): string =>
    tpl.replace(/\{([\w.]+)\}/g, (_m, key) => {
        const v = key.includes('.')
            ? key.split('.').reduce((o: any, k: string) => (o == null ? undefined : o[k]), props)
            : props[key];
        return v == null ? '' : String(v);
    });

const expandOrChains = (expr: string): string => {
    const LIT = String.raw`(?:'[^'\\]*(?:\\.[^'\\]*)*'|"[^"\\]*(?:\\.[^"\\]*)*"|\d+(?:\.\d+)?|true|false|null)`;
    const FIELD = String.raw`[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*`;
    const chainRe = new RegExp(`(${FIELD})\\s*===\\s*(${LIT}(?:\\s*\\|\\|\\s*${LIT})+)`, 'g');
    const litRe = new RegExp(LIT, 'g');
    return expr.replace(chainRe, (_m, field, chain) => {
        const lits = chain.match(litRe);
        return lits && lits.length >= 2 ? lits.map(l => `${field} === ${l}`).join(' || ') : _m;
    });
};

export { compileFilterExpression, FilterSyntaxError } from './FilterExpression.js';

/** @deprecated Заменён compileFilterExpression (безопасный парсер без new Function/with). */
export const compileExpressionFilter = (expr: string): (f: GeoJSONFeature) => boolean => {
    const processed = expandOrChains(replaceEqOutsideStrings(expr));
    const src = `
        const props = feature.properties ?? {};
        const geometry = feature.geometry?.type ?? null;
        const __scope = new Proxy(
            Object.assign(Object.create(null), { feature, props, geometry, geometryType: geometry }),
            {
                // Любой идентификатор разрешается в scope: отсутствующее поле даёт undefined,
                // а не ReferenceError (иначе проверка на отсутствие поля ломалась для фич без него).
                // Глобалы JS (Boolean, Math, undefined...) оставляем вне scope, поля перехватываем.
                has: (t, k) => typeof k === 'string' && !(k in globalThis),
                get: (t, k) => {
                    if (typeof k !== 'string') return undefined;
                    if (Object.prototype.hasOwnProperty.call(t, k)) return t[k];
                    return props[k];
                },
            });
        with (__scope) { return Boolean(${processed}); }
    `;
    let fn: (f: any) => boolean;
    try { fn = new Function('feature', src) as (f: any) => boolean; }
    catch (err) {
        console.warn('GeoJSONLayer: invalid filter expression', expr, err);
        return () => false;
    }
    return (f) => {
        try { return fn(f); }
        catch (err) { console.warn('GeoJSONLayer: filter expression threw', err); return false; }
    };
};

export const mapboxToJsExpr = (node: unknown): string => {
    if (!Array.isArray(node) || !node.length) throw new Error('Invalid Mapbox filter');
    const op = node[0] as string;
    const rest = node.slice(1) as unknown[];
    switch (op) {
        case '==': case '!=': case '<': case '<=': case '>': case '>=': {
            if (rest.length !== 2) throw new Error(`Mapbox "${op}" needs 2 args`);
            const jsOp = op === '==' ? '===' : op === '!=' ? '!==' : op;
            return `(${mapboxField(rest[0])} ${jsOp} ${mapboxLiteral(rest[1])})`;
        }
        case 'in': case '!in': {
            if (rest.length < 2) throw new Error(`Mapbox "${op}" needs key + values`);
            const key = mapboxField(rest[0]);
            const vals = (rest.length === 2 && Array.isArray(rest[1]) && (rest[1] as any[])[0] === 'literal')
                ? (rest[1] as any[])[1] : rest.slice(1);
            const ors = (vals as unknown[]).map(v => `${key} === ${mapboxLiteral(v)}`).join(' || ');
            return op === 'in' ? `(${ors})` : `!(${ors})`;
        }
        case 'has': return `(${mapboxField(rest[0])} !== undefined)`;
        case '!has': return `(${mapboxField(rest[0])} === undefined)`;
        case 'all': return rest.length ? `(${rest.map(mapboxToJsExpr).join(' && ')})` : 'true';
        case 'any': return rest.length ? `(${rest.map(mapboxToJsExpr).join(' || ')})` : 'false';
        case 'none': return rest.length ? `!(${rest.map(mapboxToJsExpr).join(' || ')})` : 'true';
        case '!': return `!(${mapboxToJsExpr(rest[0])})`;
        default: throw new Error(`Unsupported Mapbox operator: "${op}"`);
    }
};

const mapboxField = (node: unknown): string => {
    if (typeof node === 'string') {
        if (node === '$type') return 'geometry';
        if (node === '$id') return 'feature.id';
        return `props[${JSON.stringify(node)}]`;
    }
    if (Array.isArray(node)) {
        if (node[0] === 'get') return mapboxField(node[1]);
        if (node[0] === 'geometry-type') return 'geometry';
        if (node[0] === 'id') return 'feature.id';
    }
    throw new Error(`Unsupported Mapbox field: ${JSON.stringify(node)}`);
};

const mapboxLiteral = (node: unknown): string => {
    if (typeof node === 'string') return JSON.stringify(node);
    if (typeof node === 'number') return Number.isFinite(node) ? String(node) : 'null';
    if (typeof node === 'boolean') return String(node);
    if (node === null) return 'null';
    if (Array.isArray(node)) {
        if (node[0] === 'literal') return JSON.stringify(node[1]);
        if (node[0] === 'get') return mapboxField(node[1]);
        return JSON.stringify(node);
    }
    throw new Error(`Unsupported Mapbox literal: ${JSON.stringify(node)}`);
};

const getPath = (obj: any, path: string): any => {
    if (!path.includes('.')) return obj?.[path];
    let cur = obj;
    for (const p of path.split('.')) {
        if (cur == null) return undefined;
        cur = cur[p];
    }
    return cur;
};

const matchFilterValue = (actual: any, expected: FeatureFilterSpec[string]): boolean => {
    if (Array.isArray(expected)) return expected.some(v => v === actual);
    if (expected === null) return actual == null;
    return actual === expected;
};

const resolveFilterPath = (feature: GeoJSONFeature, path: string): any => {
    const props = feature.properties ?? {};
    const geom = feature.geometry?.type ?? null;
    if (path === 'geometry' || path === 'geometryType') return geom;
    if (path === 'feature') return feature;
    if (path === 'props') return props;
    if (path.startsWith('feature.')) return getPath(feature, path.slice(8));
    if (path.startsWith('props.')) return getPath(props, path.slice(6));
    return getPath(props, path);
};

export const compileObjectFilter = (spec: FeatureFilterSpec): (f: GeoJSONFeature) => boolean => {
    const entries = Object.entries(spec);
    return (feature) => {
        for (const [path, expected] of entries) {
            if (!matchFilterValue(resolveFilterPath(feature, path), expected)) return false;
        }
        return true;
    };
};

// =====================================================================
// Color helpers
// =====================================================================

export const PALETTE_3D_FALLBACK = [
    '#3498db', '#e74c3c', '#2ecc71', '#f39c12',
    '#9b59b6', '#1abc9c', '#e67e22', '#34495e',
];

export const resolveColorMapValue = (spec: ColorMapValue | undefined, value: number): string | undefined => {
    if (!spec) return undefined;
    if (typeof spec === 'string') return spec;
    for (const r of spec) {
        if ((r.min == null || value >= r.min) && (r.max == null || value < r.max)) return r.color;
    }
    return undefined;
};

/** Сегмент диаграммы, полученный из поля свойств. */
export interface DiagramSegment {
    label: string;
    value: number;
    color?: string;
}

const NAMED_PAIR_RE = /^(.+?):\s*(-?\d+(?:\.\d+)?)$/;

/**
 * Превращает `fields` декларативной диаграммы в сегменты.
 *
 * Поле может быть:
 *  - числовым (`population` → один сегмент);
 *  - массивом строк вида `"Имя: число"` (`nation` → сегмент на каждую строку).
 *
 * Цвет сегмента задаётся через `colorMap`:
 *  - по имени сегмента: `'nation.Гномы': '#8e44ad'`;
 *  - по индексу в массиве: `'nation.0': '#8e44ad'`;
 *  - по ключу поля (для числовых полей): `'population': '#3498db'`.
 * Порядок приоритета: имя → индекс → поле.
 */
export function expandDiagramFields(
    fields: string[],
    props: Props,
    colorMap: Record<string, ColorMapValue> | undefined,
): DiagramSegment[] {
    const out: DiagramSegment[] = [];
    for (const field of fields) {
        const raw = props[field];

        if (Array.isArray(raw)) {
            raw.forEach((item, idx) => {
                const m = typeof item === 'string' ? NAMED_PAIR_RE.exec(item) : null;
                if (!m) return;
                const name = m[1];
                const value = Number(m[2]);
                if (!isFinite(value)) return;
                const color =
                    resolveColorMapValue(colorMap?.[`${field}.${name}`], value) ??
                    resolveColorMapValue(colorMap?.[`${field}.${idx}`], value) ??
                    resolveColorMapValue(colorMap?.[field], value);
                out.push({ label: name, value, color });
            });
            continue;
        }

        const value = Number(raw);
        if (!isFinite(value)) continue;
        out.push({
            label: field,
            value,
            color: resolveColorMapValue(colorMap?.[field], value),
        });
    }
    return out;
}

// =====================================================================
// Callback types
// =====================================================================

export type PointOptionsCallback =
    (feature: GeoJSONFeature, props: Props) => (Partial<MarkerOptions> & PointStyleAliases) | null | undefined;
export type Point3DOptionsCallback =
    (feature: GeoJSONFeature, props: Props) => (Partial<Marker3DOptions> & Marker3DStyleAliases) | null | undefined;
export type LineOptionsCallback =
    (feature: GeoJSONFeature, props: Props) => (Partial<PolylineOptions> & LineStyleAliases) | null | undefined;
export type PolygonOptionsCallback =
    (feature: GeoJSONFeature, props: Props) => (Partial<PolygonOptions> & PolygonStyleAliases) | null | undefined;
export type Polygon3DOptionsCallback =
    (feature: GeoJSONFeature, props: Props) => (Partial<Area3DOptions> & Area3DStyleAliases) | null | undefined;
export type VectorOptionsCallback =
    (feature: GeoJSONFeature, props: Props) => (Partial<Vector3DOptions> & VectorStyleAliases) | null | undefined;
export type OnEachFeatureCallback = (feature: GeoJSONFeature, object: SpatialObject) => void;

// =====================================================================
// Layer options
// =====================================================================

export interface GeoJSONLayerOptions {
    url?: string;
    data?: GeoJSONInput;
    crs?: string;
    choropleth?: ChoroplethConfig;

    tooltip?: string | ((props: Props) => string | null) | null;
    tooltipField?: string | null;
    tooltipOnHover?: boolean;
    titleField?: string | null;
    /**
     * Брать подпись из props.title / props.name, если titleField не задан или пуст.
     * По умолчанию false: подпись полигонов/точек задаётся только через titleField.
     */
    titleFallback?: boolean;

    extendAntarctica?: boolean;

    /** Алгоритм триангуляции заливки полигонов: 'auto' | 'earcut' | 'cdt2d'. */
    triangulator?: 'auto' | 'earcut' | 'cdt2d';
    /** Разрезка по самопересечениям в проекции (плоская карта). По умолчанию выключено. */
    splitSelfIntersections?: boolean;
    /** Синоним triangulator (совместимость). */
    defaultPolygonTriangulator?: 'auto' | 'earcut' | 'cdt2d';

    featureFilter?: FeatureFilterInput;
    /** @deprecated Используйте `featureFilter`. */
    filter?: FeatureFilterInput;
    onEachFeature?: OnEachFeatureCallback;
    style?: StyleConfig;

    pointToOptions?: PointOptionsCallback;
    point3DToOptions?: Point3DOptionsCallback;
    lineToOptions?: LineOptionsCallback;
    polygonToOptions?: PolygonOptionsCallback;
    polygon3DToOptions?: Polygon3DOptionsCallback;
    vectorToOptions?: VectorOptionsCallback;
    /**
     * @desc Поправки легенды слоя поверх декларативных настроек (заголовок, цель, шаблон).
     * Вызывается после построения легенды из `diagram.legend`, `diagram3D.legend` или
     * `choropleth.legend`. Возврат null — легенду не показывать.
     * @param ctx Контекст: слой, вид легенды (diagram | diagram3D | choropleth), конфиг и данные.
     * @returns Частичные опции легенды для слияния; null — не показывать.
     */
    legendToOptions?: (ctx: LegendContext) => Partial<LegendOptions> | null | undefined;
    /**
     * @desc Императивная легенда диаграмм без декларативного `diagram.legend`.
     * Строит ту же легенду, что и декларативная ветка, но из возвращаемого конфига.
     * Имеет приоритет над `diagram.legend`, если задан.
     * @param ctx Контекст: слой и данные объектов слоя.
     * @returns Состав диаграммы и опции вывода легенды; null — легенду не показывать.
     */
    diagramLegendToOptions?: (ctx: DiagramLegendContext) => DiagramLegendSpec | null | undefined;

    diagram3D?: Diagram3DLayerConfig;
    /**
     * @desc Императивный способ 3D-диаграмм: для каждого объекта возвращает параметры
     * диаграммы или null, чтобы пропустить объект. Имеет приоритет над `diagram3D`.
     * @param feature Объект GeoJSON.
     * @param props Свойства объекта.
     * @returns Параметры 3D-диаграммы или null.
     */
    diagram3DToOptions?: (feature: GeoJSONFeature, props: Props) => Diagram3DSpawnOptions | null;
    /**
     * @desc Вызывается для каждой созданной 3D-диаграммы — для произвольной доработки.
     * @param feature Объект GeoJSON, из которого создана диаграмма.
     * @param diagram Созданная 3D-диаграмма.
     */
    onEachDiagram3D?: (feature: GeoJSONFeature, diagram: Diagram3D) => void;

    diagram?: DiagramLayerConfig;
    /**
     * @desc Императивный способ картодиаграмм: для каждого объекта возвращает параметры
     * диаграммы или null, чтобы пропустить объект. Имеет приоритет над `diagram`.
     * @param feature Объект GeoJSON.
     * @param props Свойства объекта.
     * @returns Параметры диаграммы (как у `Diagram`) или null.
     */
    diagramToOptions?: (feature: GeoJSONFeature, props: Props) => DiagramSpawnOptions | null;
    /**
     * @desc Вызывается для каждой созданной картодиаграммы — для произвольной доработки
     * (например, подписей или обработчиков).
     * @param feature Объект GeoJSON, из которого создана диаграмма.
     * @param diagram Созданная картодиаграмма.
     */
    onEachDiagram?: (feature: GeoJSONFeature, diagram: Diagram) => void;

    /** Точечный способ (декларативно): точки/полилинии/полигоны → PointCloud. */
    dots?: DotsLayerConfig;
    /** Точечный способ (императивно): параметры на каждую фичу. */
    dotsToOptions?: (feature: GeoJSONFeature, props: Props) => DotsSpawnOptions | null;
    onEachDots?: (feature: GeoJSONFeature, cloud: PointCloud) => void;

    /** URL иконки точек по умолчанию. */
    pointIconUrl?: string;
    /** Размер иконки точек по умолчанию. */
    pointIconSize?: IconSize;
    /** Якорь иконки точек по умолчанию. */
    pointAnchor?: [number, number];
    /** Примитив 3D-точек по умолчанию. */
    point3DPrimitiveType?: PrimitiveType;
    /** Размер 3D-точек по умолчанию. */
    point3DSize?: SizeSpec | null;
    /** Якорь 3D-точек по умолчанию. */
    point3DAnchor?: Vec3;
    /** Высота 3D-точек по умолчанию. */
    point3DAltitude?: number;
    /** Режим высоты 3D-точек по умолчанию. */
    point3DAltitudeMode?: 'clampToGround' | 'absolute';
    /** @deprecated Используйте `pointIconUrl`. */
    defaultIconUrl?: string;
    /** @deprecated Используйте `pointIconSize`. */
    defaultIconSize?: IconSize;
    /** @deprecated Используйте `pointAnchor`. */
    defaultAnchor?: [number, number];
    /** @deprecated Используйте `point3DPrimitiveType`. */
    default3DPrimitiveType?: PrimitiveType;
    /** @deprecated Используйте `point3DSize`. */
    default3DSize?: SizeSpec | null;
    /** @deprecated Используйте `point3DAnchor`. */
    default3DAnchor?: Vec3;
    /** @deprecated Используйте `point3DAltitude`. */
    default3DAltitude?: number;
    /** @deprecated Используйте `point3DAltitudeMode`. */
    default3DAltitudeMode?: 'clampToGround' | 'absolute';

    /** Цвет линий по умолчанию. */
    lineColor?: string | number;
    /** Толщина линий по умолчанию. */
    lineWidth?: number;
    /** Непрозрачность линий по умолчанию. */
    lineOpacity?: number;
    /** Режим высоты линий по умолчанию. */
    lineAltitudeMode?: 'clampToGround' | 'absolute';
    /** Высота линий по умолчанию. */
    lineAltitude?: number;
    /** Тест глубины линий по умолчанию. */
    lineDepthTest?: boolean;
    /** Запись глубины линий по умолчанию. */
    lineDepthWrite?: boolean;
    /** Минимальный зум видимости линий. */
    lineMinZoom?: number;
    /** Максимальный зум видимости линий. */
    lineMaxZoom?: number;
    /** @deprecated Используйте `lineColor`. */
    defaultLineColor?: string | number;
    /** @deprecated Используйте `lineWidth`. */
    defaultLineWidth?: number;
    /** @deprecated Используйте `lineOpacity`. */
    defaultLineOpacity?: number;
    /** @deprecated Используйте `lineAltitudeMode`. */
    defaultLineAltitudeMode?: 'clampToGround' | 'absolute';
    /** @deprecated Используйте `lineAltitude`. */
    defaultLineAltitude?: number;
    /** @deprecated Используйте `lineAltitude`. */
    defaultLineAltitudeOffset?: number;
    /** @deprecated Используйте `lineDepthTest`. */
    defaultLineDepthTest?: boolean;
    /** @deprecated Используйте `lineDepthWrite`. */
    defaultLineDepthWrite?: boolean;
    /** @deprecated Используйте `lineMinZoom`. */
    defaultLineMinZoom?: number;
    /** @deprecated Используйте `lineMaxZoom`. */
    defaultLineMaxZoom?: number;

    /** Цвет векторов по умолчанию. */
    vectorColor?: string | number;
    /** Толщина векторов по умолчанию. */
    vectorWidth?: number;
    /** Непрозрачность векторов по умолчанию. */
    vectorOpacity?: number;
    /** Размер стрелки вектора по умолчанию. */
    vectorArrowSize?: number;
    /** Единицы размера стрелки ('px' | …). */
    vectorArrowSizeMode?: ArrowSizeMode;
    /** Масштаб высоты вектора. */
    vectorHeightScale?: number;
    /** Высота вектора по умолчанию. */
    vectorAltitude?: number;
    /** Режим высоты вектора по умолчанию. */
    vectorAltitudeMode?: 'clampToGround' | 'absolute';
    /** Тест глубины векторов по умолчанию. */
    vectorDepthTest?: boolean;
    /** Запись глубины векторов по умолчанию. */
    vectorDepthWrite?: boolean;
    /** Минимальный зум видимости векторов. */
    vectorMinZoom?: number;
    /** Максимальный зум видимости векторов. */
    vectorMaxZoom?: number;
    /** Упрощение геометрии векторов. */
    vectorSimplify?: boolean;
    /** Допуск упрощения векторов. */
    vectorSimplifyTolerance?: number;
    /** Шаг зума для упрощения векторов. */
    vectorSimplifyZoomBucket?: number;
    /** @deprecated Используйте `vectorColor`. */
    defaultVectorColor?: string | number;
    /** @deprecated Используйте `vectorWidth`. */
    defaultVectorWidth?: number;
    /** @deprecated Используйте `vectorOpacity`. */
    defaultVectorOpacity?: number;
    /** @deprecated Используйте `vectorArrowSize`. */
    defaultVectorArrowSize?: number;
    /** @deprecated Используйте `vectorArrowSizeMode`. */
    defaultVectorArrowSizeMode?: ArrowSizeMode;
    /** @deprecated Используйте `vectorHeightScale`. */
    defaultVectorHeightScale?: number;
    /** @deprecated Используйте `vectorAltitude`. */
    defaultVectorAltitude?: number;
    /** @deprecated Используйте `vectorAltitudeMode`. */
    defaultVectorAltitudeMode?: 'clampToGround' | 'absolute';
    /** @deprecated Используйте `vectorDepthTest`. */
    defaultVectorDepthTest?: boolean;
    /** @deprecated Используйте `vectorDepthWrite`. */
    defaultVectorDepthWrite?: boolean;
    /** @deprecated Используйте `vectorMinZoom`. */
    defaultVectorMinZoom?: number;
    /** @deprecated Используйте `vectorMaxZoom`. */
    defaultVectorMaxZoom?: number;
    /** @deprecated Используйте `vectorSimplify`. */
    defaultVectorSimplify?: boolean;
    /** @deprecated Используйте `vectorSimplifyTolerance`. */
    defaultVectorSimplifyTolerance?: number;
    /** @deprecated Используйте `vectorSimplifyZoomBucket`. */
    defaultVectorSimplifyZoomBucket?: number;

    /** Заливка полигонов по умолчанию (цвет с альфой). */
    fill?: string | number;
    /** Непрозрачность заливки полигонов по умолчанию. */
    fillOpacity?: number;
    /** Цвет обводки полигонов по умолчанию. */
    stroke?: string | number;
    /** Толщина обводки полигонов по умолчанию. */
    strokeWidth?: number;
    /** Непрозрачность обводки полигонов по умолчанию. */
    strokeOpacity?: number;
    /** @deprecated Используйте `fill`. */
    defaultFill?: string | number;
    /** @deprecated Используйте `fill`. */
    defaultFillColor?: string | number;
    /** @deprecated Используйте `fillOpacity`. */
    defaultFillOpacity?: number;
    /** @deprecated Используйте `stroke`. */
    defaultStroke?: string | number;
    /** @deprecated Используйте `stroke`. */
    defaultStrokeColor?: string | number;
    /** @deprecated Используйте `strokeWidth`. */
    defaultWidth?: number;
    /** @deprecated Используйте `strokeWidth`. */
    defaultStrokeWidth?: number;
    /** @deprecated Используйте `strokeOpacity`. */
    defaultStrokeOpacity?: number;
    /** Режим высоты полигонов по умолчанию. */
    polygonAltitudeMode?: 'clampToGround' | 'absolute';
    /** Высота полигонов по умолчанию. */
    polygonAltitude?: number;
    /** Тест глубины полигонов по умолчанию. */
    polygonDepthTest?: boolean;
    /** Запись глубины полигонов по умолчанию. */
    polygonDepthWrite?: boolean;
    /** Минимальный зум видимости полигонов. */
    polygonMinZoom?: number;
    /** Максимальный зум видимости полигонов. */
    polygonMaxZoom?: number;
    /** Выдавливание полигонов по умолчанию. */
    polygonExtruded?: boolean;
    /** Высота выдавливания полигонов по умолчанию. */
    polygonHeight?: number;
    /** Минимальная высота выдавливания полигонов по умолчанию. */
    polygonMinHeight?: number;
    /** Капители подписей объектов слоя по умолчанию; свойство feature переопределяет. */
    titleCaps?: boolean;
    /** Режим подписи полигонов по умолчанию: 'point' (в точке) | 'inside' (внутри, по кривым). */
    labelMode?: 'point' | 'inside';
    /** Настройки раскладки для labelMode 'inside' (все расстояния — в em от размера шрифта). */
    labelOptions?: Record<string, number>;

    /** Примитив 3D-полигонов по умолчанию. */
    polygon3DPrimitiveType?: PrimitiveType;
    /** Размер 3D-полигонов по умолчанию. */
    polygon3DSize?: SizeSpec | null;
    /** Якорь 3D-полигонов по умолчанию. */
    polygon3DAnchor?: [number, number, number];
    /** Высота 3D-полигонов по умолчанию. */
    polygon3DAltitude?: number;
    /** Режим высоты 3D-полигонов по умолчанию. */
    polygon3DAltitudeMode?: 'clampToGround' | 'absolute';
    /** Подгонка 3D-модели под полигон по умолчанию. */
    polygon3DFit?: Area3DFit;
    /** Поворот 3D-полигонов по умолчанию, четверти оборота (0..3). */
    polygon3DTurns?: number;
    /** URL модели 3D-полигонов по умолчанию. */
    polygon3DModelUrl?: string | null;
    /** Тест глубины 3D-полигонов по умолчанию. */
    polygon3DDepthTest?: boolean;
    /** Запись глубины 3D-полигонов по умолчанию. */
    polygon3DDepthWrite?: boolean;

    /** @deprecated Используйте `polygonAltitudeMode`. */
    defaultPolygonAltitudeMode?: 'clampToGround' | 'absolute';
    /** @deprecated Используйте `polygonAltitude`. */
    defaultPolygonAltitude?: number;
    /** @deprecated Используйте `polygonAltitude`. */
    defaultPolygonAltitudeOffset?: number;
    /** @deprecated Используйте `polygonDepthTest`. */
    defaultPolygonDepthTest?: boolean;
    /** @deprecated Используйте `polygonDepthWrite`. */
    defaultPolygonDepthWrite?: boolean;
    /** @deprecated Используйте `polygonMinZoom`. */
    defaultPolygonMinZoom?: number;
    /** @deprecated Используйте `polygonMaxZoom`. */
    defaultPolygonMaxZoom?: number;
    /** @deprecated Используйте `polygonExtruded`. */
    defaultPolygonExtruded?: boolean;
    /** @deprecated Используйте `polygonHeight`. */
    defaultPolygonHeight?: number;
    /** @deprecated Используйте `polygonMinHeight`. */
    defaultPolygonMinHeight?: number;
    /** @deprecated Используйте `titleCaps`. */
    defaultTitleCaps?: boolean;
    /** @deprecated Используйте `labelMode`. */
    defaultPolygonLabelMode?: 'point' | 'inside';
    /** @deprecated Используйте `labelOptions`. */
    defaultPolygonLabelOptions?: Record<string, number>;
    /** @deprecated Используйте `polygon3DPrimitiveType`. */
    defaultPolygon3DPrimitiveType?: PrimitiveType;
    /** @deprecated Используйте `polygon3DSize`. */
    defaultPolygon3DSize?: SizeSpec | null;
    /** @deprecated Используйте `polygon3DAnchor`. */
    defaultPolygon3DAnchor?: [number, number, number];
    /** @deprecated Используйте `polygon3DAltitude`. */
    defaultPolygon3DAltitude?: number;
    /** @deprecated Используйте `polygon3DAltitudeMode`. */
    defaultPolygon3DAltitudeMode?: 'clampToGround' | 'absolute';
    /** @deprecated Используйте `polygon3DFit`. */
    defaultPolygon3DFit?: Area3DFit;
    /** @deprecated Используйте `polygon3DTurns`. */
    defaultPolygon3DTurns?: number;
    /** @deprecated Используйте `polygon3DTurns`. */
    defaultPolygon3DRotate?: number;
    /** @deprecated Используйте `polygon3DModelUrl`. */
    defaultPolygon3DModelUrl?: string | null;
    /** @deprecated Используйте `polygon3DDepthTest`. */
    defaultPolygon3DDepthTest?: boolean;
    /** @deprecated Используйте `polygon3DDepthWrite`. */
    defaultPolygon3DDepthWrite?: boolean;
}

// =====================================================================
// Style helpers (free functions, no `this`)
// =====================================================================

export function pickStyleLevel(cfg: StyleTypeConfig | undefined, value: any): StyleRule | null {
    if (!cfg) return null;
    if (value != null && cfg.cases) {
        const c = cfg.cases[value];
        if (c) return c as StyleRule;
    }
    return cfg.default ?? null;
}

/**
 * Диапазонный выбор правила по числовому значению: первый диапазон, в который попало
 * значение [min, max). Нечисловое значение диапазонам не соответствует.
 */
export function pickStyleRange(ranges: StyleRangeRule[] | undefined, value: unknown): StyleRule | null {
    if (!ranges || !ranges.length) return null;
    const num = typeof value === 'number' ? value : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN);
    if (!isFinite(num)) return null;
    for (const r of ranges) {
        if ((r.min == null || num >= r.min) && (r.max == null || num < r.max)) return r;
    }
    return null;
}

/**
 * Проверка стиля: при наличии `cases` поле `by` обязательно — по нему выбирается
 * правило. Без `by` правило молча не применялось бы (искался бы `props.category`).
 */
export function assertStyleHasBy(style: StyleConfig | null | undefined): void {
    if (!style) return;
    const hasCases = !!style.cases || (['polygon', 'line', 'point', 'area3D', 'marker3D', 'vector'] as const)
        .some(k => !!(style as any)[k]?.cases);
    if (hasCases && !style.by) {
        throw new Error(
            'GeoJSON style: при использовании `cases` обязательно укажите `by` — '
            + 'имя поля свойств, по значению которого выбирается правило. '
            + 'Пример: style: { by: "kind", polygon: { cases: { hot: {...} } } }',
        );
    }
}

/** Сначала точное значение в cases, затем диапазон в ranges, иначе default. */
const pickStyleLevelWithRanges = (cfg: StyleTypeConfig | undefined, value: unknown): StyleRule | null => {
    if (!cfg) return null;
    if (value != null && cfg.cases && cfg.cases[value as string]) return cfg.cases[value as string];
    const ranged = pickStyleRange(cfg.ranges, value);
    if (ranged) return ranged;
    return cfg.default ?? null;
};

export function resolveStyle(style: StyleConfig | null, props: Props, type: StyleTypeKey): StyleRule | null {
    if (!style) return null;
    const value = props[style.by ?? 'category'];
    const shared = pickStyleLevelWithRanges(style, value);
    const perType = pickStyleLevelWithRanges(style[type], value);
    if (!shared && !perType) return null;
    if (!shared) return perType;
    if (!perType) return shared;
    return { ...shared, ...perType };
}

export function normalizeStyle<T extends Record<string, any>>(
    src: Record<string, any> | null | undefined,
    aliases: Record<string, string>,
): Partial<T> | null {
    if (!src) return null;
    const out: any = { ...src };
    for (const [alias, canonical] of Object.entries(aliases)) {
        // Самоалиас (fill → fill): ключ уже каноничный, его нельзя удалять.
        if (alias === canonical) {
            if (NUMERIC_OPTION_KEYS.has(canonical) && out[canonical] != null) {
                out[canonical] = asNumber(out[canonical]) ?? out[canonical];
            }
            continue;
        }
        if (out[canonical] === undefined && out[alias] != null) {
            out[canonical] = NUMERIC_OPTION_KEYS.has(canonical)
                ? asNumber(out[alias]) ?? out[alias]
                : out[alias];
        }
        delete out[alias];
    }
    return out as Partial<T>;
}

export function interpolateStyle<T extends Record<string, any> | null | undefined>(style: T, props: Props): T {
    if (!style || typeof style !== 'object') return style;
    const out: any = {};
    for (const [k, v] of Object.entries(style as any)) {
        out[k] = (typeof v === 'string' && v.includes('{')) ? interpolate(v, props) : v;
    }
    return out as T;
}

export function evaluateValueExpression(props: Props, exprOrFn: string | ((p: Props) => number)): number {
    if (typeof exprOrFn === 'function') return exprOrFn(props);
    try {
        const fn = new Function('props', `
            const __scope = new Proxy(
                Object.assign(Object.create(null), { props }),
                {
                    has: (t, k) => typeof k === 'string' && (
                        Object.prototype.hasOwnProperty.call(t, k) ||
                        Object.prototype.hasOwnProperty.call(props, k)),
                    get: (t, k) => {
                        if (typeof k !== 'string') return undefined;
                        if (Object.prototype.hasOwnProperty.call(t, k)) return t[k];
                        return props[k];
                    },
                });
            with (__scope) { return Number(${exprOrFn}); }
        `);
        return fn(props);
    } catch { return NaN; }
}

export function getTitle(
    titleField: string | null,
    props: Props,
    titleFallback = false,
): string {
    if (titleField) {
        const v = props[titleField];
        if (v != null && v !== '') {
            // В `titleField` можно передать шаблон ('{name}, {year}') — тогда
            // подставляем значения из props. Без шаблона поведение прежнее.
            const s = String(v);
            return s.includes('{') ? interpolate(s, props) : s;
        }
    }
    // Подпись из props.title / props.name — только по явному запросу (titleFallback).
    // По умолчанию полигон НЕ подсасывает подпись из name: без titleField подписи нет.
    if (!titleFallback) return '';
    const fallback = props.title || props.name || '';
    return typeof fallback === 'string' && fallback.includes('{')
        ? interpolate(fallback, props)
        : fallback;
}

export function getTooltip(
    tooltip: string | ((props: Props) => string | null) | null,
    tooltipField: string | null,
    props: Props,
): string {
    if (typeof tooltip === 'function') {
        try {
            const out = tooltip(props);
            if (out != null) return String(out);
        } catch (e) { console.warn('GeoJSONLayer: tooltip callback threw', e); }
    } else if (typeof tooltip === 'string' && tooltip) {
        return tooltip.includes('{') ? interpolate(tooltip, props) : tooltip;
    }
    if (tooltipField) {
        const raw = props[tooltipField];
        if (raw != null && raw !== '') {
            return String(raw).includes('{') ? interpolate(String(raw), props) : String(raw);
        }
    }
    return props.tooltip || props.description || '';
}

// =====================================================================
// Parsers
// =====================================================================

export function parseSize(raw: any): number[] | null {
    if (!raw) return null;
    if (Array.isArray(raw)) return raw as number[];
    if (typeof raw === 'string') {
        const p = raw.split(',').map(Number);
        if (p.length >= 1 && p.length <= 3 && p.every(v => !isNaN(v))) return p;
    }
    return null;
}
export function parseIconSize(raw: any): IconSize | null {
    const a = parseSize(raw);
    return a && a.length === 2 ? [a[0], a[1]] : null;
}
export function parseSizeSpec(raw: any): SizeSpec | null {
    const a = parseSize(raw);
    return a && a.length >= 1 && a.length <= 3 ? a : null;
}
export function parsePair(raw: any): [number, number] | null {
    if (!raw) return null;
    if (Array.isArray(raw) && raw.length === 2) {
        const [a, b] = raw;
        if (typeof a === 'number' && typeof b === 'number' && isFinite(a) && isFinite(b)) return [a, b];
    }
    if (typeof raw === 'string') {
        const p = raw.split(',').map(Number);
        if (p.length === 2 && p.every(v => !isNaN(v))) return [p[0], p[1]];
    }
    return null;
}
export function parseTriple(raw: any): [number, number, number] | null {
    if (!raw) return null;
    if (Array.isArray(raw) && raw.length === 3) {
        const [a, b, c] = raw;
        if (typeof a === 'number' && typeof b === 'number' && typeof c === 'number'
            && isFinite(a) && isFinite(b) && isFinite(c)) return [a, b, c];
    }
    if (typeof raw === 'string') {
        const p = raw.split(',').map(Number);
        if (p.length === 3 && p.every(v => !isNaN(v))) return [p[0], p[1], p[2]];
    }
    return null;
}
export function asNumber(v: any): number | undefined {
    if (typeof v === 'number' && isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '') {
        const n = Number(v);
        if (isFinite(n)) return n;
    }
    return undefined;
}