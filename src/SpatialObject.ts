/**
 * Базовый класс пространственных объектов карты (зум, видимость, подпись, высота).
 * @module SpatialObject
 */

import { Layer } from './Layers.js';
import { isEcefCrs, Projections } from './Projections.js';  
import { ecefToGeodetic } from './Ellipsoid.js';
import { GeoJSONExporter } from './GeoJSONExporter.js';     
import type { GeoJSONExportOptions } from './GeoJSONExporter.js';
import type { CrsLike, GeoJSONExportable } from './GeoJSONExportable.js';
import { Downloader } from './Downloader.js';
import { resolveTitleStyle } from './PolygonUtils.js';
import type { DownloadOptions } from './Downloader.js';

export type TitleAlignH = 'left' | 'center' | 'right';
export type TitleAlignV = 'top' | 'middle' | 'center' | 'bottom';
export type ZoomInterpolationStops = Array<[number, number]>;
export type ZoomInterpolation = Record<string, ZoomInterpolationStops>;
export type SpatialPosition = [number, number] | [number, number, number];

export interface NormalizedPosition {
    /** Плоские координаты в CRS объекта (для ECEF — проекция поверхности, h=0). */
    coord: [number, number];
    /** Аддитивная высота узла: 3-я координата, для ECEF — h над эллипсоидом. */
    nodeHeight: number;
    /** Точные [lon, lat], если вход был 3D ECEF; иначе null. */
    lonLat: [number, number] | null;
}

export abstract class SpatialObject {
    // ── Границы зума ──
    protected _minZoom: number = -Infinity;
    protected _maxZoom: number = Infinity;

    // ── Видимость ──
    protected _userVisible: boolean = true;
    protected _isVisible: boolean = false;
    protected _lastScreenPos: { x: number; y: number } | null = null;

    // ── Высота ──
    /** Смещение по вертикали (world-метры); интерпретация зависит от altitudeMode подкласса. */
    protected _altitude: number = 0;
    /** Интерполяция числовых свойств по зуму. `null` — выключено. */
    protected _zoomInterpolations: ZoomInterpolation | null = null;
    /** Последний zoom, на котором применяли интерполяцию. NaN = «форс». */
    protected _lastZoomValue: number = NaN;
     // ── Произвольные данные объекта ──
    /** Бизнес-данные (id, type, studyId, …). Не участвуют в рендере. */
    protected _properties: Record<string, any> = {};
    /** Служебные данные (пользовательские/прикладные). Не участвуют в рендере. */
    protected _userData: Record<string, any> = {};

    // ── Интерактив ──
    protected _tooltipText: string = '';
    protected _onClick: ((event: MouseEvent, obj: this) => void) | null = null;
    protected _onHover: ((hovered: boolean) => void) | null = null;

    // ── Подпись ──
    protected _title: string = '';
    protected _titleStyle: Record<string, string | number> = {};
    protected _titleMinZoom: number = -Infinity;
    protected _titleMaxZoom: number = Infinity;
    protected _titleAlign: TitleAlignH = 'center';
    protected _titleWrap: boolean = true;
    protected _userTitleOffset: [number, number] | null = null;
    protected _titleOffset: [number, number] = [0, 0];
    protected _titleAllowOverflow: boolean = false;
    protected _titlePriority: number = 0;

    // ── Присоединение ──
    protected _map: any = null;
    protected _layer: Layer | null = null;
    protected _textLabel: any = null;

    // =================================================================
    // Жизненный цикл
    // =================================================================

/**
     * @desc Добавляет объект на карту. Создаёт для него персональный слой.
     * @param map Экземпляр карты.
     * @returns this для цепочки вызовов.
     */
    addTo(map: any): this {
    if (this._map === map && this._layer) return this;  // уже там — no-op

    if (this._map) {
        // Отсоединяемся от старой карты: personal Layer тоже надо убрать,
        // иначе он утечёт в map._dynamicLayers.
        const oldLayer = this._layer;
        this.remove();                                    // _layer → null
        if (oldLayer && (oldLayer as any)._map && !(oldLayer as any)._objects.length) {
            oldLayer.removeFromMap();
        }
    }

    const personalLayer = new Layer();
    personalLayer.addTo(map);
    (personalLayer as any).add(this);
    return this;
}

_attach(map: any, layer: Layer): void {
    if (this._map === map && this._layer === layer) return;

    if (this._map || this._layer) this.remove();
    this._map = map;
    this._layer = layer;

    this._resolveTitleOffset();
    this._onAttached(map);

    if (this._title && map.textManager) {
        this._textLabel = this._createTextLabelSource(map.textManager);
    }
}

