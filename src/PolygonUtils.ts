/** PolygonUtils.ts — типы, константы и чистые вспомогательные функции для полигонов. */
import { THREE } from './js_TP/tpb.js';
import type { TitleAlignH, ZoomInterpolation } from './SpatialObject.js';
import { Projections } from './Projections.js';
import type { SpatialPosition } from './SpatialObject.js';

// =====================================================================
// Types
// =====================================================================

export type LonLat = [number, number];
export type PolygonCoord = SpatialPosition;
export type PolygonRing = PolygonCoord[];
export type TitleAlign = TitleAlignH;
export type AltitudeMode = 'clampToGround' | 'absolute';
export type FillPatternFit = 'tile' | 'bounds';
export type FillPatternSource = string | HTMLImageElement | HTMLCanvasElement | null;

export type PolygonLabelMode = 'point' | 'inside';

/**
 * Стиль подписи. Все поля необязательны; остальные CSS-свойства передаются как есть.
 * `fontStyle` — начертание (normal | italic | oblique). Старое имя `textFontStyle`
 * (тайловые стили) поддерживается как алиас, см. resolveTitleStyle.
 */
export interface TitleStyle {
    fontFamily?: string;
    fontWeight?: string | number;
    fontStyle?: string;
    fontSize?: string | number;
    color?: string;
    [cssProp: string]: string | number | undefined;
}

/**
 * Приводит стиль подписи к каноническому виду: textFontStyle → fontStyle.
 * Явно заданный fontStyle имеет приоритет над алиасом.
 */
export function resolveTitleStyle(style: Record<string, any> | null | undefined): TitleStyle {
    if (!style) return {};
    const out: Record<string, any> = { ...style };
    if (out.fontStyle === undefined && out.textFontStyle !== undefined) {
        out.fontStyle = out.textFontStyle;
    }
    delete out.textFontStyle;
    return out as TitleStyle;
}

export interface PolygonInsideLabelOptions {
    /** Зазор между строками, em. По умолчанию 35/16. */
    gap?: number;
    /** Положение группы строк по высоте полигона, 0..1. По умолчанию 0.5. */
    center?: number;
    /** Отступ от границы полигона, em. По умолчанию 25/16. */
    margin?: number;
    /** Степень сглаживания линий, 0..100. По умолчанию 46. */
    smoothing?: number;
    /** Число строк; по умолчанию — число слов в подписи. */
    count?: number;
    /** Максимальный изгиб строки, em. По умолчанию 4. */
    bend?: number;
    /**
     * Приоритет длины над равномерностью, 0..1.
     * 1 — брать только самые длинные варианты (длина важнее);
     * 0 — любые допустимые варианты, выбирается ближайший к равномерному делению.
     * По умолчанию 0.97.
     */
    lengthPriority?: number;
    /**
     * Минимальный трекинг (межбуквенный интервал), em.
     * Линия, где трекинг меньше этого значения (буквы сходятся), отбрасывается.
     * 0 — буквы не накладываются; по умолчанию 0.
     */
    minTracking?: number;
}

