// Legend.ts
// GeoJSON-адаптер легенды. Ядро (MapLegend, шаблоны, классы, градиент) — в LegendCore.ts;
// здесь только построители, которые читают конфиг GeoJSONLayer (diagram, choropleth, …).
// Публичное ядро реэкспортируется, чтобы существующие импорты не менялись.
import { getDiagramType, resolveDiagramUnitPx, } from './DiagramTypes.js';
import { MapLegend, renderDiagramCanvas, buildClassLegend, } from './LegendCore.js';
export * from './LegendCore.js';
// ─────────────────────────────────────────────────────────────────
// GeoJSON-хелперы
// ─────────────────────────────────────────────────────────────────
function featuresOf(input) {
    if (input.type === 'FeatureCollection')
        return input.features;
    if (input.type === 'Feature')
        return [input];
    return [{ type: 'Feature', geometry: input, properties: {} }];
}
function fallbackColor(colorMapValue) {
    if (!colorMapValue)
        return '#3498db';
    if (typeof colorMapValue === 'string')
        return colorMapValue;
    if (Array.isArray(colorMapValue) && colorMapValue.length) {
        return colorMapValue[Math.floor(colorMapValue.length / 2)].color;
    }
    return '#3498db';
}
function pickAverageFeature(features, fields) {
    if (!features.length)
        return null;
    const n = features.length;
    const m = fields.length;
    const values = features.map(f => fields.map(k => Number(f.properties?.[k]) || 0));
    const mean = new Array(m).fill(0);
    const std = new Array(m).fill(0);
    for (let i = 0; i < n; i++)
        for (let j = 0; j < m; j++)
            mean[j] += values[i][j];
    for (let j = 0; j < m; j++)
        mean[j] /= n;
    for (let i = 0; i < n; i++)
        for (let j = 0; j < m; j++) {
            const d = values[i][j] - mean[j];
            std[j] += d * d;
        }
    for (let j = 0; j < m; j++)
        std[j] = Math.sqrt(std[j] / n) || 1;
    let best = 0, bestScore = Infinity;
    for (let i = 0; i < n; i++) {
        let s = 0;
        for (let j = 0; j < m; j++) {
            const z = (values[i][j] - mean[j]) / std[j];
            s += z * z;
        }
        if (s < bestScore) {
            bestScore = s;
            best = i;
        }
    }
    return features[best];
}
// ─────────────────────────────────────────────────────────────────
// buildDiagramLegend
// ─────────────────────────────────────────────────────────────────
export function buildDiagramLegend(layer, geojson, cfg, opts) {
    const features = featuresOf(geojson).filter(f => !layer.featureFilter || layer.featureFilter(f));
    const fields = (cfg.fields ?? []).map((key) => ({
        key,
        label: key,
        color: fallbackColor(cfg.colorMap?.[key]),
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
    const layerCoins = (typeof layer.getDiagramCoins === 'function'
        ? layer.getDiagramCoins()
        : null)
        ?? (Array.isArray(cfg.coins) ? cfg.coins : undefined);
    // Для describeScale('coin') нужен максимум по всем фичам слоя —
    // на случай, если coins пуст.
    let maxVal = 1;
    for (const f of features) {
        for (const k of (cfg.fields ?? [])) {
            const v = Number(f.properties?.[k]);
            if (isFinite(v) && v > maxVal)
                maxVal = v;
        }
    }
    const scale = type.describeScale?.({
        data: [{ label: '', value: maxVal }],
        width: 0, height: 0, dpr: 1,
        unitPx,
        unitValue: cfg.unitValue,
        coins: layerCoins,
    }) ?? null;
    legend.unitPx = unitPx;
    legend.unitValue = cfg.unitValue;
    legend.maxCols = cfg.maxCols;
    legend.orientation = cfg.orientation;
    legend.shape = cfg.shape;
    legend.scale = scale;
    legend.coins = scale?.coins;
    // ── Пример ───────────────────────────────────────────────────
    const pick = opts.example ?? 'auto';
    let exampleFeature = null;
    if (pick === 'auto')
        exampleFeature = pickAverageFeature(features, cfg.fields);
    else if (typeof pick === 'number')
        exampleFeature = features[pick] ?? null;
    else if (typeof pick === 'function')
        exampleFeature = pick(features);
    else if (pick && typeof pick === 'object') {
        exampleFeature = features.find(f => Object.entries(pick).every(([k, v]) => f.properties?.[k] === v)) ?? null;
    }
    if (exampleFeature && opts.showExample !== false) {
        const data = cfg.fields
            .map((key) => {
            const raw = Number(exampleFeature.properties?.[key]);
            if (!isFinite(raw))
                return null;
            return { label: key, value: Math.max(0, raw), color: legend.fields[key]?.color };
        })
            .filter((d) => d !== null);
        if (data.length) {
            legend.example = renderDiagramCanvas(legend.diagramType, data, {
                unitPx,
                unitValue: cfg.unitValue,
                maxCols: cfg.maxCols,
                orientation: cfg.orientation,
                shape: cfg.shape,
                coins: layerCoins,
                segmentSizes: cfg.segmentSizes,
                gap: cfg.gap,
                padding: cfg.padding,
                strokeColor: cfg.stroke ?? cfg.strokeColor,
                strokeWidth: cfg.width ?? cfg.strokeWidth,
                projection: cfg.projection,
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
export function buildChoroplethLegend(layer, _geojson, cfg, opts) {
    const breaks = layer._choroplethBreaks ?? [];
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
        const fb = { key: 'class0', label: 'Нет данных', color: fbColor, index: 0 };
        legend.colors = [];
        legend.classes = [fb];
        legend.fields['class0'] = { key: fb.key, label: fb.label, color: fb.color };
        legend.class0 = { color: fb.color, label: fb.label };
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
const _3D_TO_2D = {
    bar3d: 'bar',
    vienna3d: 'vienna',
    viennacubes: 'vienna',
};
export function buildDiagram3DLegend(layer, _geojson, cfg, opts) {
    const fields = (cfg.fields ?? []).map((key) => ({
        key,
        label: key,
        color: fallbackColor(cfg.colorMap?.[key]),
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
    const twoD = _3D_TO_2D[String(diagType).toLowerCase()];
    if (twoD && opts.showExample !== false && fields.length) {
        const syntheticData = fields.map(f => ({
            label: f.label, value: 1, color: f.color,
        }));
        legend.example = renderDiagramCanvas(twoD, syntheticData, {
            unitPx: 6,
            strokeColor: cfg.stroke ?? cfg.strokeColor,
            strokeWidth: cfg.widthM ?? cfg.strokeWidthM ?? 1,
        }, opts.dpr ?? 1);
    }
    legend.classes = fields.map((f, i) => ({
        key: f.key, label: f.label, color: f.color, index: i,
    }));
    return legend;
}
