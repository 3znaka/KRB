/** Класс GeoJSONLayer; типы и хелперы — в GeojsonUtils.ts (реэкспорт ниже). */
import { Layer } from './Layers.js';
import { getAutoCoins, resolveDiagramUnitPx, MIN_COIN_DIAMETER_PX } from './DiagramTypes.js';
import { calculateBreaks, makeBreaksPretty, getClassIndex } from './Classification.js';
import { resolveColorRamp, invertColorRamp, sampleColorRamp } from './ColorRamps.js';
import { buildDiagramLegend, buildChoroplethLegend, buildDiagram3DLegend, } from './Legend.js';
import { Projections } from './Projections.js';
import { SpatialObject } from './SpatialObject.js';
import { geometryMetrics } from './Geodesy.js';
import { compileObjectFilter, mapboxToJsExpr, compileFilterExpression, FilterSyntaxError, resolveStyle, normalizeStyle, expandDiagramFields, assertStyleHasBy, interpolateStyle, evaluateValueExpression, getTitle, getTooltip, parseIconSize, parseSizeSpec, parsePair, parseTriple, asNumber, } from './GeojsonUtils.js';
import { PointsMixin } from './GeojsonPoints.js';
import { ShapesMixin } from './GeojsonShapes.js';
import { VectorsMixin } from './GeojsonVectors.js';
import { DotsMixin } from './GeojsonDotsMixin.js';
// Реэкспорт типов/констант/хелперов — сохраняет все текущие импорты.
export * from './GeojsonUtils.js';
// =====================================================================
// GeoJSONLayer
// =====================================================================
/** Число фич, строящихся за один кадр. */
const PARSE_CHUNK_SIZE = 12;
export class GeoJSONLayer extends Layer {
    url = null;
    data = null;
    crs = null;
    tooltipOnHover = false;
    legend = null;
    extendAntarctica = false;
    choropleth = null;
    _choroplethBreaks = [];
    _choroplethRamp = null;
    diagram3D = null;
    diagram3DToOptions = null;
    onEachDiagram3D = null;
    _diagram3DAuto = null;
    _diagramAuto = null;
    _diagramCoins = null;
    featureFilter = null;
    filterSpec = null;
    filterExpression = null;
    onEachFeature = null;
    style = null;
    titleField = null;
    /** Брать подпись из props.title/name без titleField (по умолчанию выключено). */
    titleFallback = false;
    pointToOptions = null;
    point3DToOptions = null;
    lineToOptions = null;
    polygonToOptions = null;
    polygon3DToOptions = null;
    vectorToOptions = null;
    legendToOptions = null;
    diagramLegendToOptions = null;
    tooltip = null;
    /** @deprecated Используйте `tooltip: '{fieldName}'`. */
    tooltipField = null;
    diagram = null;
    diagramToOptions = null;
    onEachDiagram = null;
    dots = null;
    dotsToOptions = null;
    onEachDots = null;
    defaultIconUrl = 'marker.png';
    defaultIconSize = [16, 16];
    defaultAnchor = [0.5, 1.0];
    default3DPrimitiveType = 'box';
    default3DSize = [100, 100, 100];
    default3DAnchor = [0.5, 0, 0.5];
    default3DAltitude = 0;
    default3DAltitudeMode = 'clampToGround';
    defaultLineColor = '#3388ff';
    defaultLineWidth = 2;
    defaultLineOpacity = 1;
    defaultLineAltitudeMode = 'absolute';
    defaultLineAltitude = 10;
    // undefined = «не задано»: тогда полилиния сама включит depth на глобусе.
    defaultLineDepthTest = undefined;
    defaultLineDepthWrite = undefined;
    defaultLineMinZoom = -Infinity;
    defaultLineMaxZoom = Infinity;
    defaultVectorColor = '#3388ff';
    defaultVectorWidth = 2;
    defaultVectorOpacity = 1;
    defaultVectorArrowSize = 10;
    defaultVectorArrowSizeMode = 'px';
    defaultVectorHeightScale = 1;
    defaultVectorAltitude = 0;
    defaultVectorAltitudeMode = 'absolute';
    defaultVectorDepthTest = false;
    defaultVectorDepthWrite = false;
    defaultVectorMinZoom = -Infinity;
    defaultVectorMaxZoom = Infinity;
    defaultVectorSimplify = true;
    defaultVectorSimplifyTolerance = 0.5;
    defaultVectorSimplifyZoomBucket = 1;
    defaultFillColor = '#3388ff';
    defaultFillOpacity = 0.5;
    defaultStrokeColor = '#000000';
    defaultStrokeWidth = 2;
    defaultStrokeOpacity = 1;
    defaultPolygonAltitudeMode = 'absolute';
    defaultPolygonAltitude = 10;
    defaultPolygonDepthTest = undefined;
    defaultPolygonDepthWrite = undefined;
    defaultPolygonMinZoom = -Infinity;
    defaultPolygonMaxZoom = Infinity;
    defaultPolygonExtruded = false;
    /** Режим подписи полигонов по умолчанию: 'point' | 'inside' (см. PolygonOptions.labelMode). */
    defaultPolygonLabelMode = 'point';
    defaultPolygonLabelOptions = null;
    /** Алгоритм триангуляции заливки полигонов слоя: 'auto' | 'earcut' | 'cdt2d' (см. PolygonOptions.triangulator). */
    defaultPolygonTriangulator = 'auto';
    defaultSplitSelfIntersections = false;
    // ── Простые имена опций полигонов (без префикса default). ──
    // Геттеры/сеттеры поверх внутренних полей default*: значения те же,
    // старые имена продолжают работать.
    get fill() { return this.defaultFillColor; }
    set fill(v) { this.defaultFillColor = v; }
    get fillOpacity() { return this.defaultFillOpacity; }
    set fillOpacity(v) { this.defaultFillOpacity = v; }
    get stroke() { return this.defaultStrokeColor; }
    set stroke(v) { this.defaultStrokeColor = v; }
    get strokeWidth() { return this.defaultStrokeWidth; }
    set strokeWidth(v) { this.defaultStrokeWidth = v; }
    get strokeOpacity() { return this.defaultStrokeOpacity; }
    set strokeOpacity(v) { this.defaultStrokeOpacity = v; }
    get labelMode() { return this.defaultPolygonLabelMode; }
    set labelMode(v) { this.defaultPolygonLabelMode = v; }
    get labelOptions() { return this.defaultPolygonLabelOptions; }
    set labelOptions(v) { this.defaultPolygonLabelOptions = v; }
    // ── Простые имена опций линий. ──
    get lineColor() { return this.defaultLineColor; }
    set lineColor(v) { this.defaultLineColor = v; }
    get lineWidth() { return this.defaultLineWidth; }
    set lineWidth(v) { this.defaultLineWidth = v; }
    get lineOpacity() { return this.defaultLineOpacity; }
    set lineOpacity(v) { this.defaultLineOpacity = v; }
    get lineAltitudeMode() { return this.defaultLineAltitudeMode; }
    set lineAltitudeMode(v) { this.defaultLineAltitudeMode = v; }
    get lineAltitude() { return this.defaultLineAltitude; }
    set lineAltitude(v) { this.defaultLineAltitude = v; }
    get lineDepthTest() { return this.defaultLineDepthTest; }
    set lineDepthTest(v) { this.defaultLineDepthTest = v; }
    get lineDepthWrite() { return this.defaultLineDepthWrite; }
    set lineDepthWrite(v) { this.defaultLineDepthWrite = v; }
    get lineMinZoom() { return this.defaultLineMinZoom; }
    set lineMinZoom(v) { this.defaultLineMinZoom = v; }
    get lineMaxZoom() { return this.defaultLineMaxZoom; }
    set lineMaxZoom(v) { this.defaultLineMaxZoom = v; }
    // ── Простые имена опций векторов. ──
    get vectorColor() { return this.defaultVectorColor; }
    set vectorColor(v) { this.defaultVectorColor = v; }
    get vectorWidth() { return this.defaultVectorWidth; }
    set vectorWidth(v) { this.defaultVectorWidth = v; }
    get vectorOpacity() { return this.defaultVectorOpacity; }
    set vectorOpacity(v) { this.defaultVectorOpacity = v; }
    get vectorArrowSize() { return this.defaultVectorArrowSize; }
    set vectorArrowSize(v) { this.defaultVectorArrowSize = v; }
    get vectorArrowSizeMode() { return this.defaultVectorArrowSizeMode; }
    set vectorArrowSizeMode(v) { this.defaultVectorArrowSizeMode = v; }
    get vectorHeightScale() { return this.defaultVectorHeightScale; }
    set vectorHeightScale(v) { this.defaultVectorHeightScale = v; }
    get vectorAltitude() { return this.defaultVectorAltitude; }
    set vectorAltitude(v) { this.defaultVectorAltitude = v; }
    get vectorAltitudeMode() { return this.defaultVectorAltitudeMode; }
    set vectorAltitudeMode(v) { this.defaultVectorAltitudeMode = v; }
    get vectorDepthTest() { return this.defaultVectorDepthTest; }
    set vectorDepthTest(v) { this.defaultVectorDepthTest = v; }
    get vectorDepthWrite() { return this.defaultVectorDepthWrite; }
    set vectorDepthWrite(v) { this.defaultVectorDepthWrite = v; }
    get vectorMinZoom() { return this.defaultVectorMinZoom; }
    set vectorMinZoom(v) { this.defaultVectorMinZoom = v; }
    get vectorMaxZoom() { return this.defaultVectorMaxZoom; }
    set vectorMaxZoom(v) { this.defaultVectorMaxZoom = v; }
    get vectorSimplify() { return this.defaultVectorSimplify; }
    set vectorSimplify(v) { this.defaultVectorSimplify = v; }
    get vectorSimplifyTolerance() { return this.defaultVectorSimplifyTolerance; }
    set vectorSimplifyTolerance(v) { this.defaultVectorSimplifyTolerance = v; }
    get vectorSimplifyZoomBucket() { return this.defaultVectorSimplifyZoomBucket; }
    set vectorSimplifyZoomBucket(v) { this.defaultVectorSimplifyZoomBucket = v; }
    // ── Простые имена опций точек. ──
    get pointIconUrl() { return this.defaultIconUrl; }
    set pointIconUrl(v) { this.defaultIconUrl = v; }
    get pointIconSize() { return this.defaultIconSize; }
    set pointIconSize(v) { this.defaultIconSize = v; }
    get pointAnchor() { return this.defaultAnchor; }
    set pointAnchor(v) { this.defaultAnchor = v; }
    // ── Простые имена опций полигонов (высота, зум, 3D). ──
    get polygonAltitudeMode() { return this.defaultPolygonAltitudeMode; }
    set polygonAltitudeMode(v) { this.defaultPolygonAltitudeMode = v; }
    get polygonAltitude() { return this.defaultPolygonAltitude; }
    set polygonAltitude(v) { this.defaultPolygonAltitude = v; }
    get polygonDepthTest() { return this.defaultPolygonDepthTest; }
    set polygonDepthTest(v) { this.defaultPolygonDepthTest = v; }
    get polygonDepthWrite() { return this.defaultPolygonDepthWrite; }
    set polygonDepthWrite(v) { this.defaultPolygonDepthWrite = v; }
    get polygonMinZoom() { return this.defaultPolygonMinZoom; }
    set polygonMinZoom(v) { this.defaultPolygonMinZoom = v; }
    get polygonMaxZoom() { return this.defaultPolygonMaxZoom; }
    set polygonMaxZoom(v) { this.defaultPolygonMaxZoom = v; }
    get polygonExtruded() { return this.defaultPolygonExtruded; }
    set polygonExtruded(v) { this.defaultPolygonExtruded = v; }
    get polygonHeight() { return this.defaultPolygonHeight; }
    set polygonHeight(v) { this.defaultPolygonHeight = v; }
    get polygonMinHeight() { return this.defaultPolygonMinHeight; }
    set polygonMinHeight(v) { this.defaultPolygonMinHeight = v; }
    get titleCaps() { return this.defaultTitleCaps; }
    set titleCaps(v) { this.defaultTitleCaps = v; }
    get polygon3DPrimitiveType() { return this.defaultPolygon3DPrimitiveType; }
    set polygon3DPrimitiveType(v) { this.defaultPolygon3DPrimitiveType = v; }
    get polygon3DSize() { return this.defaultPolygon3DSize; }
    set polygon3DSize(v) { this.defaultPolygon3DSize = v; }
    get polygon3DAnchor() { return this.defaultPolygon3DAnchor; }
    set polygon3DAnchor(v) { this.defaultPolygon3DAnchor = v; }
    get polygon3DAltitude() { return this.defaultPolygon3DAltitude; }
    set polygon3DAltitude(v) { this.defaultPolygon3DAltitude = v; }
    get polygon3DAltitudeMode() { return this.defaultPolygon3DAltitudeMode; }
    set polygon3DAltitudeMode(v) { this.defaultPolygon3DAltitudeMode = v; }
    get polygon3DFit() { return this.defaultPolygon3DFit; }
    set polygon3DFit(v) { this.defaultPolygon3DFit = v; }
    get polygon3DTurns() { return this.defaultPolygon3DRotate; }
    set polygon3DTurns(v) { this.defaultPolygon3DRotate = v; }
    get polygon3DModelUrl() { return this.defaultPolygon3DModelUrl; }
    set polygon3DModelUrl(v) { this.defaultPolygon3DModelUrl = v; }
    get polygon3DDepthTest() { return this.defaultPolygon3DDepthTest; }
    set polygon3DDepthTest(v) { this.defaultPolygon3DDepthTest = v; }
    get polygon3DDepthWrite() { return this.defaultPolygon3DDepthWrite; }
    set polygon3DDepthWrite(v) { this.defaultPolygon3DDepthWrite = v; }
    get point3DPrimitiveType() { return this.default3DPrimitiveType; }
    set point3DPrimitiveType(v) { this.default3DPrimitiveType = v; }
    get point3DSize() { return this.default3DSize; }
    set point3DSize(v) { this.default3DSize = v; }
    get point3DAnchor() { return this.default3DAnchor; }
    set point3DAnchor(v) { this.default3DAnchor = v; }
    get point3DAltitude() { return this.default3DAltitude; }
    set point3DAltitude(v) { this.default3DAltitude = v; }
    get point3DAltitudeMode() { return this.default3DAltitudeMode; }
    set point3DAltitudeMode(v) { this.default3DAltitudeMode = v; }
    /** Капители для подписей объектов слоя по умолчанию (null — глобальная настройка карты). */
    defaultTitleCaps = null;
    defaultPolygonHeight = 0;
    defaultPolygonMinHeight = 0;
    defaultPolygon3DPrimitiveType = 'box';
    defaultPolygon3DSize = null;
    defaultPolygon3DAnchor = [0.5, 0, 0.5];
    defaultPolygon3DAltitude = 0;
    defaultPolygon3DAltitudeMode = 'clampToGround';
    defaultPolygon3DFit = 'stretch';
    defaultPolygon3DRotate = 0;
    defaultPolygon3DModelUrl = null;
    defaultPolygon3DDepthTest = true;
    defaultPolygon3DDepthWrite = true;
    _buildToken = 0;
    _loaded = false;
    static fromMapboxFilter(arr) { return mapboxToJsExpr(arr); }
    constructor(o = {}) {
        super();
        this.diagram = o.diagram ?? null;
        this.diagramToOptions = o.diagramToOptions ?? null;
        this.onEachDiagram = o.onEachDiagram ?? null;
        this.dots = o.dots ?? null;
        this.dotsToOptions = o.dotsToOptions ?? null;
        this.onEachDots = o.onEachDots ?? null;
        this.diagram3D = o.diagram3D ?? null;
        this.diagram3DToOptions = o.diagram3DToOptions ?? null;
        this.onEachDiagram3D = o.onEachDiagram3D ?? null;
        this.choropleth = o.choropleth ?? null;
        this.extendAntarctica = o.extendAntarctica ?? false;
        this.url = o.url ?? null;
        this.data = o.data ?? null;
        this.crs = o.crs ?? null;
        this.onEachFeature = o.onEachFeature ?? null;
        this.tooltipOnHover = o.tooltipOnHover ?? false;
        this._applyFilter(o.featureFilter ?? o.filter ?? null);
        assertStyleHasBy(o.style ?? null);
        this.style = o.style ?? null;
        this.titleField = o.titleField ?? null;
        this.titleFallback = o.titleFallback === true;
        this.pointToOptions = o.pointToOptions ?? null;
        this.point3DToOptions = o.point3DToOptions ?? null;
        this.lineToOptions = o.lineToOptions ?? null;
        this.polygonToOptions = o.polygonToOptions ?? null;
        this.polygon3DToOptions = o.polygon3DToOptions ?? null;
        this.vectorToOptions = o.vectorToOptions ?? null;
        this.tooltip = o.tooltip ?? null;
        this.tooltipField = o.tooltipField ?? null;
        // Новые имена (pointIconUrl, …) приоритетнее deprecated default*.
        this.defaultIconUrl = o.pointIconUrl ?? o.defaultIconUrl ?? 'marker.png';
        this.defaultIconSize = o.pointIconSize ?? o.defaultIconSize ?? [16, 16];
        this.defaultAnchor = o.pointAnchor ?? o.defaultAnchor ?? [0.5, 1.0];
        this.default3DPrimitiveType = o.point3DPrimitiveType ?? o.default3DPrimitiveType ?? 'box';
        this.default3DSize = o.point3DSize ?? o.default3DSize ?? [100, 100, 100];
        this.default3DAnchor = o.point3DAnchor ?? o.default3DAnchor ?? [0.5, 0, 0.5];
        this.default3DAltitude = o.point3DAltitude ?? o.default3DAltitude ?? 0;
        this.default3DAltitudeMode = o.point3DAltitudeMode ?? o.default3DAltitudeMode ?? 'clampToGround';
        // Новые имена (lineColor, …) приоритетнее deprecated defaultLine*.
        this.defaultLineColor = o.lineColor ?? o.defaultLineColor ?? '#3388ff';
        this.defaultLineWidth = o.lineWidth ?? o.defaultLineWidth ?? 2;
        this.defaultLineOpacity = o.lineOpacity ?? o.defaultLineOpacity ?? 1;
        this.defaultLineAltitudeMode = o.lineAltitudeMode ?? o.defaultLineAltitudeMode ?? 'absolute';
        this.defaultLineAltitude = o.lineAltitude ?? o.defaultLineAltitude ?? o.defaultLineAltitudeOffset ?? 10;
        this.defaultLineDepthTest = o.lineDepthTest ?? o.defaultLineDepthTest;
        this.defaultLineDepthWrite = o.lineDepthWrite ?? o.defaultLineDepthWrite;
        this.defaultLineMinZoom = o.lineMinZoom ?? o.defaultLineMinZoom ?? -Infinity;
        this.defaultLineMaxZoom = o.lineMaxZoom ?? o.defaultLineMaxZoom ?? Infinity;
        // Новые имена (vectorColor, …) приоритетнее deprecated defaultVector*.
        this.defaultVectorColor = o.vectorColor ?? o.defaultVectorColor ?? '#3388ff';
        this.defaultVectorWidth = o.vectorWidth ?? o.defaultVectorWidth ?? 2;
        this.defaultVectorOpacity = o.vectorOpacity ?? o.defaultVectorOpacity ?? 1;
        this.defaultVectorArrowSize = o.vectorArrowSize ?? o.defaultVectorArrowSize ?? 10;
        this.defaultVectorArrowSizeMode = o.vectorArrowSizeMode ?? o.defaultVectorArrowSizeMode ?? 'px';
        this.defaultVectorHeightScale = o.vectorHeightScale ?? o.defaultVectorHeightScale ?? 1;
        this.defaultVectorAltitude = o.vectorAltitude ?? o.defaultVectorAltitude ?? 0;
        this.defaultVectorAltitudeMode = o.vectorAltitudeMode ?? o.defaultVectorAltitudeMode ?? 'absolute';
        this.defaultVectorDepthTest = o.vectorDepthTest ?? o.defaultVectorDepthTest ?? false;
        this.defaultVectorDepthWrite = o.vectorDepthWrite ?? o.defaultVectorDepthWrite ?? false;
        this.defaultVectorMinZoom = o.vectorMinZoom ?? o.defaultVectorMinZoom ?? -Infinity;
        this.defaultVectorMaxZoom = o.vectorMaxZoom ?? o.defaultVectorMaxZoom ?? Infinity;
        this.defaultVectorSimplify = o.vectorSimplify ?? o.defaultVectorSimplify ?? true;
        this.defaultVectorSimplifyTolerance = o.vectorSimplifyTolerance ?? o.defaultVectorSimplifyTolerance ?? 0.5;
        this.defaultVectorSimplifyZoomBucket = o.vectorSimplifyZoomBucket ?? o.defaultVectorSimplifyZoomBucket ?? 1;
        // Новые имена (fill, stroke, …) имеют приоритет; default* оставлены как deprecated-алиасы.
        this.defaultFillColor = o.fill ?? o.defaultFill ?? o.defaultFillColor ?? '#3388ff';
        this.defaultFillOpacity = o.fillOpacity ?? o.defaultFillOpacity ?? 0.5;
        this.defaultStrokeColor = o.stroke ?? o.defaultStroke ?? o.defaultStrokeColor ?? '#000000';
        this.defaultStrokeWidth = o.strokeWidth ?? o.defaultWidth ?? o.defaultStrokeWidth ?? 2;
        this.defaultStrokeOpacity = o.strokeOpacity ?? o.defaultStrokeOpacity ?? 1;
        this.defaultPolygonAltitudeMode = o.polygonAltitudeMode ?? o.defaultPolygonAltitudeMode ?? 'absolute';
        this.defaultPolygonAltitude = o.polygonAltitude ?? o.defaultPolygonAltitude ?? o.defaultPolygonAltitudeOffset ?? 0;
        // undefined = «не задано явно»: Polygon сам выберет дефолт (для глобуса — true).
        this.defaultPolygonDepthTest = o.polygonDepthTest ?? o.defaultPolygonDepthTest;
        this.defaultPolygonDepthWrite = o.polygonDepthWrite ?? o.defaultPolygonDepthWrite;
        this.defaultPolygonMinZoom = o.polygonMinZoom ?? o.defaultPolygonMinZoom ?? -Infinity;
        this.defaultPolygonMaxZoom = o.polygonMaxZoom ?? o.defaultPolygonMaxZoom ?? Infinity;
        this.defaultPolygonExtruded = o.polygonExtruded ?? o.defaultPolygonExtruded ?? false;
        this.defaultPolygonLabelMode = o.labelMode ?? o.defaultPolygonLabelMode ?? 'point';
        this.defaultPolygonLabelOptions = o.labelOptions ?? o.defaultPolygonLabelOptions ?? null;
        this.defaultPolygonTriangulator = o.triangulator ?? o.defaultPolygonTriangulator ?? 'auto';
        this.defaultSplitSelfIntersections = o.splitSelfIntersections ?? false;
        this.defaultTitleCaps = o.titleCaps ?? o.defaultTitleCaps ?? null;
        this.defaultPolygonHeight = o.polygonHeight ?? o.defaultPolygonHeight ?? 0;
        this.defaultPolygonMinHeight = o.polygonMinHeight ?? o.defaultPolygonMinHeight ?? 0;
        this.defaultPolygon3DPrimitiveType = o.polygon3DPrimitiveType ?? o.defaultPolygon3DPrimitiveType ?? 'box';
        this.defaultPolygon3DSize = o.polygon3DSize ?? o.defaultPolygon3DSize ?? null;
        this.defaultPolygon3DAnchor = o.polygon3DAnchor ?? o.defaultPolygon3DAnchor ?? [0.5, 0, 0.5];
        this.defaultPolygon3DAltitude = o.polygon3DAltitude ?? o.defaultPolygon3DAltitude ?? 0;
        this.defaultPolygon3DAltitudeMode = o.polygon3DAltitudeMode ?? o.defaultPolygon3DAltitudeMode ?? 'clampToGround';
        this.defaultPolygon3DFit = o.polygon3DFit ?? o.defaultPolygon3DFit ?? 'stretch';
        this.defaultPolygon3DRotate = o.polygon3DTurns ?? o.defaultPolygon3DTurns ?? o.defaultPolygon3DRotate ?? 0;
        this.defaultPolygon3DModelUrl = o.polygon3DModelUrl ?? o.defaultPolygon3DModelUrl ?? null;
        this.defaultPolygon3DDepthTest = o.polygon3DDepthTest ?? o.defaultPolygon3DDepthTest ?? true;
        this.defaultPolygon3DDepthWrite = o.polygon3DDepthWrite ?? o.defaultPolygon3DDepthWrite ?? true;
        this.legendToOptions = o.legendToOptions ?? null;
        this.diagramLegendToOptions = o.diagramLegendToOptions ?? null;
    }
    /**
     * @desc Добавляет слой на карту и запускает загрузку данных. Загрузка асинхронна.
     * @param map Экземпляр карты.
     * @returns this для цепочки вызовов.
     * @scope layer
     */
    addTo(map) {
        super.addTo(map);
        if (!this._loaded && !this._readyPromise) {
            this._readyPromise = this._load();
        }
        return this;
    }
    /**
     * @desc Отвязывает слой от карты: удаляет все его диаграммы, полигоны и подписи.
     * Если загрузка ещё идёт, её результат отбрасывается. Передача объекта удаляет
     * только его из слоя (поведение Layer.remove).
     * @param object Объект слоя; если не задан — отвязывается весь слой.
     * @returns this для цепочки вызовов.
     * @example {obj}.remove();
     * @scope layer
     */
    remove(object) {
        if (object)
            return super.remove(object);
        // Инвалидируем текущую загрузку: _load() после await проверяет токен и не
        // добавит объекты к уже отвязанному слою. Без этого remove сразу после addTo
        // не срабатывал: объекты появлялись позже, уже у отвязанного слоя.
        this._buildToken = (this._buildToken ?? 0) + 1;
        this._readyPromise = null;
        this._loaded = false;
        if (this.legend) {
            try {
                this.legend.destroy();
            }
            catch { }
            this.legend = null;
        }
        this.removeFromMap();
        return this;
    }
    reload() {
        const self = this;
        // Отменяем незавершённую порционную постройку.
        this._buildToken = (this._buildToken ?? 0) + 1;
        // Удаляем все объекты надёжно: remove() не вызывается для тех, у кого уже
        // нет _map/_layer, и они оставались в _objects → список рос на каждом
        // переключении (89 → 334 → 668). Чистим явно и сам массив.
        for (const obj of [...(self._objects ?? [])]) {
            try {
                obj.remove();
            }
            catch { /* уже отвязан */ }
        }
        if (self._objects && self._objects.length)
            self._objects.length = 0;
        self._objects = [];
        if (this.legend) {
            try {
                this.legend.destroy();
            }
            catch { }
            this.legend = null;
        }
        this._loaded = false;
        if (self._map) {
            this._readyPromise = this._load();
        }
        else {
            this._readyPromise = null;
        }
    }
    // ── setters ─────────────────────────────────────────────────────
    setData(data) {
        this.data = data;
        if (this._map)
            this.reload();
        else
            this._loaded = false;
        return this;
    }
    /**
     * Обновляет значения без пересоздания геометрии; при несовпадении фич — полный reload().
     * Возвращает true, если обновлено на месте.
     */
    updateData(data, options = {}) {
        const matchField = options.matchField ?? 'name';
        // Метрики calc* — тем же путём, что и при первой загрузке.
        data = this._withGeoMetrics(data);
        this.data = data;
        // _loaded не проверяем: он сбрасывается в reload() и становится true только
        // после асинхронной сборки. При быстрых переключениях updateData приходит
        // именно в этот промежуток — и раньше из-за этого каждый раз делался полный
        // reload (объекты пересоздавались). Достоверное состояние — _objects.
        if (!this._map) {
            this._loaded = false;
            return false;
        }
        const features = data.type === 'FeatureCollection'
            ? data.features
            : (data.type === 'Feature' ? [data] : []);
        // Только объекты, созданные из фич с этим полем (полигоны/линии/точки).
        const objects = this._objects;
        if (!objects || objects.length !== features.length) {
            this.reload();
            return false;
        }
        const byKey = new Map();
        for (const obj of objects) {
            const props = typeof obj.getProperties === 'function' ? obj.getProperties() : null;
            const key = props?.[matchField];
            if (key == null) {
                this.reload();
                return false;
            }
            byKey.set(String(key), obj);
        }
        // Сначала сверяем сопоставимость, чтобы не оставить слой полуобновлённым.
        for (const feature of features) {
            const key = feature.properties?.[matchField];
            if (key == null || !byKey.has(String(key))) {
                this.reload();
                return false;
            }
        }
        // Пересчёт классов картограммы делаем до обновления цветов.
        if (this.choropleth) {
            const baseRamp = resolveColorRamp(this.choropleth.colorRamp);
            this._choroplethRamp = this.choropleth.colorRampReverse
                ? invertColorRamp(baseRamp)
                : baseRamp;
            this._calculateChoroplethBreaks(data);
        }
        for (const feature of features) {
            const obj = byKey.get(String(feature.properties[matchField]));
            const props = feature.properties ?? {};
            if (typeof obj.setProperties === 'function')
                obj.setProperties(props);
            // Перекраска: заливка картограммы / обновлённые title из props.
            if (this.choropleth && this._choroplethRamp
                && typeof obj.setFillColor === 'function') {
                // Второй аргумент: не пересобирать батч — цвета обновит
                // recolorAll() ниже, без триангуляции.
                obj.setFillColor(this._choroplethColorOf(props), true);
            }
            if (typeof obj.setTitle === 'function') {
                obj.setTitle(this._getTitle(props));
            }
        }
        this._buildLegend(data);
        // Перекраска батча — только цвета (без пересборки геометрии).
        // Если батчер ещё не строил батчи, recolor() вернёт false — тогда
        // это первый проход, и ничего делать не нужно.
        const batcher = this._polygonBatcher;
        if (batcher && typeof batcher.recolorAll === 'function') {
            batcher.recolorAll();
        }
        return true;
    }
    /** Цвет класса картограммы для набора свойств (или «нет данных»). */
    _choroplethColorOf(props) {
        const cfg = this.choropleth;
        if (!cfg)
            return this.defaultFillColor;
        const val = this._evaluateValueExpression(props, cfg.value);
        if (!isFinite(val))
            return cfg.noDataColor ?? '#cccccc';
        const idx = getClassIndex(val, this._choroplethBreaks);
        const denom = Math.max(1, this._choroplethBreaks.length - 2);
        const rgba = sampleColorRamp(this._choroplethRamp, idx / denom);
        return `#${((1 << 24) + (rgba[0] << 16) + (rgba[1] << 8) + rgba[2]).toString(16).slice(1)}`;
    }
    setUrl(url) {
        this.url = url;
        if (this._map)
            this.reload();
        else
            this._loaded = false;
        return this;
    }
    setStyle(style) {
        this.style = style;
        if (this._map && this._loaded)
            this.reload();
        return this;
    }
    setChoropleth(cfg) {
        this.choropleth = cfg;
        if (this._map && this._loaded)
            this.reload();
        return this;
    }
    setDiagram(cfg) {
        this.diagram = cfg;
        if (this._map && this._loaded)
            this.reload();
        return this;
    }
    // ── Слойные настройки картодиаграмм ─────────────────────────────────
    // Применяются ко всем диаграммам слоя сразу: меняется общий конфиг
    // this.diagram и слой пересоздаёт объекты (reload()). Диаграммы-маркеры
    // не трогаются по одной — отсюда и @scope layer в JSDoc.
    /** Применяет частичное изменение к конфигу диаграмм слоя и перерисовывает слой. */
    _patchDiagram(patch) {
        if (!this.diagram)
            return this;
        this.diagram = { ...this.diagram, ...patch };
        if (this._map && this._loaded)
            this.reload();
        return this;
    }
    /**
     * @desc Меняет тип картодиаграммы у всех объектов слоя и перерисовывает их.
     * @param name Название типа, например 'bar' или 'pie'.
     * @returns this для цепочки вызовов.
     * @example {obj}.setType('bar');
     * @scope layer
     */
    setType(name) { return this._patchDiagram({ type: name }); }
    /**
     * @desc Задаёт масштаб диаграмм слоя в пикселях на единицу величины.
     * @param px Новый масштаб; значения ≤ 0 игнорируются.
     * @returns this для цепочки вызовов.
     * @example {obj}.setUnitPx(0.02);
     * @scope layer
     */
    setUnitPx(px) {
        if (!(px > 0))
            return this;
        return this._patchDiagram({ unitPx: px, valuePerPx: undefined });
    }
    /**
     * @desc Задаёт масштаб диаграмм слоя через количество единиц величины на 1 пиксель.
     * @param v Единиц величины на пиксель; значения ≤ 0 игнорируются.
     * @returns this для цепочки вызовов.
     * @example {obj}.setValuePerPx(22000);
     * @scope layer
     */
    setValuePerPx(v) {
        if (!(v > 0))
            return this;
        return this._patchDiagram({ valuePerPx: v, unitPx: undefined });
    }
    /**
     * @desc Меняет внутренний отступ вокруг диаграмм слоя.
     * @param p Отступ в пикселях.
     * @returns this для цепочки вызовов.
     * @example {obj}.setPadding(6);
     * @scope layer
     */
    setPadding(p) { return this._patchDiagram({ padding: p }); }
    /**
     * @desc Меняет цвет обводки секторов у всех диаграмм слоя.
     * @param c Цвет в формате CSS.
     * @returns this для цепочки вызовов.
     * @example {obj}.setStrokeColor('#333');
     * @scope layer
     */
    setStrokeColor(c) { return this._patchDiagram({ stroke: c }); }
    /**
     * @desc Меняет толщину обводки секторов у всех диаграмм слоя.
     * @param w Толщина в пикселях.
     * @returns this для цепочки вызовов.
     * @example {obj}.setStrokeWidth(2);
     * @scope layer
     */
    setStrokeWidth(w) { return this._patchDiagram({ width: w }); }
    /**
     * @desc Меняет расположение подписи относительно диаграмм слоя.
     * @param p Новое положение подписи.
     * @returns this для цепочки вызовов.
     * @example {obj}.setDiagramLabelPosition('top');
     * @scope layer
     */
    setDiagramLabelPosition(p) { return this._patchDiagram({ labelPosition: p }); }
    /**
     * @desc Меняет шрифт подписей диаграмм слоя.
     * @param f Шрифт в формате CSS, например '12px sans-serif'.
     * @returns this для цепочки вызовов.
     * @example {obj}.setLabelFont('12px sans-serif');
     * @scope layer
     */
    setLabelFont(f) { return this._patchDiagram({ labelFont: f }); }
    /**
     * @desc Меняет цвет подписей диаграмм слоя.
     * @param c Цвет в формате CSS.
     * @returns this для цепочки вызовов.
     * @example {obj}.setLabelColor('#222');
     * @scope layer
     */
    setLabelColor(c) { return this._patchDiagram({ labelColor: c }); }
    /**
     * @desc Включает или выключает показ суммы величин рядом с диаграммами слоя.
     * @param s true — показывать сумму.
     * @returns this для цепочки вызовов.
     * @example {obj}.setShowTotal(true);
     * @scope layer
     */
    setShowTotal(s) { return this._patchDiagram({ showTotal: s }); }
    /**
     * @desc Меняет шрифт суммы величин.
     * @param f Шрифт в формате CSS.
     * @returns this для цепочки вызовов.
     * @example {obj}.setTotalFont('11px sans-serif');
     * @scope layer
     */
    setTotalFont(f) { return this._patchDiagram({ totalFont: f }); }
    /**
     * @desc Меняет цвет подложки суммы величин.
     * @param c Цвет в формате CSS.
     * @returns this для цепочки вызовов.
     * @example {obj}.setTotalBg('rgba(255,255,255,0.8)');
     * @scope layer
     */
    setTotalBg(c) { return this._patchDiagram({ totalBg: c }); }
    /**
     * @desc Меняет цвет текста суммы величин.
     * @param c Цвет в формате CSS.
     * @returns this для цепочки вызовов.
     * @example {obj}.setTotalColor('#222');
     * @scope layer
     */
    setTotalColor(c) { return this._patchDiagram({ totalColor: c }); }
    /**
     * @desc Меняет цвет рамки подложки суммы величин.
     * @param c Цвет в формате CSS.
     * @returns this для цепочки вызовов.
     * @example {obj}.setTotalBorder('#999');
     * @scope layer
     */
    setTotalBorder(c) { return this._patchDiagram({ totalBorder: c }); }
    /**
     * @desc Включает или выключает скрытие диаграмм, не помещающихся в полигон.
     * @param f true — скрывать, если диаграмма не помещается.
     * @returns this для цепочки вызовов.
     * @example {obj}.setFitToPolygon(false);
     * @scope layer
     */
    setFitToPolygon(f) { return this._patchDiagram({ fitToPolygon: f }); }
    /**
     * @desc Задаёт порог показа диаграмм относительно видимой части полигона.
     * @param s Доля видимой части полигона (0–1).
     * @returns this для цепочки вызовов.
     * @example {obj}.setMinScreenScale(1);
     * @scope layer
     */
    setMinScreenScale(s) { return this._patchDiagram({ minScreenScale: s }); }
    /**
     * @desc Возвращает текущий тип картодиаграмм слоя.
     * @returns Название типа, например 'pie'.
     * @example console.log({obj}.getDiagramType());
     * @scope layer
     */
    getDiagramType() { return this.diagram?.type; }
    /**
     * @desc Возвращает текущий масштаб диаграмм слоя в пикселях на единицу величины.
     * @returns Значение unitPx конфигурации или undefined, если задан valuePerPx или auto.
     * @example console.log({obj}.getDiagramUnitPx());
     * @scope layer
     */
    getDiagramUnitPx() { return this.diagram?.unitPx; }
    /**
     * @desc Меняет ориентацию столбиков у всех диаграмм слоя.
     * @param o 'vertical' — вертикальные, 'horizontal' — горизонтальные.
     * @returns this для цепочки вызовов.
     * @example {obj}.setOrientation('horizontal');
     * @scope layer
     */
    setOrientation(o) { return this._patchDiagram({ orientation: o }); }
    /**
     * @desc Возвращает ориентацию столбиков диаграмм слоя.
     * @returns 'vertical', 'horizontal' или undefined.
     * @example console.log({obj}.getOrientation());
     * @scope layer
     */
    getOrientation() { return this.diagram?.orientation; }
    /**
     * @desc Меняет ширину столбика у всех диаграмм слоя.
     * @param w Ширина столбика в пикселях.
     * @returns this для цепочки вызовов.
     * @example {obj}.setBarWidth(10);
     * @scope layer
     */
    setBarWidth(w) { return this._patchDiagram({ barWidth: w }); }
    /**
     * @desc Возвращает ширину столбика диаграмм слоя.
     * @returns Ширина в пикселях или undefined.
     * @example console.log({obj}.getBarWidth());
     * @scope layer
     */
    getBarWidth() { return this.diagram?.barWidth; }
    /**
     * @desc Меняет промежуток между элементами диаграмм слоя.
     * @param g Промежуток в пикселях.
     * @returns this для цепочки вызовов.
     * @example {obj}.setGap(2);
     * @scope layer
     */
    setGap(g) { return this._patchDiagram({ gap: g }); }
    /**
     * @desc Возвращает промежуток между элементами диаграмм слоя.
     * @returns Промежуток в пикселях или undefined.
     * @example console.log({obj}.getGap());
     * @scope layer
     */
    getGap() { return this.diagram?.gap; }
    /**
     * @desc Меняет поле, из которого берётся подпись диаграмм слоя.
     * @param f Имя поля свойств объекта.
     * @returns this для цепочки вызовов.
     * @example {obj}.setLabelField('name');
     * @scope layer
     */
    setLabelField(f) { return this._patchDiagram({ labelField: f }); }
    /**
     * @desc Возвращает поле подписи диаграмм слоя.
     * @returns Имя поля или undefined.
     * @example console.log({obj}.getLabelField());
     * @scope layer
     */
    getLabelField() { return this.diagram?.labelField; }
    /**
     * @desc Меняет высоту самого большого элемента при unitPx: 'auto'.
     * @param h Высота в пикселях.
     * @returns this для цепочки вызовов.
     * @example {obj}.setMaxHeightPx(120);
     * @scope layer
     */
    setMaxHeightPx(h) { return this._patchDiagram({ maxHeightPx: h }); }
    /**
     * @desc Возвращает высоту самого большого элемента при unitPx: 'auto'.
     * @returns Высота в пикселях или undefined.
     * @example console.log({obj}.getMaxHeightPx());
     * @scope layer
     */
    getMaxHeightPx() { return this.diagram?.maxHeightPx; }
    /**
     * @desc Меняет форму элементов диаграмм слоя.
     * @param s 'square' — квадраты, 'circle' — круги.
     * @returns this для цепочки вызовов.
     * @example {obj}.setShape('circle');
     * @scope layer
     */
    setShape(s) { return this._patchDiagram({ shape: s }); }
    /**
     * @desc Возвращает форму элементов диаграмм слоя.
     * @returns 'square', 'circle' или undefined.
     * @example console.log({obj}.getShape());
     * @scope layer
     */
    getShape() { return this.diagram?.shape; }
    /**
     * @desc Меняет величину одного элемента диаграмм слоя (для венского способа).
     * @param u Величина одного квадрата или кубика.
     * @returns this для цепочки вызовов.
     * @example {obj}.setUnitValue(1000);
     * @scope layer
     */
    setUnitValue(u) { return this._patchDiagram({ unitValue: u }); }
    /**
     * @desc Возвращает величину одного элемента диаграмм слоя.
     * @returns Величина или undefined.
     * @example console.log({obj}.getUnitValue());
     * @scope layer
     */
    getUnitValue() { return this.diagram?.unitValue; }
    /**
     * @desc Меняет максимум колонок при раскладке диаграмм слоя.
     * @param m Число колонок.
     * @returns this для цепочки вызовов.
     * @example {obj}.setMaxCols(10);
     * @scope layer
     */
    setMaxCols(m) { return this._patchDiagram({ maxCols: m }); }
    /**
     * @desc Возвращает максимум колонок при раскладке диаграмм слоя.
     * @returns Число колонок или undefined.
     * @example console.log({obj}.getMaxCols());
     * @scope layer
     */
    getMaxCols() { return this.diagram?.maxCols; }
    /**
     * @desc Меняет проекцию объёмных диаграмм слоя.
     * @param p 'oblique' — косоугольная, 'isometric' — изометрическая.
     * @returns this для цепочки вызовов.
     * @example {obj}.setProjection('isometric');
     * @scope layer
     */
    setProjection(p) { return this._patchDiagram({ projection: p }); }
    /**
     * @desc Возвращает проекцию объёмных диаграмм слоя.
     * @returns 'oblique', 'isometric' или undefined.
     * @example console.log({obj}.getProjection());
     * @scope layer
     */
    getProjection() { return this.diagram?.projection; }
    /**
     * @desc Меняет поля свойств, из которых строятся сегменты диаграмм слоя.
     * @param f Поля в формате "Народ: число" или просто имя поля.
     * @returns this для цепочки вызовов.
     * @example {obj}.setFields(['nation']);
     * @scope layer
     */
    setFields(f) { return this._patchDiagram({ fields: f }); }
    /**
     * @desc Возвращает поля, из которых строятся сегменты диаграмм слоя.
     * @returns Массив полей или undefined.
     * @example console.log({obj}.getFields());
     * @scope layer
     */
    getFields() { return this.diagram?.fields; }
    /**
     * @desc Меняет цвета сегментов диаграмм слоя: ключ "поле.значение" → цвет.
     * @param m Соответствие ключа и цвета.
     * @returns this для цепочки вызовов.
     * @example {obj}.setColorMap({ 'nation.Люди': '#27ae60' });
     * @scope layer
     */
    setColorMap(m) { return this._patchDiagram({ colorMap: m }); }
    /**
     * @desc Возвращает соответствие сегментов и цветов диаграмм слоя.
     * @returns Соответствие ключа "поле.значение" и цвета или undefined.
     * @example console.log({obj}.getColorMap());
     * @scope layer
     */
    getColorMap() { return this.diagram?.colorMap; }
    /**
     * @desc Меняет размеры сегментов диаграмм слоя, заданные вручную.
     * @param s Размеры сегментов.
     * @returns this для цепочки вызовов.
     * @example {obj}.setSegmentSizes([100, 200]);
     * @scope layer
     */
    setSegmentSizes(s) { return this._patchDiagram({ segmentSizes: s }); }
    /**
     * @desc Возвращает размеры сегментов диаграмм слоя, заданные вручную.
     * @returns Массив размеров или undefined.
     * @example console.log({obj}.getSegmentSizes());
     * @scope layer
     */
    getSegmentSizes() { return this.diagram?.segmentSizes; }
    /**
     * @desc Меняет номиналы монет для способа разменной монеты.
     * @param c Номиналы монет.
     * @returns this для цепочки вызовов.
     * @example {obj}.setCoins([1, 5, 10]);
     * @scope layer
     */
    setCoins(c) { return this._patchDiagram({ coins: c }); }
    /**
     * @desc Возвращает номиналы монет диаграмм слоя.
     * @returns Массив номиналов или undefined.
     * @example console.log({obj}.getCoins());
     * @scope layer
     */
    getCoins() { return this.diagram?.coins; }
    /**
     * @desc Меняет минимальный зум, с которого показываются диаграммы слоя.
     * @param z Уровень зума.
     * @returns this для цепочки вызовов.
     * @example {obj}.setMinZoom(4);
     * @scope layer
     */
    setMinZoom(z) { return this._patchDiagram({ minZoom: z }); }
    /**
     * @desc Возвращает минимальный зум показа диаграмм слоя.
     * @returns Уровень зума или undefined.
     * @example console.log({obj}.getMinZoom());
     * @scope layer
     */
    getMinZoom() { return this.diagram?.minZoom; }
    /**
     * @desc Меняет максимальный зум, до которого показываются диаграммы слоя.
     * @param z Уровень зума.
     * @returns this для цепочки вызовов.
     * @example {obj}.setMaxZoom(12);
     * @scope layer
     */
    setMaxZoom(z) { return this._patchDiagram({ maxZoom: z }); }
    /**
     * @desc Возвращает максимальный зум показа диаграмм слоя.
     * @returns Уровень зума или undefined.
     * @example console.log({obj}.getMaxZoom());
     * @scope layer
     */
    getMaxZoom() { return this.diagram?.maxZoom; }
    /**
     * @desc Возвращает текущую ширину обводки секторов диаграмм слоя.
     * @returns Толщина в пикселях или undefined.
     * @example console.log({obj}.getStrokeWidth());
     * @scope layer
     */
    getStrokeWidth() { return this.diagram?.width; }
    /**
     * @desc Возвращает текущий цвет обводки секторов диаграмм слоя.
     * @returns Цвет в формате CSS или undefined.
     * @example console.log({obj}.getStrokeColor());
     * @scope layer
     */
    getStrokeColor() { return this.diagram?.stroke; }
    /**
     * @desc Возвращает внутренний отступ вокруг диаграмм слоя.
     * @returns Отступ в пикселях или undefined.
     * @example console.log({obj}.getPadding());
     * @scope layer
     */
    getPadding() { return this.diagram?.padding; }
    /**
     * @desc Возвращает расположение подписи диаграмм слоя.
     * @returns 'top', 'bottom', 'left', 'right', 'inside' или undefined.
     * @example console.log({obj}.getDiagramLabelPosition());
     * @scope layer
     */
    getDiagramLabelPosition() { return this.diagram?.labelPosition; }
    /**
     * @desc Возвращает шрифт подписей диаграмм слоя.
     * @returns Шрифт в формате CSS или undefined.
     * @example console.log({obj}.getLabelFont());
     * @scope layer
     */
    getLabelFont() { return this.diagram?.labelFont; }
    /**
     * @desc Возвращает цвет подписей диаграмм слоя.
     * @returns Цвет в формате CSS или undefined.
     * @example console.log({obj}.getLabelColor());
     * @scope layer
     */
    getLabelColor() { return this.diagram?.labelColor; }
    /**
     * @desc Возвращает признак показа суммы величин диаграмм слоя.
     * @returns true, если сумма показывается.
     * @example console.log({obj}.getShowTotal());
     * @scope layer
     */
    getShowTotal() { return this.diagram?.showTotal; }
    /**
     * @desc Возвращает шрифт суммы величин диаграмм слоя.
     * @returns Шрифт в формате CSS или undefined.
     * @example console.log({obj}.getTotalFont());
     * @scope layer
     */
    getTotalFont() { return this.diagram?.totalFont; }
    /**
     * @desc Возвращает цвет подложки суммы величин диаграмм слоя.
     * @returns Цвет в формате CSS или undefined.
     * @example console.log({obj}.getTotalBg());
     * @scope layer
     */
    getTotalBg() { return this.diagram?.totalBg; }
    /**
     * @desc Возвращает цвет текста суммы величин диаграмм слоя.
     * @returns Цвет в формате CSS или undefined.
     * @example console.log({obj}.getTotalColor());
     * @scope layer
     */
    getTotalColor() { return this.diagram?.totalColor; }
    /**
     * @desc Возвращает цвет рамки подложки суммы величин диаграмм слоя.
     * @returns Цвет в формате CSS или undefined.
     * @example console.log({obj}.getTotalBorder());
     * @scope layer
     */
    getTotalBorder() { return this.diagram?.totalBorder; }
    /**
     * @desc Возвращает признак скрытия диаграмм, не помещающихся в полигон.
     * @returns true, если диаграммы скрываются при нехватке места.
     * @example console.log({obj}.getFitToPolygon());
     * @scope layer
     */
    getFitToPolygon() { return this.diagram?.fitToPolygon; }
    /**
     * @desc Возвращает порог показа диаграмм относительно видимой части полигона.
     * @returns Доля видимой части полигона (0–1) или undefined.
     * @example console.log({obj}.getMinScreenScale());
     * @scope layer
     */
    getMinScreenScale() { return this.diagram?.minScreenScale; }
    setDiagram3D(cfg) {
        this.diagram3D = cfg;
        if (this._map && this._loaded)
            this.reload();
        return this;
    }
    getLegend() { return this.legend; }
    getDiagramCoins() { return this._diagramCoins; }
    setFeatureFilter(input) {
        this._applyFilter(input);
        if (this._map && this._loaded)
            this.reload();
        return this;
    }
    setFilter(input) { return this.setFeatureFilter(input); }
    getFilter() {
        if (this.filterExpression != null)
            return this.filterExpression;
        if (this.filterSpec != null)
            return this.filterSpec;
        return this.featureFilter;
    }
    addData(data) {
        if (this.crs && !Projections.has(this.crs)) {
            console.warn(`GeoJSONLayer.addData: CRS ${this.crs} не загружена. ` +
                `Вызовите await KRB.crs.add('${this.crs}') перед addData().`);
        }
        const finalData = this._withGeoMetrics(this.extendAntarctica
            ? this._extendAntarcticaGeoJSON(data)
            : data);
        this._parse(finalData);
        return this;
    }
    // ── filter ──────────────────────────────────────────────────────
    _applyFilter(input) {
        if (Array.isArray(input)) {
            try {
                input = GeoJSONLayer.fromMapboxFilter(input);
            }
            catch (err) {
                console.warn('GeoJSONLayer: cannot convert Mapbox filter.', err, input);
                this.featureFilter = this.filterSpec = this.filterExpression = null;
                return;
            }
        }
        if (!input) {
            this.featureFilter = this.filterSpec = this.filterExpression = null;
            return;
        }
        if (typeof input === 'function') {
            this.featureFilter = input;
            this.filterSpec = this.filterExpression = null;
            return;
        }
        if (typeof input === 'string') {
            const trimmed = input.trim();
            if (!trimmed) {
                this.featureFilter = this.filterSpec = this.filterExpression = null;
                return;
            }
            try {
                this.featureFilter = compileFilterExpression(trimmed);
            }
            catch (err) {
                // Ошибка синтаксиса не должна молча показывать все фичи: сбрасываем фильтр явно.
                const detail = err instanceof FilterSyntaxError ? err.message : String(err);
                console.error('GeoJSONLayer: invalid filter expression — ' + detail);
                this.featureFilter = this.filterSpec = this.filterExpression = null;
                return;
            }
            this.filterSpec = null;
            this.filterExpression = trimmed;
            return;
        }
        const spec = input;
        if (!Object.keys(spec).length) {
            this.featureFilter = this.filterSpec = this.filterExpression = null;
            return;
        }
        this.featureFilter = compileObjectFilter(spec);
        this.filterSpec = spec;
        this.filterExpression = null;
    }
    // ── load ────────────────────────────────────────────────────────
    async _load() {
        let geojson = null;
        // Токен фиксируем до первого await: если за время ожидания был вызван
        // reload()/setData(), эта (уже устаревшая) загрузка не должна ничего
        // добавлять в _objects — иначе объекты дублируются (89 → 334 → 668).
        const startToken = this._buildToken ?? 0;
        try {
            if (this.crs)
                await Projections.ensure(this.crs);
            if (startToken !== (this._buildToken ?? 0))
                return;
            if (this.data) {
                geojson = this.extendAntarctica
                    ? this._extendAntarcticaGeoJSON(this.data)
                    : this.data;
            }
            else if (this.url) {
                const resp = await fetch(this.url);
                if (!resp.ok)
                    throw new Error(`HTTP ${resp.status}`);
                const fetched = await resp.json();
                geojson = this.extendAntarctica
                    ? this._extendAntarcticaGeoJSON(fetched)
                    : fetched;
            }
            if (!geojson) {
                console.warn('GeoJSONLayer: no data or URL');
                return;
            }
            // Метрики calc* — до картограммы, чтобы choropleth.value видел площадь.
            geojson = this._withGeoMetrics(geojson);
            if (this.choropleth) {
                const baseRamp = resolveColorRamp(this.choropleth.colorRamp);
                this._choroplethRamp = this.choropleth.colorRampReverse ? invertColorRamp(baseRamp) : baseRamp;
                this._calculateChoroplethBreaks(geojson);
            }
            this._computeDiagram3DAuto(geojson);
            this._computeDiagramAuto(geojson);
            this._computeCoinDenoms(geojson);
            const token = this._buildToken ?? 0;
            await this._parseAsync(geojson, token);
            if (token !== (this._buildToken ?? 0))
                return;
            this._buildLegend(geojson);
            this._loaded = true;
        }
        catch (err) {
            console.error('GeoJSONLayer: load/parse error', err);
        }
    }
    _buildLegend(geojson) {
        if (this.legend) {
            try {
                this.legend.destroy();
            }
            catch { }
            this.legend = null;
        }
        // Императивная легенда диаграмм: приоритетнее декларативного diagram.legend.
        // Строится тем же buildDiagramLegend, что и декларативная, — из синтетического
        // конфига. Поэтому результат для одинаковых полей и цветов совпадает.
        if (this.diagramLegendToOptions) {
            try {
                const spec = this.diagramLegendToOptions({ layer: this, geojson });
                if (spec === null)
                    return;
                if (spec && spec.fields?.length) {
                    // Масштаб легенды должен совпадать с масштабом диаграмм на карте.
                    // Без unitPx/valuePerPx в spec resolveDiagramUnitPx даёт 1, и шкала
                    // с примером становятся огромными (радиус в сотни px). Берём масштаб
                    // из декларативного diagram, если он задан; иначе предупреждаем.
                    const hasScale = spec.unitPx != null || spec.valuePerPx != null;
                    const scaleSrc = hasScale ? null : this.diagram;
                    const fallbackScale = scaleSrc?.unitPx != null || scaleSrc?.valuePerPx != null;
                    if (!hasScale && !fallbackScale) {
                        console.warn('GeoJSONLayer: diagramLegendToOptions без unitPx/valuePerPx — ' +
                            'масштаб легенды 1px, пример может быть огромным. Задайте unitPx в spec.');
                    }
                    // Состав диаграммы — сам spec (DiagramShapeConfig); опции вывода
                    // легенды — тот же объект (LegendOptions). Лишние ключи безвредны.
                    const syntheticCfg = {
                        ...spec,
                        type: spec.type ?? 'bar',
                        unitPx: hasScale ? spec.unitPx : scaleSrc?.unitPx,
                        valuePerPx: hasScale ? spec.valuePerPx : scaleSrc?.valuePerPx,
                    };
                    const legendOpts = spec;
                    this.legend = buildDiagramLegend(this, geojson, syntheticCfg, legendOpts);
                    if (legendOpts.target)
                        this.legend.mount(legendOpts.target);
                    legendOpts.onReady?.(this.legend);
                    return;
                }
            }
            catch (err) {
                console.warn('GeoJSONLayer: diagramLegendToOptions threw', err);
            }
        }
        let kind = null;
        let cfg = null;
        let legendOpts;
        if (this.diagram?.legend) {
            kind = 'diagram';
            cfg = this.diagram;
            legendOpts = this.diagram.legend;
        }
        else if (this.diagram3D?.legend) {
            kind = 'diagram3D';
            cfg = this.diagram3D;
            legendOpts = this.diagram3D.legend;
        }
        else if (this.choropleth?.legend) {
            kind = 'choropleth';
            cfg = this.choropleth;
            legendOpts = this.choropleth.legend;
        }
        if (!kind || !legendOpts)
            return;
        if (this.legendToOptions) {
            try {
                const ctx = { layer: this, kind, cfg, geojson, base: legendOpts };
                const patch = this.legendToOptions(ctx);
                if (patch === null)
                    return;
                if (patch)
                    legendOpts = { ...legendOpts, ...patch };
            }
            catch (err) {
                console.warn('GeoJSONLayer: legendToOptions threw', err);
            }
        }
        try {
            const builder = kind === 'diagram'
                ? buildDiagramLegend(this, geojson, cfg, legendOpts)
                : kind === 'diagram3D'
                    ? buildDiagram3DLegend(this, geojson, cfg, legendOpts)
                    : buildChoroplethLegend(this, geojson, cfg, legendOpts);
            this.legend = builder;
            if (legendOpts.target)
                this.legend.mount(legendOpts.target);
            legendOpts.onReady?.(this.legend);
        }
        catch (err) {
            console.warn('GeoJSONLayer: legend build failed', err);
        }
    }
    // ── choropleth / autoscale ──────────────────────────────────────
    _calculateChoroplethBreaks(geojson) {
        if (!this.choropleth)
            return;
        const values = [];
        const visit = (f) => {
            if (!f.properties)
                return;
            const v = this._evaluateValueExpression(f.properties, this.choropleth.value);
            if (isFinite(v))
                values.push(v);
        };
        if (geojson.type === 'FeatureCollection')
            geojson.features.forEach(visit);
        else if (geojson.type === 'Feature')
            visit(geojson);
        this._choroplethBreaks = calculateBreaks(values, this.choropleth.classification ?? 'jenks', this.choropleth.classes ?? 5);
        if (this.choropleth.pretty && !Array.isArray(this.choropleth.classification)) {
            this._choroplethBreaks = makeBreaksPretty(this._choroplethBreaks);
        }
    }
    _computeDiagramAuto(geojson) {
        this._diagramAuto = null;
        const cfg = this.diagram;
        if (!cfg?.fields?.length || cfg.unitPx !== 'auto')
            return;
        let maxValue = 0;
        const scan = (f) => {
            if (this.featureFilter && !this.featureFilter(f))
                return;
            const p = f.properties ?? {};
            for (const s of expandDiagramFields(cfg.fields, p, cfg.colorMap)) {
                if (isFinite(s.value) && s.value > maxValue)
                    maxValue = s.value;
            }
        };
        if (geojson.type === 'FeatureCollection')
            geojson.features.forEach(scan);
        else if (geojson.type === 'Feature')
            scan(geojson);
        if (maxValue <= 0)
            return;
        this._diagramAuto = { unitPx: (cfg.maxHeightPx ?? 200) / maxValue };
    }
    /** Для `coin`: единый набор номиналов на слой — рендер и легенда совпадают. */
    _computeCoinDenoms(geojson) {
        this._diagramCoins = null;
        const cfg = this.diagram;
        if (!cfg || (cfg.type ?? 'bar') !== 'coin')
            return;
        if (cfg.coins && cfg.coins.length > 0) {
            this._diagramCoins = [...cfg.coins].sort((a, b) => b - a);
            return;
        }
        const allValues = [];
        const scan = (f) => {
            if (this.featureFilter && !this.featureFilter(f))
                return;
            const p = f.properties ?? {};
            if (p.diagram === false)
                return;
            for (const s of expandDiagramFields(cfg.fields, p, cfg.colorMap)) {
                if (isFinite(s.value) && s.value > 0)
                    allValues.push(s.value);
            }
        };
        if (geojson.type === 'FeatureCollection')
            geojson.features.forEach(scan);
        else if (geojson.type === 'Feature')
            scan(geojson);
        if (!allValues.length)
            return;
        const unitPx = resolveDiagramUnitPx('coin', cfg, this._diagramAuto?.unitPx);
        const minValue = unitPx > 0 ? (MIN_COIN_DIAMETER_PX / 2 / unitPx) ** 2 : Infinity;
        const candidates = getAutoCoins(Math.max(...allValues));
        const visible = candidates.filter(c => c >= minValue);
        if (!visible.length) {
            console.warn('GeoJSONLayer: all coin denominations below ' +
                `${MIN_COIN_DIAMETER_PX}px at unitPx=${unitPx}; keeping the largest.`);
            visible.push(candidates[0]);
        }
        const used = new Set();
        for (const v of allValues) {
            let rem = v;
            for (const c of visible)
                if (rem >= c) {
                    used.add(c);
                    rem %= c;
                }
        }
        const filtered = visible.filter(c => used.has(c));
        this._diagramCoins = filtered.length ? filtered : visible;
    }
    _computeDiagram3DAuto(geojson) {
        this._diagram3DAuto = null;
        const cfg = this.diagram3D;
        if (!cfg?.fields?.length)
            return;
        let maxValue = 0, maxBars = 1;
        const scan = (f) => {
            if (this.featureFilter && !this.featureFilter(f))
                return;
            const p = f.properties ?? {};
            let localMax = 0, cnt = 0;
            for (const s of expandDiagramFields(cfg.fields, p, cfg.colorMap)) {
                const v = s.value;
                if (isFinite(v) && v > 0) {
                    if (v > localMax)
                        localMax = v;
                    cnt++;
                }
            }
            if (cnt === 0)
                return;
            if (localMax > maxValue)
                maxValue = localMax;
            if (cnt > maxBars)
                maxBars = cnt;
        };
        if (geojson.type === 'FeatureCollection')
            geojson.features.forEach(scan);
        else if (geojson.type === 'Feature')
            scan(geojson);
        if (maxValue <= 0)
            return;
        const unitM = cfg.unitM === 'auto'
            ? (cfg.maxHeightM ?? 1000) / maxValue
            : (typeof cfg.unitM === 'number' ? cfg.unitM : 1);
        let barWidthM = cfg.barWidthM ?? null;
        let barDepthM = cfg.barDepthM ?? null;
        if ((cfg.type ?? 'bar3d') === 'bar3d') {
            if (barWidthM != null && barDepthM == null)
                barDepthM = barWidthM;
            else if (barDepthM != null && barWidthM == null)
                barWidthM = barDepthM;
            else if (barWidthM == null && barDepthM == null) {
                const maxH = maxValue * unitM;
                const gap = cfg.gapM ?? 0;
                const targetW = maxH * 0.3;
                const derived = Math.max(maxH * 0.05, (targetW - gap * Math.max(0, maxBars - 1)) / maxBars);
                barWidthM = derived;
                barDepthM = derived;
            }
        }
        this._diagram3DAuto = { unitM, barWidthM: barWidthM ?? 0, barDepthM: barDepthM ?? 0 };
    }
    _withDiagram3DAuto(opts) {
        const out = { ...opts };
        const auto = this._diagram3DAuto;
        if (!auto)
            return out;
        if (out.unitM == null)
            out.unitM = auto.unitM;
        if ((out.type ?? 'bar3d') === 'bar3d') {
            if (out.barWidthM != null && out.barDepthM == null)
                out.barDepthM = out.barWidthM;
            else if (out.barDepthM != null && out.barWidthM == null)
                out.barWidthM = out.barDepthM;
            else if (out.barWidthM == null && out.barDepthM == null) {
                out.barWidthM = auto.barWidthM;
                out.barDepthM = auto.barDepthM;
            }
        }
        return out;
    }
    // ── style helpers (тонкие обёртки над GeojsonUtils) ─────────────
    _getTitle(props) { return getTitle(this.titleField, props, this.titleFallback); }
    _getTooltip(props) { return getTooltip(this.tooltip, this.tooltipField, props); }
    _evaluateValueExpression(props, exprOrFn) {
        return evaluateValueExpression(props, exprOrFn);
    }
    _resolveStyle(props, type) {
        return resolveStyle(this.style, props, type);
    }
    _normalizeStyle(src, aliases) { return normalizeStyle(src, aliases); }
    _interpolateStyle(style, props) {
        return interpolateStyle(style, props);
    }
    // ── dispatch ────────────────────────────────────────────────────
    /** Порционный разбор больших FeatureCollection: по кадру на порцию. */
    async _parseAsync(geojson, token) {
        const type = geojson.type;
        const features = type === 'FeatureCollection'
            ? geojson.features
            : null;
        if (!features || features.length <= PARSE_CHUNK_SIZE) {
            this._parse(geojson);
            return;
        }
        const frame = () => new Promise((resolve) => {
            if (typeof requestAnimationFrame === 'function')
                requestAnimationFrame(() => resolve());
            else
                setTimeout(resolve, 0);
        });
        for (let i = 0; i < features.length; i += PARSE_CHUNK_SIZE) {
            if (token !== (this._buildToken ?? 0))
                return;
            const end = Math.min(features.length, i + PARSE_CHUNK_SIZE);
            for (let k = i; k < end; k++) {
                // Проверяем токен на каждой фиче: устаревшая сборка не должна
                // дописывать объекты в _objects, уже принадлежащий новой сборке.
                if (token !== (this._buildToken ?? 0))
                    return;
                this._addFeature(features[k], k);
            }
            if (end < features.length)
                await frame();
        }
    }
    _parse(geojson) {
        const type = geojson.type;
        if (type === 'FeatureCollection') {
            geojson.features.forEach((f, i) => this._addFeature(f, i));
        }
        else if (type === 'Feature') {
            this._addFeature(geojson);
        }
        else if (type === 'Point' || type === 'LineString' || type === 'MultiLineString'
            || type === 'Polygon' || type === 'MultiPolygon') {
            this._addFeature({ type: 'Feature', geometry: geojson, properties: {} });
        }
        else {
            console.debug(`GeoJSONLayer: type "${type}" not supported`);
        }
    }
    _addFeature(feature, index = 0) {
        const props = feature.properties ?? {};
        if (this.featureFilter && !this.featureFilter(feature))
            return;
        const geom = feature.geometry;
        if (!geom)
            return;
        // Точечный способ: если включён (dots / dotsToOptions / props.dots) — строим точки
        // и не рисуем фичу обычным способом. Иначе — стандартная отрисовка.
        if ((this.dots || this.dotsToOptions || props.dots) && this._addDotsFeature(feature, index))
            return;
        switch (geom.type) {
            case 'Point':
                if (this.vectorToOptions && props.vector === true)
                    this._addVectorFeature(feature);
                else
                    this._addPointFeature(feature);
                break;
            case 'LineString':
            case 'MultiLineString':
                if (this.vectorToOptions || props.vector === true || this.style?.vector) {
                    this._addVectorFeature(feature);
                }
                else {
                    this._addLineFeature(feature);
                }
                break;
            case 'Polygon':
            case 'MultiPolygon':
                this._addPolygonFeature(feature);
                break;
            default:
                console.debug(`GeoJSONLayer: type "${geom.type}" not supported`);
        }
    }
    // ── diagram config → opts ───────────────────────────────────────
    _diagram3DFromConfig(_f, props) {
        const cfg = this.diagram3D;
        if (!cfg?.fields?.length)
            return null;
        const unitM = this._diagram3DAuto?.unitM ?? (typeof cfg.unitM === 'number' ? cfg.unitM : 1);
        const minVal = (cfg.minValueM ?? 0) > 0 ? (cfg.minValueM / unitM) : 0;
        const segments = expandDiagramFields(cfg.fields, props, cfg.colorMap);
        const data = segments.map(s => {
            const value = Math.max(s.value, minVal);
            return s.color !== undefined
                ? { label: s.label, value, color: s.color }
                : { label: s.label, value };
        });
        if (!data.length)
            return null;
        let tooltip = this._getTooltip(props);
        if (!tooltip)
            tooltip = data.map(d => `${d.label}: <b>${d.value}</b>`).join('<br>');
        return {
            type: cfg.type ?? 'bar3d', data, unitM,
            barWidthM: cfg.barWidthM, barDepthM: cfg.barDepthM, gapM: cfg.gapM,
            strokeColor: cfg.stroke ?? cfg.strokeColor, strokeWidthM: cfg.widthM ?? cfg.strokeWidthM,
            minZoom: cfg.minZoom, maxZoom: cfg.maxZoom, tooltip,
            altitude: cfg.altitude, altitudeMode: cfg.altitudeMode,
            unitValue: cfg.unitValue, maxCols: cfg.maxCols, primitiveType: cfg.primitiveType,
        };
    }
    _diagramFromConfig(_f, props) {
        const cfg = this.diagram;
        if (!cfg?.fields?.length)
            return null;
        const typeName = cfg.type ?? 'bar';
        const unitPx = resolveDiagramUnitPx(typeName, cfg, this._diagramAuto?.unitPx);
        const data = expandDiagramFields(cfg.fields, props, cfg.colorMap);
        if (!data.length)
            return null;
        let tooltip = this._getTooltip(props);
        if (!tooltip) {
            tooltip = data.map(d => (d.color
                ? `<span style="display:inline-block;width:10px;height:10px;background:${d.color};margin-right:6px;border-radius:2px;"></span>`
                : '') + `${d.label}: <b>${d.value}</b>`).join('<br>');
        }
        const label = cfg.labelField ? String(props[cfg.labelField] ?? '') : '';
        return {
            type: typeName, data, unitPx,
            orientation: cfg.orientation, barWidth: cfg.barWidth, gap: cfg.gap, padding: cfg.padding,
            strokeColor: cfg.stroke ?? cfg.strokeColor, strokeWidth: cfg.width ?? cfg.strokeWidth,
            label: label || undefined, labelPosition: cfg.labelPosition,
            labelFont: cfg.labelFont, labelColor: cfg.labelColor,
            unitValue: cfg.unitValue, maxCols: cfg.maxCols, shape: cfg.shape,
            showTotal: cfg.showTotal, totalFont: cfg.totalFont, totalBg: cfg.totalBg,
            totalColor: cfg.totalColor, totalBorder: cfg.totalBorder, projection: cfg.projection,
            minZoom: cfg.minZoom, maxZoom: cfg.maxZoom, tooltip,
            coins: this._diagramCoins ?? cfg.coins,
            segmentSizes: cfg.segmentSizes,
        };
    }
    /**
     * Возвращает копию GeoJSON, где в `properties` каждой фичи добавлены
     * вычисляемые метрики `calcArea` / `calcPerimeter` / `calcLength` из геометрии.
     * Исходные поля (например, `area` из данных) не перезаписываются: если поле
     * уже есть, оно сохраняется. Так картограмма (`choropleth.value: 'calcArea'`),
     * шаблоны тултипов и подписей видят площадь без отдельных настроек.
     */
    _withGeoMetrics(geojson) {
        if (!geojson)
            return geojson;
        const src = this.crs ? Projections.get(this.crs) : Projections.get('EPSG:4326');
        const toWgs84 = (pt) => {
            const nn = SpatialObject.normalizePosition(pt, src);
            if (nn.lonLat)
                return [nn.lonLat[0], nn.lonLat[1]];
            const ll = src?.toLonLat?.(nn.coord);
            return ll && Number.isFinite(ll[0]) && Number.isFinite(ll[1]) ? [ll[0], ll[1]] : null;
        };
        const enrich = (f) => {
            if (!f?.geometry)
                return f;
            const m = geometryMetrics(f.geometry, toWgs84);
            if (!Object.keys(m).length)
                return f;
            const props = { ...(f.properties ?? {}) };
            for (const k of Object.keys(m))
                if (props[k] === undefined)
                    props[k] = m[k];
            return { ...f, properties: props };
        };
        if (geojson.type === 'FeatureCollection') {
            return { ...geojson, features: geojson.features.map(enrich) };
        }
        if (geojson.type === 'Feature')
            return enrich(geojson);
        return geojson;
    }
    /** Растягивает Антарктиду до -90°, если данные обрезаны по -84°; клонирует данные. */
    _extendAntarcticaGeoJSON(geojson) {
        if (!geojson)
            return geojson;
        if (this.crs) {
            const c = Projections.get(this.crs);
            if (!c?.isGeographic)
                return geojson;
        }
        // Глубокое клонирование (безопасно для больших объектов)
        const clone = typeof structuredClone === 'function'
            ? structuredClone(geojson)
            : JSON.parse(JSON.stringify(geojson));
        const processFeature = (feature) => {
            if (!feature.geometry)
                return;
            const geomType = feature.geometry.type;
            if (geomType !== 'Polygon' && geomType !== 'MultiPolygon')
                return;
            // Ищем Антарктиду по имени (учитываем разные регистры и языки)
            const props = feature.properties ?? {};
            const name = String(props.name || props.NAME || props.NAME_RU || '').toLowerCase();
            if (!name.includes('antarctica') && !name.includes('антарктида'))
                return;
            const extendCoords = (coords) => {
                if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
                    // Не доходим ровно до полюса: некоторые проекции (Гуд/Мольвейде)
                    // ломаются в Math.sin(±90°) и возвращают NaN.
                    if (coords[1] < -84)
                        coords[1] = -89.9999;
                    else if (coords[1] > 84)
                        coords[1] = 89.9999;
                }
                else if (Array.isArray(coords)) {
                    for (const c of coords)
                        extendCoords(c);
                }
            };
            extendCoords(feature.geometry.coordinates);
        };
        if (clone.type === 'FeatureCollection') {
            clone.features.forEach(processFeature);
        }
        else if (clone.type === 'Feature') {
            processFeature(clone);
        }
        else if (clone.type === 'Polygon' || clone.type === 'MultiPolygon') {
            processFeature({ type: 'Feature', geometry: clone, properties: {} });
        }
        return clone;
    }
    // ── parsers (тонкие обёртки) ────────────────────────────────────
    _parseIconSize(raw) { return parseIconSize(raw); }
    _parseSizeSpec(raw) { return parseSizeSpec(raw); }
    _parsePair(raw) { return parsePair(raw); }
    _parseTriple(raw) { return parseTriple(raw); }
    _asNumber(v) { return asNumber(v); }
}
Object.assign(GeoJSONLayer.prototype, PointsMixin, ShapesMixin, VectorsMixin, DotsMixin);
