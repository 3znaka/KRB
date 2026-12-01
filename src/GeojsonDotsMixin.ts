/** Точечный способ GeoJSONLayer: точки/полилинии/полигоны → PointCloud. */
import { PointCloud, type PointCloudOptions } from './PointCloud.js';
import {
    pointDots, lineLength, sampleAlongLine, sampleInsidePolygon, spacingForCount,
    ringArea, hashSeed, type Pt,
} from './GeojsonDots.js';
import type {
    GeoJSONFeature, GeoJSONPolygon, Props, DotsLayerConfig, DotsSpawnOptions,
} from './GeojsonUtils.js';
import type { GeoJSONLayer } from './Geojson.js';
import { Projections } from './Projections.js';

export type { DotsSpawnOptions, DotsLayerConfig };

export interface GeoJSONLayerDots {
    _addDotsFeature(feature: GeoJSONFeature, index: number): boolean;
    _dotsFromConfig(feature: GeoJSONFeature, props: Props, cfg: DotsLayerConfig): DotsSpawnOptions | null;
}

/** Переводит метры в единицы CRS для геокоординат (грубо, на широте фичи). */
function metersToCrsUnits(m: number, lat: number): number {
    return m / (111320 * Math.max(Math.cos((lat * Math.PI) / 180), 0.01));
}

/**
 * Строит позиции точек по геометрии фичи (чистая функция).
 * Шаги/радиусы заданы в единицах CRS; если crsGeographic — расстояния в метрах
 * и переводятся в градусы. Если шаг не задан — выбирается автоматически.
 */
function dotsForFeature(
    geom: GeoJSONFeature['geometry'],
    o: DotsSpawnOptions,
    seed: number,
    crsGeographic: boolean,
): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    const toCrs = (s: number | undefined, lat: number): number =>
        (s && s > 0) ? (crsGeographic ? metersToCrsUnits(s, lat) : s) : 0;

    if (geom.type === 'Point') {
        const c = geom.coordinates as number[];
        const lat = c[1] ?? 0;
        if (crsGeographic) {
            // Геокоординаты: генерируем в метрах (изотропно), затем переводим в градусы
            // по каждой оси. Иначе круг в градусах на широте ~55° вытягивается по вертикали.
            const mLat = 111320;
            const mLon = 111320 * Math.max(Math.cos((lat * Math.PI) / 180), 0.01);
            const sm = (o.spacing && o.spacing > 0) ? o.spacing : 0;
            const rm = (o.radius && o.radius > 0) ? o.radius : 0;
            const base = sm || (rm ? rm / 4 : 10);
            const local = pointDots([0, 0], {
                mode: o.mode, spacing: sm || undefined, radius: rm || undefined,
                count: o.count, weight: o.weight, value: o.value, seed,
            }, base, seed);
            return local.map(([x, y]) => [c[0] + x / mLon, c[1] + y / mLat] as [number, number]);
        }
        const spacing = o.spacing && o.spacing > 0 ? o.spacing : 0;
        const radius = o.radius && o.radius > 0 ? o.radius : 0;
        const base = spacing || (radius ? radius / 4 : 10);
        return pointDots([c[0], c[1]], {
            mode: o.mode, spacing: spacing || undefined, radius: radius || undefined,
            count: o.count, weight: o.weight, value: o.value, seed,
        }, base, seed);
    }

    if (geom.type === 'LineString' || geom.type === 'MultiLineString') {
        const lines: Pt[][] = geom.type === 'LineString' ? [geom.coordinates as Pt[]] : (geom.coordinates as Pt[][]);
        for (const coords of lines) {
            if (coords.length < 2) continue;
            let spacing = toCrs(o.spacing, coords[0][1] ?? 0);
            if (!spacing) {
                // Авто: ~ count точек по длине, по умолчанию 60 точек на линию.
                const L = lineLength(coords as Pt[]);
                const n = o.count && o.count > 0 ? o.count : 60;
                spacing = L > 0 ? L / Math.max(1, n) : 1;
            }
            for (const p of sampleAlongLine(coords as Pt[], spacing, false)) out.push(p);
        }
        return out;
    }

    if (geom.type === 'Polygon' || geom.type === 'MultiPolygon') {
        const polys: GeoJSONPolygon[] = geom.type === 'Polygon'
            ? [geom.coordinates as GeoJSONPolygon] : (geom.coordinates as GeoJSONPolygon[]);
        for (const rings of polys) {
            const r = rings as Pt[][];
            if (!r.length || !r[0].length) continue;
            const area = ringArea(r[0]);
            let spacing = toCrs(o.spacing, r[0][0][1] ?? 0);
            if (!spacing) {
                // Авто: число точек = value/weight (если заданы), иначе ~200 на полигон.
                const n = o.count && o.count > 0
                    ? o.count
                    : (o.value && o.weight ? Math.max(1, Math.round(o.value / o.weight)) : 200);
                spacing = spacingForCount(area, n);
            }
            if (!(spacing > 0)) continue;
            for (const p of sampleInsidePolygon(r, spacing, seed)) out.push(p);
        }
        return out;
    }
    return out;
}

