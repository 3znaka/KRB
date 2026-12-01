/**
 * Изолинии равных искажений проекции.
 *
 * Мост между полем искажений (функция lon/lat → значение, см. distortionField)
 * и IsolineLayer (которому нужна регулярная сетка значений). Поле сэмплируется
 * на сетке в градусах (EPSG:4326), поэтому изолинии не зависят от проекции карты:
 * искажение — это свойство проекции в точке lon/lat.
 *
 * Низкоуровневые функции (sampleDistortionGrid, buildDistortionGrid) доступны
 * отдельно; DistortionIsolineLayer — удобная обёртка над IsolineLayer.
 */
import { IsolineLayer } from './IsolineLayer.js';
/**
 * Сэмплирует поле на регулярной сетке lon/lat. Строки — от юга к северу,
 * внутри строки — от запада к востоку (порядок, который ждёт IsolineLayer).
 */
export function sampleDistortionGrid(field, opts = {}) {
    const lonMin = opts.lonMin ?? -180;
    const lonMax = opts.lonMax ?? 180;
    const latMin = opts.latMin ?? -89;
    const latMax = opts.latMax ?? 89;
    const width = Math.max(2, Math.floor(opts.width ?? 180));
    const height = Math.max(2, Math.floor(opts.height ?? 90));
    const dLon = (lonMax - lonMin) / (width - 1);
    const dLat = (latMax - latMin) / (height - 1);
    const values = new Array(width * height);
    for (let y = 0; y < height; y++) {
        const lat = latMin + y * dLat;
        for (let x = 0; x < width; x++) {
            const lon = lonMin + x * dLon;
            const v = field(lon, lat);
            values[y * width + x] = (v === null || !Number.isFinite(v)) ? null : v;
        }
    }
    return {
        width, height, values,
        origin: [lonMin, latMin],
        resolution: [dLon, dLat],
    };
}
/**
 * Слой изолиний искажений. Значения сэмплируются один раз; при смене метрики или
 * проекции — setField(newField) пересэмплирует сетку и перестраивает изолинии.
 */
export class DistortionIsolineLayer {
    _opts;
    _layer;
    _grid;
    constructor(options) {
        if (!options?.field)
            throw new Error('DistortionIsolineLayer: options.field required');
        this._opts = options;
        this._grid = sampleDistortionGrid(options.field, options);
        this._layer = new IsolineLayer({
            grid: this._grid,
            crs: 'EPSG:4326',
            params: options.params ?? {},
            minZoom: options.minZoom,
            maxZoom: options.maxZoom,
        });
    }
    /** Низкоуровневый доступ к IsolineLayer (для setParams, getLevels, getRange…). */
    get layer() { return this._layer; }
    /** Текущая сетка значений (для диагностики и своих расчётов). */
    get grid() { return this._grid; }
    /** Заменяет поле (например, при смене метрики) и перестраивает изолинии. */
    setField(field) {
        this._opts = { ...this._opts, field };
        this._grid = sampleDistortionGrid(field, this._opts);
        this._layer.setGrid(this._grid);
        return this;
    }
    /** Меняет параметры отрисовки; пересборка уровней — внутри IsolineLayer. */
    setParams(patch) {
        this._layer.setParams(patch);
        return this;
    }
    addTo(map) { this._layer.addTo(map); return this; }
    remove() { this._layer.remove(); }
}
