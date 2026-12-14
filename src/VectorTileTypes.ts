// VectorTileTypes.ts
import type { THREE } from './js_TP/tpb.js';
import type { Sprite } from './Sprite.js';
import type { TileSpec, Theme } from './styles/types.js';

// ============================================================================
// Options
// ============================================================================

export type PoiLabelPosition = 'right' | 'left' | 'top' | 'bottom';
export interface VectorTileOptions {

    sprite?: Sprite | null;
    url?: string;
    workerScripts?: string[];

    // NEW: sprite atlas. `spriteUrl` — базовый URL без расширения; из него
    // выводятся `.json` и `.png`. Явные `spriteJsonUrl` / `spritePngUrl`
    // переопределяют соответствующую часть.
    spriteUrl?: string;
    spriteJsonUrl?: string;
    spritePngUrl?: string;

    crs?: string | null;
    attributionTitle?: string;
    attributionUrl?: string;
    visible?: boolean;
    minZoom?: number;
    maxZoom?: number;
    minNativeZoom?: number;
    maxNativeZoom?: number;
    /** @deprecated use minNativeZoom */
    minSourceZoom?: number;
    /** @deprecated use maxNativeZoom */
    maxSourceZoom?: number;
    lineWidthMultiplier?: number;
    fillOpacity?: number;
    depthTest?: boolean;
    visibleLayers?: string[] | null;
    invisibleLayers?: string[] | null;
    zoomOffset?: number;
    buildings3d?: boolean;
    buildings3dMinZoom?: number;
    buildingEdges?: boolean;
    dedupMatchTol?: number;
    dedupRemoveTol?: number;
    /** Сдвиг совпадающих граней зданий для устранения z-fighting (по умолчанию true). false — прежнее поведение. */
    edgeShift?: boolean;
    buildings3dOpacity?: number;
    buildings3dEdgeOpacity?: number;
    maxTextLabels?: number;
    maxTextPointsPerTile?: number;
    maxTextLinesPerTile?: number;
    labelDistanceSortZoom?: number;
    labelMaxPerTileClose?: number;
    labelCullMargin?: number;
    labelMaxCameraDistance?: number;
    /** Размер ячейки экранной сетки подписей (CSS px). По умолчанию 256. */
    labelScreenGridSize?: number;
    /** Макс. подписей в ячейке сетки. По умолчанию 3. */
    labelMaxPerCell?: number;
    lineLabelTracking?: number;
    lineLabelPriorityMode?: string;
    lineLabelHysteresisPx?: number;
    lineLabelPlacement?: string;
    debug?: boolean;
    styles?: Record<string, unknown>;
    tileGroupRenderOrder?: number;
    maxConcurrent?: number;
    queueInterval?: number;
    updateThrottle?: number;
    tileDataCacheMaxSize?: number;
    groupCacheMaxSize?: number;
        /** Спецификация слоёв тайл-сервера. По умолчанию OpenMapTiles. */
    tileSpec?: TileSpec;
    /** Тема оформления. По умолчанию светлая. */
    theme?: Theme;
     labelPosition?: PoiLabelPosition;
}

export type Stops = Array<[number, number]>;
export type WidthSpec = number | { stops: Stops } | null;

// ============================================================================
// Worker payload types
// ============================================================================