    /** Источник подписи для TextManager; переопределяется объектами с иной подписью (Polyline 'along'). */
    protected _createTextLabelSource(tm: any): any {
        return tm.addLabel(this);
    }

    /**
     * @desc Отвязывает объект от карты: снимает подпись и отсоединяет от слоя.
     * @returns Ничего не возвращает.
     * @example {obj}.remove();
     */
    remove(): void {
        this._teardown();

        if (this._textLabel && this._map?.textManager) {
            this._map.textManager.removeLabel(this._textLabel);
        }
        this._textLabel = null;

        if (this._layer) {
            (this._layer as any)._removeRef(this);
            this._layer = null;
        }
        this._map = null;
        this._isVisible = false;
        this._lastScreenPos = null;
    }

    // =================================================================
    // Абстрактные / шаблонные хуки
    // =================================================================

    protected abstract _onAttached(map: any): void;
    protected abstract _teardown(): void;
    protected abstract _applyHidden(): void;
    abstract getLabelType(): string;

    protected _defaultTitleOffset(): [number, number] {
        return [0, 0];
    }

    /** Хук: вызывается после смены tooltip/onClick/onHover при присоединённом объекте. */
    protected _onTooltipChanged(): void { /* override if needed */ }

    /** Хук: вызывается после смены высоты; подклассы с кэшем рельефа переопределяют. */
    protected _onAltitudeChanged(): void { /* override if needed */ }

    // =================================================================
    // Zoom
    // =================================================================

    /**
     * @desc Задаёт границы зума, в которых объект виден.
     * @param minZoom Минимальный зум видимости.
     * @param maxZoom Максимальный зум видимости.
     * @returns this для цепочки вызовов.
     * @example {obj}.setZoomBounds(10, 18);
     */
    setZoomBounds(minZoom: number, maxZoom: number): this {
        this._minZoom = minZoom;
        this._maxZoom = maxZoom;
        return this;
    }

    /**
     * @desc Возвращает границы зума видимости объекта.
     * @returns Объект `{ min, max }`.
     * @example console.log({obj}.getZoomBounds());
     */
    getZoomBounds(): { min: number; max: number } {
        return { min: this._minZoom, max: this._maxZoom };
    }

    // =================================================================
    // Высота
    // =================================================================

    /**
     * @desc Устанавливает базовую высоту в метрах. Неконечные значения игнорируются.
     * @param altitude Высота в метрах.
     * @returns this для цепочки вызовов.
     * @example {obj}.setAltitude(100);
     */
    setAltitude(altitude: number): this {
        if (!Number.isFinite(altitude)) return this;
        this._altitude = altitude;
        this._onAltitudeChanged();
        return this;
    }

    /**
     * @desc Возвращает базовую высоту объекта.
     * @returns Высота в метрах.
     * @example console.log({obj}.getAltitude());
     */
    getAltitude(): number {
        return this._altitude;
    }

    // =================================================================
    // Интерактив
    // =================================================================

    /**
     * @desc Устанавливает HTML-текст всплывающей подсказки.
     * @param html HTML-текст подсказки.
     * @returns this для цепочки вызовов.
     * @example {obj}.setTooltip('<b>Другая подсказка</b>');
     */
    setTooltip(html: string): this {
        this._tooltipText = html ?? '';
        if (this._map) this._onTooltipChanged();
        return this;
    }

    /**
     * @desc Возвращает HTML-текст подсказки.
     * @returns HTML-текст подсказки.
     * @example console.log({obj}.getTooltip());
     */
    getTooltip(): string {
        return this._tooltipText;
    }

    /**
     * @desc Устанавливает обработчик клика по объекту.
     * @param fn Обработчик `(event, объект)` или null для действия по умолчанию.
     * @returns this для цепочки вызовов.
     * @example {obj}.setOnClick((event, m) => console.log('клик'));
     */
    setOnClick(fn: ((event: MouseEvent, obj: this) => void) | null): this {
        this._onClick = fn;
        if (this._map) this._onTooltipChanged();
        return this;
    }

