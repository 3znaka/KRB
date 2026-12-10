// VectorTileMaterials.ts
import { THREE, LineMaterial } from './js_TP/tpb.js';
import type { WorkerLine, WidthSpec } from './VectorTileTypes.js';
import { applyGapMaskToMaterial } from './PolygonUtils.js';


/**
 * Примесь VectorTile — материалы.
 * Применяется через applyMixin(VectorTile.prototype, VectorTileMaterialsMixin).
 */
export const VectorTileMaterialsMixin = {
_getFillMaterial(this: any, styleKey: string): THREE.Material {
    const cached = this._fillMaterialCache.get(styleKey);
    if (cached) {
        // LRU-touch
        this._fillMaterialCache.delete(styleKey);
        this._fillMaterialCache.set(styleKey, cached);
        return cached;
    }

    const parts = styleKey.split(':');
    const color = parseInt(parts[2], 16);
    const rawOpacity = parseFloat(parts[3]);
    const opacity = (Number.isNaN(rawOpacity) ? 1 : rawOpacity) * this.fillOpacity;

    const mat = new THREE.MeshBasicMaterial({
        color,
        side: THREE.FrontSide,      
        transparent: opacity < 1.0,
        opacity,
        depthTest: this.depthTest,
        depthWrite: false,
        polygonOffset: false,
    });
 applyGapMaskToMaterial(mat, this._map); 

 this._fillMaterialCache.set(styleKey, mat);
    this._managedMaterials.add(mat);

    const maxSize = this._fillMaterialCacheMaxSize ?? 256;
    while (this._fillMaterialCache.size > maxSize) {
        const oldKey = this._fillMaterialCache.keys().next().value as string;
        this._fillMaterialCache.delete(oldKey);
    }
    return mat;
},

_getFillMaterialFromData(layerName, color, opacity) {
    const op = opacity ?? 1;
    const key = `fill:${layerName}:${color.toString(16)}:${op}`;
    // applyGapMaskToMaterial уже вызван при создании материала в _getFillMaterial —
    // повторный вызов на каждом кадре/тайле убран.
    return this._getFillMaterial(key);
},

    _getLineMaterial(this: any, styleKey: string, dash?: number[]): LineMaterial {
        const cached = this._lineMaterialCache.get(styleKey) as LineMaterial | undefined;
        if (cached) return cached;

        const parts = styleKey.split(':');
        const color = parseInt(parts[2], 16);
        const width = parseFloat(parts[3]) * this.lineWidthMultiplier;
        const matOpts: any = {
            color,
            linewidth: width,
            resolution: new THREE.Vector2(
                this._map.renderer.domElement.clientWidth,
                this._map.renderer.domElement.clientHeight,
            ),
            depthTest: this.depthTest,
            depthWrite: false,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 2,
        };
        if (dash && Array.isArray(dash) && dash.length >= 2) {
            matOpts.dashed = true;
            matOpts.dashSize = dash[0];
            matOpts.gapSize = dash[1];
            matOpts.dashScale = 1;
        }
        const mat = new LineMaterial(matOpts);
        this._lineMaterialCache.set(styleKey, mat);
        this._lineMaterialsSet.add(mat);
        this._managedMaterials.add(mat);
        applyGapMaskToMaterial(mat, this._map);
        return mat;
    },

    _getLineMaterialFromData(this: any, layerName: string, color: number, width: number, dash: number[] | undefined): LineMaterial {
        const dashKey = dash ? dash.join(',') : 'none';
        const key = `line:${layerName}:${color.toString(16)}:${width}:${dashKey}`;
        return this._getLineMaterial(key, dash);
    },

_getDynamicLineMaterial(this: any, line: WorkerLine): LineMaterial | null {
    if (!this._map) return null;

    const isCasing = (line.widthAdd || 0) > 0;

    const wKey = typeof line.width === 'number'
        ? String(line.width)
        : JSON.stringify((line.width && (line.width as any).stops) || line.width);
    const add = line.widthAdd || 0;
    const dashKey = line.dash ? line.dash.join(',') : 'none';
    const hideKey = line.hideBelow ?? 'none';
    const dzKey = line.dashZ ?? 'none';
    const key = `dline:${line.layerName}:${line.color.toString(16)}:${wKey}+${add}:${dashKey}:${hideKey}:${dzKey}`;

    let mat = this._lineMaterialCache.get(key) as LineMaterial | undefined;
    if (mat) return mat;                                  // ← НЕ добавляем сюда

    const canvas = this._map.renderer.domElement;
    const opts: any = {
        color: line.color,
        linewidth: 1,
        resolution: new THREE.Vector2(canvas.clientWidth, canvas.clientHeight),
        transparent: false,
        opacity: 1,
        alphaToCoverage: false,
        depthTest: this.depthTest,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: isCasing ?  2 : -2,
        polygonOffsetUnits:  isCasing ?  4 : -4,
    };
    if (line.dash && Array.isArray(line.dash) && line.dash.length >= 2) {
        opts.dashed = true;
        opts.dashSize = line.dash[0];
        opts.gapSize  = line.dash[1];
        opts.dashScale = 1;
    }
    mat = new LineMaterial(opts);
    (mat as any).userData.dyn = {
        width: line.width,
        add: line.widthAdd || 0,
        hideBelow: line.hideBelow ?? null,
        dashZ: line.dashZ ?? null,
        role: isCasing ? 'casing' : 'fill',
        isCasing,
        layerName: line.layerName,
    };
    this._lineMaterialCache.set(key, mat);
    this._lineMaterialsSet.add(mat);
    this._dynamicLineMaterialsSet.add(mat);             
    this._managedMaterials.add(mat);
    return mat;
},

    _evalCurve(this: any, c: WidthSpec, z: number): number {
        if (typeof c === 'number') return c;
        if (!c || !c.stops || c.stops.length === 0) return 0;
        const stops = c.stops;
        if (z <= stops[0][0]) return stops[0][1];
        for (let i = 1; i < stops.length; i++) {
            if (z <= stops[i][0]) {
                const t = (z - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]);
                return stops[i - 1][1] + (stops[i][1] - stops[i - 1][1]) * t;
            }
        }
        return stops[stops.length - 1][1];
    },

