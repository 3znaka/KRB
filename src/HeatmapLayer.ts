// @ts-nocheck
/**
 * Слой тепловой карты: растеризует произвольное поле в текстуру и натягивает
 * её на поверхность карты — так же, как это делает GeoTiffLayer.
 *
 * Слой не знает, что показывает: он принимает `field(lon, lat) → number|null`
 * и палитру. Источники поля — `HeatmapSources` (искажения, маркеры, полигоны),
 * раскраска — `HeatmapField` (палитры, режимы, лог-шкала).
 *
 * Трансформация на поверхность повторяет проверенный путь GeoTiff:
 *  - плоская карта: вершины сетки через `map.project([lon, lat])`;
 *  - глобус: через `map.projectSurfacePoint(...)` на эллипсоид;
 *  - вершины хранятся относительно центроида, меш кладётся в `worldGroup`;
 *  - треугольники, «перепрыгивающие» разрывы проекции (антимеридиан, лепестки),
 *    отсекаются по длине ребра.
 *
 * @module HeatmapLayer
 */

import { THREE } from './js_TP/tpb.js';
import { SpatialObject } from './SpatialObject.js';
import { applyGapMaskToMaterial } from './PolygonUtils.js';
import {
    HeatmapGrid,
    rasterizeGrid,
} from './HeatmapField.js';

/** Значение поля в точке. */
export type FieldFn = (lon: number, lat: number) => number | null;

export interface HeatmapLayerOptions {
    /** Капители подписей объекта; не задано — глобальная настройка карты. */
    titleCaps?: boolean;
    /** Источник значений: `(lon, lat) → number | null`. */
    field: FieldFn;
    /** Границы сетки в градусах. По умолчанию весь мир −180..180 / −85..85. */
    bounds?: { lonMin: number; lonMax: number; latMin: number; latMax: number };
    /** Ширина сетки, узлов. По умолчанию 256. */
    width?: number;
    /** Высота сетки, узлов. По умолчанию 128. */
    height?: number;

    /** Палитра: имя пресета или массив стопов. По умолчанию 'viridis'. */
    palette?: any;
    /** Режим раскраски: 'continuous' | 'steps' | 'classes'. */
    mode?: 'continuous' | 'steps' | 'classes';
    /** Количество ступеней для 'steps'. */
    steps?: number;
    /** Границы классов для 'classes'. */
    breaks?: number[];
    /** Логарифмическая шкала значений. */
    logScale?: boolean;
    /** Инвертировать палитру. */
    invert?: boolean;
    /** Явный диапазон нормировки вместо автоматического из данных. */
    min?: number;
    max?: number;
    /** Отсечение выбросов при автоматическом диапазоне (0..0.2). */
    percentile?: number;
    /** Верхний перцентиль шкалы (0..1), отдельно от нижнего; экстремумы сверху отсекаются. */
    upperPercentile?: number;
    /** Предел клампинга поля: значения на нём считаются насыщенными и не задают верх шкалы. */
    saturateAt?: number;
    /** Цвет для узлов без данных. */
    nodataColor?: [number, number, number, number];
    /** Режим «повтор узора»: период палитры в единицах значения. См. ColorizeOptions.repeat. */
    repeat?: number;

    /** Непрозрачность слоя 0..1. По умолчанию 1. */
    opacity?: number;
    /** Высота над поверхностью, метры. По умолчанию 0. */
    altitude?: number;
    /** Показывать поверх всех слоёв. */
    alwaysOnTop?: boolean;
    /** Разрешение меша вдоль каждой оси. По умолчанию 64. */
    segments?: number;
    /** Заголовок слоя (для подписи). */
    title?: string;
}

export class HeatmapLayer extends SpatialObject {
    constructor(options: HeatmapLayerOptions) {
        super();
        if (typeof options?.field !== 'function') {
            throw new Error('HeatmapLayer: options.field должен быть функцией (lon, lat) → number|null');
        }
        this._opts = { ...options };
        this._titleCaps = options.titleCaps ?? null;
        this._field = options.field;
        this._grid = null;
        this._asyncToken = 0;
        this._range = null;
        this._texture = null;
        this._mesh = null;
        this._group = new THREE.Group();
        this._needsRebuild = true;
        this._width = options.width ?? 256;
        this._height = options.height ?? 128;
        this._opacity = options.opacity ?? 1;
        this._blendMode = options.blendMode ?? 'normal';
        this._altitude = options.altitude ?? 0;
        this._segments = options.segments ?? 64;
        this.title = options.title ?? 'Heatmap';

        this._bounds = normaliseBounds(options.bounds);
    }