export interface PolygonOptions {
    rings: PolygonRing[];
    crs?: string;
    /** Заливка: цвет (с альфой `#rrggbbaa`/`rgba()`) или узор/изображение. */
    fill?: string | number | FillPatternSource;
    /** @deprecated Используйте `fill`. */
    fillColor?: string | number;
    /** @deprecated Альфа задаётся в цвете `fill` или через `opacity`. */
    fillOpacity?: number;
    fillPattern?: FillPatternSource;
    fillPatternScale?: number;
    fillPatternFit?: FillPatternFit;
    /** Цвет обводки (с альфой в цвете). */
    stroke?: string | number;
    /** @deprecated Используйте `stroke`. */
    strokeColor?: string | number;
    /** Толщина обводки. */
    width?: number;
    /** @deprecated Используйте `width`. */
    strokeWidth?: number;
    /** @deprecated Альфа задаётся в цвете `stroke` или через `opacity`. */
    strokeOpacity?: number;
    /** Общая прозрачность объекта (множитель к альфе цветов). */
    opacity?: number;
    altitudeMode?: AltitudeMode;
    altitude?: number;
    /** Смещение высоты (при `altitudeMode: 'clampToGround'`). */
    offset?: number;
    /** @deprecated Используйте `offset`. */
    altitudeOffset?: number;
    extruded?: boolean;
    height?: number;
    minHeight?: number;
    depthTest?: boolean;
    depthWrite?: boolean;
    castShadow?: boolean;
    receiveShadow?: boolean;
    roughness?: number;
    metalness?: number;
    minZoom?: number;
    maxZoom?: number;
    title?: string;
    titleOffset?: [number, number];
    titleAlign?: TitleAlign;
    titleStyle?: TitleStyle;
    /** Капители для этой подписи: true/false переопределяет настройку карты; не задано — глобальная. */
    titleCaps?: boolean;
    titleMinZoom?: number;
    titleMaxZoom?: number;
    titleAllowOverflow?: boolean;
    titlePriority?: number;
    /**
     * Где рисовать подпись полигона:
     *  - 'point'  — в точке (центроид / visual center), по умолчанию;
     *  - 'inside' — строками внутри полигона (по центру или поровну по высоте);
     *    если не помещается — откат на 'point', если и там не помещается — подпись скрыта.
     */
    labelMode?: PolygonLabelMode;
    /** Настройки раскладки для labelMode 'inside' (все расстояния — в em от размера шрифта). */
    labelOptions?: PolygonInsideLabelOptions;
    onClick?: (event: MouseEvent, polygon: any) => void;
    onHover?: (hovered: boolean) => void;
    tooltip?: string;
    useSimpleStroke?: boolean;
    useWorkerForTriangulation?: boolean;
    /**
     * Алгоритм триангуляции заливки:
     *  - 'auto'   — по умолчанию: earcut на глобусе/полярных кольцах, CDT на плоской карте;
     *  - 'earcut' — всегда earcut (быстро; на плоских полигонах с дырами корректен);
     *  - 'cdt2d'  — всегда Constrained Delaunay (cdt2d).
     */
    triangulator?: 'auto' | 'earcut' | 'cdt2d';
    /**
     * Разрезать контур в точках самопересечения в проекции и триангулировать
     * куски отдельно (плоская карта). По умолчанию включено; false — отключить.
     */
    splitSelfIntersections?: boolean;
    properties?: Record<string, any>;
    userData?: Record<string, any>;
    zoomInterpolate?: ZoomInterpolation | null;
    tooltipOnHover?: boolean;
    simplify?: boolean;
    simplifyTolerance?: number;
    simplifyZoomBucket?: number;
}

export interface PolygonRenderOrder {
    BOTTOM: number; SIDE: number; TOP: number; STROKE: number;
}

export const POLYGON_RENDER_ORDER: PolygonRenderOrder = {
    BOTTOM: 900, SIDE: 901, TOP: 902, STROKE: 903,
};

export const INVALID_EDGE_FRACTION = 8;
export const DEFAULT_FILL_PATTERN_SCALE = 64;
export const REBUILD_DEBOUNCE_MS = 60;

export interface UVParams {
    originX: number; originZ: number; scaleX: number; scaleZ: number;
}

/** Спроецированное кольцо с высотами узлов (кэш по бакету). */
export interface RenderRing {
    worldCoords: [number, number][];
    heights: number[];
    /** Геодезические координаты узлов (параллельно worldCoords); на глобусе по ним строится эллипсоид. */
    lonLats?: Array<[number, number] | null>;
}

/** Мировая точка поверхности (плоской или эллипсоидальной) в XYZ. */
export interface WorldPoint3 {
    x: number; y: number; z: number;
}

/** Интерполяция по поверхности: линейная на плоскости, slerp на глобусе; t 0…1, R — радиус (для глобуса). */
export function interpolateSurface(a: WorldPoint3, b: WorldPoint3, t: number, R: number): WorldPoint3 {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const la = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
    const lb = Math.sqrt(b.x * b.x + b.y * b.y + b.z * b.z);

    // Плоский мир (или вырожденные входы) — линейная интерполяция.
    if (!(R > 0) || !(la > 1e-6) || !(lb > 1e-6)) {
        return { x: a.x + dx * t, y: a.y + dy * t, z: a.z + dz * t };
    }

    // Угол между направлениями из центра — «цена» хорды.
    const cosA = Math.max(-1, Math.min(1,
        (a.x * b.x + a.y * b.y + a.z * b.z) / (la * lb)));
    const omega = Math.acos(cosA);
    if (!(omega > 1e-9)) return { x: a.x + dx * t, y: a.y + dy * t, z: a.z + dz * t };

    const sinO = Math.sin(omega);
    const wa = Math.sin((1 - t) * omega) / sinO;
    const wb = Math.sin(t * omega) / sinO;
    const x = a.x * wa + b.x * wb;
    const y = a.y * wa + b.y * wb;
    const z = a.z * wa + b.z * wb;
    const len = Math.sqrt(x * x + y * y + z * z);
    // Радиус — линейно между фактическими |a| и |b| (учитывает высоты).
    const r = la + (lb - la) * t;
    const k = len > 1e-9 ? r / len : 1;
    return { x: x * k, y: y * k, z: z * k };
}

