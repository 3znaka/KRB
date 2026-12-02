/**
 * Сбор входных данных тепловой карты из источника.
 *
 * Источник может быть: слой (`Layer`/`GeoJSONLayer`), отдельный объект карты
 * (`Marker`, `Marker3D`, `Polyline`, `Polygon`), массив таких объектов, массив
 * точек `{ lon, lat, value? }` или GeoJSON. Всё нормализуется в WGS84:
 *
 *  - points   — точки с весом (маркеры, точки GeoJSON);
 *  - lines    — полилинии: точки вдоль линии с весом (доля длины × value);
 *  - polygons — полигоны «огромный маркер»: кольца + вес (value).
 *
 * Вес берётся из поля `value` (имя задаётся опцией), по умолчанию 1.
 *
 * @module HeatmapInput
 */

import type { Ring } from './HeatmapSources.js';

export interface HeatInputPoint { lon: number; lat: number; weight: number; }
export interface HeatInputLine { coords: [number, number][]; weight: number; }
export interface HeatInputPolygon { rings: Ring[]; weight: number; }

export interface HeatInput {
    points: HeatInputPoint[];
    lines: HeatInputLine[];
    polygons: HeatInputPolygon[];
    /** Охват данных в градусах; null, если данных нет. */
    bbox: { lonMin: number; lonMax: number; latMin: number; latMax: number } | null;
}

export interface CollectOptions {
    /** Имя поля веса в свойствах (value). По умолчанию — 1 для всех. */
    valueField?: string | null;
}

/* ---------------- утилиты ---------------- */

const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function weightOf(props: Record<string, any> | null | undefined, field: string | null | undefined): number {
    if (!field || !props) return 1;
    const v = Number(props[field]);
    return Number.isFinite(v) ? v : 1;
}

function haversineM(a: [number, number], b: [number, number]): number {
    const R = 6371000, p = Math.PI / 180;
    const dLat = (b[1] - a[1]) * p;
    const dLon = (b[0] - a[0]) * p;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * p) * Math.cos(b[1] * p) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Точки вдоль полилинии с шагом не более `stepM` метров (для KDE по линии). */
export function sampleLine(coords: [number, number][], stepM = 5000): [number, number][] {
    const out: [number, number][] = [];
    if (coords.length === 0) return out;
    out.push(coords[0]);
    for (let i = 1; i < coords.length; i++) {
        const a = coords[i - 1], b = coords[i];
        const d = haversineM(a, b);
        const n = Math.max(1, Math.ceil(d / stepM));
        for (let k = 1; k <= n; k++) {
            const t = k / n;
            out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        }
    }
    return out;
}

/* ---------------- ядро: одна сущность → вклад ---------------- */

/** Собирает один объект карты в `out`. Возвращает false, если тип не поддержан. */
/**
 * Свойства объекта карты. У Marker они хранятся в приватном `_properties`
 * (публичного `properties` нет), поэтому читаем оба варианта.
 */
function propsOf(obj: any): Record<string, any> | undefined {
    return obj?._properties ?? obj?.properties ?? obj?.userData;
}

function collectObject(obj: any, valueField: string | null, out: HeatInput): boolean {
    if (!obj) return false;
    const w = weightOf(propsOf(obj), valueField);

    // Маркеры (Marker / Marker3D): позиция lon/lat — точка.
    // Проверяем по наличию getLonLat (есть только у точечных объектов).
    if (typeof obj.getLonLat === 'function') {
        const ll = obj.getLonLat();
        if (ll && isFiniteNum(ll[0]) && isFiniteNum(ll[1])) {
            out.points.push({ lon: ll[0], lat: ll[1], weight: w });
            return true;
        }
        return false;
    }

    // Полилинии / полигоны: GeoJSON-геометрия в WGS84 через toGeoJSONGeometry.
    // Передаём CRS-заглушку, которая считает координаты уже lon/lat (WGS84).
    if (typeof obj.toGeoJSONGeometry === 'function') {
        const wgs84 = { fromLonLat: (ll: [number, number]) => ll };
        const geom = obj.toGeoJSONGeometry(wgs84);
        if (!geom) return false;
        return collectGeometry(geom, w, out);
    }
    return false;
}

