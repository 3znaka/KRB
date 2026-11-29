import { DEFAULTS } from './Defaults.js';

export interface ViewOptions {
    center?: number[];
    /** @deprecated Используйте `center`. */
    centerLonLat?: number[];
    crs?: string;
    projection?: string;
    zoom: number;
    minZoom?: number;
    maxZoom?: number;
    zoomSensitivity?: number;
    pitch?: number;
    bearing?: number;
    maxBounds?: [[number, number], [number, number]];  
    allowRotate?: boolean;  
    allowPitch?: boolean;   
}

export class View {
    centerLonLat: number[] | null;
    center: number[] | null;
    projection: string;
    zoom: number;
    minZoom: number;
    maxZoom: number;
    zoomSensitivity: number;
    pitch: number;
    bearing: number;
     maxBounds: [[number, number], [number, number]] | null;
     allowRotate: boolean;
    allowPitch: boolean;

    constructor(options: ViewOptions) {
        if (!options) throw new Error('View: options object is required');
        if (!options.centerLonLat && !options.center) {
            throw new Error('View: options.center обязателен (или устаревший centerLonLat)');
        }
        if (options.centerLonLat && options.center) {
            console.warn('View: одновременно заданы center и centerLonLat — приоритет centerLonLat (устаревший, сохранён для совместимости).');
        }

        if (options.crs && options.projection && options.crs !== options.projection) {
            console.warn(
                `View: заданы и crs='${options.crs}', и projection='${options.projection}'; использую crs.`
            );
        }

        this.center = options.center ? options.center.slice() : null;
        this.centerLonLat = options.centerLonLat ? options.centerLonLat.slice() : null;
        this.projection = options.crs ?? options.projection ?? 'EPSG:3857';

        this.zoom = options.zoom;
        this.minZoom = options.minZoom ?? DEFAULTS.MIN_ZOOM;
        this.maxZoom = options.maxZoom ?? DEFAULTS.MAX_ZOOM;
        this.zoomSensitivity = options.zoomSensitivity ?? DEFAULTS.ZOOM_SENSITIVITY;
        this.pitch = options.pitch ?? 0;
        this.bearing = options.bearing ?? 0;

        this.maxBounds = options.maxBounds
            ? [
                [Math.min(options.maxBounds[0][0], options.maxBounds[1][0]),
                 Math.min(options.maxBounds[0][1], options.maxBounds[1][1])],
                [Math.max(options.maxBounds[0][0], options.maxBounds[1][0]),
                 Math.max(options.maxBounds[0][1], options.maxBounds[1][1])],
              ]
            : null;

        this.allowRotate = options.allowRotate ?? true;
        this.allowPitch  = options.allowPitch  ?? true;
    }
}