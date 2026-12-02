// @ts-nocheck
export { KrbMap as Map } from './Core.js';
export { View } from './View.js';
export { Tile } from './Tiles.js';
export { initUI } from './Ui.js';
export { Marker } from './Marker.js';
export { Layer, ClusterLayer } from './Layers.js';
export { GeoJSONLayer } from './Geojson.js';
export { Polyline } from './Polyline.js';
export { Polygon } from './Polygon.js';
export { VectorTile } from './VectorTile.js';
export { Sxf, registerSxfTheme } from './Sxf.js';
export type { SxfOptions } from './Sxf.js';
export { SXF_THEME } from './styles/theme.sxf.js';
export { SXF_POI, poiFor } from './sxf/sxfPoi.js';
export { parseSxf } from './sxf/sxfParser.js';
export { parseRsc, buildCodeTable } from './sxf/rscParser.js';
export { SurfacePolygon } from './SurfacePolygon.js';
export { Marker3D } from './Marker3D.js';
export { PointCloud, Point } from './PointCloud.js';
export { LAS } from './LAS.js';
export { E57 } from './E57.js';
export type { E57Options } from './E57.js';
export type { LASOptions, LASColorBy } from './LAS.js';
export { parseLAS, readLASHeader, LASFormatError } from './LASParser.js';
export type { PointCloudOptions, PointOptions, PointDatum, PointShape, PointCloudColor } from './PointCloud.js';
export { Area3D } from './Area3D.js';
export { Image } from './Image.js';
export { Projections, crs, addCrs, isEcefCrs } from './Projections.js';
export { exportToGLB } from './Exporter.js';
export { InteractionManager } from './Interaction.js';
export { GeoTiffLayer } from './GeoTiffLayer.js';
export {
    Vector3D
} from './Vector3D.js';
export {
    Ellipsoid,
    ELLIPSOIDS,
    parseEllipsoid,
    geodeticToEcef,
    ecefToGeodetic,
} from './Ellipsoid.js';
export { VectorLineLayer } from './VectorLineLayer.js';
export {
    distortionAt,
    distortionsAt,
    buildGrid,
    tissotEllipse,
    describeDistortion,
} from './Distortion.js';
export type {
    DistortionResult,
    DistortionProjection,
    DistortionOptions,
} from './Distortion.js';
export {
    COLOR_RAMP_PRESETS,
    getPresetNames,
    resolveColorRamp,
    sampleColorRamp,
    parseColorToRGBA,
    invertColorRamp,
} from './ColorRamps.js';
export { HeatmapLayer } from './HeatmapLayer.js';
export type { HeatmapLayerOptions } from './HeatmapLayer.js';
export { Heatmap } from './Heatmap.js';
export type {
    HeatmapOptions, HeatmapMethod, HeatmapKernel, HeatmapBlendMode, HeatmapExtent,
} from './Heatmap.js';
export {
    HeatmapGrid,
    colorizeValue,
    rasterizeGrid,
    normalize,
} from './HeatmapField.js';
export type {
    FieldValue,
    ColorizeOptions,
    ColorizeMode,
    PaletteInput,
} from './HeatmapField.js';
export {
    distortionField,
    pointsField,
    polygonsField,
    DISTORTION_METRIC_LABELS,
} from './HeatmapSources.js';
export type {
    FieldFn,
    DistortionMetric,
    DistortionFieldOptions,
    HeatPoint,
    PointsFieldOptions,
    HeatPolygon,
    PolygonsFieldOptions,
} from './HeatmapSources.js';
// Изолинии: низкоуровневый слой и мост к полям искажений.
export { IsolineLayer } from './IsolineLayer.js';
export type { IsolineParams, IsolineLayerOptions } from './IsolineLayer.js';
export {
    DistortionIsolineLayer,
    sampleDistortionGrid,
} from './DistortionIsolines.js';
export type {
    DistortionIsolineOptions,
    DistortionGridOptions,
    DistortionGrid,
} from './DistortionIsolines.js';
// Декларативный слой искажений: new KRB.Distortion({ character, kind, colorRamp, … }).addTo(map)
// Отдельный файл — чтобы не конфликтовать с низкоуровневым API Distortion.ts (distortionAt и др.).
export { Distortion, CHARACTER_TITLES } from './DistortionLayer.js';
export type { DistortionLayerOptions, DistortionCharacter, DistortionKind, DistortionLegendConfig } from './DistortionLayer.js';

export * from './styles/index.js';
export { Diagram } from './Diagram.js';
export { Graticule } from './Graticule.js';
import './PolygonBatcher.js';
export { setDracoDecoderPath, getDracoDecoderPath } from './Defaults.js';
export { PathFollower, createPrimitiveVisual } from './PathFollower.js';

export { setGlobeSubdivideDeg, getGlobeSubdivideDeg, setGlobeSubdivideSmallDeg } from './PolygonGeometry.js';

