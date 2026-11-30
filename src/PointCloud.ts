/**
 * PointCloud вЂ” РЅР°Р±РѕСЂ С‚РѕС‡РµРє (РІ С‚.С‡. РѕРґРЅР° С‚РѕС‡РєР°) РЅР° РєР°СЂС‚Рµ.
 *
 * Р РµРЅРґРµСЂРёС‚СЃСЏ РѕРґРЅРёРј `THREE.Points` + `BufferGeometry`: РѕРґРёРЅ draw call РЅР°
 * РІРµСЃСЊ РЅР°Р±РѕСЂ, РЅРµР·Р°РІРёСЃРёРјРѕ РѕС‚ С‡РёСЃР»Р° С‚РѕС‡РµРє. Р”Р»СЏ РєР°Р¶РґРѕР№ С‚РѕС‡РєРё РјРѕР¶РЅРѕ Р·Р°РґР°С‚СЊ
 * РїРѕР·РёС†РёСЋ, С†РІРµС‚, СЂР°Р·РјРµСЂ Рё С„РѕСЂРјСѓ. Р Р°Р·РјРµСЂ Рё С„РѕСЂРјР° РІС‹РІРѕРґСЏС‚СЃСЏ РІ С€РµР№РґРµСЂРµ вЂ”
 * СЃС‚Р°РЅРґР°СЂС‚РЅС‹Р№ `PointsMaterial` СѓРјРµРµС‚ С‚РѕР»СЊРєРѕ РіР»РѕР±Р°Р»СЊРЅС‹Р№ СЂР°Р·РјРµСЂ Рё РЅРµ СѓРјРµРµС‚
 * С„РѕСЂРјСѓ, РїРѕСЌС‚РѕРјСѓ Р·РґРµСЃСЊ СЃРІРѕР№ `ShaderMaterial`.
 *
 * РќР°СЃР»РµРґСѓРµС‚ SpatialObject: zoom bounds, РІРёРґРёРјРѕСЃС‚СЊ, tooltip, РїРѕРґРїРёСЃСЊ,
 * altitude Рё TextManager-РєРѕРЅС‚СЂР°РєС‚ вЂ” РёР· Р±Р°Р·РѕРІРѕРіРѕ РєР»Р°СЃСЃР°.
 *
 * Р“РµРѕРјРµС‚СЂРёСЏ СЃРјРµС‰РµРЅР° РѕС‚РЅРѕСЃРёС‚РµР»СЊРЅРѕ Р»РѕРєР°Р»СЊРЅРѕРіРѕ origin (СЃСЂРµРґРЅРµРµ С‚РѕС‡РµРє РІ
 * РїР»РѕСЃРєРёС… РєРѕРѕСЂРґРёРЅР°С‚Р°С… РєР°СЂС‚С‹), С‡С‚РѕР±С‹ Float32 РЅРµ С‚РµСЂСЏР» С‚РѕС‡РЅРѕСЃС‚СЊ РЅР° Р±РѕР»СЊС€РёС…
 * РјРёСЂРѕРІС‹С… РєРѕРѕСЂРґРёРЅР°С‚Р°С…. РџРѕР»РѕР¶РµРЅРёРµ origin РІ СЃС†РµРЅРµ РїРµСЂРµСЃС‡РёС‚С‹РІР°РµС‚СЃСЏ РєР°Р¶РґС‹Р№
 * РєР°РґСЂ С‡РµСЂРµР· `projectSurfacePoint`, РєР°Рє Сѓ Marker3D.
 *
 * @module PointCloud
 */

import { THREE } from './js_TP/tpb.js';
import { Projections } from './Projections.js';
import { SpatialObject, ZoomInterpolation, SpatialPosition } from './SpatialObject.js';
import { PointCloudLOD } from './PointCloudLOD.js';
import { createPointCountWorker, type PointCountWorker } from './PointCloudWorker.js';

// =====================================================================
// РўРёРїС‹
// =====================================================================

export type PointShape = 'circle' | 'square' | 'diamond' | 'triangle' | 'cross';
export type PointCloudAltitudeMode = 'clampToGround' | 'absolute';
/**
 * shaped вЂ” СЂР°Р·РјРµСЂ, С„РѕСЂРјР° Рё РѕРєР°РЅС‚РѕРІРєР° РЅР° РєР°Р¶РґСѓСЋ С‚РѕС‡РєСѓ (ShaderMaterial).
 * simple вЂ” С‚РѕР»СЊРєРѕ С†РІРµС‚ РЅР° С‚РѕС‡РєСѓ Рё РѕРґРёРЅ СЂР°Р·РјРµСЂ; СЃС‚Р°РЅРґР°СЂС‚РЅС‹Р№ PointsMaterial,
 *          Р±РµР· С€РµР№РґРµСЂР°. Р Р°СЃСЃС‡РёС‚Р°РЅ РЅР° РѕС‡РµРЅСЊ Р±РѕР»СЊС€РѕРµ С‡РёСЃР»Рѕ С‚РѕС‡РµРє.
 */
export type PointCloudMode = 'shaped' | 'simple';
export type PointCloudColor = string | number;

/** РћРїРёСЃР°РЅРёРµ РѕРґРЅРѕР№ С‚РѕС‡РєРё РґР»СЏ `addPoint` / `getPoints`. */
export interface PointDatum {
    position: SpatialPosition;
    color?: PointCloudColor;
    /** Р Р°Р·РјРµСЂ РІ РїРёРєСЃРµР»СЏС… СЌРєСЂР°РЅР°. */
    size?: number;
    shape?: PointShape;
}

export interface PointCloudOptions {
    /** РџРѕР·РёС†РёРё С‚РѕС‡РµРє. РњРёРЅРёРјСѓРј РѕРґРЅР°. */
    positions: SpatialPosition[];
    crs?: string;
    /** Р РµР¶РёРј РѕС‚СЂРёСЃРѕРІРєРё. РџРѕ СѓРјРѕР»С‡Р°РЅРёСЋ 'shaped'. РЎРј. PointCloudMode. */
    mode?: PointCloudMode;
    /** РњР°РєСЃ. С‡РёСЃР»Рѕ С‚РѕС‡РµРє Р·Р° РєР°РґСЂ РїРѕСЃР»Рµ РїСЂРѕСЂРµР¶РёРІР°РЅРёСЏ (LOD). РџРѕ СѓРјРѕР»С‡Р°РЅРёСЋ 800 000. */
    lodBudget?: number;
    /** Р¦РІРµС‚ РїРѕ СѓРјРѕР»С‡Р°РЅРёСЋ (РґР»СЏ С‚РѕС‡РµРє Р±РµР· РїРµСЂСЃРѕРЅР°Р»СЊРЅРѕРіРѕ). */
    color?: PointCloudColor;
    /** РџРµСЂСЃРѕРЅР°Р»СЊРЅС‹Рµ С†РІРµС‚Р°; РґР»РёРЅР° = С‡РёСЃР»Сѓ С‚РѕС‡РµРє. */
    colors?: PointCloudColor[];
    /** Р Р°Р·РјРµСЂ РїРѕ СѓРјРѕР»С‡Р°РЅРёСЋ, px. */
    size?: number;
    /** РџРµСЂСЃРѕРЅР°Р»СЊРЅС‹Рµ СЂР°Р·РјРµСЂС‹, px; РґР»РёРЅР° = С‡РёСЃР»Сѓ С‚РѕС‡РµРє. */
    sizes?: number[];
    /** Р¤РѕСЂРјР° РїРѕ СѓРјРѕР»С‡Р°РЅРёСЋ. */
    shape?: PointShape;
    /** РџРµСЂСЃРѕРЅР°Р»СЊРЅС‹Рµ С„РѕСЂРјС‹; РґР»РёРЅР° = С‡РёСЃР»Сѓ С‚РѕС‡РµРє. */
    shapes?: PointShape[];
    opacity?: number;
    /** Р¦РІРµС‚ Рё С‚РѕР»С‰РёРЅР° РѕРєР°РЅС‚РѕРІРєРё (px). РўРѕР»С‰РёРЅР° 0 вЂ” Р±РµР· РѕРєР°РЅС‚РѕРІРєРё. */
    strokeColor?: PointCloudColor;
    strokeWidth?: number;
    altitudeMode?: PointCloudAltitudeMode;
    altitude?: number;
    minZoom?: number;
    maxZoom?: number;
    depthTest?: boolean;
    depthWrite?: boolean;
    title?: string;
    titleStyle?: Record<string, string | number>;
    titleMinZoom?: number;
    titleMaxZoom?: number;
    titleOffset?: [number, number];
    tooltip?: string;
    onClick?: (event: MouseEvent, cloud: PointCloud) => void;
    onHover?: (hovered: boolean) => void;
    properties?: Record<string, any>;
    userData?: Record<string, any>;
    zoomInterpolate?: ZoomInterpolation | null;
}

export interface PointOptions extends Omit<PointCloudOptions, 'positions' | 'colors' | 'sizes' | 'shapes'> {
    position: SpatialPosition;
    color?: PointCloudColor;
    size?: number;
    shape?: PointShape;
}

// =====================================================================
// РљРѕРЅСЃС‚Р°РЅС‚С‹ Рё С€РµР№РґРµСЂ
// =====================================================================

const SHAPE_CODE: Record<PointShape, number> = {
    circle: 0,
    square: 1,
    diamond: 2,
    triangle: 3,
    cross: 4,
};

const POINT_RENDER_ORDER = 1000;

/**
 * Вершинный шейдер. `size` и `shape` — per-vertex атрибуты.
 * `gl_PointSize` задаёт квадрат, в котором рисуется фигура; фигура
 * вычисляется во фрагментном шейдере по `gl_PointCoord`.
 *
 * ВАЖНО: рендерер карты работает с logarithmicDepthBuffer: true. Без
 * чанков `<logdepthbuf_pars_vertex>` / `<logdepthbuf_vertex>` глубина
 * считается в другом диапазоне, чем у остальной сцены, и depth-тест
 * выбрасывает точки целиком (PointCloud в режиме 'shaped' был невидим).
 * PointsMaterial в 'simple'-режиме собирается Three и эти чанки получает сам.
 */
const VERTEX_SHADER = /* glsl */ `
    #include <common>
    #include <logdepthbuf_pars_vertex>

    attribute float size;
    attribute float shape;
    attribute vec3 color;
    uniform float pixelRatio;
    varying vec3 vColor;
    varying float vShape;
    varying float vSize;

    void main() {
        vColor = color;
        vShape = shape;
        vSize = size * pixelRatio;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = vSize;
        gl_Position = projectionMatrix * mvPosition;
        #include <logdepthbuf_vertex>
    }
`;

/**
 * Р¤СЂР°РіРјРµРЅС‚РЅС‹Р№ С€РµР№РґРµСЂ.
 *
 * Р Р°СЃСЃС‚РѕСЏРЅРёРµ d РґРѕ РєРѕРЅС‚СѓСЂР° С„РёРіСѓСЂС‹ РІ РєРѕРѕСЂРґРёРЅР°С‚Р°С… [-0.5..0.5] (РѕС‚СЂРёС†Р°С‚РµР»СЊРЅРѕ
 * РІРЅСѓС‚СЂРё). Р—Р°Р»РёРІРєР° вЂ” РїРѕ d <= 0 СЃРѕ СЃРіР»Р°Р¶РёРІР°РЅРёРµРј РЅР° ~1 px. РћРєР°РЅС‚РѕРІРєР° вЂ”
 * РєРѕР»СЊС†Рѕ РІРЅСѓС‚СЂРё РєРѕРЅС‚СѓСЂР° С€РёСЂРёРЅРѕР№ strokeWidth (px), РїРµСЂРµРІРµРґС‘РЅРЅРѕРµ РІ
 * РєРѕРѕСЂРґРёРЅР°С‚С‹ С„РёРіСѓСЂС‹ РґРµР»РµРЅРёРµРј РЅР° vSize.
 */
