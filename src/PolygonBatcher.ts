// PolygonBatcher.ts
import { THREE } from './js_TP/tpb.js';
import { applyGapMaskToMaterial } from './PolygonUtils.js';


const RENDER_ORDER = { BOTTOM: 900, SIDE: 901, TOP: 902, STROKE: 903 };
const DEFAULT_PATTERN_SCALE = 64;

/** РЎРѕРІРјРµСЃС‚РёРјРѕ СЃ ZoomInterpolation РёР· SpatialObject / Polygon. */
export interface ZoomInterpolationLike {
    fillOpacity?: Array<[number, number]>;
}

interface Batchable {
    _getBatchStyleKey(): string | null;
    _getBatchGeometryData(): BatchGeometryData | null;
    _onBatchChange?(batched: boolean, batch: any): void;
    _batch?: any;
    _onClick?: ((e: MouseEvent, p: any) => void) | null;
    _isVisible?: boolean;
}

export interface BatchGeometryData {
    /** Обводка: только контурные вершины и их кольца (без Steiner). */
    strokeWorldCoords?: Array<[number, number]>;
    strokeRingStarts?: number[];
    strokeWorldPositions?: Float64Array | null;
    strokeHeights?: number[];
    worldCoords: Array<[number, number]>;
    /**
     * Р“РѕС‚РѕРІС‹Рµ РјРёСЂРѕРІС‹Рµ 3D-РїРѕР·РёС†РёРё РІРµСЂС€РёРЅ (x, y, z РЅР° РєР°Р¶РґСѓСЋ РІРµСЂС€РёРЅСѓ).
     * Р—Р°РїРѕР»РЅСЏРµС‚СЃСЏ РЅР° РіР»РѕР±СѓСЃРµ вЂ” С‚Р°Рј Сѓ РєР°Р¶РґРѕР№ РІРµСЂС€РёРЅС‹ СЃРІРѕСЏ РІС‹СЃРѕС‚Р° Y,
     * Рё РїР»РѕСЃРєРѕСЃС‚СЊ (x, height, z) РЅРµРІРµСЂРЅР°.
     */
    worldPositions?: Float64Array | null;
    /** Мировые позиции дна экструзии (верх − height) на глобусе; иначе дно плоское. */
    bottomWorldPositions?: Float64Array | null;
    heights: number[];             // Y TOP-РІРµСЂС€РёРЅ (РґР»СЏ РїР»РѕСЃРєРѕРіРѕ СЂРµР¶РёРјР°)
    indices: ArrayLike<number>;    // CCW-РёРЅРґРµРєСЃС‹ top
    ringStarts: number[];          // РіСЂР°РЅРёС†С‹ РєРѕР»РµС† РІ worldCoords
    extruded: boolean;
    height: number;                // top - bottom
    fillColor: string | number;
    fillOpacity: number;
    strokeColor: string | number;
    strokeWidth: number;
    strokeOpacity: number;
    useSimpleStroke: boolean;
    depthTest: boolean;
    depthWrite: boolean;
    castShadow: boolean;
    receiveShadow: boolean;
    roughness: number;
    metalness: number;
    fillPatternSource: string | null;
    fillPatternScale: number;
    fillPatternFit: 'tile' | 'bounds';
    centroidX: number;
    centroidZ: number;
    minZoom: number;
    maxZoom: number;
    altitudeMode: string;
    /** Высота нижней части полигона над плоскостью сетки (altitude + minHeight), м. */
    baseElevation?: number;
    /**
     * РћРїС†РёРѕРЅР°Р»СЊРЅРѕ: per-batch Р°РЅРёРјР°С†РёСЏ РїСЂРѕР·СЂР°С‡РЅРѕСЃС‚Рё РїРѕ Р·СѓРјСѓ.
     * Р—Р°РїРѕР»РЅСЏРµС‚СЃСЏ Polygon._getBatchGeometryData() РєРѕРіРґР° РІ Polygon СЃРЅСЏС‚
     * Р±Р»РѕРєРµСЂ `if (this._zoomInterpolations) return null;`.
     */
    zoomInterpolations?: ZoomInterpolationLike | null;
}

function isBatchable(obj: any): obj is Batchable {
    return !!obj
        && typeof obj._getBatchStyleKey === 'function'
        && typeof obj._getBatchGeometryData === 'function';
}

// =====================================================================
// BatchedGroup
// =====================================================================

class BatchedGroup {
    mesh: any = null;
    fillMaterial: any = null;
    strokeLine: any = null;
    strokeMaterial: any = null;
    readonly polygons: Batchable[];
    readonly polygonSet: Set<Batchable>;
    private _trianglesToPolygon: Batchable[] = [];
    /** Диапазоны вершин TOP/BOTTOM для быстрой recolor без пересчёта геометрии. */
    private _colorRanges: Array<{ poly: Batchable; start: number; count: number }> = [];
    private _unregister: (() => void) | null = null;
    private _map: any = null;
    private _anchorX = 0;
    private _anchorY = 0;
    private _anchorZ = 0;
    /** Вершины заданы мировыми 3D-позициями (глобус) — меш не сдвигаем по Y. */
    private _usesWorldPositions = false;
    /** Р¦РµРЅС‚СЂ СЃС„РµСЂС‹ РІ local worldGroup РєРѕРѕСЂРґРёРЅР°С‚Р°С… (anchor СѓР¶Рµ СѓС‡С‚С‘РЅ). */
    private _boundingSphere: { center: any; radius: number } | null = null;
    /** РџРµСЂРµРёСЃРїРѕР»СЊР·СѓРµРјС‹Р№ РІРµРєС‚РѕСЂ РґР»СЏ getBoundingSphere (РјРёСЂ. РєРѕРѕСЂРґРёРЅР°С‚С‹). */
    private _boundingSphereWorldCenter: any = null;
    // Глобус: кэш временных объектов для мирового bounding box (без аллокаций на hover).
    private _globeBox: any = null;
    private _globeCorner: any = null;
    private _globeSize: any = null;
    /** Кэш мирового bounding sphere батча на глобусе (см. _registerInteraction). */
    private _globeBoxCache: { center: any; radius: number } | null = null;
    private _globeBoxKey: { x: number; y: number; z: number; geo: any } | null = null;
    private _minZoom = -Infinity;
    private _maxZoom = Infinity;
    /** Р Р°Р·РґРµР»СЏРµРјР°СЏ С‚РµРєСЃС‚СѓСЂР° РїР°С‚С‚РµСЂРЅР° вЂ” РІР»Р°РґРµР»РµС† PolygonBatcher. */
    private _patternTexture: any = null;
    /** РРЅС‚РµСЂРїРѕР»СЏС†РёСЏ РїСЂРѕР·СЂР°С‡РЅРѕСЃС‚Рё РїРѕ Р·СѓРјСѓ (РµСЃР»Рё Р±С‹Р»Р° РІ РґР°РЅРЅС‹С…). */
    private _zoomFillOpacity: Array<[number, number]> | null = null;
    private _baseFillOpacity = 1;
    private _baseStrokeOpacity = 1;
    private _disposed = false;