/** Угол (рад) между направлениями из центра Земли; NaN для плоского режима. */
export function centralAngle(a: WorldPoint3, b: WorldPoint3): number {
    const la = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
    const lb = Math.sqrt(b.x * b.x + b.y * b.y + b.z * b.z);
    if (!(la > 1e-6) || !(lb > 1e-6)) return NaN;
    const c = (a.x * b.x + a.y * b.y + a.z * b.z) / (la * lb);
    return Math.acos(Math.max(-1, Math.min(1, c)));
}

// =====================================================================
// Pure helpers
// =====================================================================

export function crossY(p0: any, p1: any, p2: any): number {
    const dx1 = p1.x - p0.x, dz1 = p1.y - p0.y;
    const dx2 = p2.x - p0.x, dz2 = p2.y - p0.y;
    return dz1 * dx2 - dx1 * dz2;
}

export function flipIndices(indices: number[]): number[] {
    const result = new Array(indices.length);
    for (let i = 0; i < indices.length; i += 3) {
        result[i] = indices[i];
        result[i + 1] = indices[i + 2];
        result[i + 2] = indices[i + 1];
    }
    return result;
}

export function isPointInsideRings(
    rings: ReadonlyArray<ReadonlyArray<readonly [number, number]>>,
    x: number, y: number,
): boolean {
    let inside = false;
    for (const ring of rings) {
        const n = ring.length;
        if (n < 2) continue;
        for (let i = 0, j = n - 1; i < n; j = i++) {
            const a = ring[i], b = ring[j];
            if (((a[1] > y) !== (b[1] > y)) &&
                x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) {
                inside = !inside;
            }
        }
    }
    return inside;
}

export function minDistToRings(
    rings: ReadonlyArray<ReadonlyArray<readonly [number, number]>>,
    x: number, y: number,
): number {
    let bestSq = Infinity;
    for (const ring of rings) {
        const n = ring.length;
        if (n < 2) continue;
        for (let i = 0, j = n - 1; i < n; j = i++) {
            const a = ring[i], b = ring[j];
            const dx = b[0] - a[0], dy = b[1] - a[1];
            const l2 = dx * dx + dy * dy;
            let t = l2 > 0 ? ((x - a[0]) * dx + (y - a[1]) * dy) / l2 : 0;
            if (t < 0) t = 0; else if (t > 1) t = 1;
            const px = a[0] + t * dx, py = a[1] + t * dy;
            const ddx = x - px, ddy = y - py;
            const dSq = ddx * ddx + ddy * ddy;
            if (dSq < bestSq) bestSq = dSq;
        }
    }
    return Math.sqrt(bestSq);
}

export function approxVisualCenter(
    rings: ReadonlyArray<ReadonlyArray<readonly [number, number]>>,
    precision: number = 0,
): [number, number] | null {
    if (!rings || !rings.length) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const ring of rings) {
        for (const p of ring) {
            if (!p) continue;
            if (p[0] < minX) minX = p[0];
            if (p[0] > maxX) maxX = p[0];
            if (p[1] < minY) minY = p[1];
            if (p[1] > maxY) maxY = p[1];
        }
    }
    if (!isFinite(minX)) return null;
    const w = maxX - minX, h = maxY - minY;
    if (w < 1e-12 || h < 1e-12) return [(minX + maxX) / 2, (minY + maxY) / 2];

    let step = Math.min(w, h) / 10;
    let bx = (minX + maxX) / 2;
    let by = (minY + maxY) / 2;
    let bestD = -1;

    for (let iter = 0; iter < 3; iter++) {
        const sx = iter === 0 ? minX : bx - step * 2.5;
        const sy = iter === 0 ? minY : by - step * 2.5;
        const ex = iter === 0 ? maxX : bx + step * 2.5;
        const ey = iter === 0 ? maxY : by + step * 2.5;
        for (let x = sx; x <= ex; x += step) {
            for (let y = sy; y <= ey; y += step) {
                if (!isPointInsideRings(rings, x, y)) continue;
                const d = minDistToRings(rings, x, y);
                if (d > bestD) { bestD = d; bx = x; by = y; }
            }
        }
        step /= 4;
        if (precision > 0 && step < precision) break;
    }
    return [bx, by];
}