export const DotsMixin = {
    /**
     * Точечный способ по фичам. Вызывается из _addFeature для Point/Line/Polygon,
     * если задан dotsToOptions или декларативный dots (либо props.dots).
     * Возвращает true, если фича обработана точечным способом (и её обычная отрисовка не нужна).
     */
    _addDotsFeature(this: GeoJSONLayer, feature: GeoJSONFeature, index: number): boolean {
        const props: Props = feature.properties ?? {};
        const geom = feature.geometry;
        const kind = geom.type === 'Point' ? 'point'
            : (geom.type === 'LineString' || geom.type === 'MultiLineString') ? 'line'
                : (geom.type === 'Polygon' || geom.type === 'MultiPolygon') ? 'polygon' : null;
        if (!kind) return false;

        const cfg = (this as any).dots as DotsLayerConfig | null;
        let o: DotsSpawnOptions | null = null;

        // 1) императивный путь
        const cb = (this as any).dotsToOptions as ((f: GeoJSONFeature, p: Props) => DotsSpawnOptions | null) | null;
        if (cb) o = cb(feature, props) ?? null;

        // 2) декларативный путь (если императивного нет)
        if (!o && cfg) {
            const allowed = cfg.geometries ?? ['point', 'line', 'polygon'];
            if (!allowed.includes(kind)) return false;
            o = this._dotsFromConfig(feature, props, cfg);
        }

        // 3) декларативный переопределитель в свойствах фичи: props.dots = { … }
        if (!o && props.dots && typeof props.dots === 'object') o = props.dots as DotsSpawnOptions;

        if (!o) return false;

        const seed = o.seed ?? hashSeed(String(feature.id ?? props.id ?? props.name ?? index));
        const crs = this.crs ? Projections.get(this.crs) : Projections.get('EPSG:4326');
        const geographic = !!crs?.isGeographic;
        const pts = dotsForFeature(geom, o, seed, geographic);
        if (!pts.length) return true;

        const positions = pts.map(([x, y]) => [x, y, o.altitude ?? 0] as [number, number, number]);
        const cloudOpts: PointCloudOptions = {
            positions,
            crs: this.crs ?? undefined,
            color: o.color ?? cfg?.color ?? '#e0443a',
            size: o.size ?? cfg?.size ?? 4,
            shape: o.shape ?? cfg?.shape ?? 'circle',
            opacity: o.opacity ?? cfg?.opacity ?? 1,
            mode: 'shaped',
            altitudeMode: o.altitudeMode ?? cfg?.altitudeMode ?? 'clampToGround',
            minZoom: o.minZoom ?? cfg?.minZoom,
            maxZoom: o.maxZoom ?? cfg?.maxZoom,
            tooltip: o.tooltip ?? this._getTooltip(props),
            title: o.title ?? this._getTitle(props),
            properties: props,
        };
        if (o.colors && o.colors.length === positions.length) (cloudOpts as any).colors = o.colors;
        const cloud = new PointCloud(cloudOpts);
        this.add(cloud);
        this.onEachFeature?.(feature, cloud);
        this.onEachDots?.(feature, cloud);
        return true;
    },

    /** Декларативная конфигурация → DotsSpawnOptions (по полям свойств). */
    _dotsFromConfig(this: GeoJSONLayer, feature: GeoJSONFeature, props: Props, cfg: DotsLayerConfig): DotsSpawnOptions | null {
        const value = cfg.valueField != null ? Number(props[cfg.valueField]) : undefined;
        const weight = cfg.weightField != null ? Number(props[cfg.weightField]) : cfg.weight;
        return {
            value: Number.isFinite(value as number) ? value : undefined,
            weight: Number.isFinite(weight as number) && (weight as number) > 0 ? weight : undefined,
            spacing: cfg.spacing,
            count: cfg.count,
            mode: cfg.mode,
            radius: cfg.radius,
        };
    },
};