    constructor(polygons: Batchable[]) {
        this.polygons = polygons;
        this.polygonSet = new Set(polygons);
        this._boundingSphereWorldCenter = new THREE.Vector3();
    }

    build(map: any, getPatternTexture: (url: string) => any): void {
        this._map = map;

        const datas: Array<{ poly: Batchable; data: BatchGeometryData }> = [];
        for (const p of this.polygons) {
            const d = p._getBatchGeometryData();
            if (d && d.indices && d.indices.length >= 3) datas.push({ poly: p, data: d });
        }
        if (datas.length === 0) return;

        // Есть ли в батче 3D-позиции (глобус)? Тогда vertex Y — мировые
        // координаты, и меш нельзя опускать в y = 0.
        this._usesWorldPositions = datas.some(({ data }) => !!data.worldPositions);

        // Якорь (центр батча) — как у VectorTile: один центр на батч, вершины
        // хранятся ОТНОСИТЕЛЬНО него. Тогда значения в Float32Array остаются
        // малыми, и точность сохраняется. Глобус: центр — среднее ECEF-вершин
        // батча (точка на сфере внутри батча). Плоская карта: как раньше.
        if (this._usesWorldPositions) {
            let ax = 0, ay = 0, az = 0, an = 0;
            for (const { data } of datas) {
                const wp = data.worldPositions;
                if (!wp) continue;
                for (let i = 0; i < wp.length; i += 3) {
                    ax += wp[i]; ay += wp[i + 1]; az += wp[i + 2]; an++;
                }
            }
            this._anchorX = an ? ax / an : 0;
            this._anchorY = an ? ay / an : 0;
            this._anchorZ = an ? az / an : 0;
        } else {
            let sx = 0, sz = 0;
            for (const { data } of datas) {
                sx += data.centroidX;
                sz += data.centroidZ;
            }
            this._anchorX = sx / datas.length;
            this._anchorZ = sz / datas.length;
            this._anchorY = 0;
        }

        const d0 = datas[0].data;
        this._minZoom = d0.minZoom;
        this._maxZoom = d0.maxZoom;
        this._baseFillOpacity = d0.fillOpacity;
        this._baseStrokeOpacity = d0.strokeOpacity;

        if (d0.fillPatternSource) {
            this._patternTexture = getPatternTexture(d0.fillPatternSource);
        }

        // Zoom-РёРЅС‚РµСЂРїРѕР»СЏС†РёСЏ РїСЂРѕР·СЂР°С‡РЅРѕСЃС‚Рё (РіРѕС‚РѕРІРѕ Рє С€Р°РіСѓ B).
        const zi = d0.zoomInterpolations?.fillOpacity;
        if (zi && zi.length >= 2) {
            this._zoomFillOpacity = zi as Array<[number, number]>;
        }

        const patternScale = d0.fillPatternScale > 0 ? d0.fillPatternScale : DEFAULT_PATTERN_SCALE;
        const patternFit = d0.fillPatternFit;
        const batchOriginX = Math.floor(this._anchorX / patternScale) * patternScale;
        const batchOriginZ = Math.floor(this._anchorZ / patternScale) * patternScale;

        const positions: number[] = [];
        const uvs: number[] = [];
        const indices: number[] = [];
        const triPoly: Batchable[] = [];
        const colorRanges: Array<{ poly: Batchable; start: number; count: number }> = [];

        for (const { poly, data } of datas) {
            const baseVertex = positions.length / 3;
            const wc = data.worldCoords;
            const colorStart = baseVertex;
            const heights = data.heights;
            const n = wc.length;
            const height = data.height;
            const isExtruded = data.extruded && height > 0;

            let bboxMinX = 0, bboxSizeX = 1, bboxMinZ = 0, bboxSizeZ = 1;
            if (patternFit === 'bounds') {
                let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
                for (let i = 0; i < n; i++) {
                    const [x, z] = wc[i];
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (z < minZ) minZ = z;
                    if (z > maxZ) maxZ = z;
                }
                bboxMinX = minX; bboxMinZ = minZ;
                bboxSizeX = (maxX - minX) > 1e-6 ? (maxX - minX) : 1;
                bboxSizeZ = (maxZ - minZ) > 1e-6 ? (maxZ - minZ) : 1;
            }

            const pushUV = (wx: number, wz: number) => {
                if (patternFit === 'bounds') {
                    uvs.push((wx - bboxMinX) / bboxSizeX, (wz - bboxMinZ) / bboxSizeZ);
                } else {
                    uvs.push((wx - batchOriginX) / patternScale, (wz - batchOriginZ) / patternScale);
                }
            };

            // в”Ђв”Ђ TOP в”Ђв”Ђ
            // worldPositions вЂ” РіРѕС‚РѕРІС‹Рµ 3D-РїРѕР·РёС†РёРё (РіР»РѕР±СѓСЃ: С‚РѕС‡РєРё СЌР»Р»РёРїСЃРѕРёРґР°).
            // Р‘РµР· РЅРёС… СЃС‚СЂРѕРёРј РїР»РѕСЃРєРѕСЃС‚СЊ (x, height, z), РєР°Рє СЂР°РЅСЊС€Рµ.
            const wp = data.worldPositions;
            for (let i = 0; i < n; i++) {
                const [wx, wz] = wc[i];
                if (wp) {
                    // Глобус: вершины относительно якоря батча (все три оси) —
                    // mesh.position = якорь возвращает абсолютную позицию.
                    positions.push(wp[i * 3] - this._anchorX,
                                   wp[i * 3 + 1] - this._anchorY,
                                   wp[i * 3 + 2] - this._anchorZ);
                } else {
                    positions.push(wx - this._anchorX, heights[i] ?? 0, wz - this._anchorZ);
                }
                pushUV(wx, wz);
            }
            const idx = data.indices;
            for (let t = 0; t < idx.length; t += 3) {
                indices.push(idx[t] + baseVertex, idx[t + 1] + baseVertex, idx[t + 2] + baseVertex);
                triPoly.push(poly);
            }

            if (!isExtruded) {
                colorRanges.push({ poly, start: colorStart, count: positions.length / 3 - colorStart });
                continue;
            }

            // в”Ђв”Ђ BOTTOM в”Ђв”Ђ
            const bottomBase = positions.length / 3;
            const bwp = data.bottomWorldPositions;
            for (let i = 0; i < n; i++) {
                const [wx, wz] = wc[i];
                if (bwp) {
                    positions.push(bwp[i * 3] - this._anchorX, bwp[i * 3 + 1] - this._anchorY, bwp[i * 3 + 2] - this._anchorZ);
                } else {
                    positions.push(wx - this._anchorX, (heights[i] ?? 0) - height, wz - this._anchorZ);
                }
                pushUV(wx, wz);
            }
            // Дно — противоположно верху относительно центра Земли. На глобусе
            // знак берём по ECEF-нормали верхнего треугольника, а не по порядку.
            for (let t = 0; t < idx.length; t += 3) {
                // Порядок дна по умолчанию — как было (развёрнут относительно верха).
                // На глобусе сверяем с ECEF: если верх уже смотрит наружу — оставляем.
                let bottomFlip = true;
                if (wp) {
                    const ia = idx[t] * 3, ib = idx[t + 1] * 3, ic = idx[t + 2] * 3;
                    const ux = wp[ib] - wp[ia], uy = wp[ib + 1] - wp[ia + 1], uz = wp[ib + 2] - wp[ia + 2];
                    const vx = wp[ic] - wp[ia], vy = wp[ic + 1] - wp[ia + 1], vz = wp[ic + 2] - wp[ia + 2];
                    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
                    const cx = wp[ia] + wp[ib] + wp[ic];
                    const cy = wp[ia + 1] + wp[ib + 1] + wp[ic + 1];
                    const cz = wp[ia + 2] + wp[ib + 2] + wp[ic + 2];
                    // Верх наружу (нормаль совпадает с радиусом) → дно разворачиваем.
                    bottomFlip = (nx * cx + ny * cy + nz * cz) >= 0;
                }
                if (bottomFlip) {
                    indices.push(
                        idx[t] + bottomBase,
                        idx[t + 2] + bottomBase,
                        idx[t + 1] + bottomBase,
                    );
                } else {
                    indices.push(
                        idx[t] + bottomBase,
                        idx[t + 1] + bottomBase,
                        idx[t + 2] + bottomBase,
                    );
                }
                triPoly.push(poly);
            }

            // в”Ђв”Ђ SIDES (per-ring) в”Ђв”Ђ
            const ringStarts = (data.ringStarts && data.ringStarts.length > 0) ? data.ringStarts : [0];
for (let r = 0; r < ringStarts.length; r++) {
    const start = ringStarts[r];
    const end = (r + 1 < ringStarts.length) ? ringStarts[r + 1] : n;
    const count = end - start;
    if (count < 2) continue;

    let sa = 0;
    for (let i = 0; i < count; i++) {
        const j = (i + 1) % count;
        const a = wc[start + i];
        const b = wc[start + j];
        sa += a[0] * b[1] - b[0] * a[1];
    }
    // Плоский знак (x,z) на глобусе не совпадает с ориентацией относительно
    // эллипсоида: на сфере направление стенки определяем по ECEF-нормали ниже.
    let flipSides = (sa > 0) !== (r > 0);

    let cum = 0;
    for (let i = 0; i < count; i++) {
                    const j = (i + 1) % count;
                    const idxI = start + i;
                    const idxJ = start + j;
                    const [wxi, wzi] = wc[idxI];
                    const [wxj, wzj] = wc[idxJ];
                    const topI = heights[idxI] ?? 0;
                    const topJ = heights[idxJ] ?? 0;

                    const quadBase = positions.length / 3;
                    if (wp && bwp) {
                        // Глобус: верх и низ стенки — точки эллипсоида (как TOP и BOTTOM).
                        const ai = idxI * 3, aj = idxJ * 3;
                        positions.push(wp[ai] - this._anchorX, wp[ai + 1] - this._anchorY, wp[ai + 2] - this._anchorZ);
                        positions.push(bwp[ai] - this._anchorX, bwp[ai + 1] - this._anchorY, bwp[ai + 2] - this._anchorZ);
                        positions.push(wp[aj] - this._anchorX, wp[aj + 1] - this._anchorY, wp[aj + 2] - this._anchorZ);
                        positions.push(bwp[aj] - this._anchorX, bwp[aj + 1] - this._anchorY, bwp[aj + 2] - this._anchorZ);
                    } else {
                        positions.push(wxi - this._anchorX, topI, wzi - this._anchorZ);
                        positions.push(wxi - this._anchorX, topI - height, wzi - this._anchorZ);
                        positions.push(wxj - this._anchorX, topJ, wzj - this._anchorZ);
                        positions.push(wxj - this._anchorX, topJ - height, wzj - this._anchorZ);
                    }

                    const ddx = wxj - wxi;
                    const ddz = wzj - wzi;
                    const edgeLen = Math.sqrt(ddx * ddx + ddz * ddz);
                    const u0 = cum / patternScale;
                    const u1 = (cum + edgeLen) / patternScale;
                    const vH = height / patternScale;
                    uvs.push(u0, vH, u0, 0, u1, vH, u1, 0);
                    cum += edgeLen;

                    // Глобус: ориентация стенки по ECEF — нормаль квада должна
                    // смотреть наружу от центра Земли (как у VectorTile-стен).
                    let quadFlip = flipSides;
                    if (wp && bwp) {
                        const ai = idxI * 3, aj = idxJ * 3;
                        // Вектор ребра (верх i → верх j) и вектор вниз (верх i → низ i).
                        const e1x = wp[aj] - wp[ai], e1y = wp[aj + 1] - wp[ai + 1], e1z = wp[aj + 2] - wp[ai + 2];
                        const e2x = bwp[ai] - wp[ai], e2y = bwp[ai + 1] - wp[ai + 1], e2z = bwp[ai + 2] - wp[ai + 2];
                        // Нормаль стенки = e1 × e2 (порядок вершин quad: top_i, bot_i, top_j).
                        const nx = e1y * e2z - e1z * e2y;
                        const ny = e1z * e2x - e1x * e2z;
                        const nz = e1x * e2y - e1y * e2x;
                        // Наружу = от центра Земли к точке стены (ECEF-радиус).
                        const cx = wp[ai] + wp[aj], cy = wp[ai + 1] + wp[aj + 1], cz = wp[ai + 2] + wp[aj + 2];
                        // wp — абсолютные ECEF-позиции (вычитание anchor только при push),
                        // поэтому радиус-вектор от центра Земли — это сама точка.
                        const facing = nx * (cx * 0.5) + ny * (cy * 0.5) + nz * (cz * 0.5);
                        quadFlip = facing < 0;
                    }
                    if (!quadFlip) {
            indices.push(quadBase, quadBase + 1, quadBase + 2);
            indices.push(quadBase + 1, quadBase + 3, quadBase + 2);
        } else {
            indices.push(quadBase, quadBase + 2, quadBase + 1);
            indices.push(quadBase + 1, quadBase + 2, quadBase + 3);
        }
        triPoly.push(poly, poly);
    }
}
            colorRanges.push({ poly, start: colorStart, count: positions.length / 3 - colorStart });
        }

        this._trianglesToPolygon = triPoly;

        // Кэшируем полный диапазон вершин полигона (TOP + BOTTOM + sides),
        // чтобы recolor() не запрашивал его геометрию заново.
        this._colorRanges = colorRanges;

        // Вершинные цвета: заливка каждого полигона в батче задаётся своими
        // цветами, поэтому перекраска не требует пересборки геометрии.
        // Цвета сторон extruded-полигонов оставляем белыми/neutral как раньше.
        const colors = new Float32Array(positions.length).fill(1);
        const cc = new THREE.Color();
        for (const range of colorRanges) {
            cc.set((range.poly as any)._fillColor ?? 0xffffff);
            for (let i = 0; i < range.count; i++) {
                const k = (range.start + i) * 3;
                colors[k] = cc.r;
                colors[k + 1] = cc.g;
                colors[k + 2] = cc.b;
            }
        }

        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
        geom.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
        geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        geom.setIndex(indices);
        // РќРѕСЂРјР°Р»Рё РЅСѓР¶РЅС‹ MeshStandardMaterial (extruded). Р”Р»СЏ MeshBasic
        // РѕРЅРё РЅРµ РёСЃРїРѕР»СЊР·СѓСЋС‚СЃСЏ вЂ” РїСЂРѕРїСѓСЃРєР°РµРј, СЌРєРѕРЅРѕРјРёРј С†РёРєР» РЅР° rebuild.
        if (d0.extruded) geom.computeVertexNormals();
        geom.computeBoundingBox();
        geom.computeBoundingSphere();

        // Р•СЃР»Рё Р±СѓРґРµС‚ zoom-Р°РЅРёРјР°С†РёСЏ РїСЂРѕР·СЂР°С‡РЅРѕСЃС‚Рё вЂ” РјР°С‚РµСЂРёР°Р» РґРѕР»Р¶РµРЅ Р±С‹С‚СЊ
        // transparent СЃ СЃР°РјРѕРіРѕ РЅР°С‡Р°Р»Р°, РёРЅР°С‡Рµ Р°РЅРёРјР°С†РёСЏ Рє 0 СЂР°Р±РѕС‚Р°С‚СЊ РЅРµ Р±СѓРґРµС‚.
        const animatedOpacity = !!this._zoomFillOpacity;
        const isTransparent = animatedOpacity || d0.fillOpacity < 1;

        let mat: any;
        if (d0.extruded) {
            mat = new THREE.MeshStandardMaterial({
                color: 0xffffff,
                vertexColors: true,
                opacity: d0.fillOpacity,
                transparent: isTransparent,
                side: THREE.DoubleSide,
                roughness: d0.roughness,
                metalness: d0.metalness,
                depthTest: d0.depthTest,
                depthWrite: d0.depthWrite,
                polygonOffsetFactor: -1,
                 polygonOffset: false, 
                polygonOffsetUnits: -1,
                map: this._patternTexture ?? null,
            });
        } else {
            mat = new THREE.MeshBasicMaterial({
                color: 0xffffff,
                vertexColors: true,
                opacity: d0.fillOpacity,
                transparent: isTransparent,
                side: THREE.DoubleSide,
                depthTest: d0.depthTest,
                depthWrite: d0.depthWrite,
                polygonOffset: true,
                polygonOffsetFactor: -1,
                polygonOffsetUnits: -1,
                map: this._patternTexture ?? null,
            });
        }
        // Маска сетки — ПЛОСКИЙ stencil-полигон на высоте сетки. Полигон в воздухе
// (altitude/minHeight > 0) при наклоне камеры проецируется не туда, где маска
// оставила метку, и обрезается линиями сетки. Батч — один меш на много
// полигонов, поэтому маску снимаем только если ВСЕ они приподняты.
        let minElev = Infinity;
        let maxElev = -Infinity;
        for (const { data } of datas) {
            const low = (data.baseElevation ?? 0);
            if (low < minElev) minElev = low;
            if (low > maxElev) maxElev = low;
        }
        const gapElev = (minElev !== Infinity && minElev > 1) ? minElev : 0;
        applyGapMaskToMaterial(mat, this._map, gapElev);
        this.fillMaterial = mat;

        const mesh = new THREE.Mesh(geom, mat);
        mesh.renderOrder = RENDER_ORDER.TOP;
        mesh.frustumCulled = true;
        if (d0.extruded) {
            mesh.castShadow = d0.castShadow;
            mesh.receiveShadow = d0.receiveShadow;
        }
        // ВАЖНО: на глобусе Y вершин — абсолютная высота над эллипсоидом
        // (его нельзя «сдвигать» в плоскость), поэтому меш ставим в y = 0.
        // На плоскости высоты относительные — сдвигаем на anchorY, как раньше.
        mesh.position.set(this._anchorX, this._anchorY, this._anchorZ);
        mesh.userData.batchedGroup = this;
        this.mesh = mesh;

        // в”Ђв”Ђ РЁС‚СЂРёС…: LineSegments РїРѕ СЂС‘Р±СЂР°Рј top в”Ђв”Ђ
        if (d0.strokeWidth > 0 && d0.strokeOpacity > 0 && d0.strokeColor != null) {
            const strokePos: number[] = [];
            for (const { data } of datas) {
                // Обводка — по контурным вершинам (см. Polygon._getBatchGeometryData).
                const wc = data.strokeWorldCoords ?? data.worldCoords;
                const h = data.strokeHeights ?? data.heights;
                const wpS = data.strokeWorldPositions ?? data.worldPositions;
                const n = wc.length;
                const rs = (data.strokeRingStarts && data.strokeRingStarts.length > 0)
                    ? data.strokeRingStarts
                    : ((data.ringStarts && data.ringStarts.length > 0) ? data.ringStarts : [0]);
                for (let r = 0; r < rs.length; r++) {
                    const start = rs[r];
                    const end = (r + 1 < rs.length) ? rs[r + 1] : n;
                    const count = end - start;
                    if (count < 2) continue;
                    for (let i = 0; i < count; i++) {
                        const j = (i + 1) % count;
                        const a = start + i, b = start + j;
                        if (wpS) {
                            // Глобус: обводка по тем же 3D-точкам, что и заливка.
                            strokePos.push(
                                wpS[a * 3] - this._anchorX, wpS[a * 3 + 1] - this._anchorY, wpS[a * 3 + 2] - this._anchorZ,
                                wpS[b * 3] - this._anchorX, wpS[b * 3 + 1] - this._anchorY, wpS[b * 3 + 2] - this._anchorZ,
                            );
                        } else {
                            strokePos.push(
                                wc[a][0] - this._anchorX, h[a] ?? 0, wc[a][1] - this._anchorZ,
                                wc[b][0] - this._anchorX, h[b] ?? 0, wc[b][1] - this._anchorZ,
                            );
                        }
                    }
                }
            }
            const sGeom = new THREE.BufferGeometry();
            sGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(strokePos), 3));
            sGeom.computeBoundingSphere();
            const sMat = new THREE.LineBasicMaterial({
                color: d0.strokeColor as any,
                opacity: d0.strokeOpacity,
                transparent: animatedOpacity || d0.strokeOpacity < 1,
                depthTest: d0.depthTest,
                depthWrite: d0.depthWrite,
            });
            applyGapMaskToMaterial(sMat,  this._map);
            const line = new THREE.LineSegments(sGeom, sMat);
            line.renderOrder = RENDER_ORDER.STROKE;
            line.position.set(this._anchorX, this._anchorY, this._anchorZ);
            this.strokeLine = line;
            this.strokeMaterial = sMat;
        }

        this._globeBoxCache = null;
        this._globeBoxKey = null;

        const bs = geom.boundingSphere;
        if (bs) {
            this._boundingSphere = {
                center: new THREE.Vector3(
                    this._anchorX + bs.center.x,
                    this._anchorY + bs.center.y,
                    this._anchorZ + bs.center.z,
                ),
                radius: bs.radius,
            };
        }

        this._registerInteraction(map);
    }

    private _registerInteraction(map: any): void {
        if (!map.interaction || !this.mesh) return;
        if (this._unregister) { this._unregister(); this._unregister = null; }
        this._unregister = map.interaction.register(this, {
            getMeshes: () => {
                // Погашенный/скрытый батч не участвует в hit-тесте: Raycaster
                // не проверяет visible сам, и невидимые коробки перехватывали
                // бы клик вместо помещений под ними.
                if (!this.mesh || !this.mesh.visible) return [];
                const op = this.fillMaterial?.opacity;
                if (typeof op === 'number' && op < 0.01) return [];
                return [this.mesh];
            },
            // Р’РѕР·РІСЂР°С‰Р°РµРј С†РµРЅС‚СЂ РІ РњРР РћР’Р«РҐ РєРѕРѕСЂРґРёРЅР°С‚Р°С… вЂ” РІ РѕС‚Р»РёС‡РёРµ РѕС‚
            // РїСЂРµР¶РЅРµР№ РІРµСЂСЃРёРё, РєРѕС‚РѕСЂР°СЏ РѕС‚РґР°РІР°Р»Р° Р»РѕРєР°Р»СЊРЅС‹Рµ (Р±РµР·
            // worldGroup.position). РР·-Р·Р° СЌС‚РѕРіРѕ РєР°Р»Р»РёРЅРі Р»РѕРјР°Р»СЃСЏ
            // РїСЂРё РїР°РЅРѕСЂР°РјРёСЂРѕРІР°РЅРёРё (worldGroup СЃРґРІРёРіР°РµС‚СЃСЏ).
            getBoundingSphere: () => {
                const wgPos = map.worldGroup.position;
                // Глобус: геометрия на эллипсоиде — сфера по мировому боксу мешей
                // (плоский anchor + bs.center не описывает 3D-положение).
                if (map.globe === true && this.mesh) {
                    const mesh = this.mesh;
                    // Кэш мирового бокса: геометрия батча меняется только при
                    // пересборке (build), а сдвиг worldGroup учитываем через
                    // сброс ключа по позиции карты.
                    const key = this._globeBoxKey;
                    const gp = wgPos;
                    if (!this._globeBoxCache || !key
                        || key.x !== gp.x || key.y !== gp.y || key.z !== gp.z
                        || key.geo !== mesh.geometry) {
                        mesh.geometry.computeBoundingBox();
                        const gb = mesh.geometry.boundingBox;
                        if (gb) {
                            mesh.updateMatrixWorld(true);
                            const box = this._globeBox || (this._globeBox = new THREE.Box3());
                            const c = this._globeCorner || (this._globeCorner = new THREE.Vector3());
                            box.makeEmpty();
                            for (const x of [gb.min.x, gb.max.x]) for (const y of [gb.min.y, gb.max.y]) for (const z of [gb.min.z, gb.max.z]) {
                                c.set(x, y, z).applyMatrix4(mesh.matrixWorld);
                                box.expandByPoint(c);
                            }
                            if (!box.isEmpty()) {
                                const center = this._boundingSphereWorldCenter;
                                box.getCenter(center);
                                const size = this._globeSize || (this._globeSize = new THREE.Vector3());
                                this._globeBoxCache = { center: center.clone(), radius: box.getSize(size).length() * 0.5 };
                            } else {
                                this._globeBoxCache = null;
                            }
                        } else {
                            this._globeBoxCache = null;
                        }
                        this._globeBoxKey = { x: gp.x, y: gp.y, z: gp.z, geo: mesh.geometry };
                    }
                    if (this._globeBoxCache) {
                        const cached = this._globeBoxCache;
                        this._boundingSphereWorldCenter.copy(cached.center);
                        return { center: this._boundingSphereWorldCenter, radius: cached.radius };
                    }
                }
                if (!this._boundingSphere) return null;
                this._boundingSphereWorldCenter.set(
                    this._boundingSphere.center.x + wgPos.x,
                    this._boundingSphere.center.y + wgPos.y,
                    this._boundingSphere.center.z + wgPos.z,
                );
                return {
                    center: this._boundingSphereWorldCenter,
                    radius: this._boundingSphere.radius,
                };
            },
            isVisible: () => {
                if (!(this.mesh?.visible ?? false)) return false;
                // Погашенный zoom-интерполяцией батч (fillOpacity → 0) остаётся на
                // сцене, но кликаться не должен: иначе клик проходит сквозь уже
                // невидимые коробки зданий вместо помещений под ними.
                const op = this.fillMaterial?.opacity;
                if (typeof op === 'number' && op < 0.01) return false;
                return true;
            },
            onClick: (event: MouseEvent) => {
                const poly = this._pickPolygon(event, map);
                if (poly && poly._onClick) poly._onClick(event, poly);
            },
        });
    }

    /**
     * Меши батча для PopupManager (позволяет взять точку клика с поверхности
     * полигона, а не с эллипсоида под курсором).
     */
    _getRaycastMeshes(): any[] {
        return this.mesh ? [this.mesh] : [];
    }

    private _pickPolygon(event: MouseEvent, map: any): Batchable | null {
        if (!this.mesh) return null;
        const canvas = map.renderer.domElement;
        const rect = canvas.getBoundingClientRect();
        const ndcX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        const ndcY = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        const rc = map._tempRaycaster;
        const mouse = map._tempMouse;
        rc.setFromCamera(mouse.set(ndcX, ndcY), map.camera);
        const hits = rc.intersectObject(this.mesh, false);
        if (hits.length === 0) return null;
        const faceIdx = hits[0].faceIndex;
        if (faceIdx == null) return null;
        return this._trianglesToPolygon[faceIdx] ?? null;
    }

    /**
     * Перекраска без пересборки геометрии: обновляет только вершинные цвета.
     * Полигоны, у которых сменился цвет заливки, передаются через
     * `poly.fillColor` (поле читается из `_getBatchGeometryData()`).
     *
     * @returns `true`, если цвета удалось обновить; `false` — если геометрия
     *          ещё не построена (тогда нужна пересборка).
     */
    recolor(): boolean {
        const geom = this.mesh?.geometry;
        const attr = geom?.getAttribute?.('color');
        if (!attr) return false;

        const cc = new THREE.Color();
        let changed = false;
        for (const range of this._colorRanges) {
            // Fill color stored on the Polygon; do not rebuild batch geometry.
            // Используем только цвет объекта: вызов _getBatchGeometryData здесь
            // запрещён, потому что на глобусе он повторно проецирует все вершины.
            cc.set((range.poly as any)._fillColor ?? 0xffffff);
            for (let i = 0; i < range.count; i++) {
                const k = (range.start + i) * 3;
                if (attr.array[k] !== cc.r || attr.array[k + 1] !== cc.g
                    || attr.array[k + 2] !== cc.b) {
                    attr.array[k] = cc.r;
                    attr.array[k + 1] = cc.g;
                    attr.array[k + 2] = cc.b;
                    changed = true;
                }
            }
        }
        if (changed) attr.needsUpdate = true;
        return true;
    }

    /** Батч устарел (геометрия в прошлой проекции): не рисуем, до замены. */
    private _stale = false;
    isStale(): boolean { return this._stale; }
    setStale(stale: boolean): void {
        this._stale = stale;
        if (stale) {
            if (this.mesh) this.mesh.visible = false;
            if (this.strokeLine) this.strokeLine.visible = false;
        }
    }

    update(map: any, layerVisible: boolean): void {
        if (!this.mesh) return;
        const z = map.continuousZoom;
        const visible = !this._stale && layerVisible && z >= this._minZoom && z <= this._maxZoom;
        this.mesh.visible = visible;
        if (this.strokeLine) this.strokeLine.visible = visible;
        if (!visible) return;

        // Zoom-Р°РЅРёРјР°С†РёСЏ РїСЂРѕР·СЂР°С‡РЅРѕСЃС‚Рё. Р Р°Р±РѕС‚Р°РµС‚ С‚РѕР»СЊРєРѕ РµСЃР»Рё
        // BatchGeometryData.zoomInterpolations Р±С‹Р» РїРµСЂРµРґР°РЅ Polygon'РѕРј.
        if (this._zoomFillOpacity) {
            const [z0, o0] = this._zoomFillOpacity[0];
            const [z1, o1] = this._zoomFillOpacity[1];
            const t = (z <= z0) ? 0 : (z >= z1) ? 1 : (z - z0) / (z1 - z0 || 1);
            const opMul = o0 + (o1 - o0) * t;
            const fillOp = this._baseFillOpacity * opMul;
            const strokeOp = this._baseStrokeOpacity * opMul;
            if (this.fillMaterial && this.fillMaterial.opacity !== fillOp) {
                this.fillMaterial.opacity = fillOp;
            }
            if (this.strokeMaterial && this.strokeMaterial.opacity !== strokeOp) {
                this.strokeMaterial.opacity = strokeOp;
            }
        }
    }

    dispose(): void {
        if (this._disposed) return;
        this._disposed = true;
        if (this._unregister) { try { this._unregister(); } catch { /* swallow */ } this._unregister = null; }
        if (this.mesh) {
            this.mesh.geometry?.dispose();
            this.mesh.material?.dispose();
            if (this.mesh.parent) this.mesh.parent.remove(this.mesh);
        }
        if (this.strokeLine) {
            this.strokeLine.geometry?.dispose();
            this.strokeLine.material?.dispose();
            if (this.strokeLine.parent) this.strokeLine.parent.remove(this.strokeLine);
        }
        // РџР°С‚С‚РµСЂРЅ РќР• РЅР°С€ вЂ” РёРј РІР»Р°РґРµРµС‚ PolygonBatcher (РєСЌС€ РїРѕ URL).
        this._patternTexture = null;
        this.mesh = null;
        this.strokeLine = null;
        this.fillMaterial = null;
        this.strokeMaterial = null;
        this._trianglesToPolygon = [];
        this._boundingSphere = null;
        this._boundingSphereWorldCenter = null;
    }
}