    /**
     * @desc Устанавливает обработчик наведения курсора.
     * @param fn Обработчик `(hovered: boolean)` или null для действия по умолчанию.
     * @returns this для цепочки вызовов.
     * @example {obj}.setOnHover((hovered) => console.log(hovered));
     */
    setOnHover(fn: ((hovered: boolean) => void) | null): this {
        this._onHover = fn;
        if (this._map) this._onTooltipChanged();
        return this;
    }

    // =================================================================
    // Видимость
    // =================================================================

    /**
     * @desc Показывает или скрывает объект.
     * @param visible true — показать, false — скрыть.
     * @returns this для цепочки вызовов.
     * @example {obj}.setVisible(false);
     */
    setVisible(visible: boolean): this {
        this._userVisible = !!visible;
        if (!this._userVisible) {
            this._applyHidden();
            this._isVisible = false;
        }
        return this;
    }

// SpatialObject.ts
/** Логическая видимость (подпись, интеракции). Не равна mesh.visible. Подклассы не переопределять — сломает TextManager. */
isVisible(): boolean {
    return this._isVisible;
}

    // =================================================================
    // Подпись (TextManager contract)
    // =================================================================

    /**
     * @desc Устанавливает текст подписи объекта.
     * @param text Текст подписи.
     * @returns this для цепочки вызовов.
     * @example {obj}.setTitle('Новая подпись');
     */
    setTitle(text: string): this {
        const next = text ?? '';
        if (this._title === next) return this;
        this._title = next;
        this._refreshTextLabel();
        return this;
    }

    /**
     * @desc Возвращает текст подписи объекта.
     * @returns Текст подписи.
     * @example console.log({obj}.getText());
     */
    getText(): string { return this._title; }

    /** Капители для этого объекта: true/false переопределяет глобальную настройку, null — глобальная. */
    _titleCaps: boolean | null = null;

    /**
     * @desc Включает или выключает написание подписи заглавными буквами.
     * @param on true — заглавными, null — взять глобальную настройку карты.
     * @returns this для цепочки вызовов.
     * @example {obj}.setTitleCaps(true);
     */
    setTitleCaps(on: boolean | null): this {
        if (this._titleCaps === on) return this;
        this._titleCaps = on;
        this._refreshTextLabel();
        return this;
    }

    /**
     * @desc Возвращает признак написания подписи заглавными буквами.
     * @returns true, false или null (глобальная настройка карты).
     * @example console.log({obj}.getTitleCaps());
     */
    getTitleCaps(): boolean | null { return this._titleCaps; }

    /**
     * @desc Возвращает CSS-стили подписи объекта.
     * @returns Копия объекта стилей.
     * @example console.log({obj}.getTextStyle());
     */
    getTextStyle(): Record<string, string | number> {
        // resolveTitleStyle: алиас textFontStyle → fontStyle (канонический ключ).
        return Object.assign({
            fontFamily: 'sans-serif',
            color: '#333',
            fontSize: '12px',
            textAlign: this._titleAlign,
        }, resolveTitleStyle(this._titleStyle) as Record<string, string | number>);
    }

    /**
     * @desc Возвращает границы зума, в которых видна подпись.
     * @returns Объект `{ min, max }`.
     * @example console.log({obj}.getTextZoomBounds());
     */
    getTextZoomBounds(): { min: number; max: number } {
        return { min: this._titleMinZoom, max: this._titleMaxZoom };
    }

    /**
     * @desc Возвращает горизонтальное выравнивание подписи.
     * @returns 'left', 'center' или 'right'.
     * @example console.log({obj}.getTitleAlign());
     */
    getTitleAlign(): TitleAlignH { return this._titleAlign; }

    /**
     * @desc Возвращает признак переноса многострочной подписи.
     * @returns true, если подпись переносится по пробелам.
     * @example console.log({obj}.getTitleWrap());
     */
    getTitleWrap(): boolean { return this._titleWrap; }

    /**
     * @desc Возвращает вертикальное выравнивание подписи.
     * @returns 'top', 'center' или 'bottom'.
     * @example console.log({obj}.getTitleVerticalAlign());
     */
    getTitleVerticalAlign(): TitleAlignV { return 'center'; }