// =====================================================================
// Shared pattern textures
// =====================================================================

const _sharedPatternTextures = new Map<string, any>();

export function getSharedPatternTexture(url: string): any {
    let tex = _sharedPatternTextures.get(url);
    if (tex) return tex;
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    tex = loader.load(url, undefined, undefined, (err: any) => {
        console.warn('Polygon: fillPattern load failed', url, err);
        _sharedPatternTextures.delete(url);
    });
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    _sharedPatternTextures.set(url, tex);
    return tex;
}

export function hasGapMask(map: any): boolean {
    if (!map) return false;

    // Глобус: плоской stencil-маски нет (см. Graticule._createStencilMask), поэтому
    // stencil-тест у полигонов и тайлов не нужен. Иначе они требуют Equal 1 и пропадают.
    if (map.globe) {
        map.__hasGapMaskCache = false;
        return false;
    }

    // Проверяем кэш (чтобы не тормозить)
    if (map.__hasGapMaskCache !== undefined) return map.__hasGapMaskCache;

    let found = false;
    // 1. Ищем Graticule в слоях
    const graticule = map._dynamicLayers?.find((l: any) => l.constructor?.name === 'Graticule' || l.name === 'graticule');
    if (graticule && graticule._maskEnabled !== false) {
        found = true;
    }
    
    // 2. Если не нашли, проверяем сцену
    if (!found) {
        map.worldGroup?.traverse((obj: any) => {
            if (obj.name === 'graticule-mask') found = true;
        });
    }
    
    map.__hasGapMaskCache = found;
    return found;
}

/**
 * Смотрит ли камера с заметным наклоном (pitch). При взгляде сверху плоская
 * stencil-маска точно совпадает с проекцией объектов на её высоте; при
 * наклоне поднятые объекты уезжают относительно маски.
 */
function isCameraTilted(map: any): boolean {
    try {
        const cam = map?.camera;
        const target = map?.controls?.target;
        if (!cam || !target) return false;
        const dx = cam.position.x - target.x;
        const dy = cam.position.y - target.y;
        const dz = cam.position.z - target.z;
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (!(len > 1e-6)) return false;
        // pitch = угол от вертикали: 0 — смотрим строго сверху.
        const pitchDeg = Math.acos(Math.max(-1, Math.min(1, dy / len))) * 180 / Math.PI;
        return pitchDeg > 10;
    } catch {
        return false;
    }
}

/**
 * Применяет stencil-маску сетки (Graticule) к материалу объекта.
 *
 * Маска — ПЛОСКИЙ полигон по границам лепестков проекции на высоте сетки,
 * с depthTest: false. Она корректно обрезает объекты, лежащие в её плоскости
 * (например, продлённую Антарктиду по границе мира в проекции Гуда).
 *
 * Но ПОДНЯТЫЙ над плоскостью объект при наклоне камеры проецируется не туда,
 * где маска оставила метку: его силуэт заходит в незаштрихованную область и
 * «обрезается» линиями сетки. Поэтому с поднятых объектов при заметном
 * наклоне маску снимаем. При взгляде сверху расхождения нет — маска остаётся
 * для всех, и Антарктида обрезается как прежде.
 *
 * `elevation` — высота нижней части объекта над плоскостью сетки (м).
 */
export function applyGapMaskToMaterial(material: any, map: any, elevation?: number): void {
    if (!material) return;

    const lifted = typeof elevation === 'number' && Number.isFinite(elevation) && Math.abs(elevation) > 1;
    if (lifted && isCameraTilted(map)) {
        material.stencilWrite = false;
        material.needsUpdate = true;
        return;
    }

    // Кэш hasGapMask мог запомнить «нет маски», если материал создан до того,
    // как Graticule попал на карту (порядок добавления слоёв). Поэтому при
    // применении к материалу проверяем заново.
    if (map) map.__hasGapMaskCache = undefined;

    if (hasGapMask(map)) {
        material.stencilWrite = true;
        material.stencilRef = 1;
        material.stencilFunc = THREE.EqualStencilFunc ?? 514;
        material.stencilFail = THREE.KeepStencilOp ?? 7680;
        material.stencilZFail = THREE.KeepStencilOp ?? 7680;
        material.stencilZPass = THREE.KeepStencilOp ?? 7680;
    } else {
        material.stencilWrite = false;
    }
    material.needsUpdate = true;
}

