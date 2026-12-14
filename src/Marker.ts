/** Marker — маркер на карте; иконка рендерится через TextManager. */

import { THREE } from './js_TP/tpb.js';
import { Projections } from './Projections.js';
import { SpatialObject, TitleAlignH, ZoomInterpolation, SpatialPosition } from './SpatialObject.js';
import type { Projection } from './Projections.js';
import type {
    GeoJSONExportable,
    GeoJSONGeometry,
    CrsLike,
} from './GeoJSONExportable.js';
import { assetUrl } from './assets.js';



// =====================================================================
// Типы
// =====================================================================

export type LonLat = [number, number];
export type CoordXY = [number, number];
export type MarkerPosition = SpatialPosition;
export type IconSize = [number, number];
export type Anchor = [number, number];
export type TitleAlign = TitleAlignH;
export type AltitudeMode = 'ground' | 'clampToGround' | 'absolute';

export interface MarkerOptions {
    /**
     * @desc Позиция маркера: `[x, y]` или `[x, y, высота узла]` в СК `crs`. Без `crs` — WGS84.
     * @type [number, number] | [number, number, number]
     * @default -
     * @required
     */
    position: MarkerPosition;
    /**
     * @desc Система координат входной позиции, например `'EPSG:4326'`.
     * @type string
     * @default -
     */
    crs?: string;
    /**
     * @desc Размер иконки в пикселях: `[ширина, высота]`.
     * @type [number, number]
     * @default [16, 16]
     * @unit px
     */
    size?: IconSize;
    /** @deprecated Используйте `size`. */
    iconSize?: IconSize;
    /**
     * @desc Точка иконки в долях её размера (0–1), прижимаемая к позиции. `[0.5, 1]` — нижний центр.
     * @type [number, number]
     * @default [0.5, 0.5]
     */
    anchor?: Anchor;
    /**
     * @desc Поворот иконки в градусах по часовой стрелке.
     * @type number
     * @default 0
     * @unit deg
     */
    rotate?: number;
    /** @deprecated Используйте `rotate`. */
    rotation?: number;
    /**
     * @desc Минимальный зум карты, при котором маркер виден.
     * @type number
     * @default -Infinity
     */
    minZoom?: number;
    /**
     * @desc Максимальный зум карты, при котором маркер виден.
     * @type number
     * @default Infinity
     */
    maxZoom?: number;
    /**
     * @desc Режим интерпретации высоты: `'ground'` — от плоскости, `'clampToGround'` — от рельефа, `'absolute'` — абсолютная.
     * @type 'ground' | 'clampToGround' | 'absolute'
     * @default 'ground'
     */
    altitudeMode?: AltitudeMode;
    /**
     * @desc Базовое смещение по вертикали в метрах. Складывается с высотой узла.
     * @type number
     * @default 0
     * @unit m
     */
    altitude?: number;
    /**
     * @desc HTML-текст всплывающей подсказки при наведении.
     * @type string
     * @default ''
     */
    tooltip?: string;
    /**
     * @desc URL изображения иконки. `null` — скрыть иконку, оставить только подпись.
     * @type string | null
     * @default встроенная иконка marker.png
     */
    iconUrl?: string | null;
    /**
     * @desc Обработчик наведения: вызывается при входе и выходе курсора.
     * @type (hovered: boolean) => void
     * @default null
     */
    onHover?: (hovered: boolean) => void;
    /**
     * @desc Обработчик клика по маркеру. Если не задан — действие по умолчанию: плавный перенос камеры к маркеру.
     * @type (event: MouseEvent, marker: Marker) => void
     * @default null
     */
    onClick?: (event: MouseEvent, marker: Marker) => void;
    /**
     * @desc Текст подписи рядом с иконкой.
     * @type string
     * @default ''
     */
    title?: string;
    /**
     * @desc Горизонтальное выравнивание подписи относительно маркера.
     * @type 'left' | 'center' | 'right'
     * @default 'center'
     */
    titleAlign?: TitleAlign;
    /**
     * @desc Перенос многострочной подписи по пробелам.
     * @type boolean
     * @default true
     */
    titleWrap?: boolean;
    /**
     * @desc CSS-стили подписи: `color`, `fontSize`, `fontFamily` и другие.
     * @type Record<string, string | number>
     * @default {}
     */
    titleStyle?: Record<string, string | number>;
    /**
     * @desc Подпись заглавными буквами. `null` — взять глобальную настройку карты.
     * @type boolean | null
     * @default null
     */
    titleCaps?: boolean | null;
    /**
     * @desc Минимальный зум, при котором видна подпись (иконка видна всегда).
     * @type number
     * @default -Infinity
     */
    titleMinZoom?: number;
    /**
     * @desc Максимальный зум, при котором видна подпись.
     * @type number
     * @default Infinity
     */
    titleMaxZoom?: number;
    /**
     * @desc Ручное смещение подписи в пикселях: `[dx, dy]`.
     * @type [number, number] | null
     * @default null
     * @unit px
     */
    titleOffset?: Anchor | null;
    /**
     * @desc Участвует ли маркер в кластеризации слоя.
     * @type boolean
     * @default true
     */
    clusterable?: boolean;
    /**
     * @desc Разрешить подписи выходить за границы контейнера карты.
     * @type boolean
     * @default false
     */
    titleAllowOverflow?: boolean;
    /**
     * @desc Приоритет подписи при конкуренции за место на экране (больше — важнее).
     * @type number
     * @default 0
     */
    titlePriority?: number;
    /**
     * @desc Приоритет иконки при конкуренции за место. `null` — наследуется от `titlePriority`.
     * @type number | null
     * @default null
     */
    iconPriority?: number | null;
    /**
     * @desc Бизнес-данные объекта. Попадают в GeoJSON при экспорте. Без `id` генерируется автоматически.
     * @type Record<string, any>
     * @default {}
     */
    properties?: Record<string, any>;
    /**
     * @desc Пользовательские данные. В рендере и экспорте не участвуют.
     * @type Record<string, any>
     * @default {}
     */
    userData?: Record<string, any>;
    /**
     * @desc Интерполяция числовых свойств по зуму: `{ свойство: [[zoom, value], …] }`.
     * @type ZoomInterpolation | null
     * @default null
     */
    zoomInterpolate?: ZoomInterpolation | null;
}