    /**
     * @desc Возвращает признак разрешения подписи выходить за границы карты.
     * @returns true, если выход разрешён.
     * @example console.log({obj}.getAllowOverflow());
     */
    getAllowOverflow(): boolean { return this._titleAllowOverflow; }

    /**
     * @desc Возвращает приоритет подписи при конкуренции за место на экране.
     * @returns Приоритет (больше — важнее).
     * @example console.log({obj}.getPriority());
     */
    getPriority(): number { return this._titlePriority; }

    /**
     * @desc Возвращает смещение подписи объекта относительно точки привязки.
     * @returns Смещение [dx, dy] в пикселях.
     * @example console.log({obj}.getTitleOffset());
     */
    getTitleOffset(): [number, number] { return this._titleOffset; }

    /**
     * @desc Возвращает экранные координаты объекта.
     * @returns Координаты `{ x, y }` в пикселях или null, если объект не виден.
     * @example console.log({obj}.getScreenPosition());
     */
    getScreenPosition(): { x: number; y: number } | null {
        return this._isVisible ? this._lastScreenPos : null;
    }

    /**
     * @desc Возвращает слой, к которому привязан объект.
     * @returns Слой или null, если объект не добавлен на карту.
     * @example console.log({obj}.getLayer());
     */
    getLayer(): Layer | null {
        return this._layer;
    }

    /** Устанавливает `properties` (заменяет целиком). */
    /**
     * @desc Заменяет бизнес-данные объекта целиком.
     * @param props Новый объект свойств (null эквивалентен пустому объекту).
     * @returns this для цепочки вызовов.
     * @example {obj}.setProperties({ id: 'moscow-2', kind: 'city' });
     */
    setProperties(props: Record<string, any> | null | undefined): this {
        this._properties = props ?? {};
        return this;
    }

    /** Возвращает `properties` (живую ссылку). */
    /**
     * @desc Возвращает бизнес-данные объекта.
     * @returns Живая ссылка на объект свойств.
     * @example console.log({obj}.getProperties());
     */
    getProperties(): Record<string, any> {
        return this._properties;
    }

    /**
     * @desc Возвращает точку привязки всплывающего окна (попапа).
     * @returns Координаты `{ x, y }` или null, если объект не виден.
     * @example console.log({obj}.getPopupAnchor());
     */
    getPopupAnchor(): { x: number; y: number } | null {
    return this.getScreenPosition();
}

        /**
     * Интерполяция числовых свойств по зуму: `{prop: [[zoom, value], …]}` через `setProp`; `null` — выключить.
     */
    /**
     * @desc Включает интерполяцию числовых свойств по зуму.
     * @param interp Карта `{ свойство: [[zoom, value], …] }` или null для выключения.
     * @returns this для цепочки вызовов.
     * @example {obj}.setZoomInterpolations({ rotate: [[10, 0], [18, 90]] });
     */
    setZoomInterpolations(interp: ZoomInterpolation | null): this {
        if (!interp) {
            this._zoomInterpolations = null;
            this._lastZoomValue = NaN;
            return this;
        }

        const normalized: ZoomInterpolation = {};
        for (const prop in interp) {
            const raw = interp[prop];
            if (!Array.isArray(raw)) continue;

            const stops = raw
                .filter((s): s is [number, number] =>
                    Array.isArray(s) && s.length === 2 &&
                    Number.isFinite(s[0]) && Number.isFinite(s[1]))
                .slice()
                .sort((a, b) => a[0] - b[0]);

            if (stops.length < 2) continue;
            normalized[prop] = stops;

            const setterName = 'set' + prop.charAt(0).toUpperCase() + prop.slice(1);
            if (typeof (this as any)[setterName] !== 'function') {
                console.warn(
                    `SpatialObject.setZoomInterpolations: property "${prop}" ` +
                    `has no setter "${setterName}" on ${this.constructor.name}`
                );
            }
        }

        this._zoomInterpolations = normalized;
        this._lastZoomValue = NaN;
        if (this._map) this._applyZoomInterpolations(this._map.continuousZoom);
        return this;
    }

