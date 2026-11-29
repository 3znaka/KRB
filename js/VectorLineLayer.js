// @ts-nocheck
/**
 * Устаревший фасад для Vector3D (поверх GeoJSONLayer, для обратной совместимости).
 * @module VectorLineLayer
 */
import { GeoJSONLayer } from './Geojson.js';
/**
 * @deprecated Используйте {@link GeoJSONLayer} с `vectorToOptions`.
 */
export class VectorLineLayer extends GeoJSONLayer {
    /** @param opts — url/data/crs/filter/onEachFeature, pointsFn (feature, props → [x,y,z][]), style, heightScale, altitudeOffset. */
    constructor(opts = {}) {
        super({
            url: opts.url,
            data: opts.data,
            crs: opts.crs,
            filter: opts.filter,
            onEachFeature: opts.onEachFeature,
            vectorToOptions: (feature, props) => {
                const positions = this.pointsFn
                    ? this.pointsFn(feature, props)
                    : null;
                const style = this.styleFn
                    ? (this.styleFn(feature, props) || {})
                    : {};
                return {
                    ...style,
                    positions,
                    heightScale: this.heightScale,
                    altitudeOffset: this.altitudeOffset,
                };
            },
        });
        this.pointsFn = opts.pointsFn || null;
        this.styleFn = opts.style || null;
        this.heightScale = opts.heightScale ?? 1;
        this.altitudeOffset = opts.altitudeOffset ?? 0;
    }
    /** Все поддерживаемые геометрии трактуются как векторы. @private */
    _addFeature(feature) {
        const props = feature.properties || {};
        if (this.filter && !this.filter(feature, props))
            return;
        if (!feature.geometry)
            return;
        const t = feature.geometry.type;
        if (t === 'Point' || t === 'LineString' || t === 'MultiLineString') {
            this._addVectorFeature(feature);
        }
    }
}