// =====================================================================
// Устаревшая панель (для обратной совместимости импортов)
// =====================================================================

interface MapPanes {
    markerPane: HTMLElement;
}

const _mapPanes = new WeakMap<object, MapPanes>();

// Ленивое вычисление: в бандле ресурс регистрируется после загрузки этого модуля,
// поэтому URL нельзя брать на верхнем уровне — только при первом использовании.
const defaultIconUrl = (): string => assetUrl('img/marker.png');

/** @deprecated Иконки рендерятся через TextManager. */
export function _getPanes(map: { targetElement: HTMLElement }): MapPanes {
    let panes = _mapPanes.get(map);
    if (!panes) {
        const target = map.targetElement;
        const markerPane = document.createElement('div');
        markerPane.id = 'krb-marker-pane';
        Object.assign(markerPane.style, {
            position: 'absolute',
            top: '0',
            left: '0',
            width: '100%',
            height: '100%',
            pointerEvents: 'none',
            zIndex: '600',
        });
        target.appendChild(markerPane);
        panes = { markerPane };
        _mapPanes.set(map, panes);
    }
    return panes;
}

const _elementToMarker = new WeakMap<HTMLElement, Marker>();

/** Marker по DOM-элементу (label или .krb-icon) или null. */
export function _getMarkerFromElement(el: HTMLElement | null | undefined): Marker | null {
    if (!el) return null;
    return _elementToMarker.get(el) ?? null;
}

// =====================================================================
// Marker
// =====================================================================

export class Marker extends SpatialObject implements GeoJSONExportable {
    static _idCounter = 0;

    // ── Данные позиции ──
    private _coord: CoordXY;
    private _crsCode: string | null;
    private _crs: any | null;
    private _lon: number | null = null;
    private _lat: number | null = null;
    private _positionSetAsLonLat = false;
    /** Высота из 3-й координаты `position`. Складывается с `_altitude`. */
    private _nodeHeight = 0;

    // ── Оформление ──
    private _iconSize: IconSize;
    private _anchor: Anchor;
    private _rotation: number;
    private _iconUrl: string | null;
    private _iconPriority: number | null = null;

    // ── Поведение ──
    private _altitudeMode: AltitudeMode;
    private _clusterable: boolean;

    // ── Состояние ──
    private _isMobile = false;
    private _lastHeightUpdateTime = 0;
    private _cachedWorldY = 0;
    /** Переиспользуемый вектор мировой позиции (без аллокаций на кадр). */
    private _worldPos = new THREE.Vector3();