    /** Возвращает копию текущей карты интерполяций (или `null`). */
    /**
     * @desc Возвращает карту интерполяции свойств по зуму.
     * @returns Копия карты интерполяций или null.
     * @example console.log({obj}.getZoomInterpolations());
     */
    getZoomInterpolations(): ZoomInterpolation | null {
        if (!this._zoomInterpolations) return null;
        const out: ZoomInterpolation = {};
        for (const prop in this._zoomInterpolations) {
            out[prop] = this._zoomInterpolations[prop]
                .map(s => [s[0], s[1]] as [number, number]);
        }
        return out;
    }

    /** Применяет интерполяцию, если zoom изменился; no-op без интерполяций. */
    protected _applyZoomInterpolations(zoom: number): void {
        if (!this._zoomInterpolations) return;
        if (zoom === this._lastZoomValue) return;
        this._lastZoomValue = zoom;

        for (const prop in this._zoomInterpolations) {
            const stops = this._zoomInterpolations[prop];
            const value = this._evalZoomStops(stops, zoom);
            const setter = (this as any)['set' + prop.charAt(0).toUpperCase() + prop.slice(1)];
            if (typeof setter !== 'function') continue;
            try { setter.call(this, value); } catch { /* swallow */ }
        }
    }

    private _evalZoomStops(stops: ZoomInterpolationStops, zoom: number): number {
        const first = stops[0];
        const last = stops[stops.length - 1];
        if (zoom <= first[0]) return first[1];
        if (zoom >= last[0]) return last[1];

        for (let i = 0; i < stops.length - 1; i++) {
            const [z0, v0] = stops[i];
            const [z1, v1] = stops[i + 1];
            if (zoom >= z0 && zoom <= z1) {
                if (z1 === z0) return v1;
                const t = (zoom - z0) / (z1 - z0);
                return v0 + (v1 - v0) * t;
            }
        }
        return last[1];
    }

    /** Устанавливает `userData` (заменяет целиком). */
    /**
     * @desc Заменяет пользовательские данные объекта целиком.
     * @param data Новый объект данных (null эквивалентен пустому объекту).
     * @returns this для цепочки вызовов.
     * @example {obj}.setUserData({ tag: 'capital' });
     */
    setUserData(data: Record<string, any> | null | undefined): this {
        this._userData = data ?? {};
        return this;
    }

    /** Возвращает `userData` (живую ссылку). */
    /**
     * @desc Возвращает пользовательские данные объекта.
     * @returns Живая ссылка на объект данных.
     * @example console.log({obj}.getUserData());
     */
    getUserData(): Record<string, any> {
        return this._userData;
    }

    // =================================================================
    // Внутренние хелперы
    // =================================================================

    protected _resolveTitleOffset(): void {
        this._titleOffset = this._userTitleOffset
            ? [this._userTitleOffset[0], this._userTitleOffset[1]]
            : this._defaultTitleOffset();
    }

    protected _refreshTextLabel(): void {
        const tm = this._map?.textManager;
        if (!tm) return;
        if (this._textLabel) {
            if (typeof tm.updateLabel === 'function') {
                tm.updateLabel(this._textLabel);
            } else {
                tm.removeLabel(this._textLabel);
                this._textLabel = null;
                if (this._title) this._textLabel = this._createTextLabelSource(tm);
            }
        } else if (this._title) {
            this._textLabel = this._createTextLabelSource(tm);
        }
    }

    // ================================================================
// GeoJSON: экспорт объекта
// ================================================================

/** Дефолтные GeoJSON-свойства; подкласс может дополнить их. */
getGeoJSONProperties(): Record<string, any> {
    // calc* — вычисляемые из геометрии: при экспорте не дублируем, пересчитаются при импорте.
    const props: Record<string, any> = {};
    for (const k of Object.keys(this._properties)) {
        if (!/^calc(Area|Perimeter|Length)$/.test(k)) props[k] = this._properties[k];
    }
    if (this._title) props.title = this._title;
    if (this._tooltipText) props.tooltip = this._tooltipText;
    return props;
}

/** Скачивание объекта; формат по умолчанию — `geojson`. */
async download(options: DownloadOptions = {}): Promise<void> {
    if (typeof (this as any).toGeoJSONGeometry !== 'function') {
        throw new Error(
            `${this.constructor.name}.download: класс не реализует toGeoJSONGeometry`,
        );
    }

    const downloader: Downloader = this._map?.downloader
        ?? new Downloader(
            new GeoJSONExporter(
                Projections.get('EPSG:4326') as unknown as CrsLike,
            ),
        );

    await downloader.download(
        [this as unknown as GeoJSONExportable],
        { filename: this._defaultFilename(), ...options },
    );
}

/** Обратная совместимость: сахар над `download({ format: 'geojson' })`. */
async downloadGeoJSON(
    options: GeoJSONExportOptions = {},
    filename?: string,
): Promise<void> {
    return this.download({ ...options, format: 'geojson', filename });
}

private _defaultFilename(): string {
    const props = this.getGeoJSONProperties();
    if (props.id) return String(props.id);
    return `${this.constructor.name.toLowerCase()}-${Date.now()}`;
}