// =====================================================================
// PolygonBatcher
// =====================================================================

export class PolygonBatcher {
    private _layer: any;
    private _map: any = null;
    private _group: any;
    private _batches = new Map<string, BatchedGroup>();
    private _polygonToBatch = new Map<Batchable, BatchedGroup>();
    private _patternTextures = new Map<string, any>();
    private _pendingRebuild = false;
    private _dirtyTime = 0;
    private _lastCheckTime = 0;
    private _checkInterval = 2000;
    /** Последние известные размеры для дешёвой проверки _shouldRebuild. */
    private _lastObjectCount = -1;
    private _lastBatchedCount = -1;
    /** Проекция, для которой собраны текущие батчи. Смена проекции делает их устаревшими. */
    private _builtForCrs: string | null = null;
    /** @internal только для диагностики */
    _builtForCrsPrev: string | null = null;
    private _debounceMs = 100;
    /** Пересборка откладывается, пока камера движется: нужно «тихо» idleMs. */
    private _idleMs = 250;
    /** Предел отсрочки: даже при непрерывном движении пересобрать через maxDeferMs. */
    private _maxDeferMs = 1500;
    private _lastMoveTime = 0;
    private _lastScreenDirtyTime = 0;
    private _lastZoom: number | undefined = undefined;
    private _lastWG: { x: number; y: number; z: number } | null = null;
    private _lastCam: { x: number; y: number; z: number } | null = null;
    private _disposed = false;