    /* ==== Публичный API ==== */

    /** Заменить источник данных (например, другую метрику искажений). */
    setField(field: FieldFn): this {
        if (typeof field !== 'function') return this;
        this._field = field;
        this._needsRebuild = true;
        if (this._map) this._rebuild();
        return this;
    }

    /** Только заменить функцию поля, без синхронного заполнения сетки (для асинхронного пути). */
    setFieldOnly(field: FieldFn): this {
        if (typeof field !== 'function') return this;
        this._field = field;
        return this;
    }

    /** Новые границы сетки (охват растра). Меш и текстура перестраиваются. */
    setBounds(bounds: { lonMin: number; lonMax: number; latMin: number; latMax: number }): this {
        this._bounds = normaliseBounds(bounds);
        this._needsRebuild = true;
        if (this._map) this._rebuild();
        return this;
    }

    /** Режим наложения: 'normal' | 'multiply' | 'screen' | 'add'. */
    setBlendMode(mode: 'normal' | 'multiply' | 'screen' | 'add'): this {
        this._blendMode = mode;
        if (this._material) {
            applyBlend(this._material, mode);
            this._material.needsUpdate = true;
        }
        return this;
    }

    getBlendMode(): 'normal' | 'multiply' | 'screen' | 'add' { return this._blendMode; }

    /** Сменить палитру. */
    setPalette(palette: any): this {
        this._opts.palette = palette;
        this._needsRebuild = true;
        if (this._map) this._rebuild();
        return this;
    }

    /** Сменить режим раскраски. */
    setColorize(mode: 'continuous' | 'steps' | 'classes', extra: any = {}): this {
        this._opts.mode = mode;
        Object.assign(this._opts, extra);
        this._needsRebuild = true;
        if (this._map) this._rebuild();
        return this;
    }

    /** Явно задать диапазон (иначе считается по данным). */
    setRange(min: number, max: number): this {
        if (!Number.isFinite(min) || !Number.isFinite(max) || !(max > min)) return this;
        this._opts.min = min;
        this._opts.max = max;
        if (!this._map) return this;
        // Достаточно перекрасить текстуру — геометрия не меняется.
        if (this._grid) {
            this._range = { min, max };
            this._buildTexture();
        } else {
            this._rebuild();
        }
        return this;
    }

    /** Снять явный диапазон и вернуться к автоподбору по данным. */
    clearRange(): this {
        this._opts.min = undefined;
        this._opts.max = undefined;
        if (!this._map) return this;
        if (this._grid) {
            this._range = this._resolveRange();
            this._buildTexture();
        } else {
            this._rebuild();
        }
        return this;
    }

    /**
     * Шаг повтора узора (период палитры в единицах значения). Меняет только раскраску
     * текстуры: поле и геометрия не пересчитываются. undefined / ≤ 0 — обычная шкала.
     */
    setRepeat(step: number | undefined): this {
        this._opts.repeat = step !== undefined && step > 0 ? step : undefined;
        if (this._grid && this._map) {
            this._buildTexture();
        }
        return this;
    }

    /** Разрешение сетки. */
    setResolution(width: number, height: number): this {
        this._width = Math.max(2, Math.floor(width));
        this._height = Math.max(2, Math.floor(height));
        this._needsRebuild = true;
        if (this._map) this._rebuild();
        return this;
    }

    setOpacity(v: number): this {
        this._opacity = Math.max(0, Math.min(1, v));
        if (this._material) {
            this._material.opacity = this._opacity;
            // Всегда прозрачный проход: при transparent=false материал уходит в непрозрачную
            // очередь и при opacity=1 перестаёт корректно смешиваться с подложкой (и с режимами
            // наложения). Непрозрачность задаёт сам material.opacity.
            this._material.transparent = true;
            this._material.needsUpdate = true;
        }
        return this;
    }

    getOpacity(): number { return this._opacity; }

    /** Текущая сетка значений (для легенды, проверок, экспорта). */
    getGrid(): HeatmapGrid | null { return this._grid; }

    /** Автоматически вычисленный (или заданный) диапазон значений. */
    getRange(): { min: number; max: number } | null { return this._range; }

    /** Угловые точки сетки в градусах — для построения легенды. */
    getBounds() { return { ...this._bounds }; }

    /* ==== Жизненный цикл (хуки SpatialObject) ==== */