    constructor(options: MarkerOptions) {
        super();
        if (options.zoomInterpolate) this.setZoomInterpolations(options.zoomInterpolate);
        this._properties = {
    id: `marker-${++Marker._idCounter}`,
    ...(options.properties ?? {}),   
};
        this._userData = options.userData ?? {};
        if (!options.position || options.position.length < 2) {
            throw new Error('Marker: options.position is required [x, y] or [x, y, altitude]');
        }

   this._crsCode = options.crs ?? null;
    this._crs = this._crsCode ? Projections.get(this._crsCode) : null;

    // 2. Позиция — единая нормализация в базовом классе (ECEF из коробки)
    const pos = this._normalizePosition(options.position, this._crs);
    this._coord = pos.coord;
    this._nodeHeight = pos.nodeHeight;
    if (pos.lonLat) {
        this._lon = pos.lonLat[0];
        this._lat = pos.lonLat[1];
    }

        this._iconSize = options.size ?? options.iconSize ?? [16, 16];
        this._anchor = options.anchor ?? [0.5, 0.5];
        this._rotation = options.rotate ?? options.rotation ?? 0;
        this._iconPriority = options.iconPriority ?? null;
        this._minZoom = options.minZoom ?? -Infinity;
        this._maxZoom = options.maxZoom ?? Infinity;
        this._altitudeMode = options.altitudeMode ?? 'ground';
        this._altitude = options.altitude ?? 0;
        this._iconUrl = options.iconUrl !== undefined ? options.iconUrl : defaultIconUrl();
        this._onHover = options.onHover ?? null;
        this._onClick = options.onClick ?? null;
        this._clusterable = options.clusterable !== undefined ? options.clusterable : true;
        this._tooltipText = options.tooltip ?? '';
        this._title = options.title ?? '';
        this._titleAlign = options.titleAlign ?? 'center';
        this._titleWrap = options.titleWrap ?? true;
        this._titleStyle = options.titleStyle ?? {};
        this._titleCaps = options.titleCaps ?? null;
        this._titleMinZoom = options.titleMinZoom ?? -Infinity;
        this._titleMaxZoom = options.titleMaxZoom ?? Infinity;
        this._userTitleOffset = options.titleOffset ? [...options.titleOffset] : null;
        this._titleAllowOverflow = options.titleAllowOverflow ?? false;
        this._titlePriority = options.titlePriority ?? 0;
        this._resolveTitleOffset();
    }

    // =================================================================
    // _attach / _onAttached
    // =================================================================

    _attach(map: any, layer: any): void {
        if (this._map === map && this._layer === layer) return;
        this.remove();
        this._map = map;
        this._layer = layer;

        this._resolveTitleOffset();
        this._onAttached(map);

        if (map.textManager) {
            this._textLabel = map.textManager.addLabel(this);
            this._bindLabelDomEvents();
        }
    }

    protected _onAttached(map: any): void {
        const newCrs: any = this._crsCode
            ? Projections.get(this._crsCode)
            : map.inputCRS;

        if (this._positionSetAsLonLat
            && this._lon !== null
            && this._lat !== null
            && (!newCrs || !newCrs.code || newCrs.code !== 'EPSG:4326')) {
            const conv = newCrs.fromLonLat([this._lon, this._lat]);
            this._coord[0] = conv[0];
            this._coord[1] = conv[1];
        }
        this._positionSetAsLonLat = false;
        this._crs = newCrs;

        const ll = this._crs.toLonLat(this._coord);
        this._lon = ll[0];
        this._lat = ll[1];

        this._isMobile = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    }

    protected _teardown(): void {
        const el = this._textLabel?.element as HTMLElement | undefined;
        if (el) {
            el.removeEventListener('wheel', this._onLabelWheel);
            el.removeEventListener('mousedown', this._onLabelMouseDown);
            el.removeEventListener('touchstart', this._onLabelTouchStart);
            _elementToMarker.delete(el);
            const iconEl = el.querySelector('.krb-icon') as HTMLElement | null;
            if (iconEl) _elementToMarker.delete(iconEl);
        }
        this._isVisible = false;
        this._lastScreenPos = null;
    }

    protected _applyHidden(): void {
        this._isVisible = false;
    }

    protected _defaultTitleOffset(): [number, number] {
        return [0, 0];
    }

    protected _onAltitudeChanged(): void {
        this._afterPositionChange();
    }

    getLabelType(): 'point' { return 'point'; }

    // =================================================================
    // Позиция / CRS / bounds
    // =================================================================

    /** Устанавливает позицию `[x, y]` или `[x, y, altitude]` (высота узла обновится). */
    /**
     * @desc Устанавливает позицию маркера по географическим координатам.
     * @param lonLat [lon, lat] или [lon, lat, высота узла].
     * @returns this для цепочки вызовов.
     * @example {obj}.setLonLat([37.63, 55.75]);
     */
    setLonLat(lonLat: MarkerPosition): this {
        if (!lonLat || lonLat.length < 2) return this;
        const crs = this._resolveCrs() ?? Projections.get('EPSG:4326');
        const conv = crs.fromLonLat([lonLat[0], lonLat[1]]);
        this._coord[0] = conv[0];
        this._coord[1] = conv[1];
        this._lon = lonLat[0];
        this._lat = lonLat[1];
        if (lonLat.length >= 3 && Number.isFinite(lonLat[2])) {
            this._nodeHeight = lonLat[2] as number;
        }
        this._positionSetAsLonLat = !this._crs && !this._crsCode;
        this._afterPositionChange();
        return this;
    }