const FRAGMENT_SHADER = /* glsl */ `
    #include <common>
    #include <logdepthbuf_pars_fragment>

    uniform float opacity;
    uniform vec3 strokeColor;
    uniform float strokeWidth;
    varying vec3 vColor;
    varying float vShape;
    varying float vSize;

    float shapeDistance(vec2 p, float shape) {
        if (shape < 0.5) {
            // circle
            return length(p) - 0.5;
        } else if (shape < 1.5) {
            // square
            vec2 d = abs(p) - vec2(0.5);
            return max(d.x, d.y);
        } else if (shape < 2.5) {
            // diamond
            return abs(p.x) + abs(p.y) - 0.5;
        } else if (shape < 3.5) {
            // triangle, РІРµСЂС€РёРЅР° РІРІРµСЂС…; РѕС‚СЃС‚СѓРї РѕС‚ С†РµРЅС‚СЂР° РїРѕРґРѕР±СЂР°РЅ РїРѕРґ РІРїРёСЃР°РЅРЅС‹Р№ РєСЂСѓРі
            return max(abs(p.x) * 1.732 + p.y, -2.0 * p.y) * 0.5 - 0.25;
        } else {
            // cross: РѕР±СЉРµРґРёРЅРµРЅРёРµ РґРІСѓС… РїРѕР»РѕСЃ
            vec2 a = abs(p);
            float bar = 0.16;
            float horiz = max(a.x - 0.5, a.y - bar);
            float vert  = max(a.x - bar, a.y - 0.5);
            return min(horiz, vert);
        }
    }

    void main() {
        #include <logdepthbuf_fragment>

        vec2 p = gl_PointCoord - vec2(0.5);
        float d = shapeDistance(p, vShape);

        // РЁРёСЂРёРЅР° СЃРіР»Р°Р¶РёРІР°РЅРёСЏ вЂ” РїСЂРёРјРµСЂРЅРѕ РѕРґРёРЅ РїРёРєСЃРµР»СЊ РІ РєРѕРѕСЂРґРёРЅР°С‚Р°С… С„РёРіСѓСЂС‹.
        float aa = 1.0 / max(vSize, 1.0);
        float coverage = 1.0 - smoothstep(-aa, aa, d);
        if (coverage <= 0.0) discard;

        // РћРєР°РЅС‚РѕРІРєР°: Р·РѕРЅР° [-w, 0] РІРЅСѓС‚СЂРё РєРѕРЅС‚СѓСЂР°.
        float w = strokeWidth / max(vSize, 1.0);
        float inStroke = 0.0;
        if (w > 0.0) {
            inStroke = smoothstep(-w - aa, -w + aa, d);
        }

        vec3 col = mix(vColor, strokeColor, inStroke);
        gl_FragColor = vec4(col, coverage * opacity);
    }
`;

// =====================================================================
// PointCloud
// =====================================================================

/** ВРЕМЕННО: диагностика PointCloud включена. */
const PC_DEBUG_ON = /[?&]dbg=1/.test(typeof location !== 'undefined' ? location.search : '');

export class PointCloud extends SpatialObject {
    // в”Ђв”Ђ Р”Р°РЅРЅС‹Рµ в”Ђв”Ђ
    private _positions: SpatialPosition[];
    private _crsCode: string | null;
    private _crs: any | null = null;

    // в”Ђв”Ђ РЎС‚РёР»СЊ в”Ђв”Ђ
    private _color: PointCloudColor;
    private _colors: PointCloudColor[] | null;
    private _size: number;
    private _sizes: number[] | null;
    private _shape: PointShape;
    private _shapes: PointShape[] | null;
    private _opacity: number;
    private _strokeColor: PointCloudColor;
    private _strokeWidth: number;
    private _depthTest: boolean;
    private _depthWrite: boolean;
    private _altitudeMode: PointCloudAltitudeMode;
    private _mode: PointCloudMode;

    // в”Ђв”Ђ Р“РµРѕРјРµС‚СЂРёСЏ РІ РїР»РѕСЃРєРёС… РєРѕРѕСЂРґРёРЅР°С‚Р°С… РєР°СЂС‚С‹ в”Ђв”Ђ
    /** РџР»РѕСЃРєРёРµ РєРѕРѕСЂРґРёРЅР°С‚С‹ С‚РѕС‡РµРє РєР°СЂС‚С‹ [x, z] (РїРѕСЃР»Рµ project). */
    private _planar: Array<[number, number]> = [];
    /** Р’С‹СЃРѕС‚С‹ СѓР·Р»РѕРІ (3-СЏ РєРѕРѕСЂРґРёРЅР°С‚Р° РїРѕР·РёС†РёРё / h РЅР°Рґ СЌР»Р»РёРїСЃРѕРёРґРѕРј РґР»СЏ ECEF). */
    private _nodeHeights: number[] = [];
    /** lon/lat С‚РѕС‡РµРє вЂ” РЅСѓР¶РЅС‹ РіР»РѕР±СѓСЃСѓ; null, РµСЃР»Рё РЅРµ РїРµСЂРµРІРѕРґСЏС‚СЃСЏ. */
    private _lonLat: Array<[number, number] | null> = [];
    /** Р›РѕРєР°Р»СЊРЅС‹Р№ origin РІ РїР»РѕСЃРєРёС… РєРѕРѕСЂРґРёРЅР°С‚Р°С… РєР°СЂС‚С‹ (СЃСЂРµРґРЅРµРµ С‚РѕС‡РµРє). */
    private _origin: [number, number] = [0, 0];

    // в”Ђв”Ђ Р’СЂРµРјРµРЅРЅС‹Рµ РѕР±СЉРµРєС‚С‹ в”Ђв”Ђ
    private _worldCenter = new THREE.Vector3();
    private _tmpVec = new THREE.Vector3();
    private _tmpVec2 = new THREE.Vector3();

    // в”Ђв”Ђ 3D-РѕР±СЉРµРєС‚С‹ в”Ђв”Ђ
    private _points: any = null;
    private _geometry: any = null;
    private _material: any = null;

    // в”Ђв”Ђ LOD в”Ђв”Ђ
    /** РџРѕСЂРѕРіРѕРІРѕРµ С‡РёСЃР»Рѕ С‚РѕС‡РµРє, СЃ РєРѕС‚РѕСЂРѕРіРѕ РІРєР»СЋС‡Р°РµС‚СЃСЏ РїСЂРѕСЂРµР¶РёРІР°РЅРёРµ. */
    static readonly LOD_MIN_POINTS = 2000;
    /** РњР°РєСЃ. С‡РёСЃР»Рѕ С‚РѕС‡РµРє, РѕС‚СЂРёСЃРѕРІС‹РІР°РµРјС‹С… Р·Р° РєР°РґСЂ (РїРѕСЃР»Рµ РїСЂРѕСЂРµР¶РёРІР°РЅРёСЏ). */
    private _lodBudget = 800000;
    private _lod: PointCloudLOD | null = null;
    private _minH = 0;
    private _maxH = 0;
    /** РњРёСЂРѕРІР°СЏ Y СЃР°РјРѕР№ РЅРёР·РєРѕР№ С‚РѕС‡РєРё РѕР±Р»Р°РєР° (РѕР±РЅРѕРІР»СЏРµС‚СЃСЏ РІ _update). */
    private _worldBaseY = 0;
    private _tmpPV = new THREE.Matrix4();
    private _tmpFrustum = new THREE.Frustum();
    private _tmpBox = new THREE.Box3();
    private _tmpSphere = new THREE.Sphere();

    // в”Ђв”Ђ РРЅС‚РµСЂР°РєС‚РёРІ в”Ђв”Ђ
    private _unregisterInteraction: (() => void) | null = null;

    constructor(options: PointCloudOptions) {
        super();

        if (options.zoomInterpolate) this.setZoomInterpolations(options.zoomInterpolate);
        this._properties = options.properties ?? {};
        this._userData = options.userData ?? {};

        // РџСѓСЃС‚РѕР№ РЅР°Р±РѕСЂ РґРѕРїСѓСЃС‚РёРј: РѕР±Р»Р°РєРѕ РјРѕР¶РµС‚ РїРѕР»СѓС‡РёС‚СЊ С‚РѕС‡РєРё РїРѕР·Р¶Рµ (setPositions),
        // РЅР°РїСЂРёРјРµСЂ, РїРѕСЃР»Рµ Р°СЃРёРЅС…СЂРѕРЅРЅРѕР№ Р·Р°РіСЂСѓР·РєРё С„Р°Р№Р»Р° (СЃРј. LAS).
        if (!options.positions) {
            throw new Error('PointCloud: options.positions required (may be empty)');
        }
        const n = options.positions.length;
        if (options.colors && options.colors.length !== n) {
            throw new Error('PointCloud: options.colors length must match positions');
        }
        if (options.sizes && options.sizes.length !== n) {
            throw new Error('PointCloud: options.sizes length must match positions');
        }
        if (options.shapes && options.shapes.length !== n) {
            throw new Error('PointCloud: options.shapes length must match positions');
        }

        this._positions = options.positions.map(p => [...p] as SpatialPosition);
        this._crsCode = options.crs ?? null;

        this._color = options.color ?? 0x3388ff;
        this._colors = options.colors ? [...options.colors] : null;
        this._size = options.size ?? 6;
        this._sizes = options.sizes ? [...options.sizes] : null;
        this._shape = options.shape ?? 'circle';
        this._shapes = options.shapes ? [...options.shapes] : null;
        this._opacity = clamp01(options.opacity ?? 1);
        this._strokeColor = options.strokeColor ?? 0x000000;
        this._strokeWidth = Math.max(0, options.strokeWidth ?? 0);
        this._depthTest = options.depthTest ?? true;
        this._depthWrite = options.depthWrite ?? true;
        // Р РµР¶РёРј РїРѕ СѓРјРѕР»С‡Р°РЅРёСЋ РІС‹Р±РёСЂР°РµС‚СЃСЏ РїСЂРё РїСЂРёСЃРѕРµРґРёРЅРµРЅРёРё Рє РєР°СЂС‚Рµ: clampToGround,
        // РµСЃР»Рё РЅР° РєР°СЂС‚Рµ РЅРµС‚ elevation, РёРЅР°С‡Рµ absolute (СЃРј. _resolveAltitudeMode).
        this._altitudeModeExplicit = options.altitudeMode !== undefined;
        this._altitudeMode = options.altitudeMode ?? 'clampToGround';
        this._mode = options.mode ?? 'shaped';
        if (options.lodBudget !== undefined) this._lodBudget = Math.max(1, options.lodBudget);
        this._altitude = options.altitude ?? 0;

        this._minZoom = options.minZoom ?? -Infinity;
        this._maxZoom = options.maxZoom ?? Infinity;

        this._title = options.title ?? '';
        this._titleStyle = options.titleStyle ?? {};
        this._titleMinZoom = options.titleMinZoom ?? -Infinity;
        this._titleMaxZoom = options.titleMaxZoom ?? Infinity;
        this._userTitleOffset = options.titleOffset
            ? [options.titleOffset[0], options.titleOffset[1]]
            : null;
        this._resolveTitleOffset();

        this._tooltipText = options.tooltip ?? '';
        this._onClick = options.onClick ?? null;
        this._onHover = options.onHover ?? null;
    }

    // =================================================================
    // РҐСѓРєРё SpatialObject
    // =================================================================

    protected _onAttached(map: any): void {
        this._resolveAltitudeMode(map);
        this._crs = this._crsCode ? Projections.get(this._crsCode) : map.inputCRS;
        this._computePlanar(map);
        this._buildGeometry();
        this._buildLOD();
        if (this._exactCount) {
            if (!this._countWorker) this._countWorker = createPointCountWorker();
            this._sendPointsToCountWorker();
        }

        this._points = new THREE.Points(this._geometry, this._material);
        this._points.renderOrder = POINT_RENDER_ORDER;
        this._points.frustumCulled = false;   // РѕС‚СЃРµС‡РµРЅРёРµ РґРµР»Р°РµРј СЃР°РјРё С‡РµСЂРµР· _update
        map.worldGroup.add(this._points);

        this._registerInteraction(map);
        this._isVisible = false;
    }

    protected _teardown(): void {
        if (this._unregisterInteraction) {
            this._unregisterInteraction();
            this._unregisterInteraction = null;
        }
        if (this._points) {
            this._points.parent?.remove(this._points);
            this._geometry?.dispose();
            this._material?.dispose();
            this._points = null;
            this._geometry = null;
            this._material = null;
        }
        this._planar = [];
        this._nodeHeights = [];
        this._lonLat = [];
        this._lod = null;
        this._crs = null;
        // Р’РѕСЂРєРµСЂ РґРµСЂР¶РёС‚ РїРѕР·РёС†РёРё СЃС‚Р°СЂРѕР№ РіРµРѕРјРµС‚СЂРёРё вЂ” РѕСЃРІРѕР±РѕР¶РґР°РµРј; РїСЂРё РїРѕРІС‚РѕСЂРЅРѕРј
        // _onAttached СЃРѕР·РґР°СЃС‚СЃСЏ Р·Р°РЅРѕРІРѕ (РµСЃР»Рё exactCount РІРєР»СЋС‡С‘РЅ).
        this._countWorker?.dispose();
        this._countWorker = null;
        this._inFrustumBusy = false;
    }

