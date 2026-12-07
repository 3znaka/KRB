/**
 * PolygonUpdate.ts вЂ” per-frame update (РІРёРґРёРјРѕСЃС‚СЊ, РІС‹СЃРѕС‚С‹, РѕР±РІРѕРґРєР°, СЌРєСЂР°РЅРЅС‹Р№
 * centroid), depth-С„Р»Р°РіРё, bounds / visual center / screen bbox.
 */
import { THREE } from './js_TP/tpb.js';
import { Projections } from './Projections.js';
import { DEFAULT_FILL_PATTERN_SCALE, approxVisualCenter, type LonLat } from './PolygonUtils.js';
import type { Polygon } from './Polygon.js';

/**
 * Sutherland-Hodgman: обрезает замкнутый контур прямоугольником [0,W]x[0,H].
 * Нужен, чтобы контур полигона, частично вышедшего за экран, описывал только
 * видимую часть (для размещения подписи внутри полигона).
 */
function clipRingToRect(ring: Array<{ x: number; y: number }>, W: number, H: number): Array<{ x: number; y: number }> {
    type P = { x: number; y: number };
    const clipEdge = (pts: P[], inside: (p: P) => boolean, cross: (a: P, b: P) => P): P[] => {
        const out: P[] = [];
        for (let i = 0; i < pts.length; i++) {
            const cur = pts[i], prev = pts[(i + pts.length - 1) % pts.length];
            const curIn = inside(cur), prevIn = inside(prev);
            if (curIn) {
                if (!prevIn) out.push(cross(prev, cur));
                out.push(cur);
            } else if (prevIn) {
                out.push(cross(prev, cur));
            }
        }
        return out;
    };
    const xCross = (x0: number) => (a: P, b: P): P => {
        const t = (x0 - a.x) / (b.x - a.x);
        return { x: x0, y: a.y + t * (b.y - a.y) };
    };
    const yCross = (y0: number) => (a: P, b: P): P => {
        const t = (y0 - a.y) / (b.y - a.y);
        return { x: a.x + t * (b.x - a.x), y: y0 };
    };
    let pts = ring;
    pts = clipEdge(pts, p => p.x >= 0, xCross(0));
    if (!pts.length) return pts;
    pts = clipEdge(pts, p => p.x <= W, xCross(W));
    if (!pts.length) return pts;
    pts = clipEdge(pts, p => p.y >= 0, yCross(0));
    if (!pts.length) return pts;
    pts = clipEdge(pts, p => p.y <= H, yCross(H));
    return pts;
}

/** Temp-РІРµРєС‚РѕСЂ РґР»СЏ РїРµСЂРµСЃС‡С‘С‚Р° РІРµСЂС€РёРЅ (Р±РµР· Р°Р»Р»РѕРєР°С†РёР№ РЅР° РєР°РґСЂ). */
const _v3 = new THREE.Vector3();
/** Temp-вектор для вершин обводки на глобусе. */
const _strokeV = new THREE.Vector3();

/**
 * Клип кольца пар «экран ↔ мир» по прямоугольнику экрана (Сазерленд–Ходжмен).
 * Мировая координата на пересечении интерполируется — иначе буква у края экрана
 * получила бы мир от неверных концов отрезка.
 */
function clipPairsToRect(
    ring: Array<{ x: number; y: number; wx: number; wy: number; wz: number }>,
    W: number, H: number,
): Array<{ x: number; y: number; wx: number; wy: number; wz: number }> {
    type P = { x: number; y: number; wx: number; wy: number; wz: number };
    const lerp = (a: P, b: P, t: number): P => ({
        x: a.x + t * (b.x - a.x),
        y: a.y + t * (b.y - a.y),
        wx: a.wx + t * (b.wx - a.wx),
        wy: a.wy + t * (b.wy - a.wy),
        wz: a.wz + t * (b.wz - a.wz),
    });
    const clipEdge = (pts: P[], inside: (p: P) => boolean, tOf: (a: P, b: P) => number): P[] => {
        const out: P[] = [];
        if (!pts.length) return out;
        for (let i = 0; i < pts.length; i++) {
            const cur = pts[i], prev = pts[(i + pts.length - 1) % pts.length];
            const curIn = inside(cur), prevIn = inside(prev);
            if (curIn === prevIn) {
                if (curIn) out.push(cur);
                continue;
            }
            // Ребро пересекает границу: точка пересечения. Защита от вырожденного ребра.
            let t = tOf(prev, cur);
            if (!Number.isFinite(t)) t = 0;
            t = Math.max(0, Math.min(1, t));
            const x = lerp(prev, cur, t);
            if (curIn) { out.push(x); out.push(cur); }
            else out.push(x);
        }
        return out;
    };
    let pts = ring;
    pts = clipEdge(pts, p => p.x >= 0, (a, b) => (0 - a.x) / (b.x - a.x));
    if (!pts.length) return pts;
    pts = clipEdge(pts, p => p.x <= W, (a, b) => (W - a.x) / (b.x - a.x));
    if (!pts.length) return pts;
    pts = clipEdge(pts, p => p.y >= 0, (a, b) => (0 - a.y) / (b.y - a.y));
    if (!pts.length) return pts;
    pts = clipEdge(pts, p => p.y <= H, (a, b) => (H - a.y) / (b.y - a.y));
    return pts;
}

export interface PolygonUpdate {
    _update(_mapArg?: any): void;
    getScreenRingPairs(maxPointsPerRing?: number):
        Array<{ x: number; y: number; wx: number; wy: number; wz: number }> | null;
    _updateHeights(): boolean;
    _vertexLonLatOf(i: number): [number, number] | null;
    _centroidLonLat(): [number, number] | null;
    _centroidLonLatUncached(map: any): [number, number] | null;
    _averageLonLat(arr: Array<[number, number] | null> | null, nPts: number): [number, number] | null;
    _orientIndicesOutward(posArr: Float32Array, origin: any): void;
    _updateStroke(): void;
    _updateCentroidScreenPos(): void;
    getCenter(): LonLat | null;
    getBounds(crs?: string | any): [LonLat, LonLat] | null;
    _computeBounds(crs: string | any): [LonLat, LonLat] | null;
    getVisualCenter(): LonLat | null;
    getScreenBBox(): { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number } | null;
    getScreenPolygonRings(maxPointsPerRing?: number): Array<Array<{ x: number; y: number }>> | null;
    setTooltipOnHover(on: boolean): this;
    getTooltipOnHover(): boolean;
}