    /** Вызывается при присоединении к карте — здесь строим текстуру и меш. */
    _onAttached(map) {
        if (map?.worldGroup) map.worldGroup.add(this._group);
        this._rebuild();
        this._isVisible = true;
        // Graticule может появиться на карте позже (порядок добавления слоёв).
        // Тогда маска у уже созданного материала должна включиться — переприменяем
        // на следующем кадре, когда слои карты уже собраны.
        requestAnimationFrame(() => this._refreshGapMask());
    }

    /** Переприменяет stencil-маску сетки к материалу (без пересоздания меша). */
    _refreshGapMask() {
        if (!this._map || !this._material) return;
        applyGapMaskToMaterial(this._material, this._map);
        this._material.needsUpdate = true;
    }

    /** Вызывается при отвязке от карты. */
    _teardown() {
        this._disposeMesh();
        if (this._texture) { this._texture.dispose(); this._texture = null; }
        if (this._group?.parent) this._group.parent.remove(this._group);
    }

    /** Скрытие объекта (видимость слоя). */
    _applyHidden() {
        if (this._mesh) this._mesh.visible = false;
    }

    /**
     * Показ слоя. База вызывает только `_applyHidden`, поэтому показ
     * повторяем здесь же и переопределяем setVisible.
     */
    setVisible(visible) {
        super.setVisible(visible);
        if (this._mesh) this._mesh.visible = !!visible;
        return this;
    }

    /** Тип подписи: у тепловой карты собственной подписи нет. */
    getLabelType() { return 'heatmap'; }

    addTo(map) {
        if (this._map === map && this._layer) return this;
        super.addTo(map);
        return this;
    }

    removeFromMap() { this.remove(); }

    /* ==== Построение ==== */

    /** Заново считает поле и перестраивает меш. */
    _rebuild() {
        const map = this._map;
        if (!map) return;

        const b = this._bounds;
        this._grid = new HeatmapGrid({
            lonMin: b.lonMin, lonMax: b.lonMax,
            latMin: b.latMin, latMax: b.latMax,
            width: this._width, height: this._height,
        }).fill((lon, lat) => {
            try { return this._field(lon, lat); } catch { return null; }
        });

        this._range = this._resolveRange();
        this._buildTexture();
        this._buildMesh();
    }

    /**
     * Асинхронная перестройка: новая сетка заполняется порциями строк в фоне.
     * Старый растр остаётся на экране, пока новый не готов; затем подмена одним
     * присваиванием (атомарно для рендера). Пересчёт отменяется, если пришёл новый запрос.
     */
    rebuildAsync(opts: { bounds?: any; width?: number; height?: number; rowsPerTick?: number } = {}): Promise<void> {
        const token = (this._asyncToken = (this._asyncToken ?? 0) + 1);
        const b = opts.bounds ? normaliseBounds(opts.bounds) : this._bounds;
        const w = Math.max(2, Math.floor(opts.width ?? this._width));
        const h = Math.max(2, Math.floor(opts.height ?? this._height));
        const rowsPerTick = Math.max(1, opts.rowsPerTick ?? 16);

        const grid = new HeatmapGrid({
            lonMin: b.lonMin, lonMax: b.lonMax,
            latMin: b.latMin, latMax: b.latMax,
            width: w, height: h,
        });
        return new Promise<void>((resolve) => {
            let y = 0;
            const step = () => {
                if (token !== this._asyncToken) return resolve();   // устарел — отменён новым запросом
                grid.fillRows((lon, lat) => {
                    try { return this._field(lon, lat); } catch { return null; }
                }, y, y + rowsPerTick);
                y += rowsPerTick;
                if (y < h) { setTimeout(step, 0); return; }
                // Готово: атомарная подмена сетки, диапазона и текстуры.
                this._bounds = b;
                this._width = w;
                this._height = h;
                this._grid = grid;
                this._range = this._resolveRange();
                this._buildTexture();
                this._buildMesh();
                resolve();
            };
            setTimeout(step, 0);
        });
    }

    _resolveRange(): { min: number; max: number } | null {
        const o = this._opts;
        if (Number.isFinite(o.min) && Number.isFinite(o.max) && o.max > o.min) {
            return { min: o.min, max: o.max };
        }
        return this._grid ? this._grid.range(o.percentile ?? 0, o.upperPercentile, o.saturateAt) : null;
    }

    _colorizeOptions() {
        const o = this._opts;
        return {
            palette: o.palette ?? 'viridis',
            mode: o.mode ?? 'continuous',
            steps: o.steps,
            breaks: o.breaks,
            logScale: o.logScale,
            invert: o.invert,
            nodataColor: o.nodataColor,
            repeat: o.repeat,
        };
    }