    protected _applyHidden(): void {
        if (this._points) this._points.visible = false;
    }

    protected _onTooltipChanged(): void {
        if (this._map) this._registerInteraction(this._map);
    }

    getLabelType(): 'point' { return 'point'; }

    // =================================================================
    // РџРµСЂРµРІРѕРґ РїРѕР·РёС†РёР№ РІ РїР»РѕСЃРєРёРµ РєРѕРѕСЂРґРёРЅР°С‚С‹ РєР°СЂС‚С‹
    // =================================================================

    /**
     * РџРµСЂРµРІРѕРґРёС‚ РїРѕР·РёС†РёРё РІ РїР»РѕСЃРєРёРµ РєРѕРѕСЂРґРёРЅР°С‚С‹ РєР°СЂС‚С‹ (`map.project`) Рё
     * РІС‹С‡РёСЃР»СЏРµС‚ origin. Р”Р»СЏ РіР»РѕР±СѓСЃР° РґРѕРїРѕР»РЅРёС‚РµР»СЊРЅРѕ СЃРѕС…СЂР°РЅСЏСЋС‚СЃСЏ lon/lat.
     */
    private _computePlanar(map: any): void {
        const n = this._positions.length;
        this._planar = new Array(n);
        this._nodeHeights = new Array(n);
        this._lonLat = new Array(n);
        this._boundsCache = null;

        for (let i = 0; i < n; i++) {
            const nn = this._normalizePosition(this._positions[i], this._crs);
            let x = 0, z = 0;
            if (map.globe && map.surface) {
                // Р“Р»РѕР±СѓСЃ: С‚РѕС‡РєСѓ РєР»Р°РґС‘Рј С‚РѕР№ Р¶Рµ С„СѓРЅРєС†РёРµР№, С‡С‚Рѕ Рё origin (projectSurfacePoint),
                // РёРЅР°С‡Рµ РѕС‚РЅРѕСЃРёС‚РµР»СЊРЅРѕРµ РїРѕР»РѕР¶РµРЅРёРµ С‚РѕС‡РµРє Рё С†РµРЅС‚СЂР° СЂР°СЃС…РѕРґСЏС‚СЃСЏ РїРѕ Р·РЅР°РєСѓ (СЂР°Р·РІРѕСЂРѕС‚ 180В°).
                const ll = nn.lonLat ?? this._lonLatOf(nn);
                const v = map.getVec3();
                // Р’С‹СЃРѕС‚Сѓ РЅРµ РїРµСЂРµРґР°С‘Рј: nodeHeight СѓР¶Рµ Р·Р°РґР°С‘С‚ Y РіРµРѕРјРµС‚СЂРёРё (СЃРј. _buildGeometry),
                // РёРЅР°С‡Рµ РІС‹СЃРѕС‚Р° СѓС‡С‚С‘С‚СЃСЏ РґРІР°Р¶РґС‹.
                const w = ll ? map.projectSurfacePoint(ll, 'EPSG:4326', 0, v, null) : null;
                if (w) { x = w.x; z = w.z; }
            } else {
                const p = nn.lonLat
                    ? map.project(nn.lonLat, 'EPSG:4326')
                    : map.project(nn.coord, this._crs);
                x = Number.isFinite(p[0]) ? p[0] : 0;
                z = Number.isFinite(p[1]) ? p[1] : 0;
            }
            this._planar[i] = [x, z];
            this._nodeHeights[i] = nn.nodeHeight;
            this._lonLat[i] = this._lonLatOf(nn);
        }

        let sx = 0, sz = 0;
        for (const [x, z] of this._planar) { sx += x; sz += z; }
        this._origin = n > 0 ? [sx / n, sz / n] : [0, 0];

        // Р“Р»РѕР±СѓСЃ: origin РґРѕР»Р¶РµРЅ Р±С‹С‚СЊ РўРћР™ Р–Р• С‚РѕС‡РєРѕР№, С‡С‚Рѕ Рё _originWorld (С†РµРЅС‚СЂ lon/lat РЅР° РїРѕРІРµСЂС…РЅРѕСЃС‚Рё).
        // РЎСЂРµРґРЅРµРµ РјРёСЂРѕРІС‹С… X/Z РґР°С‘С‚ РґСЂСѓРіСѓСЋ С‚РѕС‡РєСѓ РЅР° СЃС„РµСЂРµ в†’ РѕР±Р»Р°РєРѕ СЃРјРµС‰Р°РµС‚СЃСЏ РЅР° РґРµСЃСЏС‚РєРё РјРµС‚СЂРѕРІ.
        if (map.globe && map.surface) {
            const ll = this._centerLonLat();
            const o = ll ? map.projectSurfacePoint(ll, 'EPSG:4326', 0, this._tmpVec, null) : null;
            if (o) {
                // РўРѕС‡РєРё С…СЂР°РЅРёРј РІ РјРёСЂРѕРІРѕР№ СЃРёСЃС‚РµРјРµ; РіРµРѕРјРµС‚СЂРёСЏ СЃС‚СЂРѕРёС‚СЃСЏ РєР°Рє (С‚РѕС‡РєР° в€’ origin).
                this._origin = [o.x, o.z];
            }
        }

        // РњРёРЅРёРјСѓРј РІС‹СЃРѕС‚С‹ СѓР·Р»РѕРІ: РґР»СЏ clampToGround СЃР°РјР°СЏ РЅРёР·РєР°СЏ С‚РѕС‡РєР° РѕР±Р»Р°РєР°
        // СЃС‚Р°РІРёС‚СЃСЏ РЅР° СѓСЂРѕРІРµРЅСЊ РїРѕРІРµСЂС…РЅРѕСЃС‚Рё (y=0 РЅР° РїР»РѕСЃРєРѕСЃС‚Рё, СЌР»Р»РёРїСЃРѕРёРґ РЅР° РіР»РѕР±СѓСЃРµ).
        // РЈС‡РёС‚С‹РІР°РµРј РјР°СЃС€С‚Р°Р± РІС‹СЃРѕС‚С‹ С‚РѕС‡РєРё (С‚РѕС‚ Р¶Рµ, С‡С‚Рѕ РІ РіРµРѕРјРµС‚СЂРёРё): РјРёРЅРёРјСѓРј вЂ” РїРѕ scaled-РІС‹СЃРѕС‚Р°Рј.
        let minH = Infinity;
        for (let i = 0; i < n; i++) {
            const h = this._nodeHeights[i];
            if (!Number.isFinite(h)) continue;
            const hs = h * this._pointScale(i);
            if (hs < minH) minH = hs;
        }
        this._minNodeHeight = Number.isFinite(minH) ? minH : 0;
    }

    /** РњРёРЅРёРјР°Р»СЊРЅР°СЏ РІС‹СЃРѕС‚Р° СѓР·Р»РѕРІ РѕР±Р»Р°РєР° (РЅР°Рґ СѓСЂРѕРІРЅРµРј РїРѕРІРµСЂС…РЅРѕСЃС‚Рё / СЌР»Р»РёРїСЃРѕРёРґРѕРј). */
    private _minNodeHeight = 0;
    /** true, РµСЃР»Рё СЂРµР¶РёРј Р·Р°РґР°РЅ СЏРІРЅРѕ (С‚РѕРіРґР° Р°РІС‚РѕРјР°С‚РёС‡РµСЃРєРёР№ РІС‹Р±РѕСЂ РµРіРѕ РЅРµ РјРµРЅСЏРµС‚). */
    private _altitudeModeExplicit = false;

    /**
     * Р•СЃР»Рё СЂРµР¶РёРј РЅРµ Р·Р°РґР°РЅ СЏРІРЅРѕ: clampToGround РїСЂРё РѕС‚СЃСѓС‚СЃС‚РІРёРё elevation РЅР° РєР°СЂС‚Рµ
     * (РїР»РѕСЃРєР°СЏ РєР°СЂС‚Р° Р±РµР· С‚Р°Р№Р»РѕРІ СЂРµР»СЊРµС„Р° Рё GeoTIFF), РёРЅР°С‡Рµ absolute.
     */
    protected _resolveAltitudeMode(map: any): void {
        if (this._altitudeModeExplicit) return;
        this._altitudeMode = map.hasElevation ? 'absolute' : 'clampToGround';
    }

    /** РњР°СЃС€С‚Р°Р± РІС‹СЃРѕС‚С‹ С‚РѕС‡РєРё i (SpatialObject._verticalScale) РїРѕ РµС‘ WGS-84 С€РёСЂРѕС‚Рµ. */
    private _pointScale(i: number): number {
        return this._verticalScale(this._lonLat[i] ?? null);
    }