    /**
     * Удержание показа полигонов: пока новые батчи не готовы, ни батчи, ни
     * индивидуальные группы полигонов не рисуются. Иначе индивидуальная
     * геометрия (новая проекция) накладывается на старые батчи.
     */
    private _holding = false;
    /** Вызывается синхронно из Layer.reproject() — до переаттача полигонов. */
    _beginReprojectHold(): void {
        if ((globalThis as any).__KRB_DIAG__ !== false) {
            console.log('[DIAG] hold BEGIN, batches=', this._batches.size,
                'inGroup=', this._group?.children?.length,
                'crs=', this._map?.getCrs?.());
        }
        for (const batch of this._batches.values()) batch.setStale(true);
        this._setHold(true);
    }
    private _setHold(hold: boolean): void {
        this._holding = hold;
        const polys = (this._layer?._objects ?? []) as any[];
        for (const p of polys) {
            if (p?._group) p._group.visible = hold ? false : p._group.visible;
            if (hold && p) p._holdShow = false;
        }
    }

    constructor(layer: any) {
        this._layer = layer;
        this._group = new THREE.Group();
    }

    /**
     * Перекрашивает все батчи без пересборки геометрии.
     *
     * Полигоны в батче рисуются одним мешем с вершинными цветами, поэтому
     * смена цвета заливки (например, при переходе к другому показателю
     * картограммы) обновляет только атрибут `color` и не трогает
     * триангуляцию — в отличие от {@link markDirty}, который пересобирает
     * батчи целиком.
     */
    recolorAll(): void {
        if (this._disposed) return;
        for (const batch of this._batches.values()) batch.recolor();
    }

