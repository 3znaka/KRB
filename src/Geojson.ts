/** Класс GeoJSONLayer; типы и хелперы — в GeojsonUtils.ts (реэкспорт ниже). */
import { Layer } from './Layers.js';
import type { IconSize } from './Marker.js';
import type { Vec3, SizeSpec, PrimitiveType } from './Marker3D.js';
import type { Area3DFit } from './Area3D.js';
import type { ArrowSizeMode } from './Vector3D.js';
import type { Diagram } from './Diagram.js';
import type { Diagram3D, Diagram3DSpawnOptions } from './Diagram3D.js';
import type { PointCloud } from './PointCloud.js';
import { getAutoCoins, resolveDiagramUnitPx, MIN_COIN_DIAMETER_PX } from './DiagramTypes.js';
import type { Diagram3DData } from './Diagram3DTypes.js';
import { calculateBreaks, makeBreaksPretty, getClassIndex } from './Classification.js';
import { resolveColorRamp, invertColorRamp, sampleColorRamp } from './ColorRamps.js';
import {
    buildDiagramLegend, buildChoroplethLegend, buildDiagram3DLegend,
    type MapLegend, type LegendOptions, type LegendContext,
} from './Legend.js';
import { Projections } from './Projections.js';
import { SpatialObject } from './SpatialObject.js';
import { geometryMetrics } from './Geodesy.js';

import {
    type GeoJSONFeature, type GeoJSONInput, type GeoJSONGeometry, type GeoJSONFeatureCollection,
    type Props, type ChoroplethConfig, type Diagram3DLayerConfig, type DiagramLayerConfig,
    type DotsLayerConfig, type DotsSpawnOptions,
    type StyleConfig, type StyleRule, type StyleTypeConfig, type StyleTypeKey,
    type FeatureFilterSpec, type FeatureFilterInput, type DiagramSpawnOptions,
    type GeoJSONLayerOptions, type PointOptionsCallback, type Point3DOptionsCallback,
    type LineOptionsCallback, type PolygonOptionsCallback, type Polygon3DOptionsCallback,
    type VectorOptionsCallback, type OnEachFeatureCallback,
    compileExpressionFilter, compileObjectFilter, mapboxToJsExpr,
    resolveColorMapValue, resolveStyle, normalizeStyle,
    interpolateStyle, evaluateValueExpression, getTitle, getTooltip,
    parseIconSize, parseSizeSpec, parsePair, parseTriple, asNumber,
} from './GeojsonUtils.js';

import { PointsMixin, type GeoJSONLayerPoints } from './GeojsonPoints.js';
import { ShapesMixin, type GeoJSONLayerShapes } from './GeojsonShapes.js';
import { VectorsMixin, type GeoJSONLayerVectors } from './GeojsonVectors.js';
import { DotsMixin, type GeoJSONLayerDots } from './GeojsonDotsMixin.js';

// Реэкспорт типов/констант/хелперов — сохраняет все текущие импорты.
export * from './GeojsonUtils.js';

// =====================================================================
// GeoJSONLayer
// =====================================================================

/** Число фич, строящихся за один кадр. */
const PARSE_CHUNK_SIZE = 12;

export class GeoJSONLayer extends Layer {
    public url: string | null = null;
    public data: GeoJSONInput | null = null;
    public crs: string | null = null;
    public tooltipOnHover = false;
    public legend: MapLegend | null = null;

    public extendAntarctica = false;

    public choropleth: ChoroplethConfig | null = null;
    public _choroplethBreaks: number[] = [];
    public _choroplethRamp: any = null;

    public diagram3D: Diagram3DLayerConfig | null = null;
    public diagram3DToOptions: ((f: GeoJSONFeature, p: Props) => Diagram3DSpawnOptions | null) | null = null;
    public onEachDiagram3D: ((f: GeoJSONFeature, d: Diagram3D) => void) | null = null;

    private _diagram3DAuto: { unitM: number; barWidthM: number; barDepthM: number } | null = null;
    private _diagramAuto: { unitPx: number } | null = null;
    private _diagramCoins: number[] | null = null;

    public featureFilter: ((f: GeoJSONFeature) => boolean) | null = null;
    public filterSpec: FeatureFilterSpec | null = null;
    public filterExpression: string | null = null;

    public onEachFeature: OnEachFeatureCallback | null = null;
    public style: StyleConfig | null = null;
    public titleField: string | null = null;

    public pointToOptions: PointOptionsCallback | null = null;
    public point3DToOptions: Point3DOptionsCallback | null = null;
    public lineToOptions: LineOptionsCallback | null = null;
    public polygonToOptions: PolygonOptionsCallback | null = null;
    public polygon3DToOptions: Polygon3DOptionsCallback | null = null;
    public vectorToOptions: VectorOptionsCallback | null = null;
    public legendToOptions:
        ((ctx: LegendContext) => Partial<LegendOptions> | null | undefined) | null = null;

    public tooltip: string | ((props: Props) => string | null) | null = null;
    /** @deprecated Используйте `tooltip: '{fieldName}'`. */
    public tooltipField: string | null = null;

