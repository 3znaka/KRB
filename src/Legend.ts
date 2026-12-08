// Legend.ts
// GeoJSON-адаптер легенды. Ядро (MapLegend, шаблоны, классы, градиент) — в LegendCore.ts;
// здесь только построители, которые читают конфиг GeoJSONLayer (diagram, choropleth, …).
// Публичное ядро реэкспортируется, чтобы существующие импорты не менялись.

import {
    type DiagramData,
    getDiagramType,
    resolveDiagramUnitPx,
    segmentColorByName,
} from './DiagramTypes.js';
import {
    MapLegend, type LegendOptions, type LegendFieldInfo, type LegendClassInfo,
    type LegendFormatContext, defaultFormatNumber, defaultFormatRange,
    renderDiagramCanvas, buildClassLegend,
} from './LegendCore.js';
import type { GeoJSONFeature, GeoJSONInput } from './Geojson.js';
import { expandDiagramFields, type DiagramShapeConfig } from './GeojsonUtils.js';

export * from './LegendCore.js';

// ─────────────────────────────────────────────────────────────────
// Публичные типы адаптера
// ─────────────────────────────────────────────────────────────────

export type ExamplePicker =
    | 'auto'
    | number
    | Record<string, any>
    | ((features: GeoJSONFeature[]) => GeoJSONFeature | null);

export interface LegendContext {
    layer: any;
    kind: 'diagram' | 'diagram3D' | 'choropleth';
    cfg: any;
    geojson: GeoJSONInput;
    base: LegendOptions;
}

/** Контекст императивной легенды диаграмм (diagramLegendToOptions). */
export interface DiagramLegendContext {
    /** Слой, для которого строится легенда. */
    layer: any;
    /** Вся коллекция объектов слоя (до фильтра). */
    geojson: GeoJSONInput;
}

/**
 * Конфиг императивной легенды диаграмм: состав диаграммы (`DiagramShapeConfig`,
 * тот же, что у декларативного `diagram`) плюс опции вывода легенды (`LegendOptions`).
 */
export interface DiagramLegendSpec extends DiagramShapeConfig, LegendOptions {}

// ─────────────────────────────────────────────────────────────────
// GeoJSON-хелперы
// ─────────────────────────────────────────────────────────────────

function featuresOf(input: GeoJSONInput): GeoJSONFeature[] {
    if (input.type === 'FeatureCollection') return input.features;
    if (input.type === 'Feature')           return [input];
    return [{ type: 'Feature', geometry: input, properties: {} } as any];
}

function fallbackColor(colorMapValue: any): string {
    if (!colorMapValue) return '#3498db';
    if (typeof colorMapValue === 'string') return colorMapValue;
    if (Array.isArray(colorMapValue) && colorMapValue.length) {
        return colorMapValue[Math.floor(colorMapValue.length / 2)].color;
    }
    return '#3498db';
}

function pickAverageFeature(
    features: GeoJSONFeature[],
    fields: string[],
): GeoJSONFeature | null {
    if (!features.length) return null;
    const n = features.length;
    // Вектор признаков — по сегментам (для 'Имя: число' это все имена сегментов),
    // а не по сырым полям: иначе массив строк даёт нули и все объекты одинаковы.
    const keys = [...new Set(features.flatMap(f =>
        expandDiagramFields(fields, f.properties ?? {}, undefined).map(s => s.label)))].sort();
    const m = keys.length;
    const valueOf = (f: GeoJSONFeature, key: string): number => {
        const seg = expandDiagramFields(fields, f.properties ?? {}, undefined)
            .find(s => s.label === key);
        return seg ? seg.value : 0;
    };
    const values = features.map(f => keys.map(k => valueOf(f, k)));
    const mean = new Array(m).fill(0);
    const std  = new Array(m).fill(0);

    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) mean[j] += values[i][j];
    for (let j = 0; j < m; j++) mean[j] /= n;
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
        const d = values[i][j] - mean[j];
        std[j] += d * d;
    }
    for (let j = 0; j < m; j++) std[j] = Math.sqrt(std[j] / n) || 1;

    let best = 0, bestScore = Infinity;
    for (let i = 0; i < n; i++) {
        let s = 0;
        for (let j = 0; j < m; j++) {
            const z = (values[i][j] - mean[j]) / std[j];
            s += z * z;
        }
        if (s < bestScore) { bestScore = s; best = i; }
    }
    return features[best];
}