    /**
     * @desc Возвращает позицию маркера как [lon, lat].
     * @returns [lon, lat] или null, если система координат ещё не разрешена.
     * @example console.log({obj}.getLonLat());
     */
    getLonLat(): LonLat | null {
        if (this._lon !== null && this._lat !== null) {
            return [this._lon, this._lat];
        }
        const crs = this._resolveCrs();
        if (!crs) return null;
        const ll = crs.toLonLat(this._coord);
        return [ll[0], ll[1]];
    }

    /**
     * @desc Возвращает плоские координаты [x, y] в СК маркера, без высоты.
     * @returns [x, y] в системе координат маркера.
     * @example console.log({obj}.getPosition());
     */
    getPosition(): CoordXY {
        return [this._coord[0], this._coord[1]];
    }

    /**
     * @desc Возвращает код системы координат маркера, заданный при создании.
     * @returns Код СК или null, если используется СК карты.
     * @example console.log({obj}.getCRS());
     */
    getCRS(): string | null {
        return this._crsCode;
    }

    /**
     * @desc Возвращает центр объекта как [lon, lat]. Синоним getLonLat().
     * @returns [lon, lat] или null.
     * @example console.log({obj}.getCenter());
     */
    getCenter(): LonLat | null {
        return this.getLonLat();
    }

    // ── Высота узла (3-я координата) ──

    /**
     * @desc Возвращает аддитивную высоту узла (третью координату позиции).
     * @returns Высота узла в метрах.
     * @example console.log({obj}.getNodeHeight());
     */
    getNodeHeight(): number {
        return this._nodeHeight;
    }

    /**
     * @desc Устанавливает аддитивную высоту узла в метрах. Неконечные значения игнорируются.
     * @param height Высота узла в метрах.
     * @returns this для цепочки вызовов.
     * @example {obj}.setNodeHeight(50);
     */
    setNodeHeight(height: number): this {
        if (!Number.isFinite(height)) return this;
        this._nodeHeight = height;
        this._afterPositionChange();
        return this;
    }

    // =================================================================
    // Иконка
    // =================================================================

    /**
     * @desc Меняет URL иконки. null скрывает иконку, оставляя только подпись.
     * @param url URL изображения иконки или null.
     * @returns this для цепочки вызовов.
     * @example {obj}.setIconUrl('https://cdn.mapengine.ru/KRB/data/markers/domik.png');
     */
    setIconUrl(url: string | null): this {
        const wasNull = this._iconUrl === null;
        const willBeNull = url === null;
        this._iconUrl = url;

        if (wasNull !== willBeNull) this._rebuildLabel();
        else this._refreshLabel(true);
        return this;
    }

    /**
     * @desc Меняет размер иконки в пикселях. Некорректный вход игнорируется.
     * @param size [ширина, высота] в пикселях.
     * @returns this для цепочки вызовов.
     * @example {obj}.setIconSize([32, 32]);
     */
    setIconSize(size: IconSize): this {
        if (!size || size.length !== 2) return this;
        this._iconSize = [size[0], size[1]];
        this._refreshLabel(true);
        return this;
    }

    /**
     * @desc Возвращает текущий размер иконки.
     * @returns [ширина, высота] в пикселях (копия массива).
     * @example console.log({obj}.getIconSize());
     */
    getIconSize(): IconSize {
        return [this._iconSize[0], this._iconSize[1]];
    }

    /**
     * @desc Меняет точку привязки иконки: долю её размера, прижимаемую к позиции.
     * @param anchor Точка привязки в долях размера иконки [x, y] (0–1).
     * @returns this для цепочки вызовов.
     * @example {obj}.setAnchor([0.5, 0.5]);
     */
    setAnchor(anchor: Anchor): this {
        if (!anchor || anchor.length !== 2) return this;
        this._anchor = [anchor[0], anchor[1]];
        this._refreshLabel(true);
        return this;
    }

    /**
     * @desc Возвращает текущую точку привязки иконки.
     * @returns Точка привязки в долях размера иконки (копия массива).
     * @example console.log({obj}.getAnchor());
     */
    getAnchor(): Anchor {
        return [this._anchor[0], this._anchor[1]];
    }

    /** @deprecated Используйте `setIconSize`. */
    setSize(size: IconSize): this { return this.setIconSize(size); }
    /** @deprecated Используйте `getIconSize`. */
    getSize(): IconSize { return this.getIconSize(); }