/** Не используется в показанном коде; сохранён для совместимости. */
export let _rebuildSlotCounter = 0;

// ---------------------------------------------------------------------
// Constrained Delaunay triangulation (cdt2d)
// ---------------------------------------------------------------------
import cdt2d from './js_TP/cdt2d.js';
import earcut from './js_TP/earcut.js';

/** Ориентация точки C относительно направленной прямой AB: >0 слева, <0 справа, 0 на прямой. */
export function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

/**
 * Точка пересечения отрезков AB и CD (параметры t на AB, u на CD), либо null.
 * Касания/наложения не считаем (только строгие пересечения).
 */
export function segmentIntersectionPoint(
    ax: number, ay: number, bx: number, by: number,
    cx: number, cy: number, dx: number, dy: number,
): [number, number] | null {
    const rx = bx - ax, ry = by - ay;
    const sx = dx - cx, sy = dy - cy;
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-18) return null;
    const t = ((cx - ax) * sy - (cy - ay) * sx) / den;
    const u = ((cx - ax) * ry - (cy - ay) * rx) / den;
    if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
    return [ax + t * rx, ay + t * ry];
}

/**
 * Самопересечения кольца в ПРОЕЦИРОВАННЫХ координатах (как на сцене).
 * Проверяет все пары несоседних рёбер по знакам orient (с касанием).
 * Возвращает пары индексов вершин (i, j) — рёбра [i→i+1] и [j→j+1].
 * Вызывается только для диагностики / будущей разрезки.
 */
export function findSelfIntersections(coords: number[], ringStart: number, ringCount: number, maxPairs = 200): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    const n = ringCount;
    if (n < 4) return out;
    const P = (k: number) => {
        const idx = ringStart + (k % n);
        return [coords[idx * 2], coords[idx * 2 + 1]] as const;
    };
    for (let i = 0; i < n; i++) {
        const [ax, ay] = P(i), [bx, by] = P(i + 1);
        for (let j = i + 2; j < n; j++) {
            if (i === 0 && j === n - 1) continue; // соседние через замыкание
            const [cx, cy] = P(j), [dx, dy] = P(j + 1);
            const d1 = orient(ax, ay, bx, by, cx, cy);
            const d2 = orient(ax, ay, bx, by, dx, dy);
            const d3 = orient(cx, cy, dx, dy, ax, ay);
            const d4 = orient(cx, cy, dx, dy, bx, by);
            const proper = d1 * d2 < 0 && d3 * d4 < 0;
            if (proper) {
                out.push([i, j]);
                if (out.length >= maxPairs) return out;
            }
        }
    }
    return out;
}

/**
 * Разрезка кольца в точках самопересечения (проекционные координаты).
 * Вставляет точки пересечения в оба ребра каждой пары и делит кольцо на
 * простые цепочки. Возвращает массив колец-кусков (каждое — список точек [x,y]).
 * Работает для произвольных пар (i, j) из findSelfIntersections.
 */