    public diagram: DiagramLayerConfig | null = null;
    public diagramToOptions: ((f: GeoJSONFeature, p: Props) => DiagramSpawnOptions | null) | null = null;
    public onEachDiagram: ((f, d) => void) | null = null;

    public dots: DotsLayerConfig | null = null;
    public dotsToOptions: ((f: GeoJSONFeature, p: Props) => DotsSpawnOptions | null) | null = null;
    public onEachDots: ((f: GeoJSONFeature, c: PointCloud) => void) | null = null;

    public defaultIconUrl = 'marker.png';
    public defaultIconSize: IconSize = [16, 16];
    public defaultAnchor: [number, number] = [0.5, 1.0];

    public default3DPrimitiveType: PrimitiveType = 'box';
    public default3DSize: SizeSpec | null = [100, 100, 100];
    public default3DAnchor: Vec3 = [0.5, 0, 0.5];
    public default3DAltitude = 0;
    public default3DAltitudeMode: 'clampToGround' | 'absolute' = 'clampToGround';

    public defaultLineColor: string | number = '#3388ff';
    public defaultLineWidth = 2;
    public defaultLineOpacity = 1;
    public defaultLineAltitudeMode: 'clampToGround' | 'absolute' = 'absolute';
    public defaultLineAltitude = 10;
    // undefined = «не задано»: тогда полилиния сама включит depth на глобусе.
    public defaultLineDepthTest: boolean | undefined = undefined;
    public defaultLineDepthWrite: boolean | undefined = undefined;
    public defaultLineMinZoom = -Infinity;
    public defaultLineMaxZoom = Infinity;

    public defaultVectorColor: string | number = '#3388ff';
    public defaultVectorWidth = 2;
    public defaultVectorOpacity = 1;
    public defaultVectorArrowSize = 10;
    public defaultVectorArrowSizeMode: ArrowSizeMode = 'px';
    public defaultVectorHeightScale = 1;
    public defaultVectorAltitude = 0;
    public defaultVectorAltitudeMode: 'clampToGround' | 'absolute' = 'absolute';
    public defaultVectorDepthTest = false;
    public defaultVectorDepthWrite = false;
    public defaultVectorMinZoom = -Infinity;
    public defaultVectorMaxZoom = Infinity;
    public defaultVectorSimplify = true;
    public defaultVectorSimplifyTolerance = 0.5;
    public defaultVectorSimplifyZoomBucket = 1;

    public defaultFillColor: string | number = '#3388ff';
    public defaultFillOpacity = 0.5;
    public defaultStrokeColor: string | number = '#000000';
    public defaultStrokeWidth = 2;
    public defaultStrokeOpacity = 1;
    public defaultPolygonAltitudeMode: 'clampToGround' | 'absolute' = 'absolute';
    public defaultPolygonAltitude = 10;
    public defaultPolygonDepthTest: boolean | undefined = undefined;
    public defaultPolygonDepthWrite: boolean | undefined = undefined;
    public defaultPolygonMinZoom = -Infinity;
    public defaultPolygonMaxZoom = Infinity;
    public defaultPolygonExtruded = false;
    /** Режим подписи полигонов по умолчанию: 'point' | 'inside' (см. PolygonOptions.labelMode). */
    public defaultPolygonLabelMode: 'point' | 'inside' | 'inside2' = 'point';
    public defaultPolygonLabelOptions: Record<string, number> | null = null;
    /** Капители для подписей объектов слоя по умолчанию (null — глобальная настройка карты). */
    public defaultTitleCaps: boolean | null = null;
    public defaultPolygonHeight = 0;
    public defaultPolygonMinHeight = 0;

    public defaultPolygon3DPrimitiveType: PrimitiveType = 'box';
    public defaultPolygon3DSize: SizeSpec | null = null;
    public defaultPolygon3DAnchor: [number, number, number] = [0.5, 0, 0.5];
    public defaultPolygon3DAltitude = 0;
    public defaultPolygon3DAltitudeMode: 'clampToGround' | 'absolute' = 'clampToGround';
    public defaultPolygon3DFit: Area3DFit = 'stretch';
    public defaultPolygon3DRotate = 0;
    public defaultPolygon3DModelUrl: string | null = null;
    public defaultPolygon3DDepthTest = true;
    public defaultPolygon3DDepthWrite = true;

    private _buildToken = 0;
    private _loaded = false;

    static fromMapboxFilter(arr: readonly unknown[]): string { return mapboxToJsExpr(arr); }