    /** lon/lat (WGS-84) СѓР·Р»Р°; null, РµСЃР»Рё РїРµСЂРµРІРѕРґ РЅРµРІРѕР·РјРѕР¶РµРЅ. */
    private _lonLatOf(nn: { coord: [number, number]; lonLat: [number, number] | null }): [number, number] | null {
        if (nn.lonLat) return [nn.lonLat[0], nn.lonLat[1]];
        const src = this._crs ?? this._map?.inputCRS;
        if (!src || typeof src.toLonLat !== 'function') return null;
        const ll = src.toLonLat(nn.coord);
        if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) return null;
        return [ll[0], ll[1]];
    }

    // =================================================================
    // Р“РµРѕРјРµС‚СЂРёСЏ Рё РјР°С‚РµСЂРёР°Р»
    // =================================================================

    /**
     * РЎС‚СЂРѕРёС‚ BufferGeometry Рё РјР°С‚РµСЂРёР°Р» РёР· С‚РµРєСѓС‰РµРіРѕ СЃРѕСЃС‚РѕСЏРЅРёСЏ.
     *
     * shaped вЂ” ShaderMaterial СЃ СЂР°Р·РјРµСЂРѕРј/С„РѕСЂРјРѕР№/РѕРєР°РЅС‚РѕРІРєРѕР№ РЅР° С‚РѕС‡РєСѓ.
     * simple вЂ” СЃС‚Р°РЅРґР°СЂС‚РЅС‹Р№ PointsMaterial: С‚РѕР»СЊРєРѕ С†РІРµС‚ РЅР° С‚РѕС‡РєСѓ Рё РѕРґРёРЅ
     *          РіР»РѕР±Р°Р»СЊРЅС‹Р№ СЂР°Р·РјРµСЂ, Р±РµР· Р°С‚СЂРёР±СѓС‚РѕРІ size/shape Рё Р±РµР· С€РµР№РґРµСЂР°.
     */
    private _buildGeometry(): void {
        const n = this._planar.length;
        const positionArr = new Float32Array(n * 3);
        const colorArr = new Float32Array(n * 3);

        const map = this._map;
        const globe = !!(map && map.globe && map.surface);
        if (globe) {
            // Р“Р»РѕР±СѓСЃ: РєР°Р¶РґР°СЏ С‚РѕС‡РєР° вЂ” 3D-РїРѕР·РёС†РёСЏ РЅР° СЌР»Р»РёРїСЃРѕРёРґРµ РЅР°Рґ СЃРІРѕРµР№ lon/lat РЅР° РІС‹СЃРѕС‚Рµ
            // nodeHeightВ·k, РѕС‚РЅРѕСЃРёС‚РµР»СЊРЅРѕ origin (РєР°Рє Polygon/Polyline). РќРёРєР°РєРёС… X/Z-СЃРјРµС‰РµРЅРёР№
            // РЅР° СЃС„РµСЂРµ: РѕРЅРё РґР°СЋС‚ СЃРґРІРёРі РїРѕ РєР°СЃР°С‚РµР»СЊРЅРѕР№ РїР»РѕСЃРєРѕСЃС‚Рё.
            const oc = this._originWorld(map);
            const origin = oc ? new THREE.Vector3(oc.x, oc.y, oc.z) : new THREE.Vector3();
            const v = this._tmpVec;
            for (let i = 0; i < n; i++) {
                const ll = this._lonLat[i];
                const h = (Number.isFinite(this._nodeHeights[i]) ? this._nodeHeights[i] : 0) * this._pointScale(i);
                const p = ll ? map.projectSurfaceVertex(ll, 'EPSG:4326', h, origin, v) : null;
                positionArr[i * 3]     = p ? v.x : 0;
                positionArr[i * 3 + 1] = p ? v.y : 0;
                positionArr[i * 3 + 2] = p ? v.z : 0;
            }
        }
        const [ox, oz] = this._origin;
        for (let i = 0; !globe && i < n; i++) {
            const [x, z] = this._planar[i];
            positionArr[i * 3]     = Number.isFinite(x - ox) ? x - ox : 0;
            // nodeHeight вЂ” РёСЃС‚РёРЅРЅС‹Рµ РјРµС‚СЂС‹: РјР°СЃС€С‚Р°Р± РїРѕ С€РёСЂРѕС‚Рµ С‚РѕС‡РєРё (РєР°Рє Сѓ Polygon/Polyline).
            const kN = this._pointScale(i);
            positionArr[i * 3 + 1] = Number.isFinite(this._nodeHeights[i]) ? this._nodeHeights[i] * kN : 0;
            positionArr[i * 3 + 2] = Number.isFinite(z - oz) ? z - oz : 0;
        }

        this._geometry = new THREE.BufferGeometry();
        this._geometry.setAttribute('position', new THREE.BufferAttribute(positionArr, 3));
        this._geometry.setAttribute('color', new THREE.BufferAttribute(colorArr, 3));

        if (this._mode === 'shaped') {
            this._geometry.setAttribute('size', new THREE.BufferAttribute(new Float32Array(n), 1));
            this._geometry.setAttribute('shape', new THREE.BufferAttribute(new Float32Array(n), 1));
        }
        this._geometry.computeBoundingSphere();

        this._fillAttributes();
        this._material = this._mode === 'shaped'
            ? this._createShapedMaterial()
            : this._createSimpleMaterial();
    }

    private _createShapedMaterial(): any {
        const pixelRatio = this._map?.renderer?.getPixelRatio?.() ?? 1;
        return new THREE.ShaderMaterial({
            uniforms: {
                opacity:     { value: this._opacity },
                pixelRatio:  { value: pixelRatio },
                strokeColor: { value: new THREE.Color(this._strokeColor as any) },
                strokeWidth: { value: this._strokeWidth },
            },
            vertexShader: VERTEX_SHADER,
            fragmentShader: FRAGMENT_SHADER,
            transparent: true,   // СЃРіР»Р°Р¶РµРЅРЅС‹Рµ РєСЂР°СЏ С„РёРіСѓСЂС‹ РґРѕР»Р¶РЅС‹ СЃРјРµС€РёРІР°С‚СЊСЃСЏ СЃ С„РѕРЅРѕРј, Р° РЅРµ РґР°РІР°С‚СЊ СЃРІРµС‚Р»СѓСЋ РєР°Р№РјСѓ
            depthTest: this._depthTest,
            depthWrite: this._depthWrite,
        });
    }

    private _createSimpleMaterial(): any {
        return new THREE.PointsMaterial({
            vertexColors: true,
            size: this._size,
            sizeAttenuation: false,     // СЂР°Р·РјРµСЂ РІ РїРёРєСЃРµР»СЏС… СЌРєСЂР°РЅР°
            opacity: this._opacity,
            transparent: true,   // СЃРіР»Р°Р¶РµРЅРЅС‹Рµ РєСЂР°СЏ С„РёРіСѓСЂС‹ РґРѕР»Р¶РЅС‹ СЃРјРµС€РёРІР°С‚СЊСЃСЏ СЃ С„РѕРЅРѕРј, Р° РЅРµ РґР°РІР°С‚СЊ СЃРІРµС‚Р»СѓСЋ РєР°Р№РјСѓ
            depthTest: this._depthTest,
            depthWrite: this._depthWrite,
        });
    }

    /** Р—Р°РїРѕР»РЅСЏРµС‚ Р°С‚СЂРёР±СѓС‚С‹ С†РІРµС‚Р° (Рё СЂР°Р·РјРµСЂ/С„РѕСЂРјСѓ РІ shaped-СЂРµР¶РёРјРµ). */
    private _fillAttributes(): void {
        if (!this._geometry) return;
        const n = this._planar.length;
        const colorArr = this._geometry.getAttribute('color').array as Float32Array;

        const tmp = new THREE.Color();
        for (let i = 0; i < n; i++) {
            const c = tmp.set((this._colors ? this._colors[i] : this._color) as any);
            colorArr[i * 3]     = c.r;
            colorArr[i * 3 + 1] = c.g;
            colorArr[i * 3 + 2] = c.b;
        }
        this._geometry.getAttribute('color').needsUpdate = true;

        if (this._mode === 'shaped') {
            const sizeArr  = this._geometry.getAttribute('size').array as Float32Array;
            const shapeArr = this._geometry.getAttribute('shape').array as Float32Array;
            for (let i = 0; i < n; i++) {
                sizeArr[i]  = this._sizes ? this._sizes[i] : this._size;
                shapeArr[i] = SHAPE_CODE[this._shapes ? this._shapes[i] : this._shape];
            }
            this._geometry.getAttribute('size').needsUpdate = true;
            this._geometry.getAttribute('shape').needsUpdate = true;
        }
    }

    // =================================================================
    // РРЅС‚РµСЂР°РєС‚РёРІ
    // =================================================================

    private _registerInteraction(map: any): void {
        if (!map.interaction || typeof map.interaction.register !== 'function') return;
        if (this._unregisterInteraction) {
            this._unregisterInteraction();
            this._unregisterInteraction = null;
        }
        if (!this._onClick && !this._onHover && !this._tooltipText) return;

        this._unregisterInteraction = map.interaction.register(this, {
            getMeshes: () => this._points ? [this._points] : [],
            getBoundingSphere: () => {
                const bs = this._geometry?.boundingSphere;
                if (!bs || !this._points) return null;
                const c = this._map.getVec3().copy(bs.center).add(this._points.position);
                return { center: c, radius: bs.radius };
            },
            onHover: this._onHover || null,
            onClick: this._onClick || null,
            getTooltip: this._tooltipText ? () => this._tooltipText : null,
            isVisible: () => this._isVisible,
        });
    }

    // =================================================================
    // РћР±РЅРѕРІР»РµРЅРёРµ РЅР° РєР°РґСЂРµ
    // =================================================================

    _update(map: any): void {
        if (!this._map || !this._points) return;
        this._applyZoomInterpolations(map.continuousZoom);

        if (!this._isWithinView()) {
            this._applyHidden();
            this._isVisible = false;
            return;
        }

        // РџРѕР»РѕР¶РµРЅРёРµ origin РІ РјРёСЂРµ. РќР° РіР»РѕР±СѓСЃРµ вЂ” С‡РµСЂРµР· lon/lat С†РµРЅС‚СЂР°
        // (projectSurfacePoint С‚СЂРµР±СѓРµС‚ lon/lat, Р° РЅРµ РїР»РѕСЃРєРёРµ РєРѕРѕСЂРґРёРЅР°С‚С‹).
        const origin = this._originWorld(map);
        if (!origin) {
            // DEBUG-KRB
            if (PC_DEBUG_ON) {
                // eslint-disable-next-line no-console
                console.log('[KRB-DBG] PointCloud HIDDEN: _originWorld() === null; centerLonLat=',
                    this._centerLonLat(), 'lonLatCount=', this._lonLat.filter(Boolean).length);
            }
            this._applyHidden();
            this._isVisible = false;
            return;
        }

        const wg = map.worldGroup ? map.worldGroup.position : null;
        const wx = wg ? wg.x : 0;
        const wy = wg ? wg.y : 0;
        const wz = wg ? wg.z : 0;

        // Р›РѕРєР°Р»СЊРЅР°СЏ РїРѕР·РёС†РёСЏ РјРµС€Р° = РјРёСЂРѕРІРѕР№ origin в€’ СЃРґРІРёРі worldGroup.
        // Р’С‹СЃРѕС‚Р° РєР°Р¶РґРѕР№ С‚РѕС‡РєРё СѓР¶Рµ РІРЅСѓС‚СЂРё РіРµРѕРјРµС‚СЂРёРё (nodeHeight); Р·РґРµСЃСЊ
        // РґРѕР±Р°РІР»СЏРµРј altitude Рё (РґР»СЏ clampToGround РЅР° РїР»РѕСЃРєРѕСЃС‚Рё) СЂРµР»СЊРµС„.
        // РџСЂР°РІРёР»Рѕ (РєР°Рє Сѓ Marker3D):
        //  - clampToGround: СЃР°РјР°СЏ РЅРёР·РєР°СЏ С‚РѕС‡РєР° РѕР±Р»Р°РєР° СЃС‚Р°РІРёС‚СЃСЏ РЅР° РїРѕРІРµСЂС…РЅРѕСЃС‚СЊ
        //    (y=0 РЅР° РїР»РѕСЃРєРѕСЃС‚Рё; СЌР»Р»РёРїСЃРѕРёРґ вЂ” РЅР° РіР»РѕР±СѓСЃРµ), Р·Р°С‚РµРј + altitude.
        //  - absolute: РІС‹СЃРѕС‚С‹ С‚РѕС‡РµРє РєР°Рє РµСЃС‚СЊ, Р·Р°С‚РµРј + altitude.
        // Р’С‹СЃРѕС‚С‹ С‚РѕС‡РµРє СѓР¶Рµ РІРЅСѓС‚СЂРё РіРµРѕРјРµС‚СЂРёРё (nodeHeight), РїРѕСЌС‚РѕРјСѓ РґР»СЏ clampToGround
        // РІС‹С‡РёС‚Р°РµРј РјРёРЅРёРјСѓРј, Р° СЂРµР»СЊРµС„ (hasElevation) РґРѕР±Р°РІР»СЏРµРј РІ С‚РѕС‡РєРµ РѕР±Р»Р°РєР°.
        // altitude вЂ” РёСЃС‚РёРЅРЅС‹Рµ РјРµС‚СЂС‹: РјР°СЃС€С‚Р°Р± РїРѕ С†РµРЅС‚СЂРѕРёРґСѓ РѕР±Р»Р°РєР°. minNodeHeight СѓР¶Рµ РјР°СЃС€С‚Р°Р±РёСЂРѕРІР°РЅ.
        const kC = this._verticalScale(this._centerLonLat());
        let lift = this._altitude * kC;
        if (this._altitudeMode === 'clampToGround') {
            lift += -this._minNodeHeight;
            if (!map.globe && map.hasElevation) {
                const h = map.getSurfaceHeightAt(origin.x, origin.z);
                if (Number.isFinite(h)) lift += h;
            }
        }

        if (map.globe && map.surface) {
            // Р“Р»РѕР±СѓСЃ: origin вЂ” РјРёСЂРѕРІР°СЏ С‚РѕС‡РєР° РЅР° СЌР»Р»РёРїСЃРѕРёРґРµ. РџРѕРґСЉС‘Рј (lift) РѕС‚РєР»Р°РґС‹РІР°РµРј РІРґРѕР»СЊ
            // РјРµСЃС‚РЅРѕР№ РЅРѕСЂРјР°Р»Рё, РєР°Рє Рё РЅР° РїР»РѕСЃРєРѕСЃС‚Рё РїРѕ Y: РґР»СЏ clampToGround вЂ” СЃР°РјР°СЏ РЅРёР·РєР°СЏ С‚РѕС‡РєР°
            // РѕР±Р»Р°РєР° РЅР° РїРѕРІРµСЂС…РЅРѕСЃС‚Рё (в€’minNodeHeight) РїР»СЋСЃ СЂРµР»СЊРµС„, РµСЃР»Рё elevation РІРєР»СЋС‡С‘РЅ.
            const ll = this._centerLonLat();
            let liftG = this._altitude * kC;
            if (this._altitudeMode === 'clampToGround') {
                liftG += -this._minNodeHeight;
                if (map.hasElevation && ll) {
                    const sp = map.projectSurfacePoint(ll, 'EPSG:4326', 0, this._tmpVec2, null);
                    if (sp) {
                        const sh = map.getSurfaceHeightAt(sp.x, sp.z);
                        if (Number.isFinite(sh)) liftG += sh;
                    }
                }
            }
            const lp = this._tmpVec.set(origin.x, origin.y, origin.z);
            if (ll && liftG) {
                const nrm = this._tmpVec2.set(0, 0, 0);
                map.surface.normal(ll[0], ll[1], nrm);
                if (map.worldGroup) nrm.transformDirection(map.worldGroup.matrixWorld);
                lp.addScaledVector(nrm.normalize(), liftG);
            }
            // Р“СЂСѓРїРїР° Р¶РёРІС‘С‚ РІ worldGroup в†’ РїРµСЂРµРІРѕРґРёРј РјРёСЂРѕРІСѓСЋ С‚РѕС‡РєСѓ РІ Р»РѕРєР°Р»СЊРЅСѓСЋ СЃРёСЃС‚РµРјСѓ.
            if (map.worldGroup) map.worldGroup.worldToLocal(lp);
            this._points.position.copy(lp);
        } else {
            this._points.position.set(origin.x - wx, origin.y + lift - wy, origin.z - wz);
        }

        // Р“Р»РѕР±СѓСЃ: РѕР±Р»Р°РєРѕ В«СЃС‚РѕРёС‚В» РІРґРѕР»СЊ РјРµСЃС‚РЅРѕР№ РЅРѕСЂРјР°Р»Рё СЌР»Р»РёРїСЃРѕРёРґР° РІ С‚РѕС‡РєРµ origin (РєР°Рє Marker3D),
        // Р° РЅРµ РІРґРѕР»СЊ РјРёСЂРѕРІРѕР№ Y. РРЅР°С‡Рµ РІРµСЂС‚РёРєР°Р»СЊ РѕР±Р»Р°РєР° РѕС‚РєР»РѕРЅРµРЅР° РѕС‚ РїРѕРІРµСЂС…РЅРѕСЃС‚Рё.
        if (map.globe && map.surface) {
            // Р“Р»РѕР±СѓСЃ: РїРѕР·РёС†РёРё С‚РѕС‡РµРє СѓР¶Рµ Р·Р°РґР°РЅС‹ РІ РјРёСЂРѕРІС‹С… РѕСЃСЏС… РѕС‚РЅРѕСЃРёС‚РµР»СЊРЅРѕ origin
            // (projectSurfaceVertex), РїРѕСЌС‚РѕРјСѓ РїРѕРІРѕСЂРѕС‚ РјРµС€Р° РЅРµ РЅСѓР¶РµРЅ.
            this._points.quaternion.identity();
        } else {
            this._points.quaternion.identity();
        }
        // Мировой центр облака. На глобусе lift откладывается вдоль МЕСТНОЙ
        // нормали (origin — точка эллипсоида), поэтому прибавлять lift к
        // origin.y нельзя: это сдвигало центр по мировой оси Y, и окклюдер
        // глобуса считал облако «за горизонтом» — облако пропадало целиком.
        if (map.globe && map.surface) {
            const llc = this._centerLonLat();
            this._worldCenter.set(origin.x, origin.y, origin.z);
            if (llc) {
                this._tmpVec2.set(0, 0, 0);
                map.surface.normal(llc[0], llc[1], this._tmpVec2);
                if (map.worldGroup) this._tmpVec2.transformDirection(map.worldGroup.matrixWorld);
                // Центр — на высоте середины облака над основанием, иначе для
                // высоких облаков проверка видимости/дальности идёт по земле.
                const midH = (this._maxH - this._minH) * 0.5;
                this._worldCenter.addScaledVector(this._tmpVec2.normalize(), lift + midH);
            }
        } else {
            const midH = (this._maxH - this._minH) * 0.5;
            this._worldCenter.set(origin.x, origin.y + lift + midH, origin.z);
        }
        // Мировая Y самой низкой точки облака (геометрия от 0 до maxH − minH).
        this._worldBaseY = origin.y + lift;

        // Р”РёСЃС‚Р°РЅС†РёРѕРЅРЅС‹Р№ LOD.
        if (map.view?.objectRenderDistanceFactor > 0) {
            const dist = map.camera.position.distanceTo(this._worldCenter);
            if (dist > map.maxObjectDistance) {
                this._applyHidden();
                this._isVisible = false;
                return;
            }
        }

        // Глобус: за горизонтом не показываем — но проверяем не одну точку центра,
        // а ближайшую к камере точку сферы облака. Облако бывает сотни метров
        // в поперечнике: если проверять только центр, облако скрывается целиком,
        // хотя большая его часть ещё видна.
        if (map.globe && typeof map.isWorldPointOccluded === 'function') {
            const radius = this._cloudRadius();
            let occluded = true;
            if (radius > 0) {
                const cam = map.camera.position;
                const dir = this._tmpVec.set(
                    this._worldCenter.x - cam.x,
                    this._worldCenter.y - cam.y,
                    this._worldCenter.z - cam.z,
                );
                const len = dir.length();
                if (len > 1e-6) {
                    // Ближайшая к камере точка сферы (по направлению камера→центр).
                    const nearest = this._tmpVec2.set(
                        this._worldCenter.x - (dir.x / len) * radius,
                        this._worldCenter.y - (dir.y / len) * radius,
                        this._worldCenter.z - (dir.z / len) * radius,
                    );
                    occluded = map.isWorldPointOccluded(nearest)
                        && map.isWorldPointOccluded(this._worldCenter);
                } else {
                    occluded = map.isWorldPointOccluded(this._worldCenter);
                }
            } else {
                occluded = map.isWorldPointOccluded(this._worldCenter);
            }
            if (occluded) {
                // DEBUG-KRB
                if (PC_DEBUG_ON) {
                    // eslint-disable-next-line no-console
                    console.log('[KRB-DBG] PointCloud HIDDEN by occluder: center=',
                        +this._worldCenter.x.toFixed(0), +this._worldCenter.y.toFixed(0), +this._worldCenter.z.toFixed(0),
                        'radius=', +radius.toFixed(1));
                }
                this._applyHidden();
                this._isVisible = false;
                return;
            }
        }

        this._updateLOD(map, origin);

        this._points.visible = true;
        this._isVisible = true;

        // DEBUG-KRB (?dbg=1): состояние облака на кадре — включить для диагностики.
        if (PC_DEBUG_ON) {
            const g: any = this._geometry;
            const bs = g?.boundingSphere;
            const pa = g?.getAttribute('position')?.array;
            let finite = 0, nan = 0;
            if (pa) for (let i = 0; i < Math.min(pa.length, 900); i++) { if (Number.isFinite(pa[i])) finite++; else nan++; }
            // Где реально лежит геометрия в мире (центр boundingSphere через matrixWorld).
            let worldCenter: any = null;
            let distToEllipsoid: any = null;
            try {
                if (bs && this._points) {
                    this._points.updateMatrixWorld(true);
                    const c = bs.center.clone().applyMatrix4(this._points.matrixWorld);
                    worldCenter = [+c.x.toFixed(0), +c.y.toFixed(0), +c.z.toFixed(0), +bs.radius.toFixed(1)];
                    // Расстояние от этого центра до эллипсоида (≈ высота над поверхностью).
                    const ll = this._centerLonLat();
                    if (ll && map.surface) {
                        const a = map.projectSurfacePoint(ll, 'EPSG:4326', 0, new THREE.Vector3(), null);
                        if (a) {
                            distToEllipsoid = +Math.hypot(c.x - a.x, c.y - a.y, c.z - a.z).toFixed(1);
                        }
                    }
                }
            } catch { /* swallow */ }
            // eslint-disable-next-line no-console
            console.log('[KRB-DBG] PointCloud: pos=', +origin.x.toFixed(0), +origin.y.toFixed(0), +origin.z.toFixed(0),
                '| meshPos=', +this._points.position.x.toFixed(1), +this._points.position.y.toFixed(1), +this._points.position.z.toFixed(1),
                '| lift=', +lift.toFixed(1),
                '| minH=', +this._minH.toFixed(1), 'maxH=', +this._maxH.toFixed(1),
                '| cloudR=', +this._cloudRadius().toFixed(1),
                '| geomBS=', bs ? [+bs.center.x.toFixed(0), +bs.center.y.toFixed(0), +bs.center.z.toFixed(0), +bs.radius.toFixed(1)] : null,
                '| worldGeomCenter=', worldCenter,
                '| centerAboveEllipsoid=', distToEllipsoid,
                '| finite=', finite, 'nan=', nan,
                '| visible=', this._points.visible,
                '| parentType=', this._points.parent ? this._points.parent.type : 'NONE',
                '| matOpacity=', this._material?.opacity,
                '| pixelRatio=', this._material?.uniforms?.pixelRatio?.value,
                '| sizeUniform=', this._material?.uniforms?.size?.value,
                '| depthTest=', this._material?.depthTest, 'depthWrite=', this._material?.depthWrite,
                '| attrSize=', (() => {
                    const a = g?.getAttribute?.('size')?.array;
                    if (!a || !a.length) return 'NO-ATTR';
                    let mx = -Infinity, mn = Infinity;
                    for (let i = 0; i < Math.min(a.length, 200); i++) { if (a[i] > mx) mx = a[i]; if (a[i] < mn) mn = a[i]; }
                    return 'min=' + mn + ',max=' + mx;
                })(),
                '| vertexColors=', this._material?.vertexColors,
                // Проекция центра геометрии на экран: виден ли объект в кадре и куда.
                '| screen=', (() => {
                    if (!bs || !this._points) return 'n/a';
                    const c = this._worldCenter.clone().project(map.camera);
                    return [c.x.toFixed(2), c.y.toFixed(2), c.z.toFixed(4)];
                })(),
                // Скомпилирован ли шейдер (ошибки GLSL Three только логирует).
                '| progOK=', (() => {
                    try {
                        const m: any = this._material;
                        if (!m) return 'no-mat';
                        const props = map.renderer?.properties?.get?.(m);
                        return props?.currentProgram ? 'yes' : 'NOT-COMPILED';
                    } catch { return 'err'; }
                })(),
                // Виден ли родитель (worldGroup) и сама камера в том же пространстве.
                '| groupVisible=', this._points.parent ? this._points.parent.visible : null,
                '| occlusion=', (() => {
                    try {
                        return map.isWorldPointOccluded ? map.isWorldPointOccluded(this._worldCenter) : 'n/a';
                    } catch { return 'err'; }
                })(),
                '| camPos=', +map.camera.position.x.toFixed(0), +map.camera.position.y.toFixed(0), +map.camera.position.z.toFixed(0),
                '| camNear=', map.camera.near, 'camFar=', map.camera.far,
                '| drawRange=', g?.drawRange?.start, g?.drawRange?.count, 'index=', g?.index?.count ?? null,
                '| camDist=', +map.camera.position.distanceTo(this._worldCenter).toFixed(0),
                '| maxObjDist=', map.maxObjectDistance);
        }
    }

    /** Радиус сферы облака (половина диагонали bbox геометрии) в мировых единицах. */
    private _cloudRadius(): number {
        const geom = this._geometry as any;
        if (!geom) return 0;
        if (!geom.boundingSphere) geom.computeBoundingSphere?.();
        const bs = geom.boundingSphere;
        return bs && Number.isFinite(bs.radius) && bs.radius > 0 ? bs.radius : 0;
    }

    // =================================================================
    // LOD (РїСЂРѕСЂРµР¶РёРІР°РЅРёРµ РїРѕ СЂР°СЃСЃС‚РѕСЏРЅРёСЋ)
    // =================================================================

    /** РЎС‚СЂРѕРёС‚ LOD РїРѕ РїР»РѕСЃРєРёРј РєРѕРѕСЂРґРёРЅР°С‚Р°Рј РѕС‚РЅРѕСЃРёС‚РµР»СЊРЅРѕ origin. */
    private _buildLOD(): void {
        const n = this._planar.length;
        // РџРѕСЂРѕРі LOD РЅСѓР¶РµРЅ С‚РѕР»СЊРєРѕ РґР»СЏ Р±РѕР»СЊС€РѕРіРѕ С‡РёСЃР»Р° С‚РѕС‡РµРє: РЅР° РјР°Р»С‹С… РѕР±Р»Р°РєР°С…
        // РїСЂРѕСЂРµР¶РёРІР°РЅРёРµ РЅРµ РѕРєСѓРїР°РµС‚СЃСЏ Рё СЃР±РёРІР°РµС‚ РїР»РѕС‚РЅРѕСЃС‚СЊ.
        if (n < PointCloud.LOD_MIN_POINTS) {
            this._lod = null;
            return;
        }
        // РљРѕРѕСЂРґРёРЅР°С‚С‹ LOD вЂ” СЂРѕРІРЅРѕ С‚Рµ, С‡С‚Рѕ Сѓ РіРµРѕРјРµС‚СЂРёРё (РіР»РѕР±СѓСЃ: 3D-РїРѕР·РёС†РёРё; РїР»РѕСЃРєРѕСЃС‚СЊ: X/Zв€’origin).
        const pos = this._geometry?.getAttribute('position')?.array as Float32Array | undefined;
        const xs = new Float32Array(n);
        const zs = new Float32Array(n);
        let minH = Infinity, maxH = -Infinity;
        for (let i = 0; i < n; i++) {
            xs[i] = pos ? pos[i * 3]     : this._planar[i][0] - this._origin[0];
            zs[i] = pos ? pos[i * 3 + 2] : this._planar[i][1] - this._origin[1];
            const h = pos ? pos[i * 3 + 1] : this._nodeHeights[i] * this._pointScale(i);
            if (h < minH) minH = h;
            if (h > maxH) maxH = h;
        }
        // Р’С‹СЃРѕС‚Р° AABB СЏС‡РµРµРє: РґРёР°РїР°Р·РѕРЅ РІС‹СЃРѕС‚ СѓР·Р»РѕРІ РѕР±Р»Р°РєР° (СЃ Р·Р°РїР°СЃРѕРј РЅР° altitude/СЂРµР»СЊРµС„).
        // Р РµР°Р»СЊРЅС‹Р№ РІРµСЂС‚РёРєР°Р»СЊРЅС‹Р№ РґРёР°РїР°Р·РѕРЅ С‚РѕС‡РµРє + altitude + РЅРµР±РѕР»СЊС€РѕР№ Р·Р°РїР°СЃ
        // РЅР° СЂРµР»СЊРµС„ (clampToGround). Р—Р°РїР°СЃ 50 Рј, Р° РЅРµ 1000 Рј: С€РёСЂРѕРєРёР№ Р±РѕРєСЃ
        // Р»РѕР¶РЅРѕ В«РІРёРґРёС‚В» СЏС‡РµР№РєРё, РєРѕС‚РѕСЂС‹С… РЅР° СЌРєСЂР°РЅРµ РЅРµС‚.
        // РҐСЂР°РЅРёРј С‡РёСЃС‚С‹Р№ РґРёР°РїР°Р·РѕРЅ РІС‹СЃРѕС‚ СѓР·Р»РѕРІ (Р±РµР· altitude Рё Р±РµР· Р·Р°РїР°СЃР°):
        // Р·Р°РїР°СЃ Рё СЃРґРІРёРі РїСЂРёРјРµРЅСЏСЋС‚СЃСЏ РІ _updateLOD РѕС‚РЅРѕСЃРёС‚РµР»СЊРЅРѕ СЂРµР°Р»СЊРЅРѕРіРѕ origin.
        this._minH = Number.isFinite(minH) ? minH : 0;
        this._maxH = Number.isFinite(maxH) ? maxH : 0;
        // Р’С‹СЃРѕС‚С‹ С‚РѕС‡РµРє РІ СЃРёСЃС‚РµРјРµ РіРµРѕРјРµС‚СЂРёРё (nodeHeight в€’ minNodeHeight): РЅСѓР¶РЅС‹ LOD РґР»СЏ С‚РѕС‡РЅРѕРіРѕ AABB СЏС‡РµР№РєРё.
        // Р’С‹СЃРѕС‚С‹ С‚РѕС‡РµРє СЂРѕРІРЅРѕ РєР°Рє РІ РіРµРѕРјРµС‚СЂРёРё (nodeHeight, Р±РµР· РІС‹С‡РёС‚Р°РЅРёСЏ minNodeHeight):
        // РёС… РјРёСЂРѕРІРѕРµ РїРѕР»РѕР¶РµРЅРёРµ Р·Р°РґР°С‘С‚СЃСЏ РјРµС€РµРј (СЃРј. _update), РїРѕСЌС‚РѕРјСѓ Р±РѕРєСЃ СЃРѕРІРїР°РґР°РµС‚ СЃ СЂРёСЃСѓРµРјС‹Рј.
        // Р’С‹СЃРѕС‚С‹ вЂ” РІ С‚РѕР№ Р¶Рµ СЃРёСЃС‚РµРјРµ, С‡С‚Рѕ РіРµРѕРјРµС‚СЂРёСЏ РјРµС€Р° (nodeHeight В· k С‚РѕС‡РєРё), РёРЅР°С‡Рµ AABB СЏС‡РµРµРє РЅРµ СЃРѕРІРїР°РґР°РµС‚ СЃ С‚РѕС‡РєР°РјРё.
        // Высоты LOD — из тех же позиций геометрии, что и X/Z (на глобусе pos.y — не nodeHeight·k,
        // а Y точки на эллипсоиде). Иначе центр ячейки по Y не совпадает с реально нарисованной точкой.
        const ys = new Float32Array(n);
        for (let i = 0; i < n; i++) ys[i] = pos ? pos[i * 3 + 1] : this._nodeHeights[i] * this._pointScale(i);
        this._lod = new PointCloudLOD(xs, zs, { budget: this._lodBudget, ys });
    }

    /**
     * Р’С‹Р±РёСЂР°РµС‚ СѓСЂРѕРІРЅРё РїРѕ РєР°РјРµСЂРµ Рё, РµСЃР»Рё РѕРЅРё РёР·РјРµРЅРёР»РёСЃСЊ, РїРµСЂРµСЃС‚Р°РІР»СЏРµС‚ РёРЅРґРµРєСЃ.
     * РљР°РјРµСЂР° РїРµСЂРµРІРѕРґРёС‚СЃСЏ РІ СЃРёСЃС‚РµРјСѓ origin РѕР±Р»Р°РєР° (РјРёСЂРѕРІС‹Рµ РєРѕРѕСЂРґРёРЅР°С‚С‹ РјРёРЅСѓСЃ origin).
     */
    private _updateLOD(map: any, origin: { x: number; y: number; z: number }): void {
        const lod = this._lod;
        if (!lod || !this._geometry) return;

        // Фрустум камеры в мировых координатах (учитывает pitch и поворот).
        const cam = map.camera;
        this._tmpPV.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
        this._tmpFrustum.setFromProjectionMatrix(this._tmpPV);

        const mesh = this._points;
        mesh.updateMatrix();
        mesh.updateMatrixWorld(true);
        const M = mesh.matrixWorld;
        const globe = !!(map.globe && map.surface);
        const sphere = this._tmpSphere;
        const corner = this._tmpVec;
        const pad = 0.5;

        const changed = lod.update((cell) => {
            if (globe) {
                // Глобус: точная сфера ячейки по её реальным точкам (центр и радиус
                // посчитаны в PointCloudLOD), переведённая в мир матрицей меша.
                corner.set(cell.cx, cell.cy, cell.cz).applyMatrix4(M);
                const scale = Math.cbrt(Math.abs(M.determinant())) || 1;
                sphere.center.copy(corner);
                sphere.radius = cell.r * scale;
                return this._tmpFrustum.intersectsSphere(sphere);
            }
            // Плоскость: мировой AABB ячейки из 8 углов локального бокса.
            let bx0 = Infinity, by0 = Infinity, bz0 = Infinity;
            let bx1 = -Infinity, by1 = -Infinity, bz1 = -Infinity;
            for (let c = 0; c < 8; c++) {
                const lx = (c & 1) ? cell.maxX + pad : cell.minX - pad;
                const ly = (c & 2) ? cell.maxY + pad : cell.minY - pad;
                const lz = (c & 4) ? cell.maxZ + pad : cell.minZ - pad;
                corner.set(lx, ly, lz).applyMatrix4(M);
                if (corner.x < bx0) bx0 = corner.x; if (corner.x > bx1) bx1 = corner.x;
                if (corner.y < by0) by0 = corner.y; if (corner.y > by1) by1 = corner.y;
                if (corner.z < bz0) bz0 = corner.z; if (corner.z > bz1) bz1 = corner.z;
            }
            this._tmpBox.min.set(bx0, by0, bz0);
            this._tmpBox.max.set(bx1, by1, bz1);
            return this._tmpFrustum.intersectsBox(this._tmpBox);
        });

        // Индекс меняем только при реальной смене уровней.
        if (changed) {
            const idx = lod.buildIndex();
            const attr = this._geometry.index;
            if (attr && attr.array.length >= idx.length) {
                (attr.array as Uint32Array).set(idx);
                attr.needsUpdate = true;
                this._geometry.setDrawRange(0, idx.length);
            } else {
                const cap = Math.ceil(idx.length * 1.25);
                const big = new Uint32Array(cap);
                big.set(idx);
                this._geometry.setIndex(new THREE.BufferAttribute(big, 1));
                this._geometry.setDrawRange(0, idx.length);
            }
        }
    }

    /**
     * РњРёСЂРѕРІР°СЏ С‚РѕС‡РєР° origin РѕР±Р»Р°РєР°.
     *
     * РџР»РѕСЃРєРѕСЃС‚СЊ: `_origin` СѓР¶Рµ РІ РєРѕРѕСЂРґРёРЅР°С‚Р°С… СЃС†РµРЅС‹ (СЂРµР·СѓР»СЊС‚Р°С‚ `map.project`,
     * РіРґРµ Y РёРЅРІРµСЂС‚РёСЂРѕРІР°РЅ Рё СЃС‚Р°РЅРѕРІРёС‚СЃСЏ Z), РїРѕСЌС‚РѕРјСѓ РјРёСЂРѕРІР°СЏ РїРѕР·РёС†РёСЏ вЂ” СЌС‚Рѕ
     * СЃР°Рј origin РїР»СЋСЃ СЃРґРІРёРі worldGroup. Р’С‹Р·С‹РІР°С‚СЊ `projectSurfacePoint` СЃ
     * РЅРёРј РЅРµР»СЊР·СЏ: РѕРЅ РѕР¶РёРґР°РµС‚ РєРѕРѕСЂРґРёРЅР°С‚С‹ CRS Рё РїСЂРёРјРµРЅРёР» Р±С‹ РїСЂРѕРµРєС†РёСЋ РїРѕРІС‚РѕСЂРЅРѕ.
     *
     * Р“Р»РѕР±СѓСЃ: `projectSurfacePoint` С‚СЂРµР±СѓРµС‚ lon/lat, Р±РµСЂС‘Рј СЃСЂРµРґРЅРµРµ РїРѕ С‚РѕС‡РєР°Рј.
     */
    private _originWorld(map: any): { x: number; y: number; z: number } | null {
        if (map.globe) {
            const ll = this._centerLonLat();
            if (!ll) return null;
            const p = map.projectSurfacePoint(ll, 'EPSG:4326', 0, this._tmpVec, null);
            return p ? { x: p.x, y: p.y, z: p.z } : null;
        }
        const wg = map.worldGroup ? map.worldGroup.position : null;
        const x = this._origin[0] + (wg ? wg.x : 0);
        const z = this._origin[1] + (wg ? wg.z : 0);
        if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
        return { x, y: wg ? wg.y : 0, z };
    }

    /** lon/lat С†РµРЅС‚СЂР° РѕР±Р»Р°РєР° (СЃСЂРµРґРЅРµРµ РїРѕ С‚РѕС‡РєР°Рј, РіРґРµ РїРµСЂРµРІРѕРґ РёР·РІРµСЃС‚РµРЅ). */
    private _centerLonLat(): [number, number] | null {
        let sx = 0, sy = 0, k = 0;
        for (const ll of this._lonLat) {
            if (!ll) continue;
            sx += ll[0]; sy += ll[1]; k++;
        }
        return k ? [sx / k, sy / k] : null;
    }

    // =================================================================
    // РџСѓР±Р»РёС‡РЅС‹Р№ API: СЃС‚РёР»СЊ
    // =================================================================

    /** Р¦РІРµС‚ РїРѕ СѓРјРѕР»С‡Р°РЅРёСЋ (РґР»СЏ С‚РѕС‡РµРє Р±РµР· РїРµСЂСЃРѕРЅР°Р»СЊРЅРѕРіРѕ С†РІРµС‚Р°). */
    setColor(color: PointCloudColor): this {
        this._color = color;
        this._refreshAttributes();
        return this;
    }
    getColor(): PointCloudColor { return this._color; }

    /** РџРµСЂСЃРѕРЅР°Р»СЊРЅС‹Рµ С†РІРµС‚Р° РїРѕ С‚РѕС‡РєР°Рј; `null` вЂ” СѓР±СЂР°С‚СЊ РїРµСЂСЃРѕРЅР°Р»СЊРЅС‹Рµ. */
    setColors(colors: PointCloudColor[] | null): this {
        this._assertLength(colors, 'setColors');
        this._colors = colors ? [...colors] : null;
        this._refreshAttributes();
        return this;
    }
    getColors(): PointCloudColor[] | null { return this._colors ? [...this._colors] : null; }

    /** Р Р°Р·РјРµСЂ РїРѕ СѓРјРѕР»С‡Р°РЅРёСЋ, px. */
    setSize(size: number): this {
        if (!(size >= 0) || !Number.isFinite(size)) return this;
        this._size = size;
        if (this._mode === 'simple') {
            if (this._material) this._material.size = size;
        } else {
            this._refreshAttributes();
        }
        return this;
    }
    getSize(): number { return this._size; }

    /** РџРµСЂСЃРѕРЅР°Р»СЊРЅС‹Рµ СЂР°Р·РјРµСЂС‹, px; `null` вЂ” СѓР±СЂР°С‚СЊ РїРµСЂСЃРѕРЅР°Р»СЊРЅС‹Рµ. */
    setSizes(sizes: number[] | null): this {
        this._assertLength(sizes, 'setSizes');
        this._warnSimpleIgnores('sizes');
        this._sizes = sizes ? [...sizes] : null;
        this._refreshAttributes();
        return this;
    }
    getSizes(): number[] | null { return this._sizes ? [...this._sizes] : null; }

    /** Р¤РѕСЂРјР° РїРѕ СѓРјРѕР»С‡Р°РЅРёСЋ. */
    setShape(shape: PointShape): this {
        if (!(shape in SHAPE_CODE)) return this;
        this._warnSimpleIgnores('shape');
        this._shape = shape;
        this._refreshAttributes();
        return this;
    }
    getShape(): PointShape { return this._shape; }

    /** РџРµСЂСЃРѕРЅР°Р»СЊРЅС‹Рµ С„РѕСЂРјС‹; `null` вЂ” СѓР±СЂР°С‚СЊ РїРµСЂСЃРѕРЅР°Р»СЊРЅС‹Рµ. */
    setShapes(shapes: PointShape[] | null): this {
        this._assertLength(shapes, 'setShapes');
        this._shapes = shapes ? [...shapes] : null;
        this._refreshAttributes();
        return this;
    }
    getShapes(): PointShape[] | null { return this._shapes ? [...this._shapes] : null; }

    setOpacity(opacity: number): this {
        this._opacity = clamp01(opacity);
        if (this._material) {
            if (this._mode === 'shaped') this._material.uniforms.opacity.value = this._opacity;
            else this._material.opacity = this._opacity;
            const transparent = this._opacity < 1;
            if (this._material.transparent !== transparent) {
                this._material.transparent = transparent;
                this._material.needsUpdate = true;
            }
        }
        return this;
    }
    getOpacity(): number { return this._opacity; }

    /** РћРєР°РЅС‚РѕРІРєР°: С†РІРµС‚ Рё С‚РѕР»С‰РёРЅР° (px); width 0 вЂ” Р±РµР· РѕРєР°РЅС‚РѕРІРєРё. */
    setStroke(color: PointCloudColor, width: number): this {
        this._strokeColor = color;
        this._strokeWidth = Math.max(0, width);
        // РћРєР°РЅС‚РѕРІРєР° РµСЃС‚СЊ С‚РѕР»СЊРєРѕ РІ shaped-СЂРµР¶РёРјРµ (РІ simple РµС‘ РЅРµС‚).
        if (this._material && this._mode === 'shaped') {
            this._material.uniforms.strokeColor.value.set(color as any);
            this._material.uniforms.strokeWidth.value = this._strokeWidth;
        }
        return this;
    }
    getStroke(): { color: PointCloudColor; width: number } {
        return { color: this._strokeColor, width: this._strokeWidth };
    }

    setDepthTest(depthTest: boolean): this {
        this._depthTest = !!depthTest;
        if (this._material) {
            this._material.depthTest = this._depthTest;
            this._material.needsUpdate = true;
        }
        return this;
    }
    getDepthTest(): boolean { return this._depthTest; }

    setDepthWrite(depthWrite: boolean): this {
        this._depthWrite = !!depthWrite;
        if (this._material) {
            this._material.depthWrite = this._depthWrite;
            this._material.needsUpdate = true;
        }
        return this;
    }
    getDepthWrite(): boolean { return this._depthWrite; }

    setAltitudeMode(mode: PointCloudAltitudeMode): this {
        this._altitudeMode = mode;
        return this;
    }
    getAltitudeMode(): PointCloudAltitudeMode { return this._altitudeMode; }

    /**
     * РњРµРЅСЏРµС‚ CRS РєРѕРѕСЂРґРёРЅР°С‚ С‚РѕС‡РµРє. РќСѓР¶РµРЅ, РєРѕРіРґР° CRS СЃС‚Р°РЅРѕРІРёС‚СЃСЏ РёР·РІРµСЃС‚РµРЅ РїРѕСЃР»Рµ
     * СЃРѕР·РґР°РЅРёСЏ (РЅР°РїСЂРёРјРµСЂ, E57 С‡РёС‚Р°РµС‚ РµРіРѕ РёР· С„Р°Р№Р»Р°). Р•СЃР»Рё РѕР±СЉРµРєС‚ РЅР° РєР°СЂС‚Рµ вЂ”
     * РіРµРѕРјРµС‚СЂРёСЏ РїРµСЂРµСЃРѕР±РёСЂР°РµС‚СЃСЏ.
     */
    setCRS(code: string | null): this {
        this._crsCode = code;
        if (this._map) this._rebuildAll();
        return this;
    }

    getCRS(): string | null { return this._crsCode; }

    // =================================================================
    // РџСѓР±Р»РёС‡РЅС‹Р№ API: С‚РѕС‡РєРё
    // =================================================================

    /** Р§РёСЃР»Рѕ С‚РѕС‡РµРє. */
    getCount(): number { return this._positions.length; }

    /** РљРѕРїРёСЏ РёСЃС…РѕРґРЅС‹С… РїРѕР·РёС†РёР№ (РІ CRS РѕР±СЉРµРєС‚Р°). */
    getPositions(): SpatialPosition[] {
        return this._positions.map(p => [...p] as SpatialPosition);
    }

    /**
     * Р—Р°РјРµРЅСЏРµС‚ РІСЃРµ С‚РѕС‡РєРё. РџРµСЂСЃРѕРЅР°Р»СЊРЅС‹Рµ СЃС‚РёР»Рё СЃР±СЂР°СЃС‹РІР°СЋС‚СЃСЏ, РµСЃР»Рё РёС… РґР»РёРЅР°
     * РЅРµ СЃРѕРІРїР°РґР°РµС‚ СЃ РЅРѕРІС‹Рј С‡РёСЃР»РѕРј С‚РѕС‡РµРє.
     */
    setPositions(positions: SpatialPosition[]): this {
        if (!positions || positions.length < 1) return this;
        this._positions = positions.map(p => [...p] as SpatialPosition);
        const n = this._positions.length;
        if (this._colors && this._colors.length !== n) this._colors = null;
        if (this._sizes && this._sizes.length !== n) this._sizes = null;
        if (this._shapes && this._shapes.length !== n) this._shapes = null;
        this._rebuildAll();
        return this;
    }

    /** Р”РѕР±Р°РІР»СЏРµС‚ С‚РѕС‡РєСѓ. РџРµСЂСЃРѕРЅР°Р»СЊРЅС‹Рµ СЃС‚РёР»Рё РґРѕРїРѕР»РЅСЏСЋС‚СЃСЏ Р·РЅР°С‡РµРЅРёСЏРјРё РїРѕ СѓРјРѕР»С‡Р°РЅРёСЋ. */
    addPoint(datum: PointDatum): this {
        const idx = this._positions.length;
        this._positions.push([...datum.position] as SpatialPosition);
        if (datum.color !== undefined || this._colors) {
            this._colors = this._colors ?? new Array(idx).fill(this._color);
            this._colors.push(datum.color ?? this._color);
        }
        if (datum.size !== undefined || this._sizes) {
            this._sizes = this._sizes ?? new Array(idx).fill(this._size);
            this._sizes.push(datum.size ?? this._size);
        }
        if (datum.shape !== undefined || this._shapes) {
            this._shapes = this._shapes ?? new Array(idx).fill(this._shape);
            this._shapes.push(datum.shape ?? this._shape);
        }
        this._rebuildAll();
        return this;
    }

    /** РћРїРёСЃР°РЅРёРµ РІСЃРµС… С‚РѕС‡РµРє СЃ СѓС‡С‘С‚РѕРј РїРµСЂСЃРѕРЅР°Р»СЊРЅС‹С… СЃС‚РёР»РµР№. */
    getPoints(): PointDatum[] {
        return this._positions.map((p, i) => ({
            position: [...p] as SpatialPosition,
            color: this._colors ? this._colors[i] : this._color,
            size:  this._sizes ? this._sizes[i]  : this._size,
            shape: this._shapes ? this._shapes[i] : this._shape,
        }));
    }

    /**
     * РћРіСЂР°РЅРёС‡РёРІР°СЋС‰РёР№ РїСЂСЏРјРѕСѓРіРѕР»СЊРЅРёРє РѕР±Р»Р°РєР° РІ WGS-84: `[[minLon, minLat], [maxLon, maxLat]]`
     * (РїРѕ С‚РѕС‡РєР°Рј, РґР»СЏ РєРѕС‚РѕСЂС‹С… РёР·РІРµСЃС‚РЅР° С€РёСЂРѕС‚Р°/РґРѕР»РіРѕС‚Р°). РљРѕРЅС‚СЂР°РєС‚ fitTo/fitToBounds.
     * Р”Р»СЏ ECEF-РѕР±Р»Р°РєР° вЂ” bbox РїРѕ lon/lat, Р° РЅРµ РїРѕ ECEF-РєСѓР±Сѓ: ECEF-РїСЂСЏРјРѕСѓРіРѕР»СЊРЅРёРє
     * РЅРµ РґР°С‘С‚ РєРѕСЂСЂРµРєС‚РЅС‹С… СѓРіР»РѕРІ РїСЂРё РїРµСЂРµРІРѕРґРµ РІ lon/lat.
     * Р’РѕР·РІСЂР°С‰Р°РµС‚ null, РµСЃР»Рё С‚РѕС‡РµРє РЅРµС‚.
     */
    getBounds(crs: string | any = 'EPSG:4326'): [[number, number], [number, number]] | null {
        const code = typeof crs === 'string' ? crs : null;
        if (code && code !== 'EPSG:4326') return null;   // РїРѕРґРґРµСЂР¶РёРІР°РµРј С‚РѕР»СЊРєРѕ WGS-84 (СЌС‚РѕРіРѕ РґРѕСЃС‚Р°С‚РѕС‡РЅРѕ РґР»СЏ fitTo)
        if (this._boundsCache) return this._boundsCache;
        let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
        for (const ll of this._lonLat) {
            if (!ll) continue;
            if (ll[0] < minLon) minLon = ll[0];
            if (ll[0] > maxLon) maxLon = ll[0];
            if (ll[1] < minLat) minLat = ll[1];
            if (ll[1] > maxLat) maxLat = ll[1];
        }
        if (!Number.isFinite(minLon)) return null;
        this._boundsCache = [[minLon, minLat], [maxLon, maxLat]];
        return this._boundsCache;
    }
    private _boundsCache: [[number, number], [number, number]] | null = null;

    /** Р¦РµРЅС‚СЂ РѕР±Р»Р°РєР° РІ WGS-84 `[lon, lat]` (СЃСЂРµРґРЅРµРµ С‚РѕС‡РµРє), Р»РёР±Рѕ `null`. */
    getCenter(): [number, number] | null {
        const crs = this._crs ?? (this._crsCode ? Projections.get(this._crsCode) : null);
        const pts = this._positions.map(p => this._normalizePosition(p, crs));
        let sx = 0, sy = 0, k = 0;
        for (const nn of pts) {
            const ll = nn.lonLat ?? (crs ? crs.toLonLat(nn.coord) : null);
            if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) continue;
            sx += ll[0]; sy += ll[1]; k++;
        }
        return k ? [sx / k, sy / k] : null;
    }

    // =================================================================
    // Р’РЅСѓС‚СЂРµРЅРЅРµРµ
    // =================================================================

    /**
     * Р‘СЋРґР¶РµС‚ С‚РѕС‡РµРє Р·Р° РєР°РґСЂ (LOD). РњРµРЅСЊС€Рµ вЂ” СЃРёР»СЊРЅРµРµ РїСЂРѕСЂРµР¶РёРІР°РЅРёРµ Рё РІС‹С€Рµ FPS.
     * РџСЂРёРјРµРЅСЏРµС‚СЃСЏ СЃСЂР°Р·Сѓ; РґР»СЏ РѕР±Р»Р°РєР° РјРµРЅСЊС€Рµ LOD_MIN_POINTS РЅРµ РґРµР№СЃС‚РІСѓРµС‚.
     */
    setLodBudget(budget: number): this {
        if (!(budget >= 1) || !Number.isFinite(budget)) return this;
        this._lodBudget = Math.floor(budget);
        if (this._map) this._buildLOD();
        return this;
    }
    getLodBudget(): number { return this._lodBudget; }

    /**
     * РЎС‚Р°С‚РёСЃС‚РёРєР° РґР»СЏ РѕС‚Р»Р°РґРєРё:
     *  - drawn: С‚РѕС‡РµРє, РєРѕС‚РѕСЂС‹Рµ СЂРµР°Р»СЊРЅРѕ СѓС…РѕРґСЏС‚ РЅР° GPU РІ СЌС‚РѕРј РєР°РґСЂРµ;
     *  - visibleTotal: С‚РѕС‡РµРє РІ РІРёРґРёРјС‹С… СЏС‡РµР№РєР°С… Р±РµР· РїСЂРѕСЂРµР¶РёРІР°РЅРёСЏ;
     *  - total: РІСЃРµРіРѕ С‚РѕС‡РµРє РІ РѕР±Р»Р°РєРµ.
     * Р‘РµР· LOD (РјР°Р»Рѕ С‚РѕС‡РµРє) drawn == visibleTotal == total.
     */
    getLodStats(): { drawn: number; visibleTotal: number; total: number; inFrustum: number } {
        const total = this._planar.length;
        if (!this._lod || !this._geometry || !this._map) {
            return { drawn: total, visibleTotal: total, total, inFrustum: total };
        }
        // РўРѕС‡РЅС‹Р№ СЃС‡С‘С‚ вЂ” С‚РѕР»СЊРєРѕ РїРѕ Р·Р°РїСЂРѕСЃСѓ (exactCount) Рё РІ РІРѕСЂРєРµСЂРµ: РєР°РґСЂ РµРіРѕ РЅРµ Р¶РґС‘С‚.
        if (this._exactCount) this._requestExactCount();

        return {
            drawn: this._lod.getDrawnTotal(),
            visibleTotal: this._lod.getVisibleTotal(),
            total,
            inFrustum: this._inFrustumCache,
        };
    }

    /** РџРѕСЃР»РµРґРЅРёР№ СЂРµР·СѓР»СЊС‚Р°С‚ С‚РѕС‡РЅРѕРіРѕ СЃС‡С‘С‚Р° РёР· РІРѕСЂРєРµСЂР° (РѕР±РЅРѕРІР»СЏРµС‚СЃСЏ Р°СЃРёРЅС…СЂРѕРЅРЅРѕ). */
    private _inFrustumCache = 0;
    private _inFrustumAt = -Infinity;
    private _inFrustumBusy = false;
    private _exactCount = false;
    private _countWorker: PointCountWorker | null = null;
    private _countPlanes = new Float32Array(24);

    /** Р’РєР»СЋС‡Р°РµС‚/РІС‹РєР»СЋС‡Р°РµС‚ С‚РѕС‡РЅС‹Р№ СЃС‡С‘С‚ (РґРёР°РіРЅРѕСЃС‚РёРєР°). РџРѕ СѓРјРѕР»С‡Р°РЅРёСЋ РІС‹РєР»СЋС‡РµРЅ. */
    setExactCount(on: boolean): this {
        this._exactCount = !!on;
        if (on && !this._countWorker) this._countWorker = createPointCountWorker();
        if (on && this._countWorker && this._map) this._sendPointsToCountWorker();
        return this;
    }

    /** РћС‚РїСЂР°РІР»СЏРµС‚ РїРѕР·РёС†РёРё С‚РѕС‡РµРє РІРѕСЂРєРµСЂСѓ (РѕРґРёРЅ СЂР°Р·, РїСЂРё СЃРјРµРЅРµ РґР°РЅРЅС‹С…). */
    private _sendPointsToCountWorker(): void {
        const w = this._countWorker;
        const origin = this._map ? this._originWorld(this._map) : null;
        if (!w || !origin) return;
        const n = this._planar.length;
        const xs = new Float32Array(n), ys = new Float32Array(n), zs = new Float32Array(n);
        const [ox, oz] = this._origin;
        for (let i = 0; i < n; i++) {
            const p = this._planar[i];
            xs[i] = origin.x + (p[0] - ox);
            ys[i] = origin.y + this._nodeHeights[i] * this._pointScale(i) + this._altitude * this._verticalScale(this._centerLonLat());
            zs[i] = origin.z + (p[1] - oz);
        }
        w.setPoints(xs, ys, zs);
    }

    /**
     * Р—Р°РїСЂР°С€РёРІР°РµС‚ С‚РѕС‡РЅС‹Р№ СЃС‡С‘С‚ Сѓ РІРѕСЂРєРµСЂР°, РЅРµ С‡Р°С‰Рµ СЂР°Р·Р° РІ СЃРµРєСѓРЅРґСѓ Рё РЅРµ РїР°СЂР°Р»Р»РµР»СЊРЅРѕ.
     * Р“Р»Р°РІРЅС‹Р№ РїРѕС‚РѕРє Р»РёС€СЊ РєРѕРїРёСЂСѓРµС‚ 24 С‡РёСЃР»Р° С„СЂСѓСЃС‚СѓРјР° вЂ” O(1).
     */
    private _requestExactCount(): void {
        const now = performance.now();
        if (this._inFrustumBusy || now - this._inFrustumAt < 1000) return;
        const map = this._map;
        const cam = map.camera;
        this._tmpPV.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
        this._tmpFrustum.setFromProjectionMatrix(this._tmpPV);
        // РџР»РѕСЃРєРѕСЃС‚Рё С„СЂСѓСЃС‚СѓРјР°: (nx, ny, nz, d), РІРЅСѓС‚СЂСЊ вЂ” nВ·p + d >= 0.
        const planes = this._tmpFrustum.planes;
        for (let k = 0; k < 6; k++) {
            const p = planes[k];
            this._countPlanes[k * 4]     = p.normal.x;
            this._countPlanes[k * 4 + 1] = p.normal.y;
            this._countPlanes[k * 4 + 2] = p.normal.z;
            this._countPlanes[k * 4 + 3] = p.constant;
        }
        this._inFrustumBusy = true;
        this._inFrustumAt = now;
        this._countWorker?.count(this._countPlanes).then((c) => {
            this._inFrustumCache = c;
            this._inFrustumBusy = false;
        });
    }

    /** Р РµР¶РёРј РѕС‚СЂРёСЃРѕРІРєРё, СЃ РєРѕС‚РѕСЂС‹Рј СЃРѕР·РґР°РЅ РѕР±СЉРµРєС‚. */
    getMode(): PointCloudMode { return this._mode; }

    /** Р’ simple-СЂРµР¶РёРјРµ СЂР°Р·РјРµСЂ/С„РѕСЂРјСѓ РЅР° С‚РѕС‡РєСѓ РЅРµ СЂРёСЃСѓРµРј: РїСЂРµРґСѓРїСЂРµР¶РґР°РµРј РѕРґРёРЅ СЂР°Р·. */
    private _warnSimpleIgnores(what: string): void {
        if (this._mode !== 'simple') return;
        if (!this._warnedSimple) {
            this._warnedSimple = true;
            console.warn(`PointCloud (mode 'simple'): ${what} РёРіРЅРѕСЂРёСЂСѓСЋС‚СЃСЏ вЂ” РёСЃРїРѕР»СЊР·СѓР№С‚Рµ mode 'shaped'.`);
        }
    }
    private _warnedSimple = false;

    private _assertLength(arr: unknown[] | null | undefined, method: string): void {
        if (arr && arr.length !== this._positions.length) {
            throw new Error(`PointCloud.${method}: length must match points count`);
        }
    }

    /** РћР±РЅРѕРІР»СЏРµС‚ С‚РѕР»СЊРєРѕ Р°С‚СЂРёР±СѓС‚С‹ СЃС‚РёР»СЏ (РїРѕР·РёС†РёРё РЅРµ С‚СЂРѕРіР°РµРј). */
    private _refreshAttributes(): void {
        if (!this._geometry) return;
        this._fillAttributes();
    }

    /**
     * РџРѕР»РЅР°СЏ РїРµСЂРµСЃР±РѕСЂРєР° РїРѕСЃР»Рµ РёР·РјРµРЅРµРЅРёСЏ РЅР°Р±РѕСЂР° С‚РѕС‡РµРє. Р•СЃР»Рё РѕР±СЉРµРєС‚ РЅРµ
     * РїСЂРёРєСЂРµРїР»С‘РЅ Рє РєР°СЂС‚Рµ вЂ” РґР°РЅРЅС‹Рµ СѓР¶Рµ СЃРѕС…СЂР°РЅРµРЅС‹, РіРµРѕРјРµС‚СЂРёСЋ РїРѕСЃС‚СЂРѕРёС‚
     * `_onAttached` РїСЂРё `_attach`. Р•СЃР»Рё РїСЂРёРєСЂРµРїР»С‘РЅ вЂ” `reproject()` РёР·
     * SpatialObject СЃРЅРѕСЃРёС‚ 3D С‡РµСЂРµР· `_teardown` Рё РїРµСЂРµР°С‚С‚Р°С‡РёС‚ РЅР° С‚РѕС‚ Р¶Рµ
     * СЃР»РѕР№, РЅРµ С‚СЂРѕРіР°СЏ `layer._objects` (РІ РѕС‚Р»РёС‡РёРµ РѕС‚ `remove()`, РєРѕС‚РѕСЂС‹Р№
     * РІС‹СЂРµР·Р°РµС‚ РѕР±СЉРµРєС‚ РёР· СЃР»РѕСЏ).
     */
    private _rebuildAll(): void {
        if (this._map) this.reproject();
    }
}

