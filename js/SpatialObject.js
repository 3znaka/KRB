/**
 * Базовый класс пространственных объектов карты (зум, видимость, подпись, высота).
 * @module SpatialObject
 */
import { Layer } from './Layers.js';
import { isEcefCrs, Projections } from './Projections.js';
import { ecefToGeodetic } from './Ellipsoid.js';
import { GeoJSONExporter } from './GeoJSONExporter.js';
import { Downloader } from './Downloader.js';
import { resolveTitleStyle } from './PolygonUtils.js';
export class SpatialObject {
    // ── Границы зума ──
    _minZoom = -Infinity;
    _maxZoom = Infinity;
    // ── Видимость ──
    _userVisible = true;
    _isVisible = false;
    _lastScreenPos = null;
    // ── Высота ──
    /** Смещение по вертикали (world-метры); интерпретация зависит от altitudeMode подкласса. */
    _altitude = 0;
    /** Интерполяция числовых свойств по зуму. `null` — выключено. */
    _zoomInterpolations = null;
    /** Последний zoom, на котором применяли интерполяцию. NaN = «форс». */
    _lastZoomValue = NaN;
    // ── Произвольные данные объекта ──
    /** Бизнес-данные (id, type, studyId, …). Не участвуют в рендере. */
    _properties = {};
    /** Служебные данные (пользовательские/прикладные). Не участвуют в рендере. */
    _userData = {};
    // ── Интерактив ──
    _tooltipText = '';
    _onClick = null;
    _onHover = null;
    // ── Подпись ──
    _title = '';
    _titleStyle = {};
    _titleMinZoom = -Infinity;
    _titleMaxZoom = Infinity;
    _titleAlign = 'center';
    _titleWrap = true;
    _userTitleOffset = null;
    _titleOffset = [0, 0];
    _titleAllowOverflow = false;
    _titlePriority = 0;
    // ── Присоединение ──
    _map = null;
    _layer = null;
    _textLabel = null;
    // =================================================================
    // Жизненный цикл
    // =================================================================
    /**
         * @desc Добавляет объект на карту. Создаёт для него персональный слой.
         * @param map Экземпляр карты.
         * @returns this для цепочки вызовов.
         */
    addTo(map) {
        if (this._map === map && this._layer)
            return this; // уже там — no-op
        if (this._map) {
            // Отсоединяемся от старой карты: personal Layer тоже надо убрать,
            // иначе он утечёт в map._dynamicLayers.
            const oldLayer = this._layer;
            this.remove(); // _layer → null
            if (oldLayer && oldLayer._map && !oldLayer._objects.length) {
                oldLayer.removeFromMap();
            }
        }
        const personalLayer = new Layer();
        personalLayer.addTo(map);
        personalLayer.add(this);
        return this;
    }
    _attach(map, layer) {
        if (this._map === map && this._layer === layer)
            return;
        if (this._map || this._layer)
            this.remove();
        this._map = map;
        this._layer = layer;
        this._resolveTitleOffset();
        this._onAttached(map);
        if (this._title && map.textManager) {
            this._textLabel = this._createTextLabelSource(map.textManager);
        }
    }
    /** Источник подписи для TextManager; переопределяется объектами с иной подписью (Polyline 'along'). */
    _createTextLabelSource(tm) {
        return tm.addLabel(this);
    }
    /**
     * @desc Отвязывает объект от карты: снимает подпись и отсоединяет от слоя.
     * @returns Ничего не возвращает.
     * @example {obj}.remove();
     */
    remove() {
        this._teardown();
        if (this._textLabel && this._map?.textManager) {
            this._map.textManager.removeLabel(this._textLabel);
        }
        this._textLabel = null;
        if (this._layer) {
            this._layer._removeRef(this);
            this._layer = null;
        }
        this._map = null;
        this._isVisible = false;
        this._lastScreenPos = null;
    }
    _defaultTitleOffset() {
        return [0, 0];
    }
    /** Хук: вызывается после смены tooltip/onClick/onHover при присоединённом объекте. */
    _onTooltipChanged() { }
    /** Хук: вызывается после смены высоты; подклассы с кэшем рельефа переопределяют. */
    _onAltitudeChanged() { }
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
    setZoomBounds(minZoom, maxZoom) {
        this._minZoom = minZoom;
        this._maxZoom = maxZoom;
        return this;
    }
    /**
     * @desc Возвращает границы зума видимости объекта.
     * @returns Объект `{ min, max }`.
     * @example console.log({obj}.getZoomBounds());
     */
    getZoomBounds() {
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
    setAltitude(altitude) {
        if (!Number.isFinite(altitude))
            return this;
        this._altitude = altitude;
        this._onAltitudeChanged();
        return this;
    }
    /**
     * @desc Возвращает базовую высоту объекта.
     * @returns Высота в метрах.
     * @example console.log({obj}.getAltitude());
     */
    getAltitude() {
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
    setTooltip(html) {
        this._tooltipText = html ?? '';
        if (this._map)
            this._onTooltipChanged();
        return this;
    }
    /**
     * @desc Возвращает HTML-текст подсказки.
     * @returns HTML-текст подсказки.
     * @example console.log({obj}.getTooltip());
     */
    getTooltip() {
        return this._tooltipText;
    }
    /**
     * @desc Устанавливает обработчик клика по объекту.
     * @param fn Обработчик `(event, объект)` или null для действия по умолчанию.
     * @returns this для цепочки вызовов.
     * @example {obj}.setOnClick((event, m) => console.log('клик'));
     */
    setOnClick(fn) {
        this._onClick = fn;
        if (this._map)
            this._onTooltipChanged();
        return this;
    }
    /**
     * @desc Устанавливает обработчик наведения курсора.
     * @param fn Обработчик `(hovered: boolean)` или null для действия по умолчанию.
     * @returns this для цепочки вызовов.
     * @example {obj}.setOnHover((hovered) => console.log(hovered));
     */
    setOnHover(fn) {
        this._onHover = fn;
        if (this._map)
            this._onTooltipChanged();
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
    setVisible(visible) {
        this._userVisible = !!visible;
        if (!this._userVisible) {
            this._applyHidden();
            this._isVisible = false;
        }
        return this;
    }
    // SpatialObject.ts
    /** Логическая видимость (подпись, интеракции). Не равна mesh.visible. Подклассы не переопределять — сломает TextManager. */
    isVisible() {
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
    setTitle(text) {
        const next = text ?? '';
        if (this._title === next)
            return this;
        this._title = next;
        this._refreshTextLabel();
        return this;
    }
    /**
     * @desc Возвращает текст подписи объекта.
     * @returns Текст подписи.
     * @example console.log({obj}.getText());
     */
    getText() { return this._title; }
    /** Капители для этого объекта: true/false переопределяет глобальную настройку, null — глобальная. */
    _titleCaps = null;
    /**
     * @desc Включает или выключает написание подписи заглавными буквами.
     * @param on true — заглавными, null — взять глобальную настройку карты.
     * @returns this для цепочки вызовов.
     * @example {obj}.setTitleCaps(true);
     */
    setTitleCaps(on) {
        if (this._titleCaps === on)
            return this;
        this._titleCaps = on;
        this._refreshTextLabel();
        return this;
    }
    /**
     * @desc Возвращает признак написания подписи заглавными буквами.
     * @returns true, false или null (глобальная настройка карты).
     * @example console.log({obj}.getTitleCaps());
     */
    getTitleCaps() { return this._titleCaps; }
    /**
     * @desc Возвращает CSS-стили подписи объекта.
     * @returns Копия объекта стилей.
     * @example console.log({obj}.getTextStyle());
     */
    getTextStyle() {
        // resolveTitleStyle: алиас textFontStyle → fontStyle (канонический ключ).
        return Object.assign({
            fontFamily: 'sans-serif',
            color: '#333',
            fontSize: '12px',
            textAlign: this._titleAlign,
        }, resolveTitleStyle(this._titleStyle));
    }
    /**
     * @desc Возвращает границы зума, в которых видна подпись.
     * @returns Объект `{ min, max }`.
     * @example console.log({obj}.getTextZoomBounds());
     */
    getTextZoomBounds() {
        return { min: this._titleMinZoom, max: this._titleMaxZoom };
    }
    /**
     * @desc Возвращает горизонтальное выравнивание подписи.
     * @returns 'left', 'center' или 'right'.
     * @example console.log({obj}.getTitleAlign());
     */
    getTitleAlign() { return this._titleAlign; }
    /**
     * @desc Возвращает признак переноса многострочной подписи.
     * @returns true, если подпись переносится по пробелам.
     * @example console.log({obj}.getTitleWrap());
     */
    getTitleWrap() { return this._titleWrap; }
    /**
     * @desc Возвращает вертикальное выравнивание подписи.
     * @returns 'top', 'center' или 'bottom'.
     * @example console.log({obj}.getTitleVerticalAlign());
     */
    getTitleVerticalAlign() { return 'center'; }
    /**
     * @desc Возвращает признак разрешения подписи выходить за границы карты.
     * @returns true, если выход разрешён.
     * @example console.log({obj}.getAllowOverflow());
     */
    getAllowOverflow() { return this._titleAllowOverflow; }
    /**
     * @desc Возвращает приоритет подписи при конкуренции за место на экране.
     * @returns Приоритет (больше — важнее).
     * @example console.log({obj}.getPriority());
     */
    getPriority() { return this._titlePriority; }
    /**
     * @desc Возвращает смещение подписи объекта относительно точки привязки.
     * @returns Смещение [dx, dy] в пикселях.
     * @example console.log({obj}.getTitleOffset());
     */
    getTitleOffset() { return this._titleOffset; }
    /**
     * @desc Возвращает экранные координаты объекта.
     * @returns Координаты `{ x, y }` в пикселях или null, если объект не виден.
     * @example console.log({obj}.getScreenPosition());
     */
    getScreenPosition() {
        return this._isVisible ? this._lastScreenPos : null;
    }
    /**
     * @desc Возвращает слой, к которому привязан объект.
     * @returns Слой или null, если объект не добавлен на карту.
     * @example console.log({obj}.getLayer());
     */
    getLayer() {
        return this._layer;
    }
    /** Устанавливает `properties` (заменяет целиком). */
    /**
     * @desc Заменяет бизнес-данные объекта целиком.
     * @param props Новый объект свойств (null эквивалентен пустому объекту).
     * @returns this для цепочки вызовов.
     * @example {obj}.setProperties({ id: 'moscow-2', kind: 'city' });
     */
    setProperties(props) {
        this._properties = props ?? {};
        return this;
    }
    /** Возвращает `properties` (живую ссылку). */
    /**
     * @desc Возвращает бизнес-данные объекта.
     * @returns Живая ссылка на объект свойств.
     * @example console.log({obj}.getProperties());
     */
    getProperties() {
        return this._properties;
    }
    /**
     * @desc Возвращает точку привязки всплывающего окна (попапа).
     * @returns Координаты `{ x, y }` или null, если объект не виден.
     * @example console.log({obj}.getPopupAnchor());
     */
    getPopupAnchor() {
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
    setZoomInterpolations(interp) {
        if (!interp) {
            this._zoomInterpolations = null;
            this._lastZoomValue = NaN;
            return this;
        }
        const normalized = {};
        for (const prop in interp) {
            const raw = interp[prop];
            if (!Array.isArray(raw))
                continue;
            const stops = raw
                .filter((s) => Array.isArray(s) && s.length === 2 &&
                Number.isFinite(s[0]) && Number.isFinite(s[1]))
                .slice()
                .sort((a, b) => a[0] - b[0]);
            if (stops.length < 2)
                continue;
            normalized[prop] = stops;
            const setterName = 'set' + prop.charAt(0).toUpperCase() + prop.slice(1);
            if (typeof this[setterName] !== 'function') {
                console.warn(`SpatialObject.setZoomInterpolations: property "${prop}" ` +
                    `has no setter "${setterName}" on ${this.constructor.name}`);
            }
        }
        this._zoomInterpolations = normalized;
        this._lastZoomValue = NaN;
        if (this._map)
            this._applyZoomInterpolations(this._map.continuousZoom);
        return this;
    }
    /** Возвращает копию текущей карты интерполяций (или `null`). */
    /**
     * @desc Возвращает карту интерполяции свойств по зуму.
     * @returns Копия карты интерполяций или null.
     * @example console.log({obj}.getZoomInterpolations());
     */
    getZoomInterpolations() {
        if (!this._zoomInterpolations)
            return null;
        const out = {};
        for (const prop in this._zoomInterpolations) {
            out[prop] = this._zoomInterpolations[prop]
                .map(s => [s[0], s[1]]);
        }
        return out;
    }
    /** Применяет интерполяцию, если zoom изменился; no-op без интерполяций. */
    _applyZoomInterpolations(zoom) {
        if (!this._zoomInterpolations)
            return;
        if (zoom === this._lastZoomValue)
            return;
        this._lastZoomValue = zoom;
        for (const prop in this._zoomInterpolations) {
            const stops = this._zoomInterpolations[prop];
            const value = this._evalZoomStops(stops, zoom);
            const setter = this['set' + prop.charAt(0).toUpperCase() + prop.slice(1)];
            if (typeof setter !== 'function')
                continue;
            try {
                setter.call(this, value);
            }
            catch { /* swallow */ }
        }
    }
    _evalZoomStops(stops, zoom) {
        const first = stops[0];
        const last = stops[stops.length - 1];
        if (zoom <= first[0])
            return first[1];
        if (zoom >= last[0])
            return last[1];
        for (let i = 0; i < stops.length - 1; i++) {
            const [z0, v0] = stops[i];
            const [z1, v1] = stops[i + 1];
            if (zoom >= z0 && zoom <= z1) {
                if (z1 === z0)
                    return v1;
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
    setUserData(data) {
        this._userData = data ?? {};
        return this;
    }
    /** Возвращает `userData` (живую ссылку). */
    /**
     * @desc Возвращает пользовательские данные объекта.
     * @returns Живая ссылка на объект данных.
     * @example console.log({obj}.getUserData());
     */
    getUserData() {
        return this._userData;
    }
    // =================================================================
    // Внутренние хелперы
    // =================================================================
    _resolveTitleOffset() {
        this._titleOffset = this._userTitleOffset
            ? [this._userTitleOffset[0], this._userTitleOffset[1]]
            : this._defaultTitleOffset();
    }
    _refreshTextLabel() {
        const tm = this._map?.textManager;
        if (!tm)
            return;
        if (this._textLabel) {
            if (typeof tm.updateLabel === 'function') {
                tm.updateLabel(this._textLabel);
            }
            else {
                tm.removeLabel(this._textLabel);
                this._textLabel = null;
                if (this._title)
                    this._textLabel = this._createTextLabelSource(tm);
            }
        }
        else if (this._title) {
            this._textLabel = this._createTextLabelSource(tm);
        }
    }
    // ================================================================
    // GeoJSON: экспорт объекта
    // ================================================================
    /** Дефолтные GeoJSON-свойства; подкласс может дополнить их. */
    getGeoJSONProperties() {
        // calc* — вычисляемые из геометрии: при экспорте не дублируем, пересчитаются при импорте.
        const props = {};
        for (const k of Object.keys(this._properties)) {
            if (!/^calc(Area|Perimeter|Length)$/.test(k))
                props[k] = this._properties[k];
        }
        if (this._title)
            props.title = this._title;
        if (this._tooltipText)
            props.tooltip = this._tooltipText;
        return props;
    }
    /** Скачивание объекта; формат по умолчанию — `geojson`. */
    async download(options = {}) {
        if (typeof this.toGeoJSONGeometry !== 'function') {
            throw new Error(`${this.constructor.name}.download: класс не реализует toGeoJSONGeometry`);
        }
        const downloader = this._map?.downloader
            ?? new Downloader(new GeoJSONExporter(Projections.get('EPSG:4326')));
        await downloader.download([this], { filename: this._defaultFilename(), ...options });
    }
    /** Обратная совместимость: сахар над `download({ format: 'geojson' })`. */
    async downloadGeoJSON(options = {}, filename) {
        return this.download({ ...options, format: 'geojson', filename });
    }
    _defaultFilename() {
        const props = this.getGeoJSONProperties();
        if (props.id)
            return String(props.id);
        return `${this.constructor.name.toLowerCase()}-${Date.now()}`;
    }
    _isWithinView() {
        if (!this._map)
            return false;
        if (!this._userVisible)
            return false;
        if (this._layer && !this._layer.visible)
            return false;
        const z = this._map.continuousZoom;
        return z >= this._minZoom && z <= this._maxZoom;
    }
    /** Публичная нормализация одной координаты — для слоёв/фабрик вне иерархии SpatialObject. */
    static normalizePosition(position, crs) {
        if (position.length === 3 && isEcefCrs(crs)) {
            const geo = ecefToGeodetic(position[0], position[1], position[2], crs.ellipsoid);
            const flat = crs.fromLonLat([geo.lon, geo.lat]);
            return { coord: [flat[0], flat[1]], nodeHeight: geo.h, lonLat: [geo.lon, geo.lat] };
        }
        const z = position[2];
        return {
            coord: [position[0], position[1]],
            nodeHeight: Number.isFinite(z) ? z : 0,
            lonLat: null,
        };
    }
    /** Единый масштаб высоты: на плоской карте высота умножается на 1/cos(lat), на глобусе 1. */
    _verticalScale(lonLat) {
        const map = this._map;
        if (!map || map.globe)
            return 1;
        if (!lonLat || !Number.isFinite(lonLat[1]))
            return 1;
        return map._planarHeightScale(lonLat, 'EPSG:4326');
    }
    _normalizePosition(position, crs) {
        return SpatialObject.normalizePosition(position, crs);
    }
    /**
     * Подставляет `{key}` в шаблон тултипа/подписи значениями из properties и
     * вычисляемых метрик (calc*). Без `{` возвращает строку как есть.
     */
    _renderTemplate(tpl, metrics) {
        if (!tpl || !tpl.includes('{'))
            return tpl;
        const scope = { ...this._properties, ...metrics };
        return tpl.replace(/\{([\w.]+)\}/g, (_m, key) => {
            const v = key.includes('.')
                ? key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), scope)
                : scope[key];
            return v == null ? '' : String(v);
        });
    }
    /**
     * Геодезическая точка WGS-84 [lon, lat] для исходной координаты объекта.
     * Не зависит от карты: использует CRS, в которой заданы данные (или EPSG:4326).
     * Возвращает null, если точку не удалось перевести.
     */
    _toWgs84(position, crs) {
        const nn = this._normalizePosition(position, crs);
        if (nn.lonLat)
            return [nn.lonLat[0], nn.lonLat[1]];
        const src = crs ?? Projections.get('EPSG:4326');
        if (!src || typeof src.toLonLat !== 'function')
            return null;
        const ll = src.toLonLat(nn.coord);
        if (!ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1]))
            return null;
        return [ll[0], ll[1]];
    }
    /** Пересобрать геометрию под текущую проекцию карты (требует корректных _teardown/_attach). */
    reproject() {
        const map = this._map;
        const layer = this._layer;
        if (!map || !layer)
            return;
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