export function splitRingAtSelfIntersections(
    coords: number[], ringStart: number, ringCount: number,
    pairs: Array<[number, number]>,
): Array<Array<[number, number]>> {
    const P = (k: number): [number, number] => {
        const idx = ringStart + (((k % ringCount) + ringCount) % ringCount);
        return [coords[idx * 2], coords[idx * 2 + 1]];
    };
    // Вставки на рёбрах: edgeIdx → список (t, point)
    const inserts = new Map<number, Array<{ t: number; p: [number, number] }>>();
    const addInsert = (edge: number, p: [number, number], t: number) => {
        if (!inserts.has(edge)) inserts.set(edge, []);
        inserts.get(edge)!.push({ t, p });
    };
    for (const [i, j] of pairs) {
        const A = P(i), B = P(i + 1), C = P(j), D = P(j + 1);
        const pt = segmentIntersectionPoint(A[0], A[1], B[0], B[1], C[0], C[1], D[0], D[1]);
        if (!pt) continue;
        // параметр t вдоль каждого ребра для сортировки
        const tAB = Math.hypot(pt[0] - A[0], pt[1] - A[1]) / Math.max(1e-30, Math.hypot(B[0] - A[0], B[1] - A[1]));
        const tCD = Math.hypot(pt[0] - C[0], pt[1] - C[1]) / Math.max(1e-30, Math.hypot(D[0] - C[0], D[1] - C[1]));
        addInsert(i, pt, tAB);
        addInsert(j, pt, tCD);
    }
    // Строим расширенное кольцо: исходные вершины + вставки по рёбрам
    const ext: Array<[number, number]> = [];
    for (let k = 0; k < ringCount; k++) {
        ext.push(P(k));
        const ins = inserts.get(k);
        if (ins) {
            ins.sort((a, b) => a.t - b.t);
            for (const it of ins) ext.push(it.p);
        }
    }
    // Точки пересечения — «узлы разреза». Разрезаем кольцо по этим точкам:
    // каждая цепочка между двумя узлами, ходя по кольцу, образует кусок.
    const isNode = ext.map(() => false);
    const nodeKeys = new Set<string>();
    for (const [, list] of inserts) for (const it of list) nodeKeys.add(it.p[0] + ',' + it.p[1]);
    ext.forEach((p, k) => { if (nodeKeys.has(p[0] + ',' + p[1])) isNode[k] = true; });
    const nodeIdx: number[] = [];
    for (let k = 0; k < ext.length; k++) if (isNode[k]) nodeIdx.push(k);
    if (nodeIdx.length < 2) return [ext];
    // Цепочки между соседними узлами по кольцу; каждая цепочка с замыканием
    // через ХОРДУ между её концами — образует кусок. Каждый узел связан с двумя
    // цепочками, поэтому пары цепочек дают замкнутые куски.
    const pieces: Array<Array<[number, number]>> = [];
    for (let s = 0; s < nodeIdx.length; s++) {
        const a = nodeIdx[s];
        const b = nodeIdx[(s + 1) % nodeIdx.length];
        const chain: Array<[number, number]> = [];
        let k = a;
        for (;;) {
            chain.push(ext[k]);
            if (k === b && chain.length > 1) break;
            k = (k + 1) % ext.length;
            if (chain.length > ext.length) break;
        }
        if (chain.length >= 3) pieces.push(chain);
    }
    return pieces;
}

/** Earcut по контуру без Steiner и CDT — для полярных и разорванных антимеридианом полигонов. */
export function triangulatePolygonEarcut(coords: number[], holeIndices: number[]): number[] {
    return earcut(coords, holeIndices, 2);
}

/** Азимутальная равнодистантная проекция lon/lat → плоскость (радианы) с центром в (centerLon, centerLat). */
export function azimuthalEquidistant(
    lon: number, lat: number, centerLon: number, centerLat: number,
): [number, number] {
    const toRad = Math.PI / 180;
    const φ = lat * toRad, φ0 = centerLat * toRad;
    const Δλ = (lon - centerLon) * toRad;
    const cosC = Math.sin(φ0) * Math.sin(φ) + Math.cos(φ0) * Math.cos(φ) * Math.cos(Δλ);
    const c = Math.acos(Math.max(-1, Math.min(1, cosC)));
    if (c < 1e-12) return [0, 0];
    const k = c / Math.sin(c);
    const x = k * Math.cos(φ) * Math.sin(Δλ);
    const y = k * (Math.cos(φ0) * Math.sin(φ) - Math.sin(φ0) * Math.cos(φ) * Math.cos(Δλ));
    return [x, y];
}

/** Обратная к azimuthalEquidistant: плоские (x, y) → [lon, lat] в градусах. */
export function inverseAzimuthalEquidistant(
    x: number, y: number, centerLon: number, centerLat: number,
): [number, number] {
    const toRad = Math.PI / 180;
    const φ0 = centerLat * toRad, λ0 = centerLon * toRad;
    const c = Math.hypot(x, y);
    if (c < 1e-12) return [centerLon, centerLat];
    const sinC = Math.sin(c), cosC = Math.cos(c);
    const φ = Math.asin(Math.max(-1, Math.min(1, cosC * Math.sin(φ0) + (y * sinC * Math.cos(φ0)) / c)));
    const λ = λ0 + Math.atan2(x * sinC, c * Math.cos(φ0) * cosC - y * Math.sin(φ0) * sinC);
    let lon = λ / toRad;
    while (lon > 180) lon -= 360;
    while (lon < -180) lon += 360;
    return [lon, φ / toRad];
}