// ─────────────────────────────────────────────────────────────────
// buildDiagramLegend
// ─────────────────────────────────────────────────────────────────

export function buildDiagramLegend(
    layer: any,
    geojson: GeoJSONInput,
    cfg: any,
    opts: LegendOptions,
): MapLegend {
    const features = featuresOf(geojson).filter(f =>
        !layer.featureFilter || layer.featureFilter(f),
    );

    // Список полей легенды — сегменты, а не сырые имена полей: для массива
    // 'Имя: число' (nation) это строки 'Гномы', 'Люди' … Цвет берётся тем же правилом,
    // что и в диаграмме (см. expandDiagramFields).
    // Сегменты слоя: цвет (colorMap или по имени) и суммарная величина по всем объектам.
    // Порядок легенды — по убыванию суммарной величины, при равенстве — по имени,
    // то есть тем же правилом, что сектора пая (см. pieSortedSegments).
    const segmentColors = new Map<string, string | undefined>();
    const segmentTotals = new Map<string, number>();
    for (const f of features) {
        for (const s of expandDiagramFields(cfg.fields ?? [], f.properties ?? {}, cfg.colorMap)) {
            if (!segmentColors.has(s.label)) segmentColors.set(s.label, s.color);
            segmentTotals.set(s.label, (segmentTotals.get(s.label) ?? 0) + Math.max(0, s.value));
        }
    }
    const ordered = [...segmentColors.keys()].sort((a, b) => {
        const d = (segmentTotals.get(b) ?? 0) - (segmentTotals.get(a) ?? 0);
        return d !== 0 ? d : a.localeCompare(b, 'ru');
    });
    const fields: LegendFieldInfo[] = ordered.map(label => ({
        key: label,
        label,
        color: segmentColors.get(label) ?? segmentColorByName(label),
    }));

    const typeName = cfg.type ?? 'bar';

    const legend = new MapLegend({
        layer,
        kind: 'diagram',
        diagramType: typeName,
        title: opts.title,
        template: opts.template,
        fields,
    });

    // ── Масштаб ──────────────────────────────────────────────────
    // Один и тот же unitPx используют рендер, пример и describeScale.
    const type = getDiagramType(typeName);
    const unitPx = resolveDiagramUnitPx(typeName, cfg, layer._diagramAuto?.unitPx);

    // Единый набор номиналов на слой (для 'coin') — иначе пример легенды
    // не совпадёт с рендером.
    const layerCoins: number[] | undefined =
        (typeof layer.getDiagramCoins === 'function'
            ? (layer.getDiagramCoins() as number[] | null)
            : null)
        ?? (Array.isArray(cfg.coins) ? (cfg.coins as number[]) : undefined);

    // Для describeScale('coin') нужен максимум по всем фичам слоя —
    // на случай, если coins пуст.
    let maxVal = 1;
    for (const f of features) {
        for (const s of expandDiagramFields(cfg.fields ?? [], f.properties ?? {}, cfg.colorMap)) {
            if (isFinite(s.value) && s.value > maxVal) maxVal = s.value;
        }
    }

    const scale = type.describeScale?.({
        data: [{ label: '', value: maxVal }],
        width: 0, height: 0, dpr: 1,
        unitPx,
        unitValue: cfg.unitValue,
        coins: layerCoins,
    }) ?? null;

    legend.unitPx       = unitPx;
    legend.unitValue    = cfg.unitValue;
    legend.maxCols      = cfg.maxCols;
    legend.orientation  = cfg.orientation;
    legend.shape        = cfg.shape;
    legend.scale        = scale;
    legend.coins        = scale?.coins;

    // ── Пример ───────────────────────────────────────────────────
    const pick = (opts.example as ExamplePicker | undefined) ?? 'auto';
    let exampleFeature: GeoJSONFeature | null = null;
    if (pick === 'auto')                       exampleFeature = pickAverageFeature(features, cfg.fields);
    else if (typeof pick === 'number')         exampleFeature = features[pick] ?? null;
    else if (typeof pick === 'function')       exampleFeature = pick(features);
    else if (pick && typeof pick === 'object') {
        exampleFeature = features.find(f =>
            Object.entries(pick).every(([k, v]) => f.properties?.[k] === v),
        ) ?? null;
    }

    if (exampleFeature && opts.showExample !== false) {
        const data: DiagramData[] = expandDiagramFields(
            cfg.fields ?? [], exampleFeature.properties ?? {}, cfg.colorMap,
        ).map(s => ({ label: s.label, value: Math.max(0, s.value), color: s.color }));

        if (data.length) {
            legend.example = renderDiagramCanvas(legend.diagramType, data, {
                unitPx,
                unitValue:     cfg.unitValue,
                maxCols:       cfg.maxCols,
                orientation:   cfg.orientation,
                shape:         cfg.shape,
                coins:         layerCoins,
                segmentSizes:  cfg.segmentSizes,
                gap:           cfg.gap,
                padding:       cfg.padding,
                strokeColor:   cfg.stroke ?? cfg.strokeColor,
                strokeWidth:   cfg.width ?? cfg.strokeWidth,
                projection:    cfg.projection,
            }, opts.dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio : 1));
        }
    }

    legend.classes = fields.map((f, i) => ({
        key: f.key, label: f.label, color: f.color, index: i,
    }));

    return legend;
}