    _buildTexture() {
        if (!this._grid) return;
        const { width, height } = this._grid;
        // Альфа запекается в текстуру не для прозрачности слоя (её задаёт
        // материал), а для «дыр» без данных.
        const rgba = rasterizeGrid(this._grid, this._range, this._colorizeOptions(), 1);

        if (!this._texture) {
            this._texture = this._makeTexture(rgba, width, height);
        } else if (this._texture.image.width !== width || this._texture.image.height !== height) {
            this._texture.dispose();
            this._texture = this._makeTexture(rgba, width, height);
        } else {
            this._texture.image.data = rgba;
        }
        this._texture.needsUpdate = true;
    }

    /**
     * Текстура из RGBA-байтов.
     *
     * Цвета палитры — обычные sRGB-значения (как в CSS). Без явного
     * `colorSpace = SRGBColorSpace` Three считает данные линейными и при
     * выводе с `renderer.outputColorSpace = SRGBColorSpace` ещё раз
     * применяет sRGB-кодировку — цвета светлеют и расходятся с легендой.
     */
    _makeTexture(rgba, width, height) {
        const tex = new THREE.DataTexture(rgba, width, height, THREE.RGBAFormat);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.magFilter = THREE.LinearFilter;
        tex.minFilter = THREE.LinearFilter;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.generateMipmaps = false;
        tex.needsUpdate = true;
        return tex;
    }

    _isGlobe() {
        return this._map?.globe === true && !!this._map?.surface;
    }