    /** @deprecated Используйте `setRotation`. */
    setRotate(degrees: number): this { return this.setRotation(degrees); }
    /** @deprecated Используйте `getRotation`. */
    getRotate(): number { return this.getRotation(); }

    /**
     * @desc Устанавливает поворот иконки в градусах. Неконечные значения приводятся к 0.
     * @param degrees Угол поворота в градусах по часовой стрелке.
     * @returns this для цепочки вызовов.
     * @example {obj}.setRotation(45);
     */
    setRotation(degrees: number): this {
        this._rotation = Number.isFinite(degrees) ? degrees : 0;
        this._refreshLabel(true);
        return this;
    }

    /**
     * @desc Возвращает текущий угол поворота иконки.
     * @returns Угол поворота в градусах.
     * @example console.log({obj}.getRotation());
     */
    getRotation(): number {
        return this._rotation;
    }

    /**
     * @desc Задаёт CSS-стили подписи поверх значений по умолчанию.
     * @param style CSS-свойства подписи.
     * @returns this для цепочки вызовов.
     * @example {obj}.setTitleStyle({ color: '#333', fontSize: '12px' });
     */
    setTitleStyle(style: Record<string, string | number>): this {
        this._titleStyle = style ?? {};
        this._refreshTextLabel();
        return this;
    }

    /**
     * @desc Возвращает CSS-стили подписи.
     * @returns Копия объекта стилей.
     * @example console.log({obj}.getTitleStyle());
     */
    getTitleStyle(): Record<string, string | number> {
        return { ...this._titleStyle };
    }

    /**
     * @desc Меняет горизонтальное выравнивание подписи относительно маркера.
     * @param align Выравнивание: 'left', 'center' или 'right'.
     * @returns this для цепочки вызовов.
     * @example {obj}.setTitleAlign('left');
     */
    setTitleAlign(align: TitleAlign): this {
        this._titleAlign = align;
        this._refreshTextLabel();
        return this;
    }

    /**
     * @desc Возвращает выравнивание подписи.
     * @returns 'left', 'center' или 'right'.
     * @example console.log({obj}.getTitleAlign());
     */
    getTitleAlign(): TitleAlign {
        return this._titleAlign;
    }

    /**
     * @desc Задаёт ручное смещение подписи в пикселях. null — вернуть смещение по умолчанию.
     * @param offset Смещение [dx, dy] в пикселях или null.
     * @returns this для цепочки вызовов.
     * @example {obj}.setTitleOffset([0, -12]);
     */
    setTitleOffset(offset: Anchor | null): this {
        this._userTitleOffset = offset ? [...offset] : null;
        this._resolveTitleOffset();
        this._refreshTextLabel();
        return this;
    }

    /**
     * @desc Возвращает текущее смещение подписи.
     * @returns Смещение [dx, dy] в пикселях.
     * @example console.log({obj}.getTitleOffset());
     */
    getTitleOffset(): [number, number] {
        return this._titleOffset as [number, number];
    }

    /**
     * @desc Возвращает приоритет иконки, унаследованный от подписи при отсутствии своего.
     * @returns Приоритет иконки.
     * @example console.log({obj}.getIconPriority());
     */
    getIconPriority(): number {
        return this._iconPriority ?? this._titlePriority;
    }

    /**
     * @desc Устанавливает приоритет иконки при конкуренции за место. Неконечные значения сбрасывают его в null.
     * @param priority Приоритет, больше — важнее.
     * @returns this для цепочки вызовов.
     * @example {obj}.setIconPriority(2);
     */
    setIconPriority(priority: number): this {
        this._iconPriority = Number.isFinite(priority) ? priority : null;
        this._invalidatePriorityCache();
        return this;
    }

    // =================================================================
    // Altitude MODE (setAltitude/getAltitude — в базе)
    // =================================================================

    /**
     * @desc Переключает режим интерпретации высоты и пересчитывает позицию.
     * @param mode 'ground', 'clampToGround' или 'absolute'.
     * @returns this для цепочки вызовов.
     * @example {obj}.setAltitudeMode('clampToGround');
     */
    setAltitudeMode(mode: AltitudeMode): this {
        this._altitudeMode = mode;
        this._afterPositionChange();
        return this;
    }

    /**
     * @desc Возвращает текущий режим интерпретации высоты.
     * @returns 'ground', 'clampToGround' или 'absolute'.
     * @example console.log({obj}.getAltitudeMode());
     */
    getAltitudeMode(): AltitudeMode {
        return this._altitudeMode;
    }

    // =================================================================
    // Кластеризация
    // =================================================================