export const PolygonUpdateMixin = {
    _update(this: Polygon, _mapArg?: any): void {
        const map = (this as any)._map;
        if (!map || !this._group) return;
        const self = this as any;

        // Экранные позиции (подпись, центр, якорь картодиаграммы) устаревают на каждом
        // кадре для ЛЮБОГО полигона — независимо от того, попал он в батч или нет.
        // Раньше флаг поднимался только в ветке `if (this._batch)` (и в PolygonBatcher
        // для батченных), поэтому у не-батченных полигонов getDiagramScreenPosition()
        // возвращал кэш и диаграмма «замирала» при панорамировании и зуме.
        // Пересчёт остаётся ленивым: getScreenPosition() по запросу.
        this._screenPosDirty = true;

        if (this._batch) {
            if (this._invalidGeometry || !self._isWithinView()) {
                self._isVisible = false;
                this._centroidScreenPos = null;
                return;
            }
            self._isVisible = true;
            if (this._simplify) {
                const bucket = Math.floor(map.currentDiscreteZoom / this._simplifyZoomBucket);
                if (bucket !== this._currentSimplifyBucket) {
                    this._scheduleBucketChange(bucket);
                }
            }
            // Экранную позицию центроида НЕ пересчитываем каждый кадр для всех
            // полигонов: это дорогая проекция + обход вершин на каждый объект.
            // Её считает getScreenPosition() по запросу (с кэшем на кадр).
            return;
        }

        if (this._simplify) {
            const bucket = Math.floor(map.currentDiscreteZoom / this._simplifyZoomBucket);
            if (bucket !== this._currentSimplifyBucket) {
                this._scheduleBucketChange(bucket);
            }
        }

        if (this._invalidGeometry || !self._isWithinView()) {
            self._applyHidden();
            self._isVisible = false;
            return;
        }

        self._applyZoomInterpolations(map.continuousZoom);

        if (this._group.parent !== map.worldGroup) {
            this._group.parent?.remove(this._group);
            map.worldGroup.add(this._group);
        }

        if (this._strokeMaterial && this._strokeMaterial.resolution) {
            const canvas = map.renderer.domElement;
            const res = this._strokeMaterial.resolution;
            if (res.x !== canvas.width || res.y !== canvas.height) res.set(canvas.width, canvas.height);
        }

        if (this._boundingSphereRadius > 0) {
            const maxDist = map.maxObjectDistance;
            if (maxDist !== Infinity) {
                const worldCenter = map.getVec3().copy(this._group.position).add(map.worldGroup.position);
                const distToCenter = map.camera.position.distanceTo(worldCenter);
                if (distToCenter - this._boundingSphereRadius > maxDist) {
                    self._applyHidden();
                    self._isVisible = false;
                    return;
                }
            }
        }

        this._group.visible = true;
        self._isVisible = true;

        if (this._pendingRebuild) this._rebuildGeometry();

        const now = performance.now();
        const worldGroupPosChanged = !this._lastWorldGroupPos.equals(map.worldGroup.position);
        const discreteZoomChanged = this._lastDiscreteZoom !== map.currentDiscreteZoom;
        if (worldGroupPosChanged || discreteZoomChanged) {
            // Глобус: при простом сдвиге/вращении worldGroup вершины полигона
            // в его локальной СК не меняются (меш едет вместе с родителем), поэтому
            // дорогой пересчёт (_updateHeights) нужен только при смене зума/бакета,
            // а не на каждый кадр вращения. Плоская карта — как раньше.
            // Высоты на глобусе для не-динамических полигонов (absolute) от зума и
            // положения карты не зависят — вершины лежат на эллипсоиде, а меш едет
            // вместе с worldGroup. Поэтому смена зума/сдвиг не требуют пересчёта.
            const staticOnGlobe = map.globe === true && this._altitudeMode !== 'clampToGround';
            if (!staticOnGlobe) this._heightsDirty = true;
            this._globeSphereDirty = true;
            this._lastWorldGroupPos.copy(map.worldGroup.position);
            this._lastDiscreteZoom = map.currentDiscreteZoom;
        }

        const isDynamicHeight = map.hasElevation && this._altitudeMode === 'clampToGround';
        const timeExpired = isDynamicHeight
            && (now - this._lastHeightUpdateTime) >= this._heightUpdateInterval;

        if (this._heightsDirty || timeExpired) {
            const changed = this._updateHeights();
            if (changed) this._updateStroke();
            this._heightsDirty = false;
            this._lastHeightUpdateTime = now;
        }

        this._updateCentroidScreenPos();
    },

    /**
 * Р“РµРѕРґРµР·РёС‡РµСЃРєРёРµ РєРѕРѕСЂРґРёРЅР°С‚С‹ i-Р№ РІРµСЂС€РёРЅС‹ РєРѕР»СЊС†Р° (РІ РїРѕСЂСЏРґРєРµ `_worldCoords`).
 * РќР° РіР»РѕР±СѓСЃРµ РїРѕ РЅРёРј РІРµСЂС€РёРЅР° РєР»Р°РґС‘С‚СЃСЏ РЅР° СЌР»Р»РёРїСЃРѕРёРґ.
 */
_vertexLonLatOf(this: Polygon, i: number): [number, number] | null {
    const ll = this._vertexLonLat?.[i];
    return Array.isArray(ll) ? (ll as [number, number]) : null;
},

/**
 * Развернуть треугольники, смотрящие ВНУТРЬ сферы.
 *
 * Триангуляция (earcut) считается в плоской проекции, поэтому на глобусе
 * обход части граней оказывается «лицом к центру Земли» — такие грани
 * пропадают из-за backface culling, и заливка выглядит рваной.
 * Здесь на каждый треугольник считаем нормаль и сравниваем её с
 * направлением от центра Земли: если смотрит внутрь — меняем обход.
 */
_orientIndicesOutward(posArr: Float32Array, origin: any): void {
    const geo = this._fillGeometry;
    const idx = geo.index?.array as ArrayLike<number> | undefined;
    if (!idx) return;
    // Глобус: «наружу» — от центра Земли. Позиция вершины в мировых осях =
    // local + истинный ECEF-якорь (а не плоский _centroidWorld). Якорь берём
    // из lon/lat центроида на эллипсоиде.
    const map = (this as any)._map;
    let ox = origin ? origin.x : 0;
    let oy = origin ? origin.y : 0;
    let oz = origin ? origin.z : 0;
    if (map && map.globe === true && typeof map.projectSurfacePoint === 'function') {
        const ll = this._centroidLonLat?.();
        if (ll) {
            const a = map.projectSurfacePoint(ll, 'EPSG:4326', 0, this._tmpAnchor || (this._tmpAnchor = new (origin.constructor)()), null);
            if (a) {
                // projectSurfacePoint возвращает мировую точку с учётом worldGroup;
                // для центра Земли нужна точка в СК worldGroup — вычитаем его сдвиг.
                const wg = map.worldGroup?.position;
                ox = a.x - (wg ? wg.x : 0);
                oy = a.y - (wg ? wg.y : 0);
                oz = a.z - (wg ? wg.z : 0);
            }
        }
    }

    for (let t = 0; t < idx.length; t += 3) {
        const ia = idx[t], ib = idx[t + 1], ic = idx[t + 2];
        const ax = posArr[ia * 3], ay = posArr[ia * 3 + 1], az = posArr[ia * 3 + 2];
        const bx = posArr[ib * 3], by = posArr[ib * 3 + 1], bz = posArr[ib * 3 + 2];
        const cx = posArr[ic * 3], cy = posArr[ic * 3 + 1], cz = posArr[ic * 3 + 2];

        // нормаль треугольника
        const ux = bx - ax, uy = by - ay, uz = bz - az;
        const vx = cx - ax, vy = cy - ay, vz = cz - az;
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;

        // направление «наружу» = из центра на центр треугольника
        const mx = (ax + bx + cx) / 3 + ox;
        const my = (ay + by + cy) / 3 + oy;
        const mz = (az + bz + cz) / 3 + oz;

        if (nx * mx + ny * my + nz * mz < 0) {
            (idx as any)[t + 1] = ic;
            (idx as any)[t + 2] = ib;
        }
    }
    geo.index.needsUpdate = true;

    // Дно обязано быть зеркалом ТОПА: его индексы построены из исходных
    // topIndices, а выше мы часть треугольников развернули. Без синхронизации
    // дно смотрит в ту же сторону, что и крыша, и его видно только снизу.
    const bi = this._bottomGeometry?.index?.array as ArrayLike<number> | undefined;
    if (bi && bi.length === idx.length) {
        for (let t = 0; t < bi.length; t += 3) {
            (bi as any)[t] = idx[t];
            (bi as any)[t + 1] = idx[t + 2];
            (bi as any)[t + 2] = idx[t + 1];
        }
        this._bottomGeometry!.index!.needsUpdate = true;
    }
},

_updateHeights(this: Polygon): boolean {
        if (this._invalidGeometry) return false;
        if (!this._fillGeometry || !this._vertices2D.length) return false;
        const map = (this as any)._map;

        const isDynamic = map.hasElevation && this._altitudeMode === 'clampToGround';
        if (!isDynamic && this._heightsFinalized) return false;

        const wgPos = map.worldGroup.position;
        const extrude = this._extruded ? this._height : 0;
        const n = this._vertices2D.length;
        const altitude = (this as any)._altitude;
        // Объявляем здесь: и заливка, и обводка должны считать рельеф одинаково.
        const globe = map.globe === true && !!map.surface;

        const ensuredTiles = isDynamic ? new Set<string>() : null;
        const ensureFor = (wx: number, wz: number) => {
            const k = ((wx / 1000) | 0) + ',' + ((wz / 1000) | 0);
            if (ensuredTiles!.has(k)) return;
            ensuredTiles!.add(k);
            map.ensureTileForPoint?.(wx, wz);
        };

        for (let i = 0; i < n; i++) {
            const wc = this._worldCoords[i];
            if (!wc) continue;
            // altitude, nodeHeight, minHeight, экструзия — истинные метры: масштаб по широте вершины.
            // Рельеф (getSurfaceHeightAt) уже в мировых единицах — не масштабируем.
            const kI = this._vertexScale(i);
            let base = altitude * kI;
            if (isDynamic) {
                // Глобус: _worldCoords может быть в ECEF-осях (x = ECEF.X,
                // z = −ECEF.Y), а getSurfaceHeightAt ждёт плоские координаты
                // тайловой сетки — иначе рельеф берётся из чужого места и
                // полигон висит над поверхностью. Берём высоту по lon/lat.
                let surf = Number.NaN;
                if (globe) {
                    const ll = this._vertexLonLatOf(i);
                    if (ll) surf = map.getSurfaceHeightAtLonLat(ll[0], ll[1]);
                } else {
                    const worldX = wc[0] + wgPos.x;
                    const worldZ = wc[1] + wgPos.z;
                    ensureFor(worldX, worldZ);
                    surf = map.getSurfaceHeightAt(worldX, worldZ);
                }
                if (!Number.isFinite(surf)) {
                    const worldX = wc[0] + wgPos.x;
                    const worldZ = wc[1] + wgPos.z;
                    ensureFor(worldX, worldZ);
                    surf = map.getSurfaceHeightAt(worldX, worldZ);
                }
                base = surf + altitude * kI;
            }
            this._cachedHeights[i] = base + (this._nodeHeights[i] ?? 0) * kI + (this._minHeight + extrude) * kI;
        }

        const strokeLen = this._strokeWorldCoords.length;
        if (this._cachedStrokeHeights.length !== strokeLen) {
            this._cachedStrokeHeights = new Array(strokeLen).fill(0);
        }
        for (let i = 0; i < strokeLen; i++) {
            const wc = this._strokeWorldCoords[i];
            if (!wc) continue;
            const kS = this._vertexScale(i);
            let base = altitude * kS;
            if (isDynamic) {
                let surf = Number.NaN;
                if (globe) {
                    const ll = this._strokeVertexLonLat?.[i] ?? null;
                    if (ll) surf = map.getSurfaceHeightAtLonLat(ll[0], ll[1]);
                }
                if (!Number.isFinite(surf)) {
                    const worldX = wc[0] + wgPos.x;
                    const worldZ = wc[1] + wgPos.z;
                    map.ensureTileForPoint?.(worldX, worldZ);
                    surf = map.getSurfaceHeightAt(worldX, worldZ);
                }
                base = surf + altitude * kS;
            }
            this._cachedStrokeHeights[i] = base + (this._strokeNodeHeights[i] ?? 0) * kS + (this._minHeight + extrude) * kS;
        }

        // РќР° РіР»РѕР±СѓСЃРµ РєР°Р¶РґРѕР№ РІРµСЂС€РёРЅРµ РЅСѓР¶РЅС‹ РЎР’РћР X/Y/Z (С‚РѕС‡РєР° РЅР° СЌР»Р»РёРїСЃРѕРёРґРµ),
        // РёРЅР°С‡Рµ РІСЃСЏ РіРµРѕРјРµС‚СЂРёСЏ РѕСЃС‚Р°С‘С‚СЃСЏ РІ РїР»РѕСЃРєРѕСЃС‚Рё y = const.
        // Как у VectorTile (globeTileCenter): якорь меша — ТОЧКА ЭЛЛИПСОИДА в
        // центроиде, а не плоская (x, 0, z) с центром Земли в нуле. Иначе
        // вершины ECEF − anchor остаются порядка радиуса Земли (6.4e6), и
        // Float32 даёт ошибку ~0.3 м на каждую вершину — при мелких полигонах
        // это и есть «дрожание». Группа ставится в тот же якорь.
        let origin = this._centroidWorld;
        if (globe) {
            const ll = this._centroidLonLat?.();
            if (ll && typeof map.projectSurfacePoint === 'function') {
                const a = map.projectSurfacePoint(ll, 'EPSG:4326', 0, _v3, null);
                if (a) {
                    // projectSurfacePoint возвращает точку с учётом worldGroup —
                    // переводим в локальную СК группы (worldGroup уже применён к мешу).
                    const wg = map.worldGroup?.position;
                    const anchor = (this as any)._globeAnchor || ((this as any)._globeAnchor = new THREE.Vector3());
                    anchor.set(a.x - (wg ? wg.x : 0), a.y - (wg ? wg.y : 0), a.z - (wg ? wg.z : 0));
                    origin = anchor;
                    if (!this._group.position.equals(anchor)) this._group.position.copy(anchor);
                    this._globeSphereDirty = true;
                }
            }
        }

        // РљРѕРѕСЂРґРёРЅР°С‚Р° РєР°Р¶РґРѕР№ РІРµСЂС€РёРЅС‹ РІ Р»РѕРєР°Р»СЊРЅРѕРј РїСЂРѕСЃС‚СЂР°РЅСЃС‚РІРµ РіСЂСѓРїРїС‹.
        // Буфер позиций переиспользуем между вызовами (без аллокации на каждый кадр).
        let localPos = (this as any)._localPosBuf as Float32Array | undefined;
        if (!localPos || localPos.length !== n * 3) {
            localPos = new Float32Array(n * 3);
            (this as any)._localPosBuf = localPos;
        }
        if (globe) {
            for (let i = 0; i < n; i++) {
                const ll = this._vertexLonLatOf(i);
                const v = _v3;
                const p = ll
                    ? map.projectSurfaceVertex(ll, 'EPSG:4326', this._cachedHeights[i], origin, v)
                    : null;
                // РќРµС‚ РєРѕРѕСЂРґРёРЅР°С‚С‹ (Р°РЅРѕРјР°Р»РёСЏ) вЂ” РѕСЃС‚Р°РІР»СЏРµРј РїСЂРµР¶РЅСЋСЋ РїРѕР·РёС†РёСЋ.
                const src = (this._fillGeometry.attributes.position.array as Float32Array);
                const k = i * 3;
                localPos[k]     = p ? v.x : src[k];
                localPos[k + 1] = p ? v.y : src[k + 1];
                localPos[k + 2] = p ? v.z : src[k + 2];
            }
        }

        const topPos = this._fillGeometry.attributes.position.array as Float32Array;
        if (globe) {
            topPos.set(localPos);
            this._orientIndicesOutward(topPos, origin);
        } else {
            for (let i = 0; i < n; i++) topPos[i * 3 + 1] = this._cachedHeights[i];
        }
        this._fillGeometry.attributes.position.needsUpdate = true;
        this._fillGeometry.computeVertexNormals?.();
        this._fillGeometry.computeBoundingSphere();
        // Бокс для hit-теста на глобусе кэшируется — после смены позиций сбрасываем.
        this._fillGeometry.boundingBox = null;
        // Позиции изменились — мировая bounding sphere для hit-теста устарела.
        this._globeSphereDirty = true;

        if (this._bottomGeometry) {
            const bottomPos = this._bottomGeometry.attributes.position.array as Float32Array;
            const height = this._height;
            if (globe) {
                for (let i = 0; i < n; i++) {
                    const ll = this._vertexLonLatOf(i);
                    const hBot = this._cachedHeights[i] - height * this._vertexScale(i);
                    const p = ll
                        ? map.projectSurfaceVertex(ll, 'EPSG:4326', hBot, origin, _v3)
                        : null;
                    const k = i * 3;
                    if (p) { bottomPos[k] = _v3.x; bottomPos[k + 1] = _v3.y; bottomPos[k + 2] = _v3.z; }
                    else bottomPos[k + 1] = hBot;
                }
            } else {
                for (let i = 0; i < n; i++) bottomPos[i * 3 + 1] = this._cachedHeights[i] - height * this._vertexScale(i);
            }
            this._bottomGeometry.attributes.position.needsUpdate = true;
            this._bottomGeometry.computeBoundingSphere();
            // Бокс кэшируется и используется hit-тестом на глобусе (см. _globeWorldBoundingSphere):
            // без сброса он остаётся от плоской геометрии и broad-phase отсекает стенки.
            this._bottomGeometry.boundingBox = null;
        }

        if (this._sideGeometry) {
            const sidePos = this._sideGeometry.attributes.position.array as Float32Array;
            const height = this._height;
            const edgeCount = this._sideEdgeIJ.length;
            for (let k = 0; k < edgeCount; k++) {
                const pair = this._sideEdgeIJ[k];
                const idxI = pair[0], idxJ = pair[1];
                const upperI = this._cachedHeights[idxI];
                const upperJ = this._cachedHeights[idxJ];
                const base = k * 4;
                // Глобус: стенка обязана лежать на эллипсоиде, как заливка, —
                // иначе вершины стенок остаются в плоской (x,z) и крыша/стены
                // расходятся (треугольники сходятся клиньями). Строим все три
                // координаты верхних и нижних вершин через проекцию каждой из
                // lon/lat-точек ребра, как это делает VectorTile для зданий.
                let projected = false;
                if (globe) {
                    const llI = this._vertexLonLatOf(idxI);
                    const llJ = this._vertexLonLatOf(idxJ);
                    if (llI && llJ) {
                        const kI = this._vertexScale(idxI);
                        const kJ = this._vertexScale(idxJ);
                        const pti = map.projectSurfaceVertex(llI, 'EPSG:4326', upperI, origin, _v3);
                        const ui = pti ? { x: _v3.x, y: _v3.y, z: _v3.z } : null;
                        const pbi = map.projectSurfaceVertex(llI, 'EPSG:4326', upperI - height * kI, origin, _v3);
                        const bi = pbi ? { x: _v3.x, y: _v3.y, z: _v3.z } : null;
                        const ptj = map.projectSurfaceVertex(llJ, 'EPSG:4326', upperJ, origin, _v3);
                        const uj = ptj ? { x: _v3.x, y: _v3.y, z: _v3.z } : null;
                        const pbj = map.projectSurfaceVertex(llJ, 'EPSG:4326', upperJ - height * kJ, origin, _v3);
                        const bj = pbj ? { x: _v3.x, y: _v3.y, z: _v3.z } : null;
                        if (ui && bi && uj && bj) {
                            sidePos[base * 3] = ui.x; sidePos[base * 3 + 1] = ui.y; sidePos[base * 3 + 2] = ui.z;
                            sidePos[(base + 1) * 3] = bi.x; sidePos[(base + 1) * 3 + 1] = bi.y; sidePos[(base + 1) * 3 + 2] = bi.z;
                            sidePos[(base + 2) * 3] = uj.x; sidePos[(base + 2) * 3 + 1] = uj.y; sidePos[(base + 2) * 3 + 2] = uj.z;
                            sidePos[(base + 3) * 3] = bj.x; sidePos[(base + 3) * 3 + 1] = bj.y; sidePos[(base + 3) * 3 + 2] = bj.z;
                            projected = true;
                        }
                    }
                }
                if (!projected) {
                    sidePos[base * 3 + 1] = upperI;
                    sidePos[(base + 1) * 3 + 1] = upperI - height * this._vertexScale(idxI);
                    sidePos[(base + 2) * 3 + 1] = upperJ;
                    sidePos[(base + 3) * 3 + 1] = upperJ - height * this._vertexScale(idxJ);
                }
            }
            this._sideGeometry.attributes.position.needsUpdate = true;
            // Стенки на глобусе получают НОВЫЕ X/Y/Z (точки эллипсоида) — старый
            // бокс от плоской геометрии не накрывает высокие стены, и hover по ним
            // (и по верхней части здания) отсекается broad-phase.
            this._sideGeometry.boundingBox = null;
            this._globeSphereDirty = true;

            if (this._builtSideHeight !== height) {
                const uvAttr = this._sideGeometry.attributes.uv;
                if (uvAttr) {
                    const sideUVs = uvAttr.array as Float32Array;
                    const patternScale = this._fillPatternScale > 0
                        ? this._fillPatternScale : DEFAULT_FILL_PATTERN_SCALE;
                    const vH = height / patternScale;
                    for (let k = 0; k < edgeCount; k++) {
                        const base = k * 8;
                        sideUVs[base + 1] = vH;
                        sideUVs[base + 5] = vH;
                    }
                    uvAttr.needsUpdate = true;
                }
                this._builtSideHeight = height;
            }
            this._sideGeometry.computeBoundingSphere();
        }

        if (!isDynamic) this._heightsFinalized = true;
        return true;
    },

    _updateStroke(this: Polygon): void {
        if (this._invalidGeometry) return;
        if (!this._strokeLine || !this._strokeGeometry) return;
        const positions = this._strokePositionsArray;
        positions.length = 0;
        const groupPos = this._group.position;
        const strokeLen = this._strokeWorldCoords.length;
        const altitude = (this as any)._altitude;
        const map = (this as any)._map;

        // Глобус: вершина обводки = точка эллипсоида (как у заливки),
        // а не (x, y, z) плоскости — иначе обводка «лежит» в экваторе.
        const globe = map?.globe === true && typeof map.projectSurfaceVertex === 'function';
        const v = _strokeV;

        for (let i = 0; i < strokeLen; i++) {
            const wc = this._strokeWorldCoords[i];
            if (!wc) continue;
            const y = this._cachedStrokeHeights[i] ?? altitude;
            const ll = globe ? (this._strokeVertexLonLat?.[i] ?? null) : null;
            if (ll) {
                // В той же системе, что и заливка: якорь = позиция группы.
                const p = map.projectSurfaceVertex(ll, 'EPSG:4326', y, groupPos, v);
                if (p) { positions.push(v.x, v.y, v.z); continue; }
            }
            positions.push(wc[0] - groupPos.x, y, wc[1] - groupPos.z);
        }
        if (strokeLen > 0) {
            const first = this._strokeWorldCoords[0];
            const fy = this._cachedStrokeHeights[0] ?? altitude;
            const ll = globe ? (this._strokeVertexLonLat?.[0] ?? null) : null;
            let pushed = false;
            if (ll) {
                const p = map.projectSurfaceVertex(ll, 'EPSG:4326', fy, groupPos, v);
                if (p) { positions.push(v.x, v.y, v.z); pushed = true; }
            }
            if (!pushed) positions.push(first[0] - groupPos.x, fy, first[1] - groupPos.z);
        }

        if (this._useSimpleStroke) {
            const count = positions.length / 3;
            const existing = this._strokeGeometry.getAttribute('position');
            if (existing && existing.count === count) {
                (existing.array as Float32Array).set(positions);
                existing.needsUpdate = true;
                this._strokeGeometry.computeBoundingSphere();
            } else {
                this._strokeGeometry.setAttribute(
                    'position', new THREE.BufferAttribute(new Float32Array(positions), 3));
                this._strokeGeometry.computeBoundingSphere();
            }
        } else {
            this._strokeGeometry.setPositions(positions);
            this._strokeLine.computeLineDistances();
        }
    },

    /**
 * Геодезические координаты центроида полигона — для подписи.
 *
 * ВАЖНО: на глобусе `_centroidWorld`/`_centroidFromOriginal` — это ECEF
 * (x, z точки на сфере), а не плоская проекция, поэтому переводить их
 * через unproject нельзя. Считаем центр по lon/lat вершин кольца.
 */
_centroidLonLat(this: Polygon): [number, number] | null {
    const map = (this as any)._map;
    if (!map) return null;

    // 0) Кэш: центроид зависит только от вершин (lon/lat), а они меняются
    //    лишь при пересборке геометрии/смене бакета — там кэш сбрасывается.
    const arr = this._vertexLonLat;
    const cacheKey = arr ? arr.length : -1;
    const cc = (this as any)._centroidLonLatCache as
        { n: number; src: unknown; value: [number, number] | null } | undefined;
    if (cc && cc.src === arr && cc.n === cacheKey) return cc.value;

    const value = this._centroidLonLatUncached(map);
    (this as any)._centroidLonLatCache = { n: cacheKey, src: arr, value };
    return value;
},

_centroidLonLatUncached(this: Polygon, map: any): [number, number] | null {
    let ll: [number, number] | null = null;

    // 1) Быстрый путь: геодезические координаты вершин уже есть
    //    (`_vertexLonLat` заполняется при сборке геометрии).
    //    ВАЖНО: после батчинга `_vertices2D` обнуляется, поэтому
    //    ориентируемся только на сам массив.
    const arr = this._vertexLonLat;
    ll = this._averageLonLat(arr, arr ? arr.length : 0);
    if (ll) return ll;

    // 2) Own-геометрия ещё не строилась (полигон сразу ушёл в батчер).
    //    Считаем центр прямо из ИСХОДНЫХ колец `_rings` — они всегда есть.
    const rings = this._rings as any;
    if (rings && rings.length) {
        const tmp: Array<[number, number] | null> = [];
        for (let r = 0; r < rings.length; r++) {
            const ring = rings[r];
            if (!ring) continue;
            for (let i = 0; i < ring.length; i++) {
                const nn = this._normalizeCoord(ring[i], this._crs);
                const lonLat = nn.lonLat ?? nn.coord;
                tmp.push(Array.isArray(lonLat)
                    && Number.isFinite(lonLat[0]) && Number.isFinite(lonLat[1])
                    ? [lonLat[0], lonLat[1]] : null);
            }
        }
        ll = this._averageLonLat(tmp, tmp.length);
        if (ll) return ll;
    }

    // 3) Плоская карта (или нет данных): прежний путь через unproject.
    if (!map.globe && this._centroidFromOriginal) {
        const src = this._centroidFromOriginal;
        const conv = typeof map.unprojectToLonLatSafe === 'function'
            ? map.unprojectToLonLatSafe(src.x, src.z)
            : null;
        if (conv && Number.isFinite(conv[0]) && Number.isFinite(conv[1])) ll = [conv[0], conv[1]];
    }
    return ll;
},

/**
 * Среднее lon/lat по массиву вершин с учётом перехода через антимеридиан.
 */
_averageLonLat(arr: Array<[number, number] | null> | null, nPts: number): [number, number] | null {
    if (!arr || nPts <= 0) return null;
    let sx = 0, sy = 0, n = 0;
    let lonRef: number | null = null;
    for (let i = 0; i < nPts; i++) {
        const p = arr[i];
        if (!p) continue;
        if (lonRef === null) lonRef = p[0];
        let dLon = p[0] - lonRef;
        while (dLon > 180) dLon -= 360;
        while (dLon < -180) dLon += 360;
        sx += dLon;
        sy += p[1];
        n++;
    }
    if (n === 0) return null;
    let lon = (lonRef as number) + sx / n;
    while (lon > 180) lon -= 360;
    while (lon < -180) lon += 360;
    return [lon, sy / n];
},

_updateCentroidScreenPos(this: Polygon): void {
        if (this._invalidGeometry) { this._centroidScreenPos = null; return; }
        const map = (this as any)._map;
        if (!map || !this._centroidWorld) { this._centroidScreenPos = null; return; }
        const wgPos = map.worldGroup.position;
        const worldX = this._centroidWorld.x + wgPos.x;
        const worldZ = this._centroidWorld.z + wgPos.z;
        const altitude = (this as any)._altitude;

        let worldY = altitude;
        if (this._altitudeMode === 'clampToGround' && map.hasElevation) {
            const now = performance.now();
            if (now - this._lastCentroidHeightUpdateTime > this._heightUpdateInterval) {
                map.ensureTileForPoint(worldX, worldZ);
                this._cachedCentroidHeight = map.getSurfaceHeightAt(worldX, worldZ);
                this._lastCentroidHeightUpdateTime = now;
            }
            worldY = (this._cachedCentroidHeight ?? 0) + altitude;
        }

        if (!this._avgNodeHeightValid) {
            let sum = 0;
            const n = this._nodeHeights.length;
            for (let i = 0; i < n; i++) sum += this._nodeHeights[i] ?? 0;
            this._avgNodeHeight = n > 0 ? sum / n : 0;
            this._avgNodeHeightValid = true;
        }
        worldY += this._avgNodeHeight;
        worldY += this._minHeight + (this._extruded ? this._height : 0);

        // ГЛОБУС: центр полигона лежит на ЭЛЛИПСОИДЕ, а `_centroidWorld`
        // хранит плоскую пару (x, z). Берём настоящую мировую точку центра
        // через его lon/lat — иначе подпись висит в плоскости экватора.
        let px = worldX, py = worldY + wgPos.y, pz = worldZ;
        if (map.globe && typeof map.projectSurfacePoint === 'function') {
            const ll = this._centroidLonLat();
            if (ll) {
                const v = map.getVec3();
                const surf = map.projectSurfacePoint(ll, 'EPSG:4326', worldY, v);
                if (surf) { px = surf.x; py = surf.y; pz = surf.z; }
            }
        }

        // Глобус: центр за горизонтом (обратная сторона) — подпись скрываем так же,
        // как Marker: иначе она попадает на экран по X/Y и висит на чужой стороне.
        if (map.globe && typeof map.isWorldPointOccluded === 'function'
            && map.isWorldPointOccluded(map.getVec3().set(px, py, pz))) {
            this._centroidScreenPos = null;
            return;
        }

        const screenPos = map.getVec3().set(px, py, pz);
        screenPos.project(map.camera);
        if (screenPos.z > 1 || Math.abs(screenPos.x) > 1 || Math.abs(screenPos.y) > 1) {
            this._centroidScreenPos = null;
        } else {
            const canvas = map.renderer.domElement;
            this._centroidScreenPos = {
                x: (screenPos.x * 0.5 + 0.5) * canvas.clientWidth,
                y: (-screenPos.y * 0.5 + 0.5) * canvas.clientHeight,
            };
        }
    },

    getCenter(this: Polygon): LonLat | null {
        const b = this.getBounds('EPSG:4326');
        if (!b) return null;
        return [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2];
    },

    getBounds(this: Polygon, crs: string | any = 'EPSG:4326'): [LonLat, LonLat] | null {
        const key = typeof crs === 'string' ? crs : (crs?.code ?? 'custom');
        if (this._boundsCache.has(key)) return this._boundsCache.get(key)!;
        const result = this._computeBounds(crs);
        this._boundsCache.set(key, result);
        return result;
    },

_computeBounds(this: Polygon, crs: string | any): [LonLat, LonLat] | null {
    if (!this._rings || !this._rings.length) return null;

    const src = this._crs
        ?? (this._crsCode ? Projections.get(this._crsCode) : Projections.get('EPSG:4326'));
    const dst = typeof crs === 'string' ? Projections.get(crs) : crs;
    if (!src || !dst) return null;

    const sameProjection = src === dst;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let count = 0;

    for (const ring of this._rings) {
        if (!ring) continue;

        for (const pt of ring) {
            if (!pt || pt.length < 2) continue;

            // РќРѕСЂРјР°Р»РёР·СѓРµРј СЃ src, Р° РЅРµ РѕР±СЏР·Р°С‚РµР»СЊРЅРѕ СЃ this._crs:
            // getBounds() РјРѕР¶РµС‚ РІС‹Р·С‹РІР°С‚СЊСЃСЏ РґРѕ attach.
            const nn = this._normalizeCoord(pt, src);

            let x: number, y: number;

            if (nn.lonLat) {
                // 3D ECEF: С‚РѕС‡РЅС‹Рµ РіРµРѕРґРµР·РёС‡РµСЃРєРёРµ РєРѕРѕСЂРґРёРЅР°С‚С‹.
                const conv = dst.fromLonLat(nn.lonLat);
                x = conv[0];
                y = conv[1];
            } else if (sameProjection) {
                x = nn.coord[0];
                y = nn.coord[1];
            } else {
                const conv = dst.fromLonLat(src.toLonLat(nn.coord));
                x = conv[0];
                y = conv[1];
            }

            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            count++;
        }
    }

    if (count === 0 || !isFinite(minX)) return null;
    return [[minX, minY], [maxX, maxY]];
},
getVisualCenter(this: Polygon): LonLat | null {
    if (this._visualCenterCache) return this._visualCenterCache;

    const rings = this._rings;
    if (!rings || !rings.length) return null;

    const src = this._crs
        ?? (this._crsCode ? Projections.get(this._crsCode) : Projections.get('EPSG:4326'));
    if (!src) return null;

    const wgsRings: Array<Array<[number, number]>> = rings.map(r =>
        r.map(pt => {
            const nn = this._normalizeCoord(pt, src);

            // ECEF 3D в†’ С‚РѕС‡РЅС‹Рµ lon/lat.
            // РћР±С‹С‡РЅР°СЏ CRS в†’ src.toLonLat(coord).
            const ll = nn.lonLat ?? src.toLonLat(nn.coord);

            return [ll[0], ll[1]] as [number, number];
        })
    );

    const vc = approxVisualCenter(wgsRings, 0.001);
    if (!vc) return null;

    this._visualCenterCache = vc;
    return this._visualCenterCache;
},

    /**
     * Контур полигона в экранных координатах (CSS-пиксели), по одному массиву
     * на кольцо. Нужен TextManager, чтобы не показывать подпись, которая не
     * помещается внутрь полигона.
     *
     * На глобусе полигон может уходить за горизонт: вершины, которые не
     * проецируются на экран, пропускаются, поэтому контур описывает именно
     * видимую часть.
     *
     * @returns `null`, если полигон не привязан к карте или камера недоступна.
     */
    getScreenPolygonRings(this: Polygon, maxPointsPerRing = 32): Array<Array<{ x: number; y: number }>> | null {
        const map = (this as any)._map;
        if (!map || !this._worldCoords.length) return null;
        const wgPos = map.worldGroup.position;
        const canvas = map.renderer?.domElement;
        if (!canvas) return null;
        const W = canvas.clientWidth, H = canvas.clientHeight;
        if (!(W > 0) || !(H > 0)) return null;
        const v = map.getVec3?.() ?? new THREE.Vector3();
        const altitude = (this as any)._altitude;

        // `_worldCoords` может после контурных вершин содержать Steiner-точки
        // для триангуляции. Для теста вписанности нужна только граница.
        const contourCount = Math.min(
            this._contourVertexCount || this._worldCoords.length,
            this._worldCoords.length,
        );
        const ringStarts = (this._ringStartIndices ?? []).filter((s: number) => s < contourCount);
        if (!ringStarts.length) return null;

        const out: Array<Array<{ x: number; y: number }>> = [];
        for (let r = 0; r < ringStarts.length; r++) {
            const start = ringStarts[r];
            const end = (r + 1 < ringStarts.length) ? ringStarts[r + 1] : contourCount;
            const vertexCount = end - start;
            if (vertexCount < 3) continue;

            // Равномерная выборка по индексу вершин (прежний вариант).
            const ring: Array<{ x: number; y: number }> = [];
            const sampleCount = Math.min(vertexCount, Math.max(8, maxPointsPerRing | 0));
            for (let sample = 0; sample < sampleCount; sample++) {
                const i = start + Math.floor(sample * vertexCount / sampleCount);
                const wc = this._worldCoords[i];
                const y = (this._cachedHeights[i] ?? 0) + altitude;

                let worldPoint: any = null;
                if (map.globe && map.surface && this._vertexLonLat?.[i]
                    && typeof map.projectSurfaceVertex === 'function') {
                    worldPoint = map.projectSurfaceVertex(this._vertexLonLat[i], 'EPSG:4326', y, null, v);
                    if (worldPoint && worldPoint !== v) v.copy(worldPoint);
                } else {
                    v.set(wc[0] + wgPos.x, y + wgPos.y, wc[1] + wgPos.z);
                    worldPoint = v;
                }
                if (!worldPoint) continue;

                if (map.globe && typeof map.isWorldPointOccluded === 'function'
                    && map.isWorldPointOccluded(v)) continue;

                v.project(map.camera);
                if (!(v.z > -1 && v.z < 1)) continue;
                ring.push({
                    x: (v.x * 0.5 + 0.5) * W,
                    y: (-v.y * 0.5 + 0.5) * H,
                });
            }

            // Частичная видимость: видимые точки образуют контур, обрезанная часть
            // клипуется по прямоугольнику экрана (clipRingToRect).
            if (ring.length >= 3) {
                const clipped = clipRingToRect(ring, W, H);
                if (clipped.length >= 3) out.push(clipped);
            }
        }
        return out.length ? out : null;
    },

    /**
     * Внешнее кольцо полигона в виде пар «экранная точка — мировая точка».
     * Нужно раскладке подписи: чтобы привязать букву к миру, достаточно
     * интерполировать между вершинами кольца (без raycast по поверхности).
     * Возвращает null, если контур недоступен.
     */
    getScreenRingPairs(this: Polygon, maxPointsPerRing = 96):
        Array<{ x: number; y: number; wx: number; wy: number; wz: number }> | null {
        const map = (this as any)._map;
        if (!map || !this._worldCoords.length) return null;
        const wgPos = map.worldGroup.position;
        const canvas = map.renderer?.domElement;
        if (!canvas) return null;
        const W = canvas.clientWidth, H = canvas.clientHeight;
        if (!(W > 0) || !(H > 0)) return null;
        const v = map.getVec3?.() ?? new THREE.Vector3();
        const altitude = (this as any)._altitude;

        const contourCount = Math.min(
            this._contourVertexCount || this._worldCoords.length,
            this._worldCoords.length,
        );
        const ringStarts = (this._ringStartIndices ?? []).filter((s: number) => s < contourCount);
        if (!ringStarts.length) return null;

        const start = ringStarts[0];
        const end = (1 < ringStarts.length) ? ringStarts[1] : contourCount;
        const vertexCount = end - start;
        if (vertexCount < 3) return null;

        const out: Array<{ x: number; y: number; wx: number; wy: number; wz: number }> = [];
        const sampleCount = Math.min(vertexCount, Math.max(8, maxPointsPerRing | 0));
        for (let sample = 0; sample < sampleCount; sample++) {
            const i = start + Math.floor(sample * vertexCount / sampleCount);
            const wc = this._worldCoords[i];
            const y = (this._cachedHeights[i] ?? 0) + altitude;

            let wp: any = null;
            if (map.globe && map.surface && this._vertexLonLat?.[i]
                && typeof map.projectSurfaceVertex === 'function') {
                wp = map.projectSurfaceVertex(this._vertexLonLat[i], 'EPSG:4326', y, null, v);
                if (wp && wp !== v) v.copy(wp);
            } else {
                v.set(wc[0] + wgPos.x, y + wgPos.y, wc[1] + wgPos.z);
                wp = v;
            }
            if (!wp) continue;
            if (map.globe && typeof map.isWorldPointOccluded === 'function'
                && map.isWorldPointOccluded(v)) continue;

            const wx = v.x, wy = v.y, wz = v.z;
            v.project(map.camera);
            if (!(v.z > -1 && v.z < 1)) { (this as any)._dbgDepthOut = ((this as any)._dbgDepthOut | 0) + 1; continue; }
            out.push({
                x: (v.x * 0.5 + 0.5) * W,
                y: (-v.y * 0.5 + 0.5) * H,
                wx, wy, wz,
            });
        }
        // Диагностика: сколько вершин отсеяно по глубине / по горизонту.
        (this as any)._dbgRing = {
            samples: sampleCount, kept: out.length,
            depthOut: (this as any)._dbgDepthOut | 0,
        };
        (this as any)._dbgDepthOut = 0;
        // Клип по экрану (как getScreenPolygonRings): раскладка считает по ВИДИМОЙ части
        // полигона, иначе при полигоне, перекрывающем экран, строки выбираются
        // по его полной высоте и уезжают за пределы кадра.
        const clipped = clipPairsToRect(out, W, H);
        return clipped.length >= 3 ? clipped : null;
    },

    getScreenBBox(this: Polygon): { minX: number; minY: number; maxX: number; maxY: number;
                                     width: number; height: number } | null {
        const map = (this as any)._map;
        if (!map || !this._worldCoords.length) return null;
        const wgPos = map.worldGroup.position;
        const canvas = map.renderer.domElement;
        const W = canvas.clientWidth, H = canvas.clientHeight;
        const v = map.getVec3?.() ?? new THREE.Vector3();
        const altitude = (this as any)._altitude;

        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (let i = 0; i < this._worldCoords.length; i++) {
            const wc = this._worldCoords[i];
            const y = this._cachedHeights[i] ?? altitude;
            v.set(wc[0] + wgPos.x, y + wgPos.y, wc[1] + wgPos.z).project(map.camera);
            // Вершина вне камеры по глубине не участвует в вычислении видимой части,
            // но НЕ обнуляет bbox целиком: иначе при частичной обрезке полигона
            // рамка пропадала и fitToPolygon не мог сравнить размер с видимым куском.
            if (v.z <= -1 || v.z >= 1) continue;
            // Отсечение по границам экрана: bbox — это ВИДИМАЯ часть полигона,
            // а не весь полигон в проекции. Без этого рамка «раздувается» до
            // ушедших за кадр вершин, и диаграмма вылезает за пределы полигона.
            const px = Math.max(0, Math.min(W, (v.x * 0.5 + 0.5) * W));
            const py = Math.max(0, Math.min(H, (-v.y * 0.5 + 0.5) * H));
            if (px < minX) minX = px; if (py < minY) minY = py;
            if (px > maxX) maxX = px; if (py > maxY) maxY = py;
        }
        if (!isFinite(minX)) return null;
        return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
    },

        setTooltipOnHover(this: Polygon, on: boolean): Polygon {
        const next = !!on;
        if (this._tooltipOnHover === next) return this;
        this._tooltipOnHover = next;
        const map = (this as any)._map;
        if (map) this._registerInteraction(map);
        return this;
    },
    getTooltipOnHover(this: Polygon): boolean { return this._tooltipOnHover; },
};