    /**
     * [lon, lat] → точка на поверхности, локальные координаты worldGroup.
     * Единый путь с маркерами и остальными слоями: projectSurfacePoint. Собственный
     * перевод через map.project давал постоянный сдвиг по вертикали (знак оси Z).
     */
    _lonLatToWorld(lon, lat) {
        const map = this._map;
        const maxLat = map.projection?.maxLatDeg ?? null;
        if (maxLat !== null) lat = Math.max(-maxLat, Math.min(maxLat, lat));
        const out = new THREE.Vector3();
        const p = map.projectSurfacePoint([lon, lat], 'EPSG:4326', this._altitude, out);
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) return null;
        // projectSurfacePoint отдаёт МИРОВЫЕ координаты; меш живёт в worldGroup.
        const wg = map.worldGroup?.position;
        return wg ? out.clone().sub(new THREE.Vector3(wg.x, wg.y, wg.z)) : out.clone();
    }

    /** [lon, lat] → точка на эллипсоиде (глобус), локальные координаты worldGroup. */
    _lonLatToSurface(lon, lat) {
        return this._lonLatToWorld(lon, lat);
    }

    _buildMesh() {
        const map = this._map;
        if (!map || !this._texture) return;

        this._disposeMesh();

        const seg = Math.max(2, Math.min(256, Math.floor(this._segments)));
        const grid = seg + 1;
        const count = grid * grid;
        const b = this._bounds;
        const globe = this._isGlobe();

        const geometry = new THREE.PlaneGeometry(1, 1, seg, seg);
        const posAttr = geometry.attributes.position;

        // 1) Считаем мировые вершины сетки.
        const verts = new Array(count);
        let cx = 0, cy = 0, cz = 0, nv = 0;

        for (let j = 0; j < grid; j++) {
            // v = 0 — юг (низ текстуры), v = 1 — север.
            const lat = b.latMin + (b.latMax - b.latMin) * (j / seg);
            for (let i = 0; i < grid; i++) {
                const lon = b.lonMin + (b.lonMax - b.lonMin) * (i / seg);
                const idx = j * grid + i;
                const p = globe ? this._lonLatToSurface(lon, lat) : this._lonLatToWorld(lon, lat);
                verts[idx] = p;
                if (p) { cx += p.x; cy += p.y; cz += p.z; nv++; }
            }
        }
        if (nv === 0) { geometry.dispose(); return; }

        const centroid = new THREE.Vector3(cx / nv, cy / nv, cz / nv);

        // 2) Локальные координаты относительно центроида.
        const valid = new Uint8Array(count);
        for (let idx = 0; idx < count; idx++) {
            const p = verts[idx];
            if (p) {
                posAttr.setXYZ(idx, p.x - centroid.x, p.y - centroid.y, p.z - centroid.z);
                valid[idx] = 1;
            } else {
                posAttr.setXYZ(idx, 0, 0, 0);
            }
        }

        // 3) Индексы с отсечкой рёбер через разрывы проекции.
        const worldSize = map.WORLD_SIZE || 40075016.68557849;
        const maxEdge2 = (0.22 * worldSize) ** 2;
        const d2 = (a, bb) => {
            const dx = posAttr.getX(a) - posAttr.getX(bb);
            const dy = posAttr.getY(a) - posAttr.getY(bb);
            const dz = posAttr.getZ(a) - posAttr.getZ(bb);
            return dx * dx + dy * dy + dz * dz;
        };
        const indices = [];
        const tryTri = (a, bb, c) => {
            if (!valid[a] || !valid[bb] || !valid[c]) return;
            // На глобусе метрика не плоская — отсечку по длине не применяем.
            if (!globe && (d2(a, bb) > maxEdge2 || d2(bb, c) > maxEdge2 || d2(c, a) > maxEdge2)) return;
            indices.push(a, bb, c);
        };
        for (let j = 0; j < seg; j++) {
            for (let i = 0; i < seg; i++) {
                const a = i + grid * j;
                const bb = i + grid * (j + 1);
                const c = i + 1 + grid * (j + 1);
                const d = i + 1 + grid * j;
                tryTri(a, bb, d);
                tryTri(bb, c, d);
            }
        }
        if (indices.length > 0) {
            const Arr = count > 65535 ? Uint32Array : Uint16Array;
            geometry.setIndex(new THREE.BufferAttribute(new Arr(indices), 1));
        }

        // UV: строка сетки j (от latMin к latMax) ↔ v = j/seg. PlaneGeometry задаёт
        // v = 1 − iy/seg (первый ряд — верх), что переворачивает растр относительно
        // широт и смещает пятна по вертикали. Переназначаем UV под наш порядок строк.
        const uvAttr = geometry.attributes.uv;
        for (let j = 0; j < grid; j++) {
            for (let i = 0; i < grid; i++) {
                const idx = j * grid + i;
                uvAttr.setXY(idx, i / seg, j / seg);
            }
        }
        uvAttr.needsUpdate = true;

        posAttr.needsUpdate = true;
        geometry.computeVertexNormals();
        geometry.computeBoundingSphere();

        const onTop = this._opts.alwaysOnTop === true;
        this._material = new THREE.MeshBasicMaterial({
            map: this._texture,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: this._opacity,
            depthTest: !onTop,
            depthWrite: false,
            polygonOffset: !onTop,
            polygonOffsetFactor: -1,
            polygonOffsetUnits: -1,
        });
        applyBlend(this._material, this._blendMode);
        // Обрезка stencil-маской сетки (Graticule), как у остальных слоёв.
        applyGapMaskToMaterial(this._material, this._map);

        this._mesh = new THREE.Mesh(geometry, this._material);
        this._mesh.renderOrder = onTop ? 999 : 1;

        this._group.clear();
        this._group.add(this._mesh);
        this._group.position.copy(centroid);
        this._geometry = geometry;
        this._needsRebuild = false;
    }

    _disposeMesh() {
        if (this._mesh) {
            if (this._mesh.parent) this._mesh.parent.remove(this._mesh);
            this._mesh = null;
        }
        if (this._geometry) { this._geometry.dispose(); this._geometry = null; }
        if (this._material) { this._material.dispose(); this._material = null; }
    }
}

/**
 * Применяет режим наложения к материалу. `screen` — кастомный blending:
 * итог = src + dst·(1 − src) (Three: blendSrc = One, blendDst = OneMinusSrcColor).
 */
function applyBlend(material, mode) {
    switch (mode) {
        case 'multiply':
            material.blending = THREE.MultiplyBlending;
            break;
        case 'screen':
            material.blending = THREE.CustomBlending;
            material.blendEquation = THREE.AddEquation;
            material.blendSrc = THREE.OneFactor;
            material.blendDst = THREE.OneMinusSrcColorFactor;
            break;
        case 'add':
            material.blending = THREE.AdditiveBlending;
            break;
        default:
            material.blending = THREE.NormalBlending;
    }
}

function normaliseBounds(b) {
    if (!b) return { lonMin: -180, lonMax: 180, latMin: -85, latMax: 85 };
    const lonMin = Number.isFinite(b.lonMin) ? b.lonMin : -180;
    const lonMax = Number.isFinite(b.lonMax) ? b.lonMax : 180;
    let latMin = Number.isFinite(b.latMin) ? b.latMin : -85;
    let latMax = Number.isFinite(b.latMax) ? b.latMax : 85;
    if (latMin > latMax) [latMin, latMax] = [latMax, latMin];
    return { lonMin, lonMax, latMin, latMax };
}