    /**
     * @desc Возвращает флаг участия маркера в кластеризации слоя.
     * @returns true, если маркер кластеризуется.
     * @example console.log({obj}.getClusterable());
     */
    getClusterable(): boolean {
        return this._clusterable;
    }

    // =================================================================
    // TextManager-контракт
    // =================================================================

    getIcon(): {
        name: string;
        anchor: [number, number];
        cssStyle: Record<string, any>;
    } | null {
        if (!this._iconUrl) return null;
        const [w, h] = this._iconSize;
        return {
            name: 'marker',
            anchor: [this._anchor[0], this._anchor[1]],
            cssStyle: {
                display: 'inline-block',
                backgroundImage: `url("${this._iconUrl}")`,
                backgroundRepeat: 'no-repeat',
                backgroundSize: '100% 100%',
                width: `${w}px`,
                height: `${h}px`,
                transform: this._rotation ? `rotate(${this._rotation}deg)` : '',
                pointerEvents: 'auto',
                cursor: 'pointer',
            },
        };
    }

    getLabelPosition(): 'bottom' {
        return 'bottom';
    }

    /** Точка привязки тултипа — верхний край иконки (смещение от anchor на высоту иконки). */
    getPopupAnchor(): { x: number; y: number } | null {
        const base = this.getScreenPosition();
        if (!base) return null;
        const [, h] = this._iconSize;
        // Верхний край иконки лежит на ay*h выше anchor-точки (ay — доля от верха).
        const ay = this._anchor[1];
        return { x: base.x, y: base.y - ay * h };
    }

    /**
     * Приоритет подписи/иконки для TextManager. Читается на каждом проходе отсева,
     * поэтому кэшируется в поле и пересчитывается только при смене приоритетов.
     */
    private _cachedPriority: number | null = null;

    /**
     * Маркер отсеян TextManager (вне пула подписей для текущего зума).
     * Ставит TextManager; при true _update() не пересчитывает экранную позицию.
     */
    _tmSkipped = false;

    getPriority(): number {
        if (this._cachedPriority === null) {
            this._cachedPriority = this.getIconPriority() + 1000;
        }
        return this._cachedPriority;
    }

    /** Сбрасывает кэш приоритета (вызывать при изменении _iconPriority/_titlePriority). */
    protected _invalidatePriorityCache(): void {
        this._cachedPriority = null;
    }

    // =================================================================
    // Внутренние хелперы
    // =================================================================

    private _resolveCrs(): any {
        if (this._crs) return this._crs;
        if (this._crsCode) {
            this._crs = Projections.get(this._crsCode);
            return this._crs;
        }
        return null;
    }

    private _afterPositionChange(): void {
        this._lastScreenPos = null;
        this._cachedWorldY = 0;
        this._lastHeightUpdateTime = 0;

        const tm = this._map?.textManager;
        if (tm && this._textLabel) {
            tm.updateLabel(this._textLabel);
        }
    }

    protected _defaultClickAction(): void {
        if (this._map && this._crs) {
            const [lon, lat] = this._crs.toLonLat(this._coord);
            this._map.moveCameraToSlow(lon, lat, 0.3);
        }
        if (this._isMobile && this._tooltipText && this._map?.popupManager) {
            this._map.popupManager.show(this, this._tooltipText);
        }
    }

    protected _refreshLabel(refreshIcon = false): void {
        const tm = this._map?.textManager;
        if (!tm || !this._textLabel) return;
        tm.updateLabel(this._textLabel, refreshIcon);
    }

    private _rebuildLabel(): void {
        const tm = this._map?.textManager;
        if (!tm) return;
        if (this._textLabel) {
            tm.removeLabel(this._textLabel);
            this._textLabel = null;
        }
        this._textLabel = tm.addLabel(this);
        this._bindLabelDomEvents();
    }

    private _onLabelWheel = (e: WheelEvent): void => {
        const canvas = this._map?.renderer?.domElement as HTMLElement | null;
        if (!canvas) return;
        e.preventDefault();
        e.stopPropagation();
        canvas.dispatchEvent(new WheelEvent('wheel', {
            deltaX: e.deltaX,
            deltaY: e.deltaY,
            deltaZ: e.deltaZ,
            deltaMode: e.deltaMode,
            clientX: e.clientX,
            clientY: e.clientY,
            screenX: e.screenX,
            screenY: e.screenY,
            ctrlKey: e.ctrlKey,
            shiftKey: e.shiftKey,
            altKey: e.altKey,
            metaKey: e.metaKey,
            bubbles: true,
            cancelable: true,
        }));
    };