    constructor(o: GeoJSONLayerOptions = {}) {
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

        this.style = o.style ?? null;
        this.titleField = o.titleField ?? null;

        this.pointToOptions = o.pointToOptions ?? null;
        this.point3DToOptions = o.point3DToOptions ?? null;
        this.lineToOptions = o.lineToOptions ?? null;
        this.polygonToOptions = o.polygonToOptions ?? null;
        this.polygon3DToOptions = o.polygon3DToOptions ?? null;
        this.vectorToOptions = o.vectorToOptions ?? null;

        this.tooltip = o.tooltip ?? null;
        this.tooltipField = o.tooltipField ?? null;

        this.defaultIconUrl = o.defaultIconUrl ?? 'marker.png';
        this.defaultIconSize = o.defaultIconSize ?? [16, 16];
        this.defaultAnchor = o.defaultAnchor ?? [0.5, 1.0];

        this.default3DPrimitiveType = o.default3DPrimitiveType ?? 'box';
        this.default3DSize = o.default3DSize ?? [100, 100, 100];
        this.default3DAnchor = o.default3DAnchor ?? [0.5, 0, 0.5];
        this.default3DAltitude = o.default3DAltitude ?? 0;
        this.default3DAltitudeMode = o.default3DAltitudeMode ?? 'clampToGround';

        this.defaultLineColor = o.defaultLineColor ?? '#3388ff';
        this.defaultLineWidth = o.defaultLineWidth ?? 2;
        this.defaultLineOpacity = o.defaultLineOpacity ?? 1;
        this.defaultLineAltitudeMode = o.defaultLineAltitudeMode ?? 'absolute';
        this.defaultLineAltitude = o.defaultLineAltitude ?? o.defaultLineAltitudeOffset ?? 10;
        this.defaultLineDepthTest = o.defaultLineDepthTest;
        this.defaultLineDepthWrite = o.defaultLineDepthWrite;
        this.defaultLineMinZoom = o.defaultLineMinZoom ?? -Infinity;
        this.defaultLineMaxZoom = o.defaultLineMaxZoom ?? Infinity;

        this.defaultVectorColor = o.defaultVectorColor ?? '#3388ff';
        this.defaultVectorWidth = o.defaultVectorWidth ?? 2;
        this.defaultVectorOpacity = o.defaultVectorOpacity ?? 1;
        this.defaultVectorArrowSize = o.defaultVectorArrowSize ?? 10;
        this.defaultVectorArrowSizeMode = o.defaultVectorArrowSizeMode ?? 'px';
        this.defaultVectorHeightScale = o.defaultVectorHeightScale ?? 1;
        this.defaultVectorAltitude = o.defaultVectorAltitude ?? 0;
        this.defaultVectorAltitudeMode = o.defaultVectorAltitudeMode ?? 'absolute';
        this.defaultVectorDepthTest = o.defaultVectorDepthTest ?? false;
        this.defaultVectorDepthWrite = o.defaultVectorDepthWrite ?? false;
        this.defaultVectorMinZoom = o.defaultVectorMinZoom ?? -Infinity;
        this.defaultVectorMaxZoom = o.defaultVectorMaxZoom ?? Infinity;
        this.defaultVectorSimplify = o.defaultVectorSimplify ?? true;
        this.defaultVectorSimplifyTolerance = o.defaultVectorSimplifyTolerance ?? 0.5;
        this.defaultVectorSimplifyZoomBucket = o.defaultVectorSimplifyZoomBucket ?? 1;

        this.defaultFillColor = o.defaultFill ?? o.defaultFillColor ?? '#3388ff';
        this.defaultFillOpacity = o.defaultFillOpacity ?? 0.5;
        this.defaultStrokeColor = o.defaultStroke ?? o.defaultStrokeColor ?? '#000000';
        this.defaultStrokeWidth = o.defaultWidth ?? o.defaultStrokeWidth ?? 2;
        this.defaultStrokeOpacity = o.defaultStrokeOpacity ?? 1;
        this.defaultPolygonAltitudeMode = o.defaultPolygonAltitudeMode ?? 'absolute';
        this.defaultPolygonAltitude = o.defaultPolygonAltitude ?? o.defaultPolygonAltitudeOffset ?? 0;
        // undefined = «не задано явно»: Polygon сам выберет дефолт (для глобуса — true).
        this.defaultPolygonDepthTest = o.defaultPolygonDepthTest;
        this.defaultPolygonDepthWrite = o.defaultPolygonDepthWrite;
        this.defaultPolygonMinZoom = o.defaultPolygonMinZoom ?? -Infinity;
        this.defaultPolygonMaxZoom = o.defaultPolygonMaxZoom ?? Infinity;
        this.defaultPolygonExtruded = o.defaultPolygonExtruded ?? false;
        this.defaultPolygonLabelMode = o.defaultPolygonLabelMode ?? 'point';
        this.defaultPolygonLabelOptions = o.defaultPolygonLabelOptions ?? null;
        this.defaultTitleCaps = o.defaultTitleCaps ?? null;
        this.defaultPolygonHeight = o.defaultPolygonHeight ?? 0;
        this.defaultPolygonMinHeight = o.defaultPolygonMinHeight ?? 0;

        this.defaultPolygon3DPrimitiveType = o.defaultPolygon3DPrimitiveType ?? 'box';
        this.defaultPolygon3DSize = o.defaultPolygon3DSize ?? null;
        this.defaultPolygon3DAnchor = o.defaultPolygon3DAnchor ?? [0.5, 0, 0.5];
        this.defaultPolygon3DAltitude = o.defaultPolygon3DAltitude ?? 0;
        this.defaultPolygon3DAltitudeMode = o.defaultPolygon3DAltitudeMode ?? 'clampToGround';
        this.defaultPolygon3DFit = o.defaultPolygon3DFit ?? 'stretch';
        this.defaultPolygon3DRotate = o.defaultPolygon3DTurns ?? o.defaultPolygon3DRotate ?? 0;
        this.defaultPolygon3DModelUrl = o.defaultPolygon3DModelUrl ?? null;
        this.defaultPolygon3DDepthTest = o.defaultPolygon3DDepthTest ?? true;
        this.defaultPolygon3DDepthWrite = o.defaultPolygon3DDepthWrite ?? true;

        this.legendToOptions = o.legendToOptions ?? null;
    }

override addTo(map: any): this {
    super.addTo(map);
    if (!this._loaded && !this._readyPromise) {
        this._readyPromise = this._load();
    }
    return this;
}

reload(): void {
    const self = this as any;
    // Отменяем незавершённую порционную постройку.
    this._buildToken = (this._buildToken ?? 0) + 1;
    // Удаляем все объекты надёжно: remove() не вызывается для тех, у кого уже
    // нет _map/_layer, и они оставались в _objects → список рос на каждом
    // переключении (89 → 334 → 668). Чистим явно и сам массив.
    for (const obj of [...(self._objects ?? [])]) {
        try { obj.remove(); } catch { /* уже отвязан */ }
    }
    if (self._objects && self._objects.length) self._objects.length = 0;
    self._objects = [];
    if (this.legend) { try { this.legend.destroy(); } catch {} this.legend = null; }
    this._loaded = false;

    if (self._map) {
        this._readyPromise = this._load();
    } else {
        this._readyPromise = null;
    }
}

