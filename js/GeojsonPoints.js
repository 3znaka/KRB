/** Точки GeoJSONLayer: Marker, Marker3D и точечные диаграммы. */
import { Marker } from './Marker.js';
import { Marker3D } from './Marker3D.js';
import { Diagram } from './Diagram.js';
import { Diagram3D } from './Diagram3D.js';
import { POINT_ALIASES, MARKER3D_ALIASES, } from './Geojson.js';
import { Projections } from './Projections.js';
import { SpatialObject } from './SpatialObject.js';
import { resolveShapeName, shapeToDataUrl, toCssColor, parseDash } from './ShapeRegistry.js';
import { asNumber } from './GeojsonUtils.js';
export const PointsMixin = {
    _addPointFeature(feature) {
        const geom = feature.geometry;
        if (geom.type !== 'Point')
            return;
        const props = feature.properties ?? {};
        const coords = geom.coordinates;
        const srcCrs = this.crs ? Projections.get(this.crs) : Projections.get('EPSG:4326');
        const n = SpatialObject.normalizePosition(coords, srcCrs);
        // Маркеры получают СЫРЫЕ координаты + crs — нормализуют сами.
        const hasZ = coords.length >= 3 && Number.isFinite(coords[2]);
        const markerPos = hasZ
            ? [coords[0], coords[1], coords[2]]
            : [coords[0], coords[1]];
        const marker3DPos = markerPos;
        // Диаграммы про ECEF не знают — отдаём им честные WGS84 + высоту.
        const lonLat = n.lonLat ?? srcCrs.toLonLat(n.coord);
        const altFromCoords = n.nodeHeight;
        if ((this.diagram3D || this.diagram3DToOptions) && props.diagram3D !== false) {
            this._addPointDiagram3D(feature, props, lonLat, altFromCoords);
            return;
        }
        if ((this.diagram || this.diagramToOptions) && props.diagram !== false) {
            this._addPointDiagram(feature, props, lonLat);
            return;
        }
        const cb3D = this.point3DToOptions?.(feature, props) ?? null;
        const is3D = cb3D != null || props['3d'] === true || props.type === '3d' || props.markerType === '3d';
        if (is3D)
            this._createMarker3D(feature, props, marker3DPos, cb3D);
        else
            this._createMarker(feature, props, markerPos, this.pointToOptions?.(feature, props) ?? null);
    },
    /**
     * Векторная форма маркера. Источники (по убыванию приоритета): колбэк pointToOptions,
     * style.point, свойства feature. Явная иконка (`icon`/iconUrl) имеет приоритет
     * над формой: если она задана, форма не используется.
     */
    _shapeMarkerOptions(props, style, cb) {
        const pick = (k) => cb?.[k] ?? style?.[k] ?? props[k];
        // Явная иконка из любого источника — форма не нужна.
        if (cb?.iconUrl || style?.iconUrl || props.icon)
            return null;
        const rawShape = pick('shape');
        const name = resolveShapeName(rawShape);
        if (!name)
            return null;
        const size = asNumber(pick('size')) ?? asNumber(pick('iconSize')) ?? 16;
        const fill = toCssColor(pick('fill') ?? pick('fill-color')) ?? '#e0443a';
        const stroke = toCssColor(pick('stroke') ?? pick('stroke-color'));
        const strokeWidth = asNumber(pick('stroke-width') ?? pick('strokeWidth')) ?? (stroke ? 1 : 0);
        const fillOpacity = asNumber(pick('fill-opacity') ?? pick('fillOpacity'));
        const strokeOpacity = asNumber(pick('stroke-opacity') ?? pick('strokeOpacity'));
        const rotation = asNumber(pick('rotation')) ?? 0;
        const opacity = asNumber(pick('opacity'));
        const dash = parseDash(pick('stroke-dasharray') ?? pick('dash'));
        // Ромб legacy-формы — квадрат, повёрнутый на 45°.
        const rot = rotation + (rawShape === 'diamond' ? 45 : 0);
        const dataUrl = shapeToDataUrl(name, {
            size, fill, fillOpacity, stroke, strokeWidth, strokeOpacity,
            dash, rotation: rot, opacity,
        });
        // Размер холста совпадает с SVG (см. shapeToSvg: 2·R, R = s·√2/2 + sw/2).
        const box = Math.ceil(size * Math.SQRT2 + strokeWidth);
        return { iconUrl: dataUrl, size: [box, box] };
    },
    _addPointDiagram3D(feature, props, lonLat, altFromCoords) {
        const raw = this.diagram3DToOptions
            ? this.diagram3DToOptions(feature, props)
            : this._diagram3DFromConfig(feature, props);
        if (!raw)
            return;
        const baseOpts = this._withDiagram3DAuto(raw);
        const d = new Diagram3D({
            ...baseOpts,
            position: lonLat,
            crs: 'EPSG:4326',
            altitude: baseOpts.altitude ?? altFromCoords ?? 0,
            altitudeMode: baseOpts.altitudeMode ?? 'clampToGround',
            clusterable: false,
        });
        this.add(d);
        this.onEachDiagram3D?.(feature, d);
    },
    _addPointDiagram(feature, props, lonLat) {
        const opts = this.diagramToOptions
            ? this.diagramToOptions(feature, props)
            : this._diagramFromConfig(feature, props);
        if (!opts)
            return;
        const d = new Diagram({
            ...opts,
            position: lonLat,
            crs: 'EPSG:4326',
            parentPolygon: null,
            fitToPolygon: false,
            clusterable: false,
        });
        this.add(d);
        this.onEachDiagram?.(feature, d);
    },
    _createMarker(feature, props, position, cb) {
        const defaults = {
            position,
            crs: this.crs ?? undefined,
            properties: props,
            title: this._getTitle(props),
            tooltip: this._getTooltip(props),
            iconUrl: props.icon || this.defaultIconUrl,
            iconSize: this._parseIconSize(props.iconSize) ?? this.defaultIconSize,
            // По умолчанию у векторных форм якорь — центр (0.5, 0.5): фигура рисуется вокруг точки.
            anchor: this._parsePair(props.anchor) ?? this.defaultAnchor ?? (props.shape ? [0.5, 0.5] : undefined),
            altitude: this._asNumber(props.altitude) ?? 0,
            altitudeMode: props.altitudeMode || 'ground',
            clusterable: props.clusterable ?? true,
            minZoom: this._asNumber(props.minZoom),
            maxZoom: this._asNumber(props.maxZoom),
            titleAlign: props.titleAlign,
            titleStyle: props.titleStyle,
            titleMinZoom: this._asNumber(props.titleMinZoom),
            titleMaxZoom: this._asNumber(props.titleMaxZoom),
            titleOffset: this._parsePair(props.titleOffset) ?? undefined,
            titleAllowOverflow: props.titleAllowOverflow,
            titlePriority: this._asNumber(props.titlePriority),
        };
        const style = this._normalizeStyle(this._resolveStyle(props, 'point'), POINT_ALIASES);
        const cbNorm = this._normalizeStyle(cb, POINT_ALIASES);
        const merged = { ...defaults, ...(style ?? {}), ...(cbNorm ?? {}), position };
        if (merged.titleStyle)
            merged.titleStyle = this._interpolateStyle(merged.titleStyle, props);
        // Векторная форма (shape): если явной иконки нет — рисуем SVG-форму как iconUrl.
        const shaped = this._shapeMarkerOptions(props, style, cbNorm);
        if (shaped)
            Object.assign(merged, shaped);
        const marker = new Marker(merged);
        this.add(marker);
        this.onEachFeature?.(feature, marker);
    },
    _createMarker3D(feature, props, position, cb) {
        const defaults = {
            position,
            crs: this.crs ?? undefined,
            properties: props,
            title: this._getTitle(props),
            tooltip: this._getTooltip(props),
            primitiveType: props.primitiveType || this.default3DPrimitiveType,
            size: this._parseSizeSpec(props.size) ?? this.default3DSize,
            anchor: this._parseTriple(props.anchor) ?? this.default3DAnchor,
            altitude: this._asNumber(props.altitude) ?? this.default3DAltitude,
            altitudeMode: props.altitudeMode || this.default3DAltitudeMode,
            rotation: this._parseTriple(props.rotation) ?? [0, 0, 0],
            modelUrl: props.modelUrl,
            minZoom: this._asNumber(props.minZoom),
            maxZoom: this._asNumber(props.maxZoom),
            titlePlacement: props.titlePlacement || 'top',
            titleAlign: props.titleAlign,
            titleOffset: this._parsePair(props.titleOffset) ?? undefined,
            titleStyle: props.titleStyle,
            titleMinZoom: this._asNumber(props.titleMinZoom),
            titleMaxZoom: this._asNumber(props.titleMaxZoom),
            color: props.color,
            clusterable: props.clusterable,
            depthTest: props.depthTest,
            depthWrite: props.depthWrite,
            playAnimation: props.playAnimation,
        };
        const style = this._normalizeStyle(this._resolveStyle(props, 'marker3D'), MARKER3D_ALIASES);
        const cbNorm = this._normalizeStyle(cb, MARKER3D_ALIASES);
        const merged = { ...defaults, ...(style ?? {}), ...(cbNorm ?? {}), position };
        if (merged.titleStyle)
            merged.titleStyle = this._interpolateStyle(merged.titleStyle, props);
        const marker = new Marker3D(merged);
        this.add(marker);
        this.onEachFeature?.(feature, marker);
    },
};