    addTo(map: any): void {
        this._map = map;
        if (this._group.parent !== map.worldGroup) {
            this._group.parent?.remove(this._group);
            map.worldGroup.add(this._group);
        }
        this.markDirty();
    }

    removeFromMap(): void {
        for (const batch of this._batches.values()) {
            batch.dispose();
            for (const p of batch.polygons) {
                (p as any)._batch = null;
                p._onBatchChange?.(false, null);
            }
        }
        this._batches.clear();
        this._polygonToBatch.clear();
        this._pendingBuild = [];
        this._pendingOld = null;
        if (this._group.parent) this._group.parent.remove(this._group);
        this._map = null;
    }

    markDirty(): void {
        this._pendingRebuild = true;
        this._dirtyTime = performance.now();
    }

    /** РћР±С‰Р°СЏ С‚РµРєСЃС‚СѓСЂР° РїР°С‚С‚РµСЂРЅР° РїРѕ URL (РґР»СЏ РІСЃРµС… Р±Р°С‚С‡РµР№ СЃР»РѕСЏ). */
    private _getPatternTexture(url: string): any {
        let tex = this._patternTextures.get(url);
        if (tex) return tex;

        const loader = new THREE.TextureLoader();
        loader.setCrossOrigin('anonymous');
        tex = loader.load(url, undefined, undefined, (err: any) => {
            console.warn('PolygonBatcher: pattern load failed', err);
        });
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.generateMipmaps = false;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;

        const caps = this._map?.renderer?.capabilities;
        if (caps && typeof caps.getMaxAnisotropy === 'function') {
            try { tex.anisotropy = Math.min(16, caps.getMaxAnisotropy()); } catch { /* swallow */ }
        }
        const Ctor = THREE as any;
        if (Ctor.SRGBColorSpace && !tex.colorSpace) tex.colorSpace = Ctor.SRGBColorSpace;
        tex.needsUpdate = true;

        this._patternTextures.set(url, tex);
        return tex;
    }