    /**
     * Панорамирование с маркера: mousedown/touchstart на подписи или иконке
     * переотправляем на canvas, чтобы начался drag карты. Событие НЕ останавливаем
     * (stopPropagation не вызываем), поэтому click по маркеру работает как прежде.
     */
    private _onLabelMouseDown = (e: MouseEvent): void => {
        if (e.button !== 0) return;
        const canvas = this._map?.renderer?.domElement as HTMLElement | null;
        if (!canvas) return;
        canvas.dispatchEvent(new MouseEvent('mousedown', {
            clientX: e.clientX,
            clientY: e.clientY,
            screenX: e.screenX,
            screenY: e.screenY,
            button: e.button,
            buttons: e.buttons,
            ctrlKey: e.ctrlKey,
            shiftKey: e.shiftKey,
            altKey: e.altKey,
            metaKey: e.metaKey,
            bubbles: true,
            cancelable: true,
        }));
    };

    private _onLabelTouchStart = (e: TouchEvent): void => {
        const canvas = this._map?.renderer?.domElement as HTMLElement | null;
        if (!canvas) return;
        canvas.dispatchEvent(new TouchEvent('touchstart', {
            touches: Array.from(e.touches) as any,
            targetTouches: Array.from(e.targetTouches) as any,
            changedTouches: Array.from(e.changedTouches) as any,
            ctrlKey: e.ctrlKey,
            shiftKey: e.shiftKey,
            altKey: e.altKey,
            metaKey: e.metaKey,
            bubbles: true,
            cancelable: true,
        }));
    };

    private _bindLabelDomEvents(): void {
        if (!this._textLabel) return;
        const labelEl = this._textLabel.element as HTMLElement | null;
        if (!labelEl) return;

        _elementToMarker.set(labelEl, this);
        labelEl.addEventListener('wheel', this._onLabelWheel, { passive: false });
        labelEl.addEventListener('mousedown', this._onLabelMouseDown);
        labelEl.addEventListener('touchstart', this._onLabelTouchStart, { passive: true });

        const iconEl = labelEl.querySelector('.krb-icon') as HTMLElement | null;
        if (iconEl) {
            // mousedown/touchstart иконки всплывают до labelEl — отдельный слушатель не нужен
            // (иначе canvas получит событие дважды).
            _elementToMarker.set(iconEl, this);
            this._attachPointerHandlers(iconEl);
        }
    }

    private _attachPointerHandlers(target: HTMLElement): void {
        // Клик — только статичный: если между нажатием и отпусканием указатель сместился
        // (панорамирование карты с маркера), click не должен запускать onClick.
        const CLICK_MAX_MOVE_PX = 5;
        const CLICK_MAX_DURATION_MS = 500;
        let downX = 0, downY = 0, downT = 0, downValid = false;

        target.addEventListener('mousedown', (e: MouseEvent) => {
            downX = e.clientX; downY = e.clientY; downT = performance.now(); downValid = true;
        });
        target.addEventListener('touchstart', (e: TouchEvent) => {
            const t = e.touches[0];
            if (!t) return;
            downX = t.clientX; downY = t.clientY; downT = performance.now(); downValid = true;
        }, { passive: true });

        target.addEventListener('click', (e) => {
            e.stopPropagation();
            const me = e as MouseEvent;
            const moved = Math.hypot(me.clientX - downX, me.clientY - downY);
            const dt = performance.now() - downT;
            const isStatic = downValid && moved <= CLICK_MAX_MOVE_PX && dt <= CLICK_MAX_DURATION_MS;
            downValid = false;
            if (!isStatic) return;
            if (this._onClick) this._onClick(me, this);
            else this._defaultClickAction();
        });

        if (!this._isMobile) {
            target.addEventListener('pointerenter', () => {
                if (this._onHover) {
                    this._onHover(true);
                } else if (this._tooltipText && this._map?.popupManager) {
                    this._map.popupManager.show(this, this._tooltipText);
                }
            });
            target.addEventListener('pointerleave', () => {
                if (this._onHover) {
                    this._onHover(false);
                } else if (this._map?.popupManager) {
                    this._map.popupManager.hide();
                }
            });
        }
    }

    // =================================================================
    // Обновление на кадре
    // =================================================================