// =====================================================================
// Point вЂ” РѕРґРЅР° С‚РѕС‡РєР° (PointCloud РёР· РѕРґРЅРѕРіРѕ СЌР»РµРјРµРЅС‚Р°)
// =====================================================================

/**
 * Point вЂ” РѕРґРЅР° С‚РѕС‡РєР° РЅР° РєР°СЂС‚Рµ. РўРѕС‚ Р¶Рµ СЂРµРЅРґРµСЂ Рё С‚РѕС‚ Р¶Рµ API, С‡С‚Рѕ Сѓ
 * PointCloud; РєРѕРЅСЃС‚СЂСѓРєС‚РѕСЂ РїСЂРёРЅРёРјР°РµС‚ РѕРґРЅСѓ РїРѕР·РёС†РёСЋ.
 */
export class Point extends PointCloud {
    constructor(options: PointOptions) {
        const { position, ...rest } = options;
        super({ ...rest, positions: [position] });
    }

    /** РСЃС…РѕРґРЅР°СЏ РїРѕР·РёС†РёСЏ РµРґРёРЅСЃС‚РІРµРЅРЅРѕР№ С‚РѕС‡РєРё (РІ CRS РѕР±СЉРµРєС‚Р°). */
    getPoint(): SpatialPosition {
        return this.getPositions()[0];
    }
}

// =====================================================================
// РЈС‚РёР»РёС‚С‹
// =====================================================================

function clamp01(v: number): number {
    return Math.max(0, Math.min(1, v));
}