function collectGeometry(geom: any, weight: number, out: HeatInput): boolean {
    switch (geom.type) {
        case 'Point': {
            const [lon, lat] = geom.coordinates;
            if (isFiniteNum(lon) && isFiniteNum(lat)) out.points.push({ lon, lat, weight });
            return true;
        }
        case 'LineString': {
            out.lines.push({ coords: geom.coordinates as [number, number][], weight });
            return true;
        }
        case 'MultiLineString': {
            for (const c of geom.coordinates) out.lines.push({ coords: c as [number, number][], weight });
            return true;
        }
        case 'Polygon': {
            out.polygons.push({ rings: geom.coordinates as Ring[], weight });
            return true;
        }
        case 'MultiPolygon': {
            for (const p of geom.coordinates) out.polygons.push({ rings: p as Ring[], weight });
            return true;
        }
        default:
            return false;
    }
}

/** GeoJSON (Feature / FeatureCollection / геометрия) → вклад. */
function collectGeoJSON(input: any, valueField: string | null, out: HeatInput): void {
    if (!input) return;
    if (input.type === 'FeatureCollection') {
        for (const f of input.features ?? []) collectGeoJSON(f, valueField, out);
        return;
    }
    if (input.type === 'Feature') {
        if (input.geometry) collectGeometry(input.geometry, weightOf(input.properties, valueField), out);
        return;
    }
    if (input.type) collectGeometry(input, 1, out);
}

/* ---------------- публичный вход ---------------- */

/**
 * Нормализует источник в `HeatInput`.
 * @param source Слой, объект карты, массив, GeoJSON или массив точек `{lon, lat, value?}`.
 */
export function collectHeatInput(source: any, opts: CollectOptions = {}): HeatInput {
    const valueField = opts.valueField ?? null;
    const out: HeatInput = { points: [], lines: [], polygons: [], bbox: null };

    if (!source) return finalize(out);

    // Слой: берём его объекты.
    if (typeof source.getObjects === 'function') {
        for (const obj of source.getObjects()) collectObject(obj, valueField, out);
        // GeoJSONLayer хранит исходный GeoJSON в `data`: точки/линии/полигоны учитываем
        // напрямую, если у него есть объекты — не дублируем (см. ниже).
        if (out.points.length + out.lines.length + out.polygons.length === 0 && source.data) {
            collectGeoJSON(source.data, valueField, out);
        }
        return finalize(out);
    }

    // Одиночный объект карты.
    if (typeof source.toGeoJSONGeometry === 'function' || typeof source.getLonLat === 'function') {
        collectObject(source, valueField, out);
        return finalize(out);
    }

    // Массив: либо точки {lon, lat}, либо объекты карты, либо GeoJSON-фичи.
    if (Array.isArray(source)) {
        for (const item of source) {
            if (item && isFiniteNum(item.lon) && isFiniteNum(item.lat)) {
                out.points.push({ lon: item.lon, lat: item.lat, weight: weightOf(item, valueField ?? 'value') });
            } else if (item && item.type) {
                collectGeoJSON(item, valueField, out);
            } else {
                collectObject(item, valueField, out);
            }
        }
        return finalize(out);
    }

    // GeoJSON целиком.
    if (source.type) collectGeoJSON(source, valueField, out);
    return finalize(out);
}

/** Вычисляет bbox по всем объектам. */
function finalize(out: HeatInput): HeatInput {
    let lonMin = Infinity, latMin = Infinity, lonMax = -Infinity, latMax = -Infinity;
    const grow = (lon: number, lat: number) => {
        if (lon < lonMin) lonMin = lon;
        if (lon > lonMax) lonMax = lon;
        if (lat < latMin) latMin = lat;
        if (lat > latMax) latMax = lat;
    };
    for (const p of out.points) grow(p.lon, p.lat);
    for (const l of out.lines) for (const [x, y] of l.coords) grow(x, y);
    for (const pg of out.polygons) for (const r of pg.rings) for (const [x, y] of r) grow(x, y);
    out.bbox = Number.isFinite(lonMin)
        ? { lonMin, lonMax, latMin, latMax }
        : null;
    return out;
}