    _update(_map?: any): void {
        const map = this._map;
        if (!map) return;
        // Маркер вне пула отсева TextManager: подпись не рисуется, полный пересчёт
        // (проекция на поверхность, distanceTo, project) не нужен. Экранная позиция
        // остаётся от прошлого кадра до возврата в пул.
        if (this._tmSkipped) return;
        this._applyZoomInterpolations(map.continuousZoom);
        if (!this._textLabel) return;

        if (this._layer && (this._layer as any)._clusterActive) {
            const vis = (this._layer as any)._clusterVisibleMarkers as Set<Marker> | undefined;
            if (!vis || !vis.has(this)) {
                this._applyHidden();
                return;
            }
        }

        if (!this._isWithinView()) {
            this._applyHidden();
            return;
        }

        // Позиция на поверхности: плоскость — (x, 0, z), глобус — точка
        // эллипсоида. Высота откладывается вдоль МЕСТНОЙ нормали (внутри
        // projectSurfacePoint), поэтому маркер стоит на Земле.
        const wp = this._worldPos;
        const surfacePoint = map.projectSurfacePoint(this._coord, this._crs, 0, wp);
        if (!surfacePoint) {
            this._applyHidden();
            return;
        }

        // Подъём над поверхностью: высота режима + высота узла (3-я координата).
        // На глобусе откладывается вдоль местной нормали, на плоскости — по Y.
        // Высоты (altitude, nodeHeight) — истинные метры: масштаб по широте (как в Area3D/Polygon).
        // Рельеф (_cachedWorldY) уже в мировых единицах — не масштабируем.
        const kLift = this._verticalScale(this.getLonLat());
        let lift = (this._altitude + this._nodeHeight) * kLift;

        if (this._altitudeMode === 'clampToGround') {
            const now = performance.now();
            if (now - this._lastHeightUpdateTime > 500) {
                map.ensureTileForPoint(surfacePoint.x, surfacePoint.z);
                this._cachedWorldY = map.getSurfaceHeightAt(surfacePoint.x, surfacePoint.z);
                this._lastHeightUpdateTime = now;
            }
            lift += this._cachedWorldY;
        }

        if (map.globe) {
            if (lift) map.projectSurfacePoint(this._coord, this._crs, lift, wp);
        } else {
            wp.y = lift;
        }

        const worldPos = wp;

        if (map.view.objectRenderDistanceFactor > 0) {
            const dist = map.camera.position.distanceTo(worldPos);
            if (dist > map.maxObjectDistance) {
                this._applyHidden();
                return;
            }
        }

        // Глобус: точка на обратной стороне Земли не должна показываться —
        // ни иконка, ни подпись (TextManager ориентируется на isVisible()).
        if (map.globe && typeof map.isWorldPointOccluded === 'function'
            && map.isWorldPointOccluded(worldPos)) {
            this._applyHidden();
            return;
        }

        const screenPos = worldPos.clone().project(map.camera);
        if (screenPos.z > 1 || Math.abs(screenPos.x) > 1 || Math.abs(screenPos.y) > 1) {
            this._applyHidden();
            return;
        }

        const canvas = map.renderer.domElement;
        const x = (screenPos.x * 0.5 + 0.5) * canvas.clientWidth;
        const y = (-screenPos.y * 0.5 + 0.5) * canvas.clientHeight;

        this._lastScreenPos = { x, y };
        this._isVisible = true;
    }

    // =================================================================
    // KrbMap#fitTo / getBounds
    // =================================================================

    getBounds(crs: string | any = 'EPSG:4326'): [CoordXY, CoordXY] | null {
        const src = this._crs
            ?? (this._crsCode ? Projections.get(this._crsCode) : Projections.get('EPSG:4326'));
        const dst = typeof crs === 'string' ? Projections.get(crs) : crs;
        if (!src || !dst) return null;

        let x: number, y: number;
        if (src === dst) {
            x = this._coord[0];
            y = this._coord[1];
        } else {
            const lonLat = src.toLonLat(this._coord);
            const conv = dst.fromLonLat(lonLat);
            x = conv[0];
            y = conv[1];
        }
        return [[x, y], [x, y]];
    }
  toGeoJSONGeometry(targetCrs: CrsLike): GeoJSONGeometry | null {
        const srcCrs = (this._crs
            ?? (this._crsCode ? Projections.get(this._crsCode) : Projections.get('EPSG:4326'))) as unknown as CrsLike;
        if (!srcCrs) return null;

        const lonLat = srcCrs.toLonLat(this._coord);
        if (!lonLat || !Number.isFinite(lonLat[0]) || !Number.isFinite(lonLat[1])) {
            return null;
        }

        const projected = targetCrs.fromLonLat(lonLat);
        if (!projected || !Number.isFinite(projected[0]) || !Number.isFinite(projected[1])) {
            return null;
        }

        const z = (this._altitude ?? 0) + (this._nodeHeight ?? 0);
        const coords: [number, number] | [number, number, number] =
            z !== 0 ? [projected[0], projected[1], z] : [projected[0], projected[1]];

        return { type: 'Point', coordinates: coords };
    }

    getGeoJSONProperties(): Record<string, any> {
        return {
            id: this._properties.id ?? `marker-${Marker._idCounter}`,
            title: this._title || undefined,
            tooltip: this._tooltipText || undefined,
            ...this._properties,
        };
    }

}