    update(map: any, _deltaTime?: number): void {
        if (this._disposed || !this._map) return;
        const now = performance.now();

        // Отслеживаем движение камеры: пока она движется (вращение/зум),
        // пересборку батчей не запускаем — она синхронная и даёт заикание.
        const zoom = map.continuousZoom;
        const wg = map.worldGroup?.position;
        const camPos = map.camera?.position;
        const moving = this._lastZoom !== undefined && (
            zoom !== this._lastZoom
            || (wg && this._lastWG && (wg.x !== this._lastWG.x || wg.y !== this._lastWG.y || wg.z !== this._lastWG.z))
            || (camPos && this._lastCam && (camPos.x !== this._lastCam.x || camPos.y !== this._lastCam.y || camPos.z !== this._lastCam.z))
        );
        this._lastZoom = zoom;
        if (wg) this._lastWG = { x: wg.x, y: wg.y, z: wg.z };
        if (camPos) this._lastCam = { x: camPos.x, y: camPos.y, z: camPos.z };
        if (moving) {
            this._lastMoveTime = now;
            // Камера сдвинулась: экранные позиции батченных полигонов устарели.
            // Только флаг — без проекций; пересчёт — лениво в getScreenPosition().
            // Флаги ставим один раз на кадр, а не на каждый полигон при каждом
            // движении: при сотнях полигонов это лишний O(N) на кадр.
            if (now - this._lastScreenDirtyTime >= 16) {
                this._lastScreenDirtyTime = now;
                for (const p of this._polygonToBatch.keys()) (p as any)._screenPosDirty = true;
            }
        }

        if (this._pendingRebuild) {
            // Ждём, пока камера успокоится (`_idleMs`), но не дольше `_maxDeferMs`
            // с момента первой отложенной пересборки — иначе при непрерывной
            // анимации батч никогда не обновится.
            const idle = now - this._lastMoveTime >= this._idleMs;
            const overdue = now - this._dirtyTime >= this._maxDeferMs;
            if ((idle && now - this._dirtyTime >= this._debounceMs) || overdue) {
                this._rebuild();
                this._pendingRebuild = false;
                this._lastCheckTime = now;
            }
        } else if (now - this._lastCheckTime >= this._checkInterval) {
            if (this._shouldRebuild()) this._rebuild();
            this._lastCheckTime = now;
        }

        // Доделываем отложенную сборку батчей по бюджету времени кадра.
        if (this._pendingBuild.length) this._pumpRebuild(performance.now());

        const layerVisible = this._layer.visible !== false;
        for (const batch of this._batches.values()) {
            batch.update(map, layerVisible);
        }

        if ((globalThis as any).__KRB_DIAG__ !== false) {
            let visBatches = 0, totalBatches = 0, staleVis = 0;
            for (const b of this._batches.values()) {
                totalBatches++;
                if (b.mesh?.visible) { visBatches++; if (b.isStale()) staleVis++; }
            }
            const polys = (this._layer?._objects ?? []) as any[];
            let ownVis = 0;
            for (const p of polys) if (p?._group?.visible && p._group.parent) ownVis++;
            const state = `b=${visBatches}/${totalBatches} staleVis=${staleVis} own=${ownVis}/${polys.length}` +
                ` hold=${this._holding} pendBuild=${this._pendingBuild.length}` +
                ` pendAdd=${this._pendingAdd.length} pendDispose=${this._pendingDispose.length}`;
            if (state !== (this as any).__diagLast) {
                (this as any).__diagLast = state;
                console.log('[DIAG] frame', state, 'crs=', map.getCrs?.());
            }
        }
    }