/** Центр локальной проекции кольца: сферический центроид вершин. */
export function sphericalCentroidLonLat(lonLats: Array<[number, number]>): [number, number] {
    const toRad = Math.PI / 180;
    let x = 0, y = 0, z = 0;
    for (const [lo, la] of lonLats) {
        const φ = la * toRad, λ = lo * toRad;
        x += Math.cos(φ) * Math.cos(λ);
        y += Math.cos(φ) * Math.sin(λ);
        z += Math.sin(φ);
    }
    const lat = Math.atan2(z, Math.sqrt(x * x + y * y)) / toRad;
    const lon = Math.atan2(y, x) / toRad;
    return [lon, lat];
}

/** CDT: сначала контуры (внешнее кольцо и дыры), затем Steiner-точки без ограничений. */
export function triangulatePolygonCDT(
    coords: number[], holeIndices: number[], contourCount: number, debugName?: string,
): number[] {
    const n = coords.length / 2;
    if (n < 3) return [];
    const points: Array<[number, number]> = new Array(n);
    for (let i = 0; i < n; i++) points[i] = [coords[i * 2], coords[i * 2 + 1]];

    // Рёбра-ограничения — только по кольцам контура. Конец каждого кольца —
    // начало следующего (или contourCount для последнего), поэтому Steiner-точки
    // в замыкание колец не попадают.
    const starts = [0, ...holeIndices];
    const ends = [...holeIndices, contourCount];
    const edges: Array<[number, number]> = [];
    for (let r = 0; r < starts.length; r++) {
        const s = starts[r], e = ends[r];
        const len = e - s;
        if (len < 2) continue;
        for (let i = 0; i < len; i++) edges.push([s + i, s + ((i + 1) % len)]);
    }

    // Берём ВСЕ треугольники и сами отбираем внутренние: flood-fill cdt2d
    // (interior) отбрасывает всё, когда контур разорван антимеридианом или
    // полюсом. Критерий — центроид треугольника внутри полигона (even-odd).
    const tris: number[][] = cdt2d(points, edges, { delaunay: true, interior: true, exterior: true });

    // ДИАГНОСТИКА (временная): дубликаты точек, вырожденные и отброшенные треугольники.
    // Включается только при window.__triDebug = true.
    if (typeof window !== 'undefined' && (window as any).__triDebug) {
        const seen = new Map<string, number>();
        let dup = 0;
        const dupInfo: string[] = [];
        for (let i = 0; i < n; i++) {
            const k = points[i][0].toFixed(9) + ',' + points[i][1].toFixed(9);
            if (seen.has(k)) {
                dup++;
                if (dupInfo.length < 4) {
                    const j = seen.get(k)!;
                    // Тип вершины: контурная (i < contourCount) или Steiner/дуга (>= contourCount).
                    dupInfo.push(
                        `idx ${j}${j < contourCount ? '(контур)' : '(steiner)'} и ${i}${i < contourCount ? '(контур)' : '(steiner)'} ` +
                        `в (${points[i][0].toFixed(6)}, ${points[i][1].toFixed(6)}) ` +
                        `разность=${Math.abs(points[i][0] - points[j][0]).toExponential(1)}, ` +
                        `${Math.abs(points[i][1] - points[j][1]).toExponential(1)}`,
                    );
                }
            } else seen.set(k, i);
        }
        let degen = 0;
        for (const t of tris) {
            const a = points[t[0]], b = points[t[1]], c = points[t[2]];
            const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
            if (area2 < 1e-12) degen++;
        }
        (window as any).__triDebugLog = (window as any).__triDebugLog || [];
        (window as any).__triDebugLog.push({
            name: debugName ?? '?',
            points: n, contour: contourCount, rings: starts.length,
            edges: edges.length, duplicatePoints: dup, cdtTris: tris.length, degenerateTris: degen,
            dupInfo,
        });
    }

    // Ускорение even-odd: рёбра раскладываем по горизонтальным полосам, и точка
    // проверяется только против рёбер своей полосы. Раньше это был полный
    // перебор всех рёбер на каждый треугольник — на крупных полигонах секунды.
    let gMinY = Infinity, gMaxY = -Infinity;
    for (let i = 0; i < n; i++) {
        const py = points[i][1];
        if (py < gMinY) gMinY = py;
        if (py > gMaxY) gMaxY = py;
    }
    const BANDS = Math.max(1, Math.min(1024, Math.ceil(Math.sqrt(n))));
    const bandH = (gMaxY - gMinY) / BANDS || 1;
    const bands: number[][] = Array.from({ length: BANDS }, () => []);
    const pushEdge = (i: number, j: number) => {
        const y1 = points[i][1], y2 = points[j][1];
        const lo = Math.floor((Math.min(y1, y2) - gMinY) / bandH);
        const hi = Math.floor((Math.max(y1, y2) - gMinY) / bandH);
        for (let b = Math.max(0, lo); b <= Math.min(BANDS - 1, hi); b++) bands[b].push(i, j);
    };
    for (let s = 0; s < starts.length; s++) {
        const a = starts[s], b = ends[s];
        for (let i = a, j = b - 1; i < b; j = i++) pushEdge(j, i);
    }

    const inside = (x: number, y: number): boolean => {
        if (y < gMinY || y > gMaxY) return false;
        const bIdx = Math.max(0, Math.min(BANDS - 1, Math.floor((y - gMinY) / bandH)));
        const list = bands[bIdx];
        let c = false;
        for (let k = 0; k < list.length; k += 2) {
            const i = list[k], j = list[k + 1];
            const xi = points[i][0], yi = points[i][1];
            const xj = points[j][0], yj = points[j][1];
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
        }
        return c;
    };


    const out: number[] = [];
    for (const t of tris) {
        const a = points[t[0]], b = points[t[1]], c = points[t[2]];
        // Треугольник, у которого ребро пересекает разрыв развёртки (скачок
        // долготы около 180°), — ложный: на сфере он лежит снаружи. Отбрасываем.
        const cx = (a[0] + b[0] + c[0]) / 3, cy = (a[1] + b[1] + c[1]) / 3;
        if (!inside(cx, cy)) continue;
        out.push(t[0], t[1], t[2]);
    }
    return out;
}