_updateDynamicLineMaterials(this: any, continuousZoom: number, discreteZoom: number): void {
    if (!this._map) return;
    const dz = Math.round(discreteZoom);

    for (const mat of this._dynamicLineMaterialsSet) {
        if (!mat) continue;                                // ← защита
        const d = (mat as any).userData?.dyn;
        if (!d) continue;
        const base = this._evalCurve(d.width, continuousZoom);
        mat.linewidth = (base + (d.add || 0)) * this.lineWidthMultiplier;
        mat.visible  = mat.linewidth > 0 && !(d.hideBelow != null && base <= d.hideBelow);
        if (mat.dashed && d.dashZ != null) {
            const target = Math.pow(2, dz - d.dashZ);
            if (mat.dashScale !== target) mat.dashScale = target;
        }
    }
},

    _getPointGeometry(this: any, radius: number): THREE.BufferGeometry {
        const key = `point_${radius}`;
        const cached = this._pointGeometryCache.get(key);
        if (cached) return cached;
        const geom = new THREE.CircleGeometry(radius, 8);
        geom.rotateX(-Math.PI / 2);
        this._pointGeometryCache.set(key, geom);
        this._managedGeometries.add(geom);
        return geom;
    },

    _concatF32(this: any, arrays: Float32Array[]): Float32Array {
        let total = 0;
        for (const a of arrays) total += a.length;
        const out = new Float32Array(total);
        let offset = 0;
        for (const a of arrays) { out.set(a, offset); offset += a.length; }
        return out;
    },

    _getBuildingMaterial(this: any, color: number, opacity = 1): THREE.Material {
        const transparent = opacity < 1;
        const key = `bld:${color}:${opacity}`;
        const cached = this._fillMaterialCache.get(key);
        if (cached) return cached;

        const mat = new THREE.MeshLambertMaterial({
            color,
            side: THREE.FrontSide,
            transparent,
            opacity,
            depthTest: true,
            depthWrite: !transparent,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1,
        });
        this._fillMaterialCache.set(key, mat);
        this._managedMaterials.add(mat);
        return mat;
    },

    /**
     * Материал для зданий с совпадающими гранями (overlap). Сильнее offset,
     * чем у обычных: фрагменты сдвигаются к камере, поэтому грань этого здания
     * выигрывает depth-тест у совпадающей грани другого здания (нет z-fighting).
     * Отрицательные значения = ближе к камере.
     */
    _getBuildingOverlapMaterial(this: any, color: number, opacity = 1): THREE.Material {
        const transparent = opacity < 1;
        const key = `bldOv:${color}:${opacity}`;
        const cached = this._fillMaterialCache.get(key);
        if (cached) return cached;

        const mat = new THREE.MeshLambertMaterial({
            color,
            side: THREE.FrontSide,
            transparent,
            opacity,
            depthTest: true,
            depthWrite: !transparent,
            polygonOffset: true,
            // АГРЕССИВНО (диагностика): сильный сдвиг, чтобы эффект был видим.
            polygonOffsetFactor: -50,
            polygonOffsetUnits: -50,
        });
        this._fillMaterialCache.set(key, mat);
        this._managedMaterials.add(mat);
        return mat;
    },

    _getBuildingDepthMaterial(this: any): THREE.Material {
    const key = 'bldDepth';
    const cached = this._fillMaterialCache.get(key);
    if (cached) return cached;

    const mat = new THREE.MeshBasicMaterial({
        colorWrite: false,   // только глубина
        depthWrite: true,
        depthTest:  true,
        side: THREE.FrontSide,
        // ВАЖНО: тот же polygonOffset, что у _getBuildingMaterial.
        // Без него depth-буфер и цветовой проход разойдутся, и цвет
        // не пройдёт depthTest (LEQUAL).
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
    });
    this._fillMaterialCache.set(key, mat);
    this._managedMaterials.add(mat);
    return mat;
},

    _getBuildingEdgeMaterial(this: any, color: number, opacity = 1): THREE.Material {
        const transparent = opacity < 1;
        const key = `bldEdge:${color}:${opacity}`;
        const cached = this._lineMaterialCache.get(key);
        if (cached) return cached;

        const mat = new THREE.LineBasicMaterial({
            color,
            transparent,
            opacity,
            depthTest: true,
            depthWrite: false,
        });
        this._lineMaterialCache.set(key, mat);
        this._managedMaterials.add(mat);
        return mat;
    },
};