export interface WorkerFill {
    layerName: string; color: number; opacity: number;
    positions: Float32Array; indices?: Uint32Array; renderOrder?: number;
    /** DEBUG: заливка полюсного тайла (см. sphereizeTileResult в воркере). */
    polar?: boolean;
}
export interface WorkerBuilding {
    color: number; stroke?: number;
    positions: Float32Array; normals: Float32Array; edgePositions?: Float32Array;
    /** Происхождение здания (слой, фича, свойства) — для диагностики граней. */
    origin?: any;
    /** Метаданные граней по треугольникам. */
    faces?: any[];
    /** Индексы треугольников, найденных как совпадающие. */
    matched?: number[] | null;
    /** Сдвиги треугольников (диагностика). */
    shifts?: any;
}
export interface WorkerLine {
    layerName: string; color: number;
    width: WidthSpec; widthAdd?: number;
    dash?: number[]; hideBelow?: number; dashZ?: number;
    positions: Float32Array; renderOrder?: number;
}
export interface WorkerStroke {
    layerName: string; color: number; width: number;
    dash?: number[]; positions: Float32Array; renderOrder?: number;
}
export interface WorkerPoint {
    layerName: string; color: number; opacity: number;
    radius: number; x: number; z: number; renderOrder?: number;
    /** Глобус: высота над origin тайла (world Y); на плоскости отсутствует. */
    y?: number;
    /** Глобус: геодезическая нормаль в точке. */
    normal?: [number, number, number];
}

export interface WorkerTextPoint {
    iconGlyphRatio: any;
    iconCircleScale: any;
    iconColor: any;
    layerName?: string;
    sourceLayer?: string;
    featureId?: string | number;
    id?: string | number;
    x: number; z: number; text: string;
    /** Глобус: world Y; на плоскости отсутствует. */
    y?: number;
    /** Глобус: геодезическая нормаль в точке. */
    normal?: [number, number, number];
    textColor?: string; fontSize?: string; fontFamily?: string; fontWeight?: string;
    textShadow?: string; textTransform?: string;
    /** Начертание: normal | italic | oblique. Канонически `fontStyle`. */
    fontStyle?: string;
    /** @deprecated Используйте `fontStyle`; оставлено как алиас для совместимости. */
    textFontStyle?: string;
    textLetterSpacing?: string;
    textOffset?: [number, number]; textAlign?: string; textVerticalAlign?: string;
    priority?: number; zoomBounds?: { min: number; max: number };
properties?: Record<string, any>;
    // NEW: icon support. `iconName` — ключ в sprite.json (например "coffee").
    // Если `iconName` задан, а `text` пуст — будет показана только иконка.
    iconName?: string;
    /** Множитель размера иконки относительно её CSS-размера в атласе. */
    iconScale?: number;
    /** Смещение иконки в CSS-пикселях [dx, dy]. */
    iconOffset?: [number, number];
    labelPosition?: string;
}

export interface WorkerTextLine {
    /** y — мировая высота точки; заполняется только на глобусе. */
    points: Array<{ x: number; y?: number; z: number }>;
    priority?: number;
    zoomBounds?: { min: number; max: number };
}

export interface WorkerResult {
    centerX?: number;
    centerZ?: number;
    /** Глобус: центр тайла по Y (world); на плоскости отсутствует. */
    centerY?: number;
    /** Признак: геометрия уже сферизована воркером. */
    globe?: boolean;
    fills?: WorkerFill[];
    buildings?: WorkerBuilding[];
    /** Отложенные сдвиги совпавших фигур зданий (применяются порциями по кадрам). */
    shiftJobs?: any[];
    lines?: WorkerLine[];
    strokes?: WorkerStroke[];
    points?: WorkerPoint[];
    textPoints?: WorkerTextPoint[];
    textLines?: WorkerTextLine[];
    is3d?: boolean;
}
export interface PendingWorkerRequest {
    resolve: (v: any) => void;
    reject: (e: Error) => void;
    group: THREE.Group | null;
    key: string | null;
    generation: number;
    sourceZoom: number;
    styleZoom: number;
    isIdentify: boolean;
}

// ============================================================================
// Render order & constants
// ============================================================================

export const VECTOR_TILE_RENDER_ORDER = {
    BUILDING: 5,
    EDGE:     6,
    FILL:     10,
    LINE:     20,
    STROKE:   25,
    POINT:    30,
} as const;

export const FLAT_Y_OFFSET = 0.5;
export const FLAT_Y_STEP = 0.002;
export const flatY = (ro?: number): number => FLAT_Y_OFFSET + (ro || 0) * FLAT_Y_STEP;