/** Steiner-точки внутри полигона для глобуса (lon/lat), не ближе половины шага к рёбрам. */
export function globeSteinerLonLat(
    rings: Array<Array<[number, number]>>,
    stepDeg: number,
    maxPoints: number,
): Array<[number, number]> {
    if (!rings.length || !(stepDeg > 0)) return [];
    const outer = rings[0];
    if (outer.length < 3) return [];

    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (const [lo, la] of outer) {
        if (lo < minLon) minLon = lo; if (lo > maxLon) maxLon = lo;
        if (la < minLat) minLat = la; if (la > maxLat) maxLat = la;
    }
    if (!(maxLon > minLon) || !(maxLat > minLat)) return [];

    // Шаг по широте, при котором число точек не превышает maxPoints.
    let stepLat = stepDeg;
    const estimate = (s: number) => {
        const midCos = Math.max(0.2, Math.cos(((minLat + maxLat) / 2) * Math.PI / 180));
        return ((maxLon - minLon) * midCos / s) * ((maxLat - minLat) / s);
    };
    while (estimate(stepLat) > maxPoints && stepLat < 90) stepLat *= 1.25;

    // Минимальный отступ от рёбер: половина шага — точки не вплотную к контуру.
    const minEdgeDist = stepLat * 0.5;
    const minEdgeDistSq = minEdgeDist * minEdgeDist;

    const inside = (x: number, y: number): boolean => {
        let c = false;
        for (const ring of rings) {
            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                const xi = ring[i][0], yi = ring[i][1];
                const xj = ring[j][0], yj = ring[j][1];
                if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
            }
        }
        return c;
    };

    const distSqToEdges = (x: number, y: number): number => {
        let best = Infinity;
        for (const ring of rings) {
            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                const ax = ring[j][0], ay = ring[j][1];
                const bx = ring[i][0], by = ring[i][1];
                const dx = bx - ax, dy = by - ay;
                const len2 = dx * dx + dy * dy;
                let t = len2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / len2 : 0;
                t = t < 0 ? 0 : t > 1 ? 1 : t;
                const px = ax + t * dx - x, py = ay + t * dy - y;
                const d2 = px * px + py * py;
                if (d2 < best) best = d2;
            }
        }
        return best;
    };

    const out: Array<[number, number]> = [];
    for (let lat = minLat + stepLat / 2; lat < maxLat; lat += stepLat) {
        // Шаг по долготе, согласованный с широтой: ячейка ~квадратная на сфере.
        const cosLat = Math.max(0.2, Math.cos(lat * Math.PI / 180));
        const stepLon = stepLat / cosLat;
        for (let lon = minLon + stepLon / 2; lon < maxLon; lon += stepLon) {
            if (!inside(lon, lat)) continue;
            if (distSqToEdges(lon, lat) < minEdgeDistSq) continue;
            out.push([lon, lat]);
            if (out.length >= maxPoints) return out;
        }
    }
    return out;
}