    protected _isWithinView(): boolean {
        if (!this._map) return false;
        if (!this._userVisible) return false;
        if (this._layer && !(this._layer as any).visible) return false;
        const z = this._map.continuousZoom;
        return z >= this._minZoom && z <= this._maxZoom;
    }

/** Публичная нормализация одной координаты — для слоёв/фабрик вне иерархии SpatialObject. */
static normalizePosition(position: number[], crs: any | null): NormalizedPosition {
    if (position.length === 3 && isEcefCrs(crs)) {
        const geo = ecefToGeodetic(position[0], position[1], position[2], crs.ellipsoid);
        const flat = crs.fromLonLat([geo.lon, geo.lat]);
        return { coord: [flat[0], flat[1]], nodeHeight: geo.h, lonLat: [geo.lon, geo.lat] };
    }
    const z = position[2];
    return {
        coord: [position[0], position[1]],
        nodeHeight: Number.isFinite(z) ? (z as number) : 0,
        lonLat: null,
    };
}

    /** Единый масштаб высоты: на плоской карте высота умножается на 1/cos(lat), на глобусе 1. */
    protected _verticalScale(lonLat: [number, number] | null | undefined): number {
        const map = this._map;
        if (!map || map.globe) return 1;
        if (!lonLat || !Number.isFinite(lonLat[1])) return 1;
        return map._planarHeightScale(lonLat, 'EPSG:4326');
    }

protected _normalizePosition(position: number[], crs: any | null): NormalizedPosition {
    return SpatialObject.normalizePosition(position, crs);
}

/**
 * Подставляет `{key}` в шаблон тултипа/подписи значениями из properties и
 * вычисляемых метрик (calc*). Без `{` возвращает строку как есть.
 */
protected _renderTemplate(tpl: string, metrics: Record<string, number>): string {
    if (!tpl || !tpl.includes('{')) return tpl;
    const scope = { ...this._properties, ...metrics };
    return tpl.replace(/\{([\w.]+)\}/g, (_m, key: string) => {
        const v = key.includes('.')
            ? key.split('.').reduce((o: any, k: string) => (o == null ? undefined : o[k]), scope)
            : (scope as any)[key];
        return v == null ? '' : String(v);
    });
}

/**
 * Геодезическая точка WGS-84 [lon, lat] для исходной координаты объекта.
 * Не зависит от карты: использует CRS, в которой заданы данные (или EPSG:4326).
 * Возвращает null, если точку не удалось перевести.
 */
protected _toWgs84(position: number[], crs: any | null): [number, number] | null {
    const nn = this._normalizePosition(position, crs);
    if (nn.lonLat) return [nn.lonLat[0], nn.lonLat[1]];
    const src = crs ?? Projections.get('EPSG:4326');
    if (!src || typeof src.toLonLat !== 'function') return null;
    const ll = src.toLonLat(nn.coord);
    if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) return null;
    return [ll[0], ll[1]];
}

/** Пересобрать геометрию под текущую проекцию карты (требует корректных _teardown/_attach). */
reproject(): void {
    const map = this._map;
    const layer = this._layer;
    if (!map || !layer) return;

    // 1. Сносим старую геометрию/меши. Пользовательские данные
    //    (_rings, _positions, _coord) сохраняются в подклассах.
    this._teardown();

    // 2. Убираем старую подпись из TextManager.
    if (this._textLabel && map.textManager) {
        map.textManager.removeLabel(this._textLabel);
    }
    this._textLabel = null;

    // 3. Обнуляем привязку, чтобы _attach не выстрелил в
    //    early-return и не вызвал remove().
    this._map = null;
    this._layer = null;

    // 4. Полный реаттач: _onAttached(map) + addLabel.
    this._attach(map, layer);
}

}