    private _shouldRebuild(): boolean {
        const objects: any[] = this._layer._objects ?? [];
        // Смена проекции — всегда повод пересобрать батчи.
        if (this._map?.getCrs?.() !== this._builtForCrs) return true;
        // Дёшево: если состав слоя не менялся по длине и по последнему набору —
        // полный обход (вызов _getBatchStyleKey для каждого объекта) не нужен.
        if (objects.length === this._lastObjectCount && this._polygonToBatch.size === this._lastBatchedCount) {
            return false;
        }
        this._lastObjectCount = objects.length;
        let batchableCount = 0;
        for (const obj of objects) {
            if (!isBatchable(obj)) continue;
            const key = obj._getBatchStyleKey();
            if (!key) continue;
            batchableCount++;
            const expected = this._batches.get(key);
            if (!expected || !expected.polygonSet.has(obj)) return true;
        }
        const need = batchableCount !== this._polygonToBatch.size;
        this._lastBatchedCount = this._polygonToBatch.size;
        return need;
    }

    /**
     * Пересборка батчей. Групировка по ключу — дешёвая; тяжёлую часть
     * (build: триангуляция, нормали, материалы) не выполняем за один кадр,
     * а раскладываем по кадрам с бюджетом времени (см. _pumpRebuild).
     * Батчи с неизменившимся ключом и составом переиспользуются.
     */
    private _rebuild(): void {
        if (!this._map) return;

        const groups = new Map<string, Batchable[]>();
        for (const obj of (this._layer._objects ?? [])) {
            if (!isBatchable(obj)) continue;
            if ((obj as any)._userVisible === false) continue;
            const key = obj._getBatchStyleKey();
            if (!key) continue;
            let arr = groups.get(key);
            if (!arr) { arr = []; groups.set(key, arr); }
            arr.push(obj);
        }

        // Смена проекции карты делает ВСЕ существующие батчи устаревшими:
        // их геометрия посчитана в старой проекции. Переиспользовать их нельзя,
        // иначе старые и новые полигоны накладываются друг на друга.
        const currentCrs: string | null = this._map?.getCrs?.() ?? null;
        const crsChanged = this._builtForCrs !== null && currentCrs !== this._builtForCrs;
        this._builtForCrs = currentCrs;
        if (crsChanged) {
            // Старая геометрия в старой проекции должна уйти с экрана сразу,
            // до появления новой. Иначе на время сборки видны оба набора.
            for (const batch of this._batches.values()) batch.setStale(true);
            this._setHold(true);
        }

        // Переиспользуем батч, если ключ и состав полигонов не изменились
        // и проекция та же, для которой батч собран.
        const reuse = new Map<string, BatchedGroup>();
        if (!crsChanged) {
            for (const [key, polys] of groups) {
                const old = this._batches.get(key);
                if (old && old.polygons.length === polys.length
                    && polys.every(p => old.polygonSet.has(p))) {
                    reuse.set(key, old);
                }
            }
        }

        if ((globalThis as any).__KRB_DIAG__ !== false) {
            const polys = (this._layer?._objects ?? []) as any[];
            let ownGroupsVisible = 0;
            for (const p of polys) if (p?._group?.visible) ownGroupsVisible++;
            let staleBatches = 0, totalBatches = 0;
            for (const b of this._batches.values()) { totalBatches++; if (b.isStale()) staleBatches++; }
            console.log('[DIAG] _rebuild crs=', currentCrs, 'prev=', this._builtForCrsPrev,
                'changed=', crsChanged, 'groups=', groups.size,
                'reuse=', reuse.size, 'batches=', totalBatches, 'stale=', staleBatches,
                'ownVisible=', ownGroupsVisible, '/', polys.length,
                'hold=', this._holding);
            this._builtForCrsPrev = currentCrs;
        }

        // Старые батчи, которые не переиспользуем, НЕ удаляем сразу: они остаются
        // на сцене, пока не построены новые. Иначе полигоны пропадают на время
        // сборки. Освобождаем их в _pumpRebuild, когда очередь пуста.
        const kept = new Set<BatchedGroup>(reuse.values());
        for (const batch of this._batches.values()) {
            if (!kept.has(batch) && !this._pendingDispose.includes(batch)) this._pendingDispose.push(batch);
        }

        const oldPolygons = new Set<Batchable>(this._polygonToBatch.keys());
        // Старые батчи остаются в _batches (и на сцене) до построения новых:
        // полигоны не должны пропадать во время сборки. Переиспользуемые батчи
        // уже корректны — привязываем их полигоны; остальные перепривяжутся
        // при построении в _pumpRebuild.
        const keepMap = new Map<string, BatchedGroup>(this._batches);
        for (const [key, batch] of reuse) keepMap.set(key, batch);
        this._batches = keepMap;
        for (const batch of reuse.values()) {
            for (const p of batch.polygons) this._polygonToBatch.set(p, batch);
        }

        // Полигоны, которым нужна новая геометрия (нет переиспользуемого батча).
        this._pendingBuild = [];
        for (const [key, polys] of groups) {
            if (reuse.has(key)) continue;
            if (this._map.hasElevation && polys.some(p => (p as any)._altitudeMode === 'clampToGround')) continue;
            this._pendingBuild.push({ key, polys });
        }
        this._pendingOld = oldPolygons;
        this._pumpRebuild(performance.now());
    }

    /**
     * Прогревает тяжёлую геометрию полигонов (триангуляция/субдивизия) по
     * бюджету времени кадра. Результат остаётся в полигоне, поэтому последующий
     * build() получает его без пересчёта. Возвращает false, если бюджет исчерпан
     * и не все полигоны готовы.
     */
    private _prepareBatchData(polys: Batchable[], start: number): boolean {
        for (const p of polys) {
            const anyP = p as any;
            if (anyP._batchDataPrepared) continue;
            anyP._getBatchGeometryData();
            anyP._batchDataPrepared = true;
            if (performance.now() - start >= this._buildBudgetMs) {
                return polys.every(q => (q as any)._batchDataPrepared);
            }
        }
        return true;
    }

    /** Очередь батчей, ждущих build(). Обрабатывается по бюджету времени. */
    private _pendingBuild: Array<{ key: string; polys: Batchable[] }> = [];
    private _pendingOld: Set<Batchable> | null = null;
    /** Устаревшие батчи, которые освобождаем после построения всех новых (без пропадания полигонов). */
    private _pendingDispose: BatchedGroup[] = [];
    // Новые батчи, которые показываем только после снятия старых.
    private _pendingAdd: BatchedGroup[] = [];
    /** Бюджет времени на сборку батчей за кадр, мс. */
    private _buildBudgetMs = 6;

    /**
     * Строит батчи из очереди, пока не исчерпан бюджет времени кадра.
     * Остаток переносится на следующие кадры (вызывается из update()).
     */
    private _pumpRebuild(start: number): void {
        if (!this._map) return;
        while (this._pendingBuild.length) {
            const { key, polys } = this._pendingBuild.shift()!;
            // Тяжёлая часть (триангуляция/субдивизия) — по полигонам, с бюджетом
            // времени кадра. Остаток переносится на следующий кадр.
            if (!this._prepareBatchData(polys, start)) {
                this._pendingBuild.unshift({ key, polys });
                break;
            }
            const batch = new BatchedGroup(polys);
            batch.build(this._map, (url) => this._getPatternTexture(url));
            if (batch.mesh) {
                // Новые меши НЕ добавляем в группу здесь: иначе старые и новые полигоны
                // одновременно видны и наслаиваются. Добавим их только после удаления старых.
                this._pendingAdd.push(batch);
                // Старый батч с тем же ключом заменяем только сейчас, когда новый готов.
                const old = this._batches.get(key);
                if (old && old !== batch && !this._pendingDispose.includes(old)) this._pendingDispose.push(old);
                this._batches.set(key, batch);
                for (const p of polys) {
                    (p as any)._batch = batch;
                    p._onBatchChange?.(true, batch);
                    this._polygonToBatch.set(p, batch);
                }
            }
            if (performance.now() - start >= this._buildBudgetMs) break;
        }
        if (!this._pendingBuild.length) {
            // Очередь пуста: сначала полностью убираем устаревшие батчи...
            for (const old of this._pendingDispose) {
                old.dispose();
                if (old.mesh) this._group.remove(old.mesh);
                if (old.strokeLine) this._group.remove(old.strokeLine);
                for (const [k, b] of this._batches) if (b === old) this._batches.delete(k);
            }
            this._pendingDispose = [];
            // ...и только потом показываем новые. Так в кадре никогда нет двух наборов сразу.
            for (const batch of this._pendingAdd) {
                if (batch.mesh) this._group.add(batch.mesh);
                if (batch.strokeLine) this._group.add(batch.strokeLine);
            }
            this._pendingAdd = [];
            if ((globalThis as any).__KRB_DIAG__ !== false) {
                console.log('[DIAG] hold RELEASE, batches=', this._batches.size,
                    'inGroup=', this._group?.children?.length, 'crs=', this._map?.getCrs?.());
            }
            // Новый набор готов и старые сняты — снимаем удержание.
            this._setHold(false);
        }
        if (!this._pendingBuild.length && this._pendingOld) {
            // Полигоны, которые больше не входят ни в один батч.
            for (const p of this._pendingOld) {
                if (!this._polygonToBatch.has(p)) p._onBatchChange?.(false, null);
            }
            this._pendingOld = null;
        }
    }

    dispose(): void {
        this._disposed = true;
        this.removeFromMap();
        for (const tex of this._patternTextures.values()) {
            try { tex.dispose?.(); } catch { /* swallow */ }
        }
        this._patternTextures.clear();
    }
}

import { Layer } from './Layers.js';
if (typeof Layer.setBatcherFactory === 'function') {
    Layer.setBatcherFactory((layer: any) => new PolygonBatcher(layer));
}

