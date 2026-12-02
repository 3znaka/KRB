/**
 * Heatmap — тепловая карта на основе геоданных.
 *
 * Публичный фасад: принимает живую ссылку на слой-источник (маркеры, точки GeoJSON,
 * полилинии, полигоны), метод построения поля и параметры растра. Внутри строит
 * поле (HeatmapSources) и отдаёт его в HeatmapLayer, который занимается мешем,
 * текстурой, проекциями и глобусом.
 *
 * @module Heatmap
 */
import { HeatmapLayer } from './HeatmapLayer.js';
import { HeatmapGrid } from './HeatmapField.js';
import { collectHeatInput, sampleLine } from './HeatmapInput.js';
import { pointsField, polygonCoverField, idwField, countField, hexbinField, } from './HeatmapSources.js';
/** Центроиды полигонов (среднее вершин внешнего кольца) с весом полигона — для idw. */
function polygonCentroids(input) {
    return input.polygons.map(pg => {
        const ring = pg.rings[0] ?? [];
        let x = 0, y = 0;
        for (const [lon, lat] of ring) {
            x += lon;
            y += lat;
        }
        const n = Math.max(1, ring.length);
        return { lon: x / n, lat: y / n, weight: pg.weight };
    });
}
/** Сэмплы внутри полигонов на сетке ~ 0.5° — для count/hexbin (вес делится между сэмплами). */
function polygonSamples(input) {
    const out = [];
    const STEP = 0.5;
    for (const pg of input.polygons) {
        const outer = pg.rings[0] ?? [];
        if (outer.length < 3)
            continue;
        let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
        for (const [lon, lat] of outer) {
            minLon = Math.min(minLon, lon);
            maxLon = Math.max(maxLon, lon);
            minLat = Math.min(minLat, lat);
            maxLat = Math.max(maxLat, lat);
        }
        const inside = [];
        for (let lat = minLat + STEP / 2; lat < maxLat; lat += STEP) {
            for (let lon = minLon + STEP / 2; lon < maxLon; lon += STEP) {
                if (pointInPolygon(lon, lat, outer) && !pg.rings.slice(1).some(h => pointInPolygon(lon, lat, h))) {
                    inside.push([lon, lat]);
                }
            }
        }
        if (!inside.length)
            continue;
        const share = pg.weight / inside.length;
        for (const [lon, lat] of inside)
            out.push({ lon, lat, weight: share });
    }
    return out;
}
/** Точка внутри замкнутого кольца (ray casting). */
function pointInPolygon(lon, lat, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if (((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / (yj - yi) + xi))
            inside = !inside;
    }
    return inside;
}
const DEFAULTS = {
    method: 'kde',
    radius: 300_000,
    cellSize: 50_000,
    power: 2,
    kernel: 'gaussian',
    softness: 0.5,
    resolution: [256, 256],
    dynamic: false,
    blendMode: 'normal',
    opacity: 1,
};
/** Шаг сэмплирования полилиний, метры (точки вдоль линии для KDE). */
const LINE_SAMPLE_STEP_M = 5000;
export class Heatmap {
    _opts;
    _source;
    _layer = null;
    _map = null;
    _unsubscribe = null;
    _pending = false;
    _input = null;
    constructor(options) {
        if (!options || options.source === undefined) {
            throw new Error('Heatmap: options.source обязателен');
        }
        this._opts = {
            ...options,
            method: options.method ?? DEFAULTS.method,
            radius: options.radius ?? DEFAULTS.radius,
            radiusExplicit: options.radius !== undefined,
            cellSize: options.cellSize ?? DEFAULTS.cellSize,
            power: options.power ?? DEFAULTS.power,
            kernel: options.kernel ?? DEFAULTS.kernel,
            softness: options.softness ?? DEFAULTS.softness,
            resolution: options.resolution ?? DEFAULTS.resolution,
            blendMode: options.blendMode ?? DEFAULTS.blendMode,
            opacity: options.opacity ?? DEFAULTS.opacity,
        };
        this._source = options.source;
    }
    /* ==== Жизненный цикл ==== */
    /** Добавляет тепловую карту на карту (как и `layers: [...]`). */
    addTo(map) {
        if (this._map === map)
            return this;
        this.remove();
        this._map = map;
        this._layer = new HeatmapLayer(this._buildLayerOptions());
        this._layer.addTo(map);
        this._subscribe();
        this._rebuildField();
        if (this._opts.dynamic !== false)
            this._subscribeZoom(map);
        return this;
    }
    /* ==== Адаптивный растр: под видимую область и текущий уровень зума ==== */
    _zoomOffs = [];
    _lastLevel = null;
    _chainToken = 0;
    _forceRebuild = false;
    _lastView = null;
    /** Ограничение разрешения адаптивного растра, px по стороне. */
    static ADAPTIVE_CAP = 512;
    _subscribeZoom(map) {
        this._zoomOffs.forEach(off => off());
        this._zoomOffs = [];
        if (!map?.on)
            return;
        const onEnd = () => this._maybeRebuildForView();
        this._zoomOffs.push(map.on('zoomend', onEnd));
        this._zoomOffs.push(map.on('moveend', onEnd));
        this._maybeRebuildForView();
    }
    /** Видимая область в градусах: углы экрана + запас 20%. Null, если не вычисляется. */
    _visibleLonLatBounds() {
        const map = this._map;
        const c = map?.renderer?.domElement;
        if (!c || !map.screenToLonLat)
            return null;
        const raw = [[0, 0], [c.clientWidth, 0], [0, c.clientHeight], [c.clientWidth, c.clientHeight]]
            .map(([x, y]) => map.screenToLonLat(x, y));
        // Углы экрана за пределами мира дают null (луч не попадает на Землю).
        // При мелком масштабе экран шире мира — это не ошибка: видим весь мир по этой оси.
        const corners = raw.filter(Boolean);
        if (corners.length === 0) {
            // Ни один угол не попал на мир: видим весь мир.
            return { lonMin: -180, lonMax: 180, latMin: -85, latMax: 85 };
        }
        let lonMin = Infinity, lonMax = -Infinity, latMin = Infinity, latMax = -Infinity;
        for (const [lon, lat] of corners) {
            lonMin = Math.min(lonMin, lon);
            lonMax = Math.max(lonMax, lon);
            latMin = Math.min(latMin, lat);
            latMax = Math.max(latMax, lat);
        }
        // Если не все углы попали на мир, экран шире мира по соответствующей оси — расширяем до края.
        if (corners.length < raw.length) {
            lonMin = -180;
            lonMax = 180;
            latMin = -85;
            latMax = 85;
        }
        const padLon = (lonMax - lonMin) * 0.2, padLat = (latMax - latMin) * 0.2;
        return {
            lonMin: Math.max(-180, lonMin - padLon), lonMax: Math.min(180, lonMax + padLon),
            latMin: Math.max(-85, latMin - padLat), latMax: Math.min(85, latMax + padLat),
        };
    }
    /**
     * Перестраивает растр, только если сменился дискретный уровень зума или видимая
     * область заметно сдвинулась (> 25% её размера). Иначе старый растр остаётся.
     */
    _maybeRebuildForView() {
        if (!this._layer || !this._map)
            return;
        const zoom = this._map.getZoom?.();
        if (!Number.isFinite(zoom))
            return;
        const level = Math.round(zoom);
        const view = this._visibleLonLatBounds();
        if (!view)
            return;
        const prev = this._lastView;
        const shifted = !prev || (Math.abs(view.lonMin - prev.lonMin) > 0.25 * (prev.lonMax - prev.lonMin) ||
            Math.abs(view.latMin - prev.latMin) > 0.25 * (prev.latMax - prev.latMin));
        // Изменение параметров поля (метод, радиус, степень и т.д.) требует перестройки
        // даже без смены зума и области: иначе сеттер «не срабатывает» до зума.
        const force = this._forceRebuild === true;
        this._forceRebuild = false;
        if (level === this._lastLevel && !shifted && !force)
            return;
        this._lastLevel = level;
        this._lastView = view;
        // Разрешение фиксированное (по умолчанию 256×256); меняется только область покрытия.
        // Стоимость пересчёта постоянна, независимо от масштаба.
        const [w, h] = this._opts.resolution ?? [256, 256];
        // Растр сразу в полном разрешении: грубого прохода нет, так как размер не меняется.
        const chain = (this._chainToken = (this._chainToken ?? 0) + 1);
        this._layer.rebuildAsync({ bounds: view, width: w, height: h, rowsPerTick: 16 })
            .then(() => { if (chain !== this._chainToken)
            return; });
    }
    /** Убирает тепловую карту с карты и отписывается от источника. */
    remove() {
        this._zoomOffs.forEach(off => off());
        this._zoomOffs = [];
        this._unsubscribe?.();
        this._unsubscribe = null;
        if (this._layer)
            this._layer.remove?.();
        this._layer = null;
        this._map = null;
        this._input = null;
        return this;
    }
    /* ==== Источник (живая ссылка) ==== */
    getSource() { return this._source; }
    /** Переключить источник. Подписка переносится на новый слой. */
    setSource(source) {
        this._unsubscribe?.();
        this._unsubscribe = null;
        this._source = source;
        this._subscribe();
        this.refresh();
        return this;
    }
    /** Ручной пересчёт — когда источник менялся без уведомления. */
    refresh() {
        this._rebuildField();
        return this;
    }
    /* ==== Метод и параметры ==== */
    setMethod(method) { return this._set('method', method); }
    getMethod() { return this._opts.method; }
    /** Радиус влияния, метры (kde, idw). */
    setRadius(meters) { return this._set('radius', meters); }
    getRadius() { return this._opts.radius; }
    /** Размер ячейки, метры (count, hexbin). */
    setCellSize(meters) { return this._set('cellSize', meters); }
    /** Степень IDW (1/d^p): больше — локальнее переходы. */
    setPower(power) { return this._set('power', power); }
    getPower() { return this._opts.power; }
    /** Верхний перцентиль шкалы 0..1 (отсекает выбросы сверху, напр. одну крупную точку). */
    setUpperPercentile(p) {
        this._opts.upperPercentile = p;
        // HeatmapLayer читает upperPercentile из своих опций при пересчёте диапазона.
        this._layer?.setColorize(this._opts.mode ?? 'continuous', { upperPercentile: p });
        return this;
    }
    getUpperPercentile() { return this._opts.upperPercentile; }
    getCellSize() { return this._opts.cellSize; }
    setValue(field) { return this._set('value', field); }
    getValue() { return this._opts.value ?? null; }
    setKernel(kernel) { return this._set('kernel', kernel); }
    getKernel() { return this._opts.kernel; }
    /** Мягкость края 0..1 (степень размытия). */
    setSoftness(softness) { return this._set('softness', softness); }
    getSoftness() { return this._opts.softness; }
    setExtent(extent) { return this._set('extent', extent); }
    getExtent() { return this._opts.extent; }
    setResolution(width, height) {
        return this._set('resolution', [width, height]);
    }
    getResolution() { return [...this._opts.resolution]; }
    /* ==== Отображение (без пересчёта поля) ==== */
    setPalette(palette) { return this._style('setPalette', palette, 'palette'); }
    getPalette() { return this._opts.palette; }
    setMode(mode, extra = {}) {
        this._opts = { ...this._opts, mode, ...extra };
        this._layer?.setColorize(mode, extra);
        return this;
    }
    getMode() { return this._opts.mode ?? 'continuous'; }
    setOpacity(v) {
        this._opts.opacity = Math.max(0, Math.min(1, v));
        this._layer?.setOpacity(this._opts.opacity);
        return this;
    }
    getOpacity() { return this._opts.opacity; }
    setBlendMode(mode) {
        this._opts.blendMode = mode;
        this._layer?.setBlendMode?.(mode);
        return this;
    }
    getBlendMode() { return this._opts.blendMode; }
    setVisible(visible) {
        this._layer?.setVisible(visible);
        return this;
    }
    isVisible() { return this._layer?.isVisible() ?? true; }
    /** Текущее поле (сетка значений) — для легенды и отладки. */
    getGrid() { return this._layer?.getGrid() ?? null; }
    getRange() { return this._layer?.getRange() ?? null; }
    /* ==== Внутреннее ==== */
    _set(key, value) {
        this._opts[key] = value;
        this._rebuildField();
        return this;
    }
    _style(setter, value, key) {
        this._opts[key] = value;
        this._layer?.[setter]?.(value);
        return this;
    }
    _subscribe() {
        const src = this._source;
        if (src && typeof src.onChange === 'function') {
            this._unsubscribe = src.onChange(() => this._scheduleRebuild());
        }
    }
    /** Пересчёт не чаще раза за кадр — массовые изменения источника не запускают KDE много раз. */
    _scheduleRebuild() {
        if (this._pending)
            return;
        this._pending = true;
        requestAnimationFrame(() => {
            this._pending = false;
            this._rebuildField();
        });
    }
    /** Собирает вход из источника и обновляет поле слоя. */
    _rebuildField() {
        if (!this._layer)
            return;
        this._input = collectHeatInput(this._source, { valueField: this._opts.value ?? null });
        const bounds = this._resolveExtent(this._input);
        const field = this._buildField(this._input);
        this._refRange = this._computeRefRange(field);
        // Шкала не должна зависеть от того, какой кусок растра сейчас виден: диапазон
        // считается по данным на опорной сетке охвата и фиксируется до смены источника/параметров.
        this._layer.setColorize(this._opts.mode ?? 'continuous', {
            min: this._refRange?.min, max: this._refRange?.max,
        });
        // Адаптивный режим (zoom/move) считает растр асинхронно в _maybeRebuildForView:
        // синхронная перестройка здесь заполняла бы сетку целиком в главном потоке.
        if (this._adaptiveActive()) {
            this._layer.setFieldOnly(field); // только новая функция поля, без заполнения
            this._forceRebuild = true; // изменился параметр/источник — пересчитать сейчас
            this._maybeRebuildForView();
            return;
        }
        const prev = this._layer.getBounds();
        const changed = !prev || prev.lonMin !== bounds.lonMin || prev.lonMax !== bounds.lonMax
            || prev.latMin !== bounds.latMin || prev.latMax !== bounds.latMax;
        if (changed)
            this._layer.setBounds(bounds); // перестраивает сетку с новыми границами
        this._layer.setField(field); // пересчёт поля и текстуры
    }
    _refRange = null;
    /**
     * Диапазон шкалы по данным: значения поля на опорной сетке охвата мира.
     * Не зависит от масштаба и от видимого куска растра, поэтому яркость точки стабильна.
     */
    _computeRefRange(field) {
        const [w, h] = this._opts.resolution ?? [256, 256];
        const grid = new HeatmapGrid({
            lonMin: -180, lonMax: 180, latMin: -85, latMax: 85, width: w, height: h,
        }).fill((lon, lat) => {
            try {
                return field(lon, lat);
            }
            catch {
                return null;
            }
        });
        return grid.range(0, this._opts.upperPercentile);
    }
    /** Динамический режим: растр перестраивается при зуме и панораме (опция dynamic). */
    _adaptiveActive() {
        return this._opts.dynamic !== false;
    }
    /** Строит поле выбранным методом. */
    _buildField(input) {
        const method = this._opts.method;
        const parts = [];
        const pts = this._toHeatPoints(input);
        if (method === 'kde') {
            // Плотность: маркеры и линии (сэмплы) складываются ядром, полигоны — заливкой.
            if (pts.length) {
                parts.push(pointsField(pts, {
                    radiusKm: this._opts.radius / 1000, // внешний API — метры, внутри — км
                    kernel: this._opts.kernel,
                    softness: this._opts.softness,
                    normalize: true,
                    areaWeighted: true,
                }));
            }
            if (input.polygons.length)
                parts.push(polygonCoverField(input.polygons));
        }
        else if (method === 'idw') {
            // Интерполяция значения: полигоны → центроид с их весом (заливка тут не уместна).
            const all = [...pts, ...polygonCentroids(input)];
            if (all.length) {
                // Классический Shepard: радиус не используется, все точки участвуют (как в QGIS).
                parts.push(idwField(all, { power: this._opts.power }));
            }
        }
        else if (method === 'count' || method === 'hexbin') {
            // Накопление по ячейкам: полигоны вносят вес в сэмплы своей площади.
            const all = [...pts, ...polygonSamples(input)];
            if (all.length) {
                const cellKm = this._opts.cellSize / 1000;
                parts.push(method === 'count'
                    ? countField(all, { cellKm, density: this._opts.density })
                    : hexbinField(all, { cellKm, aggregate: this._opts.aggregate }));
            }
        }
        else {
            throw new Error(`Heatmap: неизвестный метод "${method}" (kde | idw | count | hexbin)`);
        }
        return (lon, lat) => {
            let sum = null;
            for (const f of parts) {
                const v = f(lon, lat);
                if (v !== null && Number.isFinite(v))
                    sum = (sum ?? 0) + v;
            }
            return sum;
        };
    }
    /** Точки для KDE: маркеры как есть, линии — сэмплы вдоль линии с долей веса. */
    _toHeatPoints(input) {
        const out = input.points.map(p => ({ lon: p.lon, lat: p.lat, weight: p.weight }));
        for (const line of input.lines) {
            const samples = sampleLine(line.coords, LINE_SAMPLE_STEP_M);
            if (!samples.length)
                continue;
            const share = line.weight / samples.length;
            for (const [lon, lat] of samples)
                out.push({ lon, lat, weight: share });
        }
        return out;
    }
    /** Охват растра в градусах по настройке extent. */
    _resolveExtent(input) {
        const e = this._opts.extent ?? 'features';
        if (e === 'world')
            return { lonMin: -180, lonMax: 180, latMin: -85, latMax: 85 };
        if (typeof e === 'object' && 'lonMin' in e)
            return e;
        // 'features' или { pad }: bbox данных, расширенный на pad (метры → градусы).
        const b = input.bbox;
        if (!b)
            return { lonMin: -180, lonMax: 180, latMin: -85, latMax: 85 };
        const pad = typeof e === 'object' && e.pad ? e.pad : 0;
        const dLat = pad / 111_320;
        const cos = Math.max(0.01, Math.cos(((b.latMin + b.latMax) / 2) * Math.PI / 180));
        const dLon = pad / (111_320 * cos);
        return {
            lonMin: Math.max(-180, b.lonMin - dLon),
            lonMax: Math.min(180, b.lonMax + dLon),
            latMin: Math.max(-85, b.latMin - dLat),
            latMax: Math.min(85, b.latMax + dLat),
        };
    }
    _buildLayerOptions() {
        const o = this._opts;
        const [w, h] = o.resolution;
        return {
            field: () => null, // реальное поле подставляется в _rebuildField через setField
            width: w,
            height: h,
            palette: o.palette,
            mode: o.mode,
            steps: o.steps,
            breaks: o.breaks,
            logScale: o.logScale,
            invert: o.invert,
            min: o.min,
            max: o.max,
            upperPercentile: o.upperPercentile,
            nodataColor: o.nodataColor,
            opacity: o.opacity,
            altitude: o.altitude,
            alwaysOnTop: o.alwaysOnTop,
            title: o.title ?? 'Heatmap',
        };
    }
}