// ─────────────────────────────────────────────────────────────────
// buildChoroplethLegend — классы картограммы через общий buildClassLegend
// ─────────────────────────────────────────────────────────────────

export function buildChoroplethLegend(
    layer: any,
    _geojson: GeoJSONInput,
    cfg: any,
    opts: LegendOptions,
): MapLegend {
    const breaks: number[] = layer._choroplethBreaks ?? [];
    const ramp = layer._choroplethRamp;

    if (!ramp) {
        console.warn('Legend: choropleth ramp is null');
        const empty = buildClassLegend({ breaks: [], layer, title: opts.title, template: opts.template });
        empty.valueExpr = typeof cfg.value === 'string' ? cfg.value : '(fn)';
        return empty;
    }

    if (breaks.length < 2) {
        // Нет данных — один класс «Нет данных» цветом noDataColor.
        const fbColor = cfg.noDataColor ?? '#ccc';
        const legend = buildClassLegend({
            breaks: [], layer, title: opts.title, template: opts.template,
        });
        const fb: LegendClassInfo = { key: 'class0', label: 'Нет данных', color: fbColor, index: 0 };
        legend.colors  = [];
        legend.classes = [fb];
        legend.fields['class0'] = { key: fb.key, label: fb.label, color: fb.color };
        (legend as any).class0 = { color: fb.color, label: fb.label };
        legend.valueExpr = typeof cfg.value === 'string' ? cfg.value : '(fn)';
        return legend;
    }

    const legend = buildClassLegend({
        breaks,
        ramp,
        format: opts.format,
        layer,
        title: opts.title,
        template: opts.template,
    });
    legend.valueExpr = typeof cfg.value === 'string' ? cfg.value : '(fn)';
    return legend;
}

// ─────────────────────────────────────────────────────────────────
// buildDiagram3DLegend
// ─────────────────────────────────────────────────────────────────

/** Целевой размер примера легенды 3D-диаграммы (большая сторона, CSS px). */
const EXAMPLE_PX = 64;

/**
 * Подбирает unitPx так, чтобы большая сторона канваса примера была ≈ targetPx.
 * Размер канваса задаёт computeSize, зависящий от unitPx; два прохода дают
 * точность, достаточную для примера (padding не масштабируется, поэтому
 * одного линейного шага мало).
 */
function exampleUnitPx(typeName: string, data: DiagramData[], targetPx: number): number {
    const def = getDiagramType(typeName);
    const sizeAt = (u: number) => {
        const s = def.computeSize({ data, width: 0, height: 0, dpr: 1, unitPx: u } as any);
        return Math.max(s.width, s.height);
    };
    const base = sizeAt(1);
    if (!(base > 0)) return 1;
    // Первый шаг: линейная оценка; второй: поправка на padding (фиксированную часть).
    let u = (targetPx) / base;
    const got = sizeAt(u);
    if (got > 0) u = u * (targetPx / got);
    return u;
}

const _3D_TO_2D: Record<string, string> = {
    bar3d:       'bar',
    vienna3d:    'vienna',
    viennacubes: 'vienna',
    pie3d:       'pie',
    circle3d:    'circle',
    cube3d:      'cube',
};

export function buildDiagram3DLegend(
    layer: any,
    geojson: GeoJSONInput,
    cfg: any,
    opts: LegendOptions,
): MapLegend {
    // Сегменты слоя, а не сырые имена полей: для "Народ: число" — 'Люди', 'Гномы', …
    // Цвет — тот же, что у диаграммы (colorMap или по имени); порядок — по убыванию
    // суммарной величины по слою, как у 2D-легенды пая.
    const segmentColors = new Map<string, string | undefined>();
    const segmentTotals = new Map<string, number>();
    for (const f of featuresOf(geojson).filter(f => !layer.featureFilter || layer.featureFilter(f))) {
        for (const s of expandDiagramFields(cfg.fields ?? [], f.properties ?? {}, cfg.colorMap)) {
            if (!segmentColors.has(s.label)) segmentColors.set(s.label, s.color);
            segmentTotals.set(s.label, (segmentTotals.get(s.label) ?? 0) + Math.max(0, s.value));
        }
    }
    const ordered = [...segmentColors.keys()].sort((a, b) => {
        const d = (segmentTotals.get(b) ?? 0) - (segmentTotals.get(a) ?? 0);
        return d !== 0 ? d : a.localeCompare(b, 'ru');
    });
    const fields: LegendFieldInfo[] = ordered.map(label => ({
        key: label,
        label,
        color: segmentColors.get(label) ?? segmentColorByName(label),
    }));

    const diagType = cfg.type ?? 'bar3d';
    const legend = new MapLegend({
        layer,
        kind: 'diagram3D',
        diagramType: diagType,
        title: opts.title,
        template: opts.template,
        fields,
    });
    legend.unitValue = cfg.unitValue;

    // Пример — реальный объект слоя, выбранный тем же правилом, что и для 2D
    // (pickAverageFeature / ручной выбор через opts.example). Не синтетические равные сегменты.
    const twoD = _3D_TO_2D[String(diagType).toLowerCase()];
    if (twoD && opts.showExample !== false && fields.length) {
        const pick = (opts.example as ExamplePicker | undefined) ?? 'auto';
        const features = featuresOf(geojson).filter(f => !layer.featureFilter || layer.featureFilter(f));
        let exampleFeature: GeoJSONFeature | null = null;
        if (pick === 'auto')                       exampleFeature = pickAverageFeature(features, cfg.fields ?? []);
        else if (typeof pick === 'number')         exampleFeature = features[pick] ?? null;
        else if (typeof pick === 'function')       exampleFeature = pick(features);
        else if (pick && typeof pick === 'object') {
            exampleFeature = features.find(f =>
                Object.entries(pick).every(([k, v]) => f.properties?.[k] === v),
            ) ?? null;
        }

        if (exampleFeature) {
            // Реальные значения сегментов выбранного объекта, цвет — как у слоя.
            const data: DiagramData[] = expandDiagramFields(
                cfg.fields ?? [], exampleFeature.properties ?? {}, cfg.colorMap,
            ).map(s => ({ label: s.label, value: Math.max(0, s.value), color: s.color ?? segmentColorByName(s.label) }));

            if (data.length) {
                // Пример — пай ограниченного размера, а не в масштабе карты: масштаб
                // подбирается так, чтобы большая сторона канваса была EXAMPLE_PX.
                // Иначе unitPx от реальных величин (сотни тысяч) даёт канвас в тысячи px.
                const pxScale = exampleUnitPx(twoD, data, EXAMPLE_PX);
                legend.example = renderDiagramCanvas(twoD, data, {
                    unitPx: pxScale,
                    strokeColor: cfg.stroke ?? cfg.strokeColor,
                    strokeWidth: cfg.widthM ?? cfg.strokeWidthM ?? 1,
                }, opts.dpr ?? 1);
            }
        }
    }

    legend.classes = fields.map((f, i) => ({
        key: f.key, label: f.label, color: f.color, index: i,
    }));

    return legend;
}