    // ── setters ─────────────────────────────────────────────────────
    setData(data: GeoJSONInput | null): this {
        this.data = data;
        if (this._map) this.reload(); else this._loaded = false;
        return this;
    }

    /**
     * Обновляет значения без пересоздания геометрии; при несовпадении фич — полный reload().
     * Возвращает true, если обновлено на месте.
     */
    updateData(
        data: GeoJSONInput,
        options: { matchField?: string } = {},
    ): boolean {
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
            : (data.type === 'Feature' ? [data as GeoJSONFeature] : []);

        // Только объекты, созданные из фич с этим полем (полигоны/линии/точки).
        const objects = (this as any)._objects as any[];
        if (!objects || objects.length !== features.length) {
            this.reload();
            return false;
        }

        const byKey = new Map<string, any>();
        for (const obj of objects) {
            const props = typeof obj.getProperties === 'function' ? obj.getProperties() : null;
            const key = props?.[matchField];
            if (key == null) { this.reload(); return false; }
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
            const obj = byKey.get(String(feature.properties![matchField]));
            const props = feature.properties ?? {};

            if (typeof obj.setProperties === 'function') obj.setProperties(props);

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
        const batcher = (this as any)._polygonBatcher;
        if (batcher && typeof batcher.recolorAll === 'function') {
            batcher.recolorAll();
        }
        return true;
    }

    /** Цвет класса картограммы для набора свойств (или «нет данных»). */
    _choroplethColorOf(props: Props): string {
        const cfg = this.choropleth;
        if (!cfg) return this.defaultFillColor as string;
        const val = this._evaluateValueExpression(props, cfg.value);
        if (!isFinite(val)) return cfg.noDataColor ?? '#cccccc';
        const idx = getClassIndex(val, this._choroplethBreaks);
        const denom = Math.max(1, this._choroplethBreaks.length - 2);
        const rgba = sampleColorRamp(this._choroplethRamp, idx / denom);
        return `#${((1 << 24) + (rgba[0] << 16) + (rgba[1] << 8) + rgba[2]).toString(16).slice(1)}`;
    }

    setUrl(url: string | null): this {
        this.url = url;
        if (this._map) this.reload(); else this._loaded = false;
        return this;
    }
    setStyle(style: StyleConfig | null): this {
        this.style = style;
        if (this._map && this._loaded) this.reload();
        return this;
    }
    setChoropleth(cfg: ChoroplethConfig | null): this {
        this.choropleth = cfg;
        if (this._map && this._loaded) this.reload();
        return this;
    }
    setDiagram(cfg: DiagramLayerConfig | null): this {
        this.diagram = cfg;
        if (this._map && this._loaded) this.reload();
        return this;
    }
    setDiagram3D(cfg: Diagram3DLayerConfig | null): this {
        this.diagram3D = cfg;
        if (this._map && this._loaded) this.reload();
        return this;
    }
    getLegend(): MapLegend | null { return this.legend; }
    getDiagramCoins(): number[] | null { return this._diagramCoins; }

    setFeatureFilter(input: FeatureFilterInput): this {
        this._applyFilter(input);
        if (this._map && this._loaded) this.reload();
        return this;
    }
    setFilter(input: FeatureFilterInput): this { return this.setFeatureFilter(input); }
    getFilter(): FeatureFilterInput {
        if (this.filterExpression != null) return this.filterExpression;
        if (this.filterSpec != null) return this.filterSpec;
        return this.featureFilter;
    }
    addData(data: GeoJSONInput): this { 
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
    private _applyFilter(input: unknown): void {
        if (Array.isArray(input)) {
            try { input = GeoJSONLayer.fromMapboxFilter(input); }
            catch (err) {
                console.warn('GeoJSONLayer: cannot convert Mapbox filter.', err, input);
                this.featureFilter = this.filterSpec = this.filterExpression = null;
                return;
            }
        }
        if (!input) { this.featureFilter = this.filterSpec = this.filterExpression = null; return; }
        if (typeof input === 'function') {
            this.featureFilter = input as (f: GeoJSONFeature) => boolean;
            this.filterSpec = this.filterExpression = null;
            return;
        }
        if (typeof input === 'string') {
            const trimmed = input.trim();
            if (!trimmed) { this.featureFilter = this.filterSpec = this.filterExpression = null; return; }
            this.featureFilter = compileExpressionFilter(trimmed);
            this.filterSpec = null;
            this.filterExpression = trimmed;
            return;
        }
        const spec = input as FeatureFilterSpec;
        if (!Object.keys(spec).length) {
            this.featureFilter = this.filterSpec = this.filterExpression = null;
            return;
        }
        this.featureFilter = compileObjectFilter(spec);
        this.filterSpec = spec;
        this.filterExpression = null;
    }

    // ── load ────────────────────────────────────────────────────────
   private async _load(): Promise<void> {
        let geojson: GeoJSONInput | null = null;
        // Токен фиксируем до первого await: если за время ожидания был вызван
        // reload()/setData(), эта (уже устаревшая) загрузка не должна ничего
        // добавлять в _objects — иначе объекты дублируются (89 → 334 → 668).
        const startToken = this._buildToken ?? 0;
        try {
if (this.crs) await Projections.ensure(this.crs);
            if (startToken !== (this._buildToken ?? 0)) return;

            if (this.data) {
                geojson = this.extendAntarctica 
                    ? this._extendAntarcticaGeoJSON(this.data) 
                    : this.data;
            } else if (this.url) {
                const resp = await fetch(this.url);
                if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                const fetched = await resp.json() as GeoJSONInput;
                geojson = this.extendAntarctica 
                    ? this._extendAntarcticaGeoJSON(fetched) 
                    : fetched;
            }
            if (!geojson) { console.warn('GeoJSONLayer: no data or URL'); return; }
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
            if (token !== (this._buildToken ?? 0)) return;
            this._buildLegend(geojson);
            this._loaded = true;
        } catch (err) { console.error('GeoJSONLayer: load/parse error', err); }
    }

    private _buildLegend(geojson: GeoJSONInput): void {
        if (this.legend) { try { this.legend.destroy(); } catch {} this.legend = null; }
        let kind: 'diagram' | 'diagram3D' | 'choropleth' | null = null;
        let cfg: any = null;
        let legendOpts: LegendOptions | undefined;
        if (this.diagram?.legend) { kind = 'diagram'; cfg = this.diagram; legendOpts = this.diagram.legend; }
        else if (this.diagram3D?.legend) { kind = 'diagram3D'; cfg = this.diagram3D; legendOpts = this.diagram3D.legend; }
        else if (this.choropleth?.legend) { kind = 'choropleth'; cfg = this.choropleth; legendOpts = this.choropleth.legend; }
        if (!kind || !legendOpts) return;
        if (this.legendToOptions) {
            try {
                const ctx: LegendContext = { layer: this, kind, cfg, geojson, base: legendOpts };
                const patch = this.legendToOptions(ctx);
                if (patch === null) return;
                if (patch) legendOpts = { ...legendOpts, ...patch };
            } catch (err) { console.warn('GeoJSONLayer: legendToOptions threw', err); }
        }
        try {
            const builder = kind === 'diagram'
                ? buildDiagramLegend(this, geojson, cfg, legendOpts)
                : kind === 'diagram3D'
                    ? buildDiagram3DLegend(this, geojson, cfg, legendOpts)
                    : buildChoroplethLegend(this, geojson, cfg, legendOpts);
            this.legend = builder;
            if (legendOpts.target) this.legend.mount(legendOpts.target);
            legendOpts.onReady?.(this.legend);
        } catch (err) { console.warn('GeoJSONLayer: legend build failed', err); }
    }

    // ── choropleth / autoscale ──────────────────────────────────────
    private _calculateChoroplethBreaks(geojson: GeoJSONInput): void {
        if (!this.choropleth) return;
        const values: number[] = [];
        const visit = (f: GeoJSONFeature) => {
            if (!f.properties) return;
            const v = this._evaluateValueExpression(f.properties, this.choropleth!.value);
            if (isFinite(v)) values.push(v);
        };
        if (geojson.type === 'FeatureCollection') geojson.features.forEach(visit);
        else if (geojson.type === 'Feature') visit(geojson);

        this._choroplethBreaks = calculateBreaks(
            values,
            this.choropleth.classification ?? 'jenks',
            this.choropleth.classes ?? 5,
        );
        if (this.choropleth.pretty && !Array.isArray(this.choropleth.classification)) {
            this._choroplethBreaks = makeBreaksPretty(this._choroplethBreaks);
        }
    }

    private _computeDiagramAuto(geojson: GeoJSONInput): void {
        this._diagramAuto = null;
        const cfg = this.diagram;
        if (!cfg?.fields?.length || cfg.unitPx !== 'auto') return;
        let maxValue = 0;
        const scan = (f: GeoJSONFeature) => {
            if (this.featureFilter && !this.featureFilter(f)) return;
            const p = f.properties ?? {};
            for (const k of cfg.fields) {
                const v = Number(p[k]);
                if (isFinite(v) && v > maxValue) maxValue = v;
            }
        };
        if (geojson.type === 'FeatureCollection') geojson.features.forEach(scan);
        else if (geojson.type === 'Feature') scan(geojson);
        if (maxValue <= 0) return;
        this._diagramAuto = { unitPx: (cfg.maxHeightPx ?? 200) / maxValue };
    }

    /** Для `coin`: единый набор номиналов на слой — рендер и легенда совпадают. */
    private _computeCoinDenoms(geojson: GeoJSONInput): void {
        this._diagramCoins = null;
        const cfg = this.diagram;
        if (!cfg || (cfg.type ?? 'bar') !== 'coin') return;
        if (cfg.coins && cfg.coins.length > 0) {
            this._diagramCoins = [...cfg.coins].sort((a, b) => b - a);
            return;
        }
        const allValues: number[] = [];
        const scan = (f: GeoJSONFeature) => {
            if (this.featureFilter && !this.featureFilter(f)) return;
            const p = f.properties ?? {};
            if (p.diagram === false) return;
            for (const k of cfg.fields) {
                const v = Number(p[k]);
                if (isFinite(v) && v > 0) allValues.push(v);
            }
        };
        if (geojson.type === 'FeatureCollection') geojson.features.forEach(scan);
        else if (geojson.type === 'Feature') scan(geojson);
        if (!allValues.length) return;

        const unitPx = resolveDiagramUnitPx('coin', cfg, this._diagramAuto?.unitPx);
        const minValue = unitPx > 0 ? (MIN_COIN_DIAMETER_PX / 2 / unitPx) ** 2 : Infinity;
        const candidates = getAutoCoins(Math.max(...allValues));
        const visible = candidates.filter(c => c >= minValue);
        if (!visible.length) {
            console.warn('GeoJSONLayer: all coin denominations below ' +
                `${MIN_COIN_DIAMETER_PX}px at unitPx=${unitPx}; keeping the largest.`);
            visible.push(candidates[0]);
        }
        const used = new Set<number>();
        for (const v of allValues) {
            let rem = v;
            for (const c of visible) if (rem >= c) { used.add(c); rem %= c; }
        }
        const filtered = visible.filter(c => used.has(c));
        this._diagramCoins = filtered.length ? filtered : visible;
    }

    private _computeDiagram3DAuto(geojson: GeoJSONInput): void {
        this._diagram3DAuto = null;
        const cfg = this.diagram3D;
        if (!cfg?.fields?.length) return;

        let maxValue = 0, maxBars = 1;
        const scan = (f: GeoJSONFeature) => {
            if (this.featureFilter && !this.featureFilter(f)) return;
            const p = f.properties ?? {};
            let localMax = 0, cnt = 0;
            for (const k of cfg.fields) {
                const v = Number(p[k]);
                if (isFinite(v) && v > 0) { if (v > localMax) localMax = v; cnt++; }
            }
            if (cnt === 0) return;
            if (localMax > maxValue) maxValue = localMax;
            if (cnt > maxBars) maxBars = cnt;
        };
        if (geojson.type === 'FeatureCollection') geojson.features.forEach(scan);
        else if (geojson.type === 'Feature') scan(geojson);
        if (maxValue <= 0) return;

        const unitM = cfg.unitM === 'auto'
            ? (cfg.maxHeightM ?? 1000) / maxValue
            : (typeof cfg.unitM === 'number' ? cfg.unitM : 1);

        let barWidthM = cfg.barWidthM ?? null;
        let barDepthM = cfg.barDepthM ?? null;
        if ((cfg.type ?? 'bar3d') === 'bar3d') {
            if (barWidthM != null && barDepthM == null) barDepthM = barWidthM;
            else if (barDepthM != null && barWidthM == null) barWidthM = barDepthM;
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

    _withDiagram3DAuto(opts: Diagram3DSpawnOptions): Diagram3DSpawnOptions {
        const out = { ...opts };
        const auto = this._diagram3DAuto;
        if (!auto) return out;
        if (out.unitM == null) out.unitM = auto.unitM;
        if ((out.type ?? 'bar3d') === 'bar3d') {
            if (out.barWidthM != null && out.barDepthM == null) out.barDepthM = out.barWidthM;
            else if (out.barDepthM != null && out.barWidthM == null) out.barWidthM = out.barDepthM;
            else if (out.barWidthM == null && out.barDepthM == null) {
                out.barWidthM = auto.barWidthM;
                out.barDepthM = auto.barDepthM;
            }
        }
        return out;
    }

    // ── style helpers (тонкие обёртки над GeojsonUtils) ─────────────
    _getTitle(props: Props): string { return getTitle(this.titleField, props); }
    _getTooltip(props: Props): string { return getTooltip(this.tooltip, this.tooltipField, props); }
    _evaluateValueExpression(props: Props, exprOrFn: string | ((p: Props) => number)): number {
        return evaluateValueExpression(props, exprOrFn);
    }
    _resolveStyle(props: Props, type: StyleTypeKey): StyleRule | null {
        return resolveStyle(this.style, props, type);
    }
    _normalizeStyle<T extends Record<string, any>>(
        src: Record<string, any> | null | undefined,
        aliases: Record<string, string>,
    ): Partial<T> | null { return normalizeStyle<T>(src, aliases); }
    _interpolateStyle<T extends Record<string, any> | null | undefined>(style: T, props: Props): T {
        return interpolateStyle(style, props);
    }

    // ── dispatch ────────────────────────────────────────────────────
    /** Порционный разбор больших FeatureCollection: по кадру на порцию. */
    private async _parseAsync(geojson: GeoJSONInput, token: number): Promise<void> {
        const type = (geojson as { type: string }).type;
        const features = type === 'FeatureCollection'
            ? (geojson as GeoJSONFeatureCollection).features
            : null;
        if (!features || features.length <= PARSE_CHUNK_SIZE) {
            this._parse(geojson);
            return;
        }
        const frame = (): Promise<void> => new Promise((resolve) => {
            if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
            else setTimeout(resolve, 0);
        });
        for (let i = 0; i < features.length; i += PARSE_CHUNK_SIZE) {
            if (token !== (this._buildToken ?? 0)) return;
            const end = Math.min(features.length, i + PARSE_CHUNK_SIZE);
            for (let k = i; k < end; k++) {
                // Проверяем токен на каждой фиче: устаревшая сборка не должна
                // дописывать объекты в _objects, уже принадлежащий новой сборке.
                if (token !== (this._buildToken ?? 0)) return;
                this._addFeature(features[k], k);
            }
            if (end < features.length) await frame();
        }
    }

    private _parse(geojson: GeoJSONInput): void {

        const type = (geojson as { type: string }).type;
        if (type === 'FeatureCollection') {
            (geojson as GeoJSONFeatureCollection).features.forEach((f, i) => this._addFeature(f, i));
        } else if (type === 'Feature') {
            this._addFeature(geojson as GeoJSONFeature);
        } else if (
            type === 'Point' || type === 'LineString' || type === 'MultiLineString'
            || type === 'Polygon' || type === 'MultiPolygon'
        ) {
            this._addFeature({ type: 'Feature', geometry: geojson as GeoJSONGeometry, properties: {} });
        } else {
            console.debug(`GeoJSONLayer: type "${type}" not supported`);
        }
    }

    private _addFeature(feature: GeoJSONFeature, index = 0): void {
        const props = feature.properties ?? {};
        if (this.featureFilter && !this.featureFilter(feature)) return;
        const geom = feature.geometry;
        if (!geom) return;
        // Точечный способ: если включён (dots / dotsToOptions / props.dots) — строим точки
        // и не рисуем фичу обычным способом. Иначе — стандартная отрисовка.
        if ((this.dots || this.dotsToOptions || props.dots) && this._addDotsFeature(feature, index)) return;
        switch (geom.type) {
            case 'Point':
                if (this.vectorToOptions && props.vector === true) this._addVectorFeature(feature);
                else this._addPointFeature(feature);
                break;
            case 'LineString':
            case 'MultiLineString':
                if (this.vectorToOptions || props.vector === true || this.style?.vector) {
                    this._addVectorFeature(feature);
                } else {
                    this._addLineFeature(feature);
                }
                break;
            case 'Polygon':
            case 'MultiPolygon':
                this._addPolygonFeature(feature);
                break;
            default:
                console.debug(`GeoJSONLayer: type "${(geom as any).type}" not supported`);
        }
    }

    // ── diagram config → opts ───────────────────────────────────────
    _diagram3DFromConfig(_f: GeoJSONFeature, props: Props): Diagram3DSpawnOptions | null {
        const cfg = this.diagram3D;
        if (!cfg?.fields?.length) return null;
        const unitM = this._diagram3DAuto?.unitM ?? (typeof cfg.unitM === 'number' ? cfg.unitM : 1);
        const minVal = (cfg.minValueM ?? 0) > 0 ? (cfg.minValueM! / unitM) : 0;

        const data: Diagram3DData[] = [];
        for (const key of cfg.fields) {
            const raw = Number(props[key]);
            if (!isFinite(raw)) continue;
            const value = Math.max(raw, minVal);
            const color = resolveColorMapValue(cfg.colorMap?.[key], raw);
            data.push(color !== undefined ? { label: key, value, color } : { label: key, value });
        }
        if (!data.length) return null;

        let tooltip = this._getTooltip(props);
        if (!tooltip) tooltip = cfg.fields.map(k => `${k}: <b>${props[k]}</b>`).join('<br>');

        return {
            type: cfg.type ?? 'bar3d', data, unitM,
            barWidthM: cfg.barWidthM, barDepthM: cfg.barDepthM, gapM: cfg.gapM,
            strokeColor: cfg.stroke ?? cfg.strokeColor, strokeWidthM: cfg.widthM ?? cfg.strokeWidthM,
            minZoom: cfg.minZoom, maxZoom: cfg.maxZoom, tooltip,
            altitude: cfg.altitude, altitudeMode: cfg.altitudeMode,
            unitValue: cfg.unitValue, maxCols: cfg.maxCols, primitiveType: cfg.primitiveType,
        };
    }

    _diagramFromConfig(_f: GeoJSONFeature, props: Props): DiagramSpawnOptions | null {
        const cfg = this.diagram;
        if (!cfg?.fields?.length) return null;
        const typeName = cfg.type ?? 'bar';
        const unitPx = resolveDiagramUnitPx(typeName, cfg, this._diagramAuto?.unitPx);

        const data = cfg.fields.map(key => {
            const v = Number(props[key]);
            if (!isFinite(v)) return null;
            const color = resolveColorMapValue(cfg.colorMap?.[key], v);
            return {
                label: cfg.labelField ? String(props[cfg.labelField] ?? key) : key,
                value: v, color,
            };
        }).filter((d): d is NonNullable<typeof d> => d !== null);
        if (!data.length) return null;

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
    private _withGeoMetrics(geojson: GeoJSONInput): GeoJSONInput {
        if (!geojson) return geojson;
        const src = this.crs ? Projections.get(this.crs) : Projections.get('EPSG:4326');
        const toWgs84 = (pt: number[]): [number, number] | null => {
            const nn = SpatialObject.normalizePosition(pt, src);
            if (nn.lonLat) return [nn.lonLat[0], nn.lonLat[1]];
            const ll = (src as any)?.toLonLat?.(nn.coord);
            return ll && Number.isFinite(ll[0]) && Number.isFinite(ll[1]) ? [ll[0], ll[1]] : null;
        };
        const enrich = (f: GeoJSONFeature): GeoJSONFeature => {
            if (!f?.geometry) return f;
            const m = geometryMetrics(f.geometry as any, toWgs84);
            if (!Object.keys(m).length) return f;
            const props = { ...(f.properties ?? {}) };
            for (const k of Object.keys(m)) if (props[k] === undefined) props[k] = m[k];
            return { ...f, properties: props };
        };
        if (geojson.type === 'FeatureCollection') {
            return { ...geojson, features: geojson.features.map(enrich) };
        }
        if (geojson.type === 'Feature') return enrich(geojson);
        return geojson;
    }

    /** Растягивает Антарктиду до -90°, если данные обрезаны по -84°; клонирует данные. */
    private _extendAntarcticaGeoJSON(geojson: GeoJSONInput): GeoJSONInput {
        if (!geojson) return geojson;

if (this.crs) {
    const c = Projections.get(this.crs);
    if (!c?.isGeographic) return geojson;
}
        
        // Глубокое клонирование (безопасно для больших объектов)
        const clone = typeof structuredClone === 'function' 
            ? structuredClone(geojson) 
            : JSON.parse(JSON.stringify(geojson));

        const processFeature = (feature: GeoJSONFeature) => {
            if (!feature.geometry) return;
            const geomType = feature.geometry.type;
            if (geomType !== 'Polygon' && geomType !== 'MultiPolygon') return;

            // Ищем Антарктиду по имени (учитываем разные регистры и языки)
            const props = feature.properties ?? {};
            const name = String(props.name || props.NAME || props.NAME_RU || '').toLowerCase();
            if (!name.includes('antarctica') && !name.includes('антарктида')) return;

                        const extendCoords = (coords: any) => {
                if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
                    // Не доходим ровно до полюса: некоторые проекции (Гуд/Мольвейде)
                    // ломаются в Math.sin(±90°) и возвращают NaN.
                    if (coords[1] < -84) coords[1] = -89.9999;
                    else if (coords[1] > 84) coords[1] = 89.9999;
                } else if (Array.isArray(coords)) {
                    for (const c of coords) extendCoords(c);
                }
            };
            extendCoords(feature.geometry.coordinates);
        };

        if (clone.type === 'FeatureCollection') {
            clone.features.forEach(processFeature);
        } else if (clone.type === 'Feature') {
            processFeature(clone as GeoJSONFeature);
        } else if (clone.type === 'Polygon' || clone.type === 'MultiPolygon') {
            processFeature({ type: 'Feature', geometry: clone as GeoJSONGeometry, properties: {} });
        }
        return clone;
    }

    // ── parsers (тонкие обёртки) ────────────────────────────────────
    _parseIconSize(raw: any): IconSize | null { return parseIconSize(raw); }
    _parseSizeSpec(raw: any): SizeSpec | null { return parseSizeSpec(raw); }
    _parsePair(raw: any): [number, number] | null { return parsePair(raw); }
    _parseTriple(raw: any): [number, number, number] | null { return parseTriple(raw); }
    _asNumber(v: any): number | undefined { return asNumber(v); }
}

// interface-merge для доступа TS к методам из миксинов
export interface GeoJSONLayer extends
    GeoJSONLayerPoints, GeoJSONLayerShapes, GeoJSONLayerVectors, GeoJSONLayerDots {}

Object.assign(GeoJSONLayer.prototype, PointsMixin, ShapesMixin, VectorsMixin, DotsMixin);