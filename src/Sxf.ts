// Sxf.ts — векторная подложка SXF (ГИС «Панорама») с классификатором RSC.
// Архитектура как у VectorTile: фоновый воркер (sxfWorker.ts) делает парсинг, перевод координат
// и триангуляцию; главный поток получает батчи и строит меши ПОРЦИЯМИ по кадрам, с общим кэшем
// материалов. Одна корневая THREE.Group в worldGroup, POI-подписи через textManager.

import { THREE, Line2, LineMaterial, LineSegmentsGeometry } from './js_TP/tpb.js';
import { parseSxf, type SxfDocument } from './sxf/sxfParser.js';
import { parseRsc, type RscClassifier } from './sxf/rscParser.js';
import { poiFor } from './sxf/sxfPoi.js';
import { rasterizePanoSymbol, rasterizeVectorSymbol, SYMBOL_PX_PER_MM } from './sxf/symbolRaster.js';

/**
 * Пикселей экрана на единицу Панорамы для DOM-значков: 1 ед. Панорамы = 1 px на экране (задано явно).
 */
const PANO_PX_PER_UNIT = 1;
import { hatchTile } from './sxf/hatchPattern.js';

/** Перевод размера из микронов в пиксели экрана (тот же коэффициент, что для знаков). */
function symbolStepPx(mkm: number): number {
    return Math.max(2, Math.round((mkm / 1000) * SYMBOL_PX_PER_MM));
}
import { SXF_THEME } from './styles/theme.sxf.js';
import type { SxfStyle, SxfTheme } from './styles/types.js';
import { Sprite } from './Sprite.js';
import { assetUrl } from './assets.js';
import { Projections } from './Projections.js';
import type { SxfBuildRequest, SxfBuildResult, SxfStyleMap, SxfTransform, FillBatch, LineBatch, PointItem, VectorItem, SecTemplate } from './sxf/sxfWorker.js';

export interface SxfOptions {
    /** URL файла листа .sxf (бинарный). Синоним: sxfUrl. */
    url?: string;
    /** Синоним url. */
    sxfUrl?: string;
    /** Готовый ArrayBuffer листа (альтернатива url). */
    data?: ArrayBuffer;
    /** URL классификатора .rsc. Синоним: rscUrl. */
    classifierUrl?: string;
    /** Синоним classifierUrl. */
    rscUrl?: string;
    /** Готовый ArrayBuffer классификатора (альтернатива classifierUrl). */
    classifierData?: ArrayBuffer;
    /** Тема: объект SxfTheme или имя зарегистрированной темы (например 'default'). */
    theme?: SxfTheme | string;
    /** Переопределения стилей по classCode поверх темы. */
    styles?: Record<number, SxfStyle>;
    /** CRS координат листа; по умолчанию — СК‑42 зона из паспорта. */
    crs?: any;
    /** Прозрачность заливок (0..1). */
    fillOpacity?: number;
    /** Множитель толщины линий. */
    lineWidthMultiplier?: number;
    /** Показывать POI (точечные объекты как иконки с подписью). */
    poi?: boolean;
    /** Показывать подписи у точечных знаков классификатора. По умолчанию выключено (только значки). */
    symbolLabels?: boolean;
    /** Минимальный и максимальный зум отображения слоя. */
    minZoom?: number;
    maxZoom?: number;
    visible?: boolean;
    attributionTitle?: string;
    attributionUrl?: string;
    /** Порядок отрисовки группы слоя. */
    renderOrder?: number;
    /** Сколько батчей/сегментов строить за один кадр (порционная постройка). */
    chunkSize?: number;
    /** Белый список слоёв классификатора: показывать только перечисленные (как visibleLayers у VectorTile). */
    includeLayers?: string[] | null;
    /** Чёрный список слоёв классификатора: скрыть перечисленные (как invisibleLayers у VectorTile). */
    excludeLayers?: string[] | null;
    /** Синонимы VectorTile: visibleLayers ≡ includeLayers, invisibleLayers ≡ excludeLayers. */
    visibleLayers?: string[] | null;
    invisibleLayers?: string[] | null;
    /** Фон темы (переопределяет theme.backgroundColor). */
    backgroundColor?: string;
    /** Стиль-переопределения по коду (синоним styles). */
    codeStyles?: Record<number, SxfStyle>;
}

const ZOOM_MAX = 24;


/** Сколько пунктов POI создаётся за кадр (при первичной постройке). */
const POI_CHUNK = 60;
/** Бюджет подписей, как у VectorTile: общий лимит и лимит на экранную ячейку. */
const POI_MAX_LABELS = 150;
const POI_GRID_CELL_PX = 128;
const POI_MAX_PER_CELL = 2;
/** Буфер за экраном (px), в котором POI ещё считаются кандидатами. */
const POI_CULL_MARGIN_PX = 250;
/** Минимальный интервал пересчёта бюджета (мс). */
const POI_SYNC_INTERVAL_MS = 150;

// ----------------------------------------------------------------------
// Реестр тем
// ----------------------------------------------------------------------

/** Во сколько раз делить толщину линий из классификатора (подбирается по глазу). */
const LINE_WIDTH_DIVISOR = 7;

/**
 * Стиль линии/площади из классификатора (PAR). Возвращает цвета в #rrggbb и толщину в мкм → px
 * не переводим здесь: единицы приводятся в рендере. Для точечных объектов стиль не нужен.
 */
function classifierStyleOf(style: { primitive: string | number; color?: { hex?: string }; fillColor?: { hex?: string }; width?: number; dash?: number; gap?: number } | null): {
    fill?: string; stroke?: string; line?: string; width?: number; dash?: number[];
} {
    if (!style) return {};
    const out: { fill?: string; stroke?: string; line?: string; width?: number; dash?: number[] } = {};
    if (style.fillColor?.hex) out.fill = style.fillColor.hex;
    if (style.color?.hex) {
        out.stroke = style.color.hex;
        out.line = style.color.hex;
    }
    // Толщина в PAR — микроны. 1 мм бумажной карты = SYMBOL_PX_PER_MM px (тот же коэффициент, что у знаков).
    // Линии в 7 раз тоньше, чем даёт перевод мм → px (по запросу: обводка была слишком толстой).
    if (style.width != null) out.width = Math.max(0.5, (style.width / 1000) * SYMBOL_PX_PER_MM / LINE_WIDTH_DIVISOR);
    if (style.dash != null && style.gap != null) out.dash = [style.dash, style.gap];
    return out;
}

/** Сравнение списков слоёв (порядок не важен). */
function sameList(a: string[] | null, b: string[] | null): boolean {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    const s = new Set(a);
    return b.every(x => s.has(x));
}

const SXF_THEMES: Record<string, SxfTheme> = { default: SXF_THEME };

/** Регистрация собственной темы под именем (доступна через theme: 'имя'). */
export function registerSxfTheme(name: string, theme: SxfTheme): void {
    SXF_THEMES[name] = theme;
}

function resolveSxfTheme(theme: SxfTheme | string | undefined): SxfTheme {
    if (theme == null) return SXF_THEME;
    if (typeof theme === 'string') {
        const t = SXF_THEMES[theme];
        if (!t) throw new Error(`Sxf: неизвестная тема '${theme}'. Доступны: ${Object.keys(SXF_THEMES).join(', ')}`);
        return t;
    }
    return theme;
}

/**
 * CRS листа по паспорту: для СК‑42 (coordSystem = 1, проекция Гаусса–Крюгера = 1)
 * номер зоны берётся из целой части Y (зона·1e6 + ложный восток 500000 + …).
 * Возвращает код EPSG (например 'EPSG:28407') либо null.
 */
export function sheetCrsFromPassport(doc: SxfDocument): string | null {
    const p = doc.passport;
    const y = p.cornersXY[0]?.y ?? 0;
    const zone = Math.floor(y / 1e6);
    if (zone < 4 || zone > 32) return null;
    // СК-42 (coordSystem = 1): стандартный код EPSG (эллипсоид Красовского).
    if (p.coordSystem === 1 && p.projection === 1) return `EPSG:284${String(zone).padStart(2, '0')}`;
    // ГСК-2011 (coordSystem = 10): Гаусса–Крюгера зоны 7 — EPSG:20907 (эллипсоид GSK2011).
    // Проверено по углам листа: совпадает с паспортом до 5 знаков.
    if (p.coordSystem === 10 && p.projection === 1 && zone === 7) return 'EPSG:20907';
    return null;
}

// ----------------------------------------------------------------------
// Класс
// ----------------------------------------------------------------------

export class Sxf {
    url: string | null;
    attributionTitle: string;
    attributionUrl: string;
    visible: boolean;
    minZoom: number;
    maxZoom: number;
    fillOpacity: number;
    lineWidthMultiplier: number;
    poiEnabled: boolean;
    /** Подписи у точечных знаков классификатора (опция symbolLabels). */
    private _symbolLabels: boolean;

    private _includeLayers: string[] | null = null;
    private _excludeLayers: string[] | null = null;
    private _backgroundOverride: string | null = null;

    // ------------------------------------------------------------------
    // Геттеры и сеттеры (по образцу VectorTile)
    // ------------------------------------------------------------------

    /** Белый список слоёв классификатора (visibleLayers у VectorTile). */
    get includeLayers(): string[] | null { return this._includeLayers; }
    set includeLayers(v: string[] | null) { this._setLayerFilter('include', v); }

    /** Чёрный список слоёв классификатора (invisibleLayers у VectorTile). */
    get excludeLayers(): string[] | null { return this._excludeLayers; }
    set excludeLayers(v: string[] | null) { this._setLayerFilter('exclude', v); }

    /** Синонимы VectorTile. */
    get visibleLayers(): string[] | null { return this._includeLayers; }
    set visibleLayers(v: string[] | null) { this._setLayerFilter('include', v); }
    get invisibleLayers(): string[] | null { return this._excludeLayers; }
    set invisibleLayers(v: string[] | null) { this._setLayerFilter('exclude', v); }

    /** Включение POI на лету. */
    get poi(): boolean { return this.poiEnabled; }
    set poi(v: boolean) { this.setPoi(v); }

    /** Фон: переопределение темы. */
    get backgroundColor(): string | null { return this._backgroundOverride ?? this._theme.backgroundColor ?? null; }
    set backgroundColor(v: string | null) { this._backgroundOverride = v; }

    /** Текущая тема (только чтение; смена — через setTheme). */
    get theme(): SxfTheme { return this._theme; }

    /** Смена темы под именем или объектом. Перестраивает слой. */
    setTheme(theme: SxfTheme | string): this {
        this._theme = resolveSxfTheme(theme);
        this._rebuild();
        return this;
    }

    /** Смена прозрачности заливок. */
    setFillOpacity(v: number): this {
        if (this.fillOpacity === v) return this;
        this.fillOpacity = v;
        this._rebuildMaterials();
        return this;
    }

    /** Смена множителя толщины линий. */
    setLineWidthMultiplier(v: number): this {
        if (this.lineWidthMultiplier === v) return this;
        this.lineWidthMultiplier = v;
        this._rebuildMaterials();
        return this;
    }

    /** Включить/выключить POI. */
    setPoi(v: boolean): this {
        if (this.poiEnabled === !!v) return this;
        this.poiEnabled = !!v;
        if (!this.poiEnabled) this._releaseAllPoi();
        else if (this._map) this._rebuild();
        return this;
    }

    /** Установка фильтра слоёв (белый/чёрный список). Перестраивает геометрию в воркере. */
    private _setLayerFilter(kind: 'include' | 'exclude', v: string[] | null): void {
        const next = v && v.length ? [...v] : null;
        if (kind === 'include') {
            if (sameList(this._includeLayers, next)) return;
            this._includeLayers = next;
        } else {
            if (sameList(this._excludeLayers, next)) return;
            this._excludeLayers = next;
        }
        if (this._map) this._rebuild();
    }

    /** Перестройка геометрии через воркер (без полной перезагрузки файлов). */
    private _rebuild(): void {
        if (!this._map || !this.document) return;
        const token = ++this._loadToken;
        this._cancelBuild();
        this._clearGroup();
        this._ready = this._buildAsync(token);
    }

    /** Смена материалов без пересборки геометрии. */
    private _rebuildMaterials(): void {
        for (const m of this._matCache.values()) m.dispose?.();
        this._matCache.clear();
        if (this._map && this._group) this._rebuild();
    }

    /** Распарсенный лист для главного потока (паспорт, CRS). Объекты не хранятся — их строит воркер. */
    document: SxfDocument | null = null;
    /** Классификатор (для имён и слоёв в главном потоке). */
    classifier: RscClassifier | null = null;

    private _opts: SxfOptions;
    private _theme: SxfTheme;
    private _map: any = null;
    private _rootGroup: THREE.Group;
    private _group: THREE.Group | null = null;
    private _ready: Promise<void> | null = null;
    private _sprite: Sprite | null = null;
    private _sheetCrs: any = null;
    private _sheetBuf: ArrayBuffer | null = null;
    private _clsBuf: ArrayBuffer | null = null;

    private _worker: Worker | null = null;
    private _workerUrl: string | null = null;
    private _requestId = 0;
    private _pending = new Map<number, { resolve: (r: SxfBuildResult) => void; reject: (e: Error) => void }>();

    private _loadToken = 0;
    private _buildQueue: Array<() => void> = [];
    private _buildTask: number | null = null;

    /** Кэш материалов: общий для всех объектов слоя (по цвету/толщине/пунктиру). */
    private _matCache = new Map<string, THREE.Material>();
    private _geometries: THREE.BufferGeometry[] = [];
    private _labelSources: any[] = [];
    /** Материалы штриховок (освобождаются вместе со слоем). */
    private _hatchMaterials: THREE.Material[] = [];
    /** Все POI листа. В textManager попадают только выбранные бюджетом. */
    private _points: PointItem[] = [];
    /** Векторные знаки (149): меши в сцене (плоскости с текстурой знака). */
    private _vectors: VectorItem[] = [];
    private _vectorMeshes: THREE.Mesh[] = [];
    /** Текстуры знаков по classCode (растр — один раз на класс). */
    private _symbolTex = new Map<number, THREE.Texture>();

    /**
     * Габарит знака (мкм) для векторного объекта по индексу. Берётся по фрагментам знака
     * (Таблица 34, примечание 6: наибольшее удаление точек от точки отсчёта), а не из поля
     * maxGabarit: в классификаторе оно для ряда знаков несопоставимо с фрагментами (например, 71211200).
     */
    private _vectorGabarit(i: number): number {
        const code = this._vectors[i]?.classCode;
        const sym = this.classifier?.vectorByCode.get(code)?.style?.symbol;
        if (!sym || sym.kind !== 'vector') return 1000;
        let m = 0;
        for (const f of sym.fragments) for (const [x, y] of f.points) m = Math.max(m, Math.abs(x), Math.abs(y));
        return m > 0 ? m : 1000;
    }
    /** Активные подписи: индекс POI → label. */
    private _activePoi = new Map<number, any>();
    /** Доля базы в последнем растре знака (для anchor иконки). */
    private _lastSymbolAnchor: [number, number] | null = null;
    private _lastSyncMs = 0;
    private _lastSyncCam = { x: NaN, z: NaN, wx: NaN, wz: NaN, zoom: NaN };

    constructor(options: SxfOptions = {}) {
        options = {
            ...options,
            url: options.url ?? options.sxfUrl,
            classifierUrl: options.classifierUrl ?? options.rscUrl,
        };
        // codeStyles — синоним styles (переопределения по classCode).
        if (options.codeStyles && !options.styles) options = { ...options, styles: options.codeStyles };
        this._opts = options;
        this.url = options.url ?? null;
        this.attributionTitle = options.attributionTitle ?? '';
        this.attributionUrl = options.attributionUrl ?? '';
        this.visible = options.visible ?? true;
        this.minZoom = options.minZoom ?? 0;
        this.maxZoom = options.maxZoom ?? ZOOM_MAX;
        this.fillOpacity = options.fillOpacity ?? 1;
        this.lineWidthMultiplier = options.lineWidthMultiplier ?? 1;
        this.poiEnabled = options.poi ?? true;
        this._symbolLabels = options.symbolLabels ?? false;
        this._includeLayers = (options.includeLayers ?? options.visibleLayers) ?? null;
        this._excludeLayers = (options.excludeLayers ?? options.invisibleLayers) ?? null;
        if (options.backgroundColor) this._backgroundOverride = options.backgroundColor;

        this._theme = resolveSxfTheme(options.theme);
        this._rootGroup = new THREE.Group();
        this._rootGroup.visible = this.visible;
        this._rootGroup.renderOrder = options.renderOrder ?? 1_000_000;
    }

    // ------------------------------------------------------------------
    // Жизненный цикл (как VectorTile.addTo / removeFromMap)
    // ------------------------------------------------------------------

    addTo(map: any): this {
        if (this._map) this.removeFromMap();
        this._map = map;

        map.worldGroup.add(this._rootGroup);
        const alreadyInLayers = Array.isArray(map.layers) && map.layers.includes(this);
        if (!alreadyInLayers && !map._dynamicLayers.includes(this)) map._dynamicLayers.push(this);

        this._ready = this._load();
        return this;
    }

    removeFromMap(): void {
        if (!this._map) return;
        this._loadToken++;
        this._cancelBuild();
        this._clearGroup();
        this._rootGroup.parent?.remove(this._rootGroup);

        if (Array.isArray(this._map.layers)) {
            const li = this._map.layers.indexOf(this);
            if (li > -1) this._map.layers.splice(li, 1);
        }
        const di = this._map._dynamicLayers.indexOf(this);
        if (di > -1) this._map._dynamicLayers.splice(di, 1);

        this._worker?.terminate();
        this._worker = null;
        for (const m of this._matCache.values()) m.dispose?.();
        this._matCache.clear();
        this._map = null;
    }

    setVisible(visible: boolean): void {
        this.visible = !!visible;
        this._rootGroup.visible = this.visible;
        if (!this.visible) this._removeLabels();
    }

    /** Перезагрузка (после смены url или theme). */
    reload(): void {
        if (!this._map) return;
        this._ready = this._load();
    }

    /** Ожидание окончания загрузки и первой порции построения. */
    ready(): Promise<void> {
        return this._ready ?? Promise.resolve();
    }

    // ------------------------------------------------------------------
    // Загрузка
    // ------------------------------------------------------------------

    private async _load(): Promise<void> {
        const token = ++this._loadToken;
        const o = this._opts;

        const sheetBuf = o.data ?? (o.url ? await fetchBuffer(o.url) : null);
        if (!sheetBuf) throw new Error('Sxf: нужен url или data');
        const clsBuf = o.classifierData ?? (o.classifierUrl ? await fetchBuffer(o.classifierUrl) : null);
        if (token !== this._loadToken) return;

        this._sheetBuf = sheetBuf;
        this._clsBuf = clsBuf;

        // Главный поток парсит только паспорт и классификатор (дёшево), объекты — в воркере.
        this.document = parseSxf(sheetBuf.slice(0));
        this.classifier = clsBuf ? parseRsc(clsBuf.slice(0)) : null;
        await this._resolveSheetCrs(this.document);
        if (token !== this._loadToken) return;

        if (this.poiEnabled && !this._sprite) await this._loadSprite();
        if (token !== this._loadToken) return;

        await this._buildAsync(token);
    }

    private async _loadSprite(): Promise<void> {
        try {
            const s = new Sprite(assetUrl('sprite/sprite.json'), assetUrl('sprite/sprite.png'));
            await s.load();
            this._sprite = s;
        } catch (err) {
            console.warn('Sxf: спрайт не загружен, POI без иконок', err);
        }
    }

    private async _resolveSheetCrs(doc: SxfDocument): Promise<void> {
        if (this._opts.crs) { this._sheetCrs = this._opts.crs; return; }
        const code = sheetCrsFromPassport(doc);
        if (!code) { this._sheetCrs = this._map.inputCRS; return; }
        try { await Projections.addCrs(code); } catch { /* уже зарегистрирована */ }
        this._sheetCrs = code;
    }

    // ------------------------------------------------------------------
    // Преобразование: аффин по углам листа (через map.project)
    // ------------------------------------------------------------------

    /**
     * Аффинное преобразование «точка листа → мир карты». В SXF X = север, Y = восток;
     * проекции принимают [восток, север]. Коэффициенты находим по трём углам листа
     * (SW, NW, SE), четвёртый угол (NE) служит проверкой.
     */
    private _sheetTransform(doc: SxfDocument): SxfTransform {
        const map = this._map;
        const crs = this._sheetCrs;
        const toMap = (xNorth: number, yEast: number): [number, number] => {
            // Точка с метрической СК листа → мир карты.
            const w = map.project([yEast, xNorth], crs);
            return [w[0], w[1]];
        };
        // Углы листа в паспорте уже в метрах СК‑42. Перевод дискрет (deviceToMetric) относится
        // только к объектам листа, поэтому к углам его НЕ применяем.
        const m: [number, number][] = doc.passport.cornersXY.map(p => [p.x, p.y]);
        const sw = m[0], nw = m[1], se = m[3];
        const sheetSW = toMap(sw[0], sw[1]);
        const sheetNW = toMap(nw[0], nw[1]);
        const sheetSE = toMap(se[0], se[1]);

        // Метрика: east = y, north = x. Решаем [wx, wz] = A·[east, north] + b
        // Базис: SW → (0,0); SE → +east; NW → +north.
        const eastE = sw[1], northN = sw[0];
        const dEast1 = se[1] - eastE, dNorth1 = se[0] - northN;   // SW→SE
        const dEast2 = nw[1] - eastE, dNorth2 = nw[0] - northN;   // SW→NW
        const det = dEast1 * dNorth2 - dNorth1 * dEast2;
        if (Math.abs(det) < 1e-9) throw new Error('Sxf: вырожденные углы листа');

        // Из мировых векторов SW→SE и SW→NW находим матрицу M (2x2) по обратной к базису.
        const vSE = [sheetSE[0] - sheetSW[0], sheetSE[1] - sheetSW[1]];
        const vNW = [sheetNW[0] - sheetSW[0], sheetNW[1] - sheetSW[1]];
        // M = [vSE vNW] · inv([dEast1 dEast2; dNorth1 dNorth2])
        const inv = [dNorth2 / det, -dEast2 / det, -dNorth1 / det, dEast1 / det];
        // Коэффициенты: wx = a*east + b*north + c ; wz = d*east + e*north + f
        const a = vSE[0] * inv[0] + vNW[0] * inv[2];
        const b = vSE[0] * inv[1] + vNW[0] * inv[3];
        const d = vSE[1] * inv[0] + vNW[1] * inv[2];
        const e = vSE[1] * inv[1] + vNW[1] * inv[3];
        const c = sheetSW[0] - a * eastE - b * northN;
        const f = sheetSW[1] - d * eastE - e * northN;
        return { a, b, c, d, e, f };
    }

    // ------------------------------------------------------------------
    // Воркер
    // ------------------------------------------------------------------

    private _ensureWorker(): Worker {
        if (this._worker) return this._worker;
        // Воркер собирается из модуля sxfWorker.js (ES-модуль в js/sxf/).
        const url = assetUrl('sxf/sxfWorker.js');
        const worker = new Worker(url, { type: 'module' });
        worker.onmessage = (e: MessageEvent) => {
            const data = e.data;
            const p = this._pending.get(data?.id);
            if (!p) return;
            this._pending.delete(data.id);
            if (data.type === 'error') p.reject(new Error(data.message));
            else p.resolve(data as SxfBuildResult);
        };
        worker.onerror = (err) => console.error('Sxf worker error:', err);
        this._worker = worker;
        this._workerUrl = url;
        return worker;
    }

    private _runWorker(req: SxfBuildRequest, transfer: ArrayBuffer[]): Promise<SxfBuildResult> {
        const worker = this._ensureWorker();
        return new Promise((resolve, reject) => {
            this._pending.set(req.id, { resolve, reject });
            worker.postMessage(req, transfer);
        });
    }

    /** Коды классов, у которых в классификаторе есть векторный знак (149). */
    private _symbolClasses(doc: SxfDocument): Record<number, true> {
        const out: Record<number, true> = {};
        if (!this.classifier) return out;
        for (const o of doc.objects) {
            // Векторный знак — из варианта кода с знаком 149 (у одного кода бывает несколько записей).
            if (this.classifier.vectorByCode.has(o.classCode)) out[o.classCode] = true;
        }
        return out;
    }

    /** Наборные линии (158) по classCode: секции, знак секции — из классификатора. */
    private _sectionClasses(doc: SxfDocument): Record<number, SecTemplate[]> {
        const out: Record<number, SecTemplate[]> = {};
        if (!this.classifier) return out;
        for (const o of doc.objects) {
            const style = this.classifier.objectByCode.get(o.classCode)?.style;
            const secs = style?.sections;
            if (!secs || secs.length === 0 || out[o.classCode]) continue;
            out[o.classCode] = secs.map(s => ({
                length: s.length,
                symbol: s.prim === 149 && !!s.symbol,
                symbolCode: o.classCode,
            }));
        }
        return out;
    }

    /** Стили по classCode: тема ← слой ← код ← пользовательские (сворачиваем на главном потоке). */
    private _styleMap(doc: SxfDocument): SxfStyleMap {
        const out: SxfStyleMap = {};
        const codes = new Set(doc.objects.map(o => o.classCode));
        for (const code of codes) {
            const entry = this.classifier?.objectByCode.get(code);
            const layerName = entry ? (this.classifier!.layers.find(l => l.number === entry.layer)?.name ?? null) : null;
            // Временно: тема отключена, стили только из классификатора (PAR).
            const cls = classifierStyleOf(entry?.style ?? null);
            const s: SxfStyle = {};
            const st = entry?.style;
            out[code] = {
                fill: cls.fill ?? s.fill,
                stroke: cls.stroke ?? s.stroke,
                line: cls.line ?? s.line,
                width: cls.width ?? s.width,
                dash: cls.dash ?? s.dash,
                // Штриховка (153): параметры из классификатора; шаг и толщина в мкм → переводятся в рендере.
                hatch: st && st.primitive === 'hatch' && st.step != null && st.angle != null && st.hatchColor?.hex
                    ? { angle: st.angle, stepMkm: st.step, color: st.hatchColor.hex, widthMkm: st.hatchWidth ?? 100 }
                    : undefined,
                // Площадь классификатора (147) — точечный объект рисуется заливкой, а не OSM-спрайтом.
                isArea: st?.primitive === 147,
            };
        }
        return out;
    }

    private _styleFor(classCode: number, layerName: string | null): SxfStyle {
        const t = this._theme;
        return {
            ...t.defaultStyle,
            ...(layerName ? t.layers[layerName] ?? {} : {}),
            ...(t.codes[classCode] ?? {}),
            ...(this._opts.styles?.[classCode] ?? {}),
        };
    }

    // ------------------------------------------------------------------
    // Асинхронная постройка
    // ------------------------------------------------------------------

    private async _buildAsync(token: number): Promise<void> {
        const doc = this.document;
        const map = this._map;
        if (!doc || !map || !this._sheetBuf) return;

        this._clearGroup();
        const transform = this._sheetTransform(doc);
        const id = ++this._requestId;
        const sheetCopy = this._sheetBuf.slice(0);
        const clsCopy = this._clsBuf ? this._clsBuf.slice(0) : undefined;
        const req: SxfBuildRequest = {
            type: 'build',
            id,
            sheet: sheetCopy,
            classifier: clsCopy,
            transform,
            styles: this._styleMap(doc),
            defaultStyle: { ...this._theme.defaultStyle },
            symbols: this._symbolClasses(doc),
            sections: this._sectionClasses(doc),
            poi: this.poiEnabled,
            includeLayers: this._includeLayers,
            excludeLayers: this._excludeLayers,
        };
        const transfer: ArrayBuffer[] = [sheetCopy];
        if (clsCopy) transfer.push(clsCopy);

        const result = await this._runWorker(req, transfer);
        if (token !== this._loadToken || !this._map) return;

        this._applyResult(result);
    }

    /** Порционная постройка: батчи и POI создаются частями по кадрам, без блокировки рендера. */
    private _applyResult(res: SxfBuildResult): void {
        const group = new THREE.Group();
        group.renderOrder = this._rootGroup.renderOrder;
        this._rootGroup.add(group);
        this._group = group;

        const chunk = this._opts.chunkSize ?? 8;
        const jobs: Array<() => void> = [];
        // Каждому батчу — свой renderOrder по его месту в отсортированном списке воркера
        // (слой, затем убывание площади). Одинаковый renderOrder у разных материалов даёт случайный порядок.
        res.fills.forEach((f, i) => jobs.push(() => this._addFillBatch(group, f, i)));
        res.lines.forEach((l, i) => jobs.push(() => this._addLineBatch(group, l, res.fills.length + i)));
        this._scheduleChunks(jobs, chunk, () => {
            this._addVectorSymbols(res.vectors, group);
            this._addPoiChunked(res.points);
        });
    }

    /**
     * Векторные знаки (149): внемасштабные, со своим направлением. Сохраняем весь список,
     * в textManager попадают выбранные бюджетом (как POI). Размер и направление — из классификатора.
     */
    /**
     * Векторные знаки — меши в сцене (группа слоя): плоскость с текстурой знака, без DOM.
     * Размер в мировых единицах — по масштабу листа (мкм бумаги × знаменатель), поэтому меняется
     * вместе с картой. Поворот — по направлению метрики в плоскости листа.
     */
    private _addVectorSymbols(items: VectorItem[], group: THREE.Group): void {
        this._releaseVectors();
        this._vectors = this.poiEnabled ? items : [];
        for (let i = 0; i < this._vectors.length; i++) {
            const v = this._vectors[i];
            const tex = this._symbolTexture(v.classCode);
            if (!tex) continue;
            const geom = new THREE.PlaneGeometry(1, 1);
            this._geometries.push(geom);
            const mat = new THREE.MeshBasicMaterial({
                map: tex, transparent: true, depthTest: false, depthWrite: false,
            });
            this._hatchMaterials.push(mat);
            const mesh = new THREE.Mesh(geom, mat);
            mesh.rotation.x = -Math.PI / 2;               // плоскость листа (XZ)
            mesh.rotation.z = -v.angle;                    // направление метрики
            mesh.position.set(v.x, 0, v.z);
            mesh.renderOrder = 1000 + i;
            group.add(mesh);
            this._vectorMeshes.push(mesh);
        }
        this._applyVectorScale();
    }

    /** Текстура знака из растра классификатора (кэш по классу). */
    private _symbolTexture(classCode: number): THREE.Texture | null {
        const cached = this._symbolTex.get(classCode);
        if (cached) return cached;
        const entry = this.classifier?.vectorByCode.get(classCode);
        const sym = entry?.style?.symbol;
        if (!sym || sym.kind !== 'vector' || sym.fragments.length === 0) return null;
        // Правило «Панорама» (проверено на 51410000, 51220000): растр в единицах 250 мкм, база — в центре.
        // Векторный меш в сцене: как прежде (не трогаем).
        const canvas = rasterizeVectorSymbol(String(classCode), sym, true);
        const tex = new THREE.CanvasTexture(canvas);
        tex.needsUpdate = true;
        this._symbolTex.set(classCode, tex);
        return tex;
    }

    /**
     * Масштаб мешей в единицах сцены. Абсолютный размер задан эталоном, подтверждённым визуально:
     * домик (габарит REF_GABARIT_MKM) при scale = VECTOR_REF_SCALE. Остальные знаки — той же
     * пропорцией по своему габариту из классификатора. Пересчёт не нужен: меши в сцене, зум
     * на размер не влияет.
     */
    private _applyVectorScale(): void {
        const denom = this.document?.passport.scaleDenominator || 25000;
        const unitsPerM = this._worldUnitsPerMeter();
        for (let i = 0; i < this._vectorMeshes.length; i++) {
            const m = this._vectorMeshes[i];
            const sizeM = (this._vectorGabarit(i) / 1e6) * denom;   // габарит на бумаге → м местности
            const s = sizeM * unitsPerM;                              // м местности → ед. сцены
            m.scale.set(s, s, 1);
        }
    }

    /**
     * Единиц сцены на метр местности: длина стороны листа в ед. сцены / длина в метрах по паспорту.
     * Подтверждено замером: 16570 ед. при 9278 м.
     */
    private _worldUnitsPerMeter(): number {
        const doc = this.document;
        const t = doc ? this._sheetTransform(doc) : null;
        if (!t || !doc) return 1;
        const c = doc.passport.cornersXY;
        const w = (xN: number, yE: number): [number, number] => [
            t.a * yE + t.b * xN + t.c,
            t.d * yE + t.e * xN + t.f,
        ];
        const sw = w(c[0].x, c[0].y), nw = w(c[1].x, c[1].y);
        const sceneNorth = Math.hypot(nw[0] - sw[0], nw[1] - sw[1]);
        const metersNorth = Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y);
        return metersNorth > 0 && sceneNorth > 0 ? sceneNorth / metersNorth : 1;
    }


    private _scheduleChunks(jobs: Array<() => void>, perFrame: number, done: () => void): void {
        this._cancelBuild();
        let i = 0;
        const step = () => {
            this._buildTask = null;
            for (let k = 0; k < perFrame && i < jobs.length; k++, i++) jobs[i]();
            if (i < jobs.length) this._buildTask = requestAnimationFrame(step) as unknown as number;
            else done();
        };
        if (jobs.length === 0) { done(); return; }
        this._buildTask = requestAnimationFrame(step) as unknown as number;
    }

    private _cancelBuild(): void {
        if (this._buildTask != null) { cancelAnimationFrame(this._buildTask as unknown as number); this._buildTask = null; }
    }

    // ------------------------------------------------------------------
    // Материалы (общий кэш) и меши
    // ------------------------------------------------------------------

    private _fillMaterial(color: string): THREE.Material {
        const key = `fill:${color}:${this.fillOpacity}`;
        let m = this._matCache.get(key);
        if (!m) {
            m = new THREE.MeshBasicMaterial({
                color: parseInt(color.replace('#', ''), 16),
                side: THREE.DoubleSide,
                transparent: this.fillOpacity < 1,
                opacity: this.fillOpacity,
                // 2D-подложка: порядок слоёв задаёт renderOrder, а не Z-буфер (все в одной плоскости).
                depthTest: false,
                depthWrite: false,
            });
            this._matCache.set(key, m);
        }
        return m;
    }

    private _lineMaterial(color: string, width: number, dash: number[] | null): LineMaterial {
        const key = `line:${color}:${width}:${dash ? dash.join(',') : ''}`;
        let m = this._matCache.get(key) as LineMaterial | undefined;
        if (!m) {
            const canvas = this._map.renderer.domElement;
            const opts: any = {
                color: parseInt(color.replace('#', ''), 16),
                linewidth: Math.max(0.5, width * this.lineWidthMultiplier),
                resolution: new THREE.Vector2(canvas.clientWidth, canvas.clientHeight),
                depthTest: false,
                transparent: false,
                depthWrite: false,
            };
            if (dash && dash.length >= 2) {
                opts.dashed = true;
                opts.dashSize = dash[0];
                opts.gapSize = dash[1];
                opts.dashScale = 1;
            }
            m = new LineMaterial(opts);
            this._matCache.set(key, m);
        }
        return m as LineMaterial;
    }

    private _addFillBatch(group: THREE.Group, f: FillBatch, rank: number): void {
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(f.positions, 3));
        geom.setIndex(new THREE.BufferAttribute(f.indices, 1));
        geom.computeBoundingSphere();
        this._geometries.push(geom);
        const mesh = new THREE.Mesh(geom, this._fillMaterial(f.color));
        // Уникальный renderOrder на батч: меньший rank — ниже (крупные кварталы раньше мелких зданий).
        mesh.renderOrder = 10 + rank;
        group.add(mesh);
        if (f.hatch) this._addHatchMesh(group, geom, f.hatch, 10 + rank + 0.5);
    }

    /**
     * Штриховка поверх заливки: та же геометрия, материал с текстурой-плиткой (canvas).
     * Плитка повторяется в экранных пикселях: при каждом кадре пересчитывается repeat от масштаба
     * камеры, поэтому шаг штриховки не растягивается при зуме (как внемасштабные знаки в ГИС «Панорама»).
     */
    private _addHatchMesh(group: THREE.Group, geom: THREE.BufferGeometry, h: NonNullable<FillBatch['hatch']>, renderOrder: number): void {
        const tile = hatchTile({ angle: h.angle, stepPx: symbolStepPx(h.stepMkm), color: h.color, widthPx: Math.max(1, symbolStepPx(h.widthMkm)) });
        const tex = new THREE.CanvasTexture(tile);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.needsUpdate = true;
        const mat = new THREE.MeshBasicMaterial({
            map: tex,
            transparent: true,
            depthTest: false,
            depthWrite: false,
        });
        this._hatchMaterials.push(mat);
        // UV один раз по мировым координатам (буфер не меняется на кадре — это важно для скорости).
        const pos = geom.attributes.position.array as Float32Array;
        const uv = new Float32Array((pos.length / 3) * 2);
        for (let i = 0, k = 0; i < pos.length; i += 3, k += 2) {
            uv[k] = pos[i];
            uv[k + 1] = pos[i + 2];
        }
        const hatchGeom = new THREE.BufferGeometry();
        hatchGeom.setAttribute('position', geom.attributes.position);
        hatchGeom.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
        if (geom.index) hatchGeom.setIndex(geom.index);
        hatchGeom.computeBoundingSphere();
        this._geometries.push(hatchGeom);

        const mesh = new THREE.Mesh(hatchGeom, mat);
        mesh.renderOrder = renderOrder;
        // Экранный шаг: repeat держит плитку в пикселях — пересчёт по масштабу карты на кадре.
        const tileWorldPx = tile.width;
        mesh.onBeforeRender = (renderer, _scene, camera) => {
            const h = (renderer.domElement.clientHeight || 1);
            const worldPerPx = (camera as any).isOrthographicCamera
                ? ((camera as any).top - (camera as any).bottom) / h
                : (2 * Math.tan(((camera as any).fov * Math.PI) / 360) * Math.abs((camera as any).position.y || 1)) / h;
            // Плитка tileWorldPx пикселей → в мировых единицах; repeat = 1 / (единиц на плитку).
            const repeat = 1 / (tileWorldPx * worldPerPx);
            tex.repeat.set(repeat, repeat);
        };
        group.add(mesh);
    }

    private _addLineBatch(group: THREE.Group, l: LineBatch, rank: number): void {
        if (l.segments.length < 6) return;
        const geom = new LineSegmentsGeometry();
        geom.setPositions(l.segments as unknown as number[]);
        this._geometries.push(geom as unknown as THREE.BufferGeometry);
        const mat = this._lineMaterial(l.color, l.width, l.dash);
        const line = new Line2(geom as any, mat);
        if (mat.dashed) (line as any).computeLineDistances?.();
        // Линии слоя — выше заливок того же слоя.
        // Линии — выше всех заливок (ранги заливок идут первыми), в порядке своего ранга.
        line.renderOrder = 10 + rank;
        group.add(line as unknown as THREE.Object3D);
    }

    /** Сохраняем все POI листа; в textManager попадают только выбранные бюджетом. */
    private _addPoiChunked(points: PointItem[]): void {
        this._points = this.poiEnabled ? points : [];
        this._lastSyncCam = { x: NaN, z: NaN, wx: NaN, wz: NaN, zoom: NaN };
        this._syncPoiBudget(true);
    }

    /**
     * Бюджет подписей по принципу VectorTile (без тайлов):
     *  1) кандидаты — POI в экране с буфером POI_CULL_MARGIN_PX;
     *  2) сортировка по расстоянию до центра экрана;
     *  3) не больше POI_MAX_PER_CELL в экранной ячейке и POI_MAX_LABELS всего;
     *  4) в textManager — только выбранные, остальные снимаются.
     */
    private _syncPoiBudget(force = false): void {
        const map = this._map;
        const tm = map?.textManager;
        if (!tm || !this.poiEnabled || this._points.length === 0) {
            this._releaseAllPoi();
            return;
        }

        const now = performance.now();
        const cam = map.camera;
        const zoom = map.currentDiscreteZoom ?? 0;
        const pos = cam.position;
        // Панорама двигает worldGroup, а не камеру — учитываем оба сдвига (как VectorTile).
        const wg = map.worldGroup.position;
        const moved = !Number.isFinite(this._lastSyncCam.x) ||
            Math.abs(pos.x - this._lastSyncCam.x) > 1 || Math.abs(pos.z - this._lastSyncCam.z) > 1 ||
            Math.abs(wg.x - this._lastSyncCam.wx) > 1 || Math.abs(wg.z - this._lastSyncCam.wz) > 1 ||
            zoom !== this._lastSyncCam.zoom;
        if (!force && (!moved || now - this._lastSyncMs < POI_SYNC_INTERVAL_MS)) return;
        this._lastSyncMs = now;
        this._lastSyncCam = { x: pos.x, z: pos.z, wx: wg.x, wz: wg.z, zoom };

        const rect = map.renderer.domElement.getBoundingClientRect();
        const W = rect.width, H = rect.height;
        const cx = W / 2, cy = H / 2;

        // 1) экранные координаты и кандидаты
        const cands: Array<{ i: number; sx: number; sy: number; d2: number }> = [];
        const v = map.getVec3();
        for (let i = 0; i < this._points.length; i++) {
            const p = this._points[i];
            v.set(p.x, 0, p.z).add(map.worldGroup.position);
            const vCam = map.getVec3().copy(v).applyMatrix4(cam.matrixWorldInverse);
            if (vCam.z >= -cam.near) continue;          // за камерой
            v.project(cam);
            const sx = (v.x * 0.5 + 0.5) * W;
            const sy = (-v.y * 0.5 + 0.5) * H;
            if (sx < -POI_CULL_MARGIN_PX || sx > W + POI_CULL_MARGIN_PX ||
                sy < -POI_CULL_MARGIN_PX || sy > H + POI_CULL_MARGIN_PX) continue;
            const d2 = (sx - cx) * (sx - cx) + (sy - cy) * (sy - cy);
            cands.push({ i, sx, sy, d2 });
        }

        // 2) ближе к центру экрана — приоритетнее
        cands.sort((a, b) => a.d2 - b.d2);

        // 3) бюджет: общий лимит и лимит на ячейку сетки
        const cellCounts = new Map<string, number>();
        const selected = new Set<number>();
        for (const c of cands) {
            if (selected.size >= POI_MAX_LABELS) break;
            const key = Math.floor(c.sx / POI_GRID_CELL_PX) + ',' + Math.floor(c.sy / POI_GRID_CELL_PX);
            const n = cellCounts.get(key) ?? 0;
            if (n >= POI_MAX_PER_CELL) continue;
            cellCounts.set(key, n + 1);
            selected.add(c.i);
        }

        // 4) снимаем невыбранные, добавляем новые выбранные
        for (const [i, label] of this._activePoi) {
            if (!selected.has(i)) {
                tm.removeLabel(label);
                this._activePoi.delete(i);
            }
        }
        for (const i of selected) {
            if (!this._activePoi.has(i)) this._activePoi.set(i, this._registerPoi(this._points[i], i));
        }
    }

    private _registerPoi(p: PointItem, idx: number): any {
        // Приоритет: векторный знак из классификатора (canvas) → иконка атласа → без иконки.
        this._lastSymbolAnchor = null;
        const symbolCanvas = this._symbolCanvas(p.classCode);
        // Подписи у знаков классификатора — только по опции symbolLabels (по умолчанию выкл.).
        // Текст убираем, иконка остаётся видимой.
        const labelText = symbolCanvas && !this._symbolLabels ? '' : p.label;
        const src = new SxfPoiLabelSource(this._map, p.x, p.z, labelText, {
            iconName: !symbolCanvas && this._sprite ? p.icon : null,
            sprite: this._sprite,
            iconColor: p.color,
            symbolCanvas,
            symbolAnchor: this._lastSymbolAnchor,
            // Видимость подписи (вместе с иконкой): как раньше — есть ли текст. Иконку знака не скрываем.
            visible: !!p.label,
        });
        const id = `sxf:${this._rootGroup.uuid}:${idx}`;
        return this._map.textManager.addLabel(src, id, this);
    }

    /** Векторный знак классификатора для classCode, растеризованный в canvas (или null). */
    private _symbolCanvas(classCode: number): HTMLCanvasElement | null {
        // Для векторного знака берём вариант с знаком 149; иначе — основную запись кода (точечные знаки).
        const entry = this.classifier?.vectorByCode.get(classCode) ?? this.classifier?.objectByCode.get(classCode);
        const sym = entry?.style?.symbol;
        if (!sym || sym.kind !== 'vector' || sym.fragments.length === 0) return null;
        // Растр — один раз на класс (кэш rasterizePanoSymbol), подписи получают его копию.
        // DOM-значок: 1 ед. Панорамы (250 мкм = 0.25 мм на листе) → PANO_PX_PER_UNIT px на экране.
        const res = rasterizePanoSymbol(String(classCode), sym, PANO_PX_PER_UNIT);
        const src = res.canvas;
        // Доля базы в канвасе: TextManager ставит эту точку в точку метрики (anchor иконки).
        this._lastSymbolAnchor = [res.baseX / src.width, res.baseY / src.height];
        const copy = document.createElement('canvas');
        copy.width = src.width;
        copy.height = src.height;
        copy.style.width = src.style.width;
        copy.style.height = src.style.height;
        copy.getContext('2d')?.drawImage(src, 0, 0);
        return copy;
    }

    private _releaseAllPoi(): void {
        const tm = this._map?.textManager;
        if (tm) for (const label of this._activePoi.values()) tm.removeLabel(label);
        this._activePoi.clear();
    }

    /** Снять меши векторных знаков (группа слоя очищается отдельно). */
    private _releaseVectors(): void {
        for (const m of this._vectorMeshes) m.removeFromParent();
        this._vectorMeshes = [];
    }

    // ------------------------------------------------------------------
    // Очистка
    // ------------------------------------------------------------------

    private _clearGroup(): void {
        this._cancelBuild();
        this._removeLabels();
        if (this._group) {
            this._rootGroup.remove(this._group);
            this._group = null;
        }
        for (const g of this._geometries) g.dispose?.();
        this._geometries = [];
    }

    private _removeLabels(): void {
        this._releaseAllPoi();
        this._releaseVectors();
        this._labelSources = [];
    }

    // ------------------------------------------------------------------
    // Обновление карты (вызывается из CoreLifecycle, как VectorTile._postUpdate)
    // ------------------------------------------------------------------

    _postUpdate(map: any): void {
        if (!this._map) return;
        const z = map.currentDiscreteZoom ?? 0;
        const inRange = z >= this.minZoom && z <= this.maxZoom;
        const show = this.visible && inRange;
        if (this._rootGroup.visible !== show) {
            this._rootGroup.visible = show;
            if (!show) this._removeLabels();
        }
        // Бюджет подписей: пересчёт при движении камеры (с троттлингом внутри).
        if (show) this._syncPoiBudget();
    }
}

// ----------------------------------------------------------------------
// Вспомогательное
// ----------------------------------------------------------------------

async function fetchBuffer(url: string): Promise<ArrayBuffer> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Sxf: не загрузилось ${url} (${res.status})`);
    return res.arrayBuffer();
}

/** Источник POI-подписи для textManager (повторяет VectorPointLabelSource из VectorTileLabels). */
class SxfPoiLabelSource {
    private map: any;
    private worldPos: THREE.Vector3;
    private text: string;
    private options: Record<string, any>;

    constructor(map: any, wx: number, wz: number, text: string, options: Record<string, any> = {}) {
        this.map = map;
        this.worldPos = new THREE.Vector3(wx, 0, wz);
        this.text = text;
        this.options = options;
    }
    getText() { return this.text; }
    getLabelType() { return 'point' as const; }
    getIcon() {
        // Векторный знак классификатора: готовый canvas отдаём как DOM-элемент (см. TextManager._setupIcon).
        const canvas = this.options.symbolCanvas as HTMLCanvasElement | null;
        if (canvas) {
            return {
                cssStyle: {
                    _element: canvas,
                    display: 'block',
                    width: canvas.style.width || `${canvas.width}px`,
                    height: canvas.style.height || `${canvas.height}px`,
                    pointerEvents: 'none',
                },
                offset: [0, 0],
                // База знака (правило «Панорама»): точка метрики совпадает с долей базы в канвасе.
                anchor: (this.options.symbolAnchor ?? [0.5, 0.5]) as [number, number],
            };
        }
        const name = this.options.iconName;
        if (!name) return null;
        return { name, scale: 1, offset: [0, 0], bgColor: this.options.iconColor || null, sprite: this.options.sprite };
    }
    getLabelPosition(): 'right' | 'left' | 'top' | 'bottom' { return 'right'; }
    getScreenPosition() {
        const map = this.map;
        const cam = map.camera;
        const v = map.getVec3().copy(this.worldPos).add(map.worldGroup.position);
        const vCam = map.getVec3().copy(v).applyMatrix4(cam.matrixWorldInverse);
        if (vCam.z >= -cam.near) return null;
        v.project(cam);
        const rect = map.renderer.domElement.getBoundingClientRect();
        return { x: (v.x * 0.5 + 0.5) * rect.width, y: (-v.y * 0.5 + 0.5) * rect.height };
    }
    getTextStyle() {
        return { color: '#333333', fontSize: '11px', fontFamily: 'sans-serif', fontWeight: 'normal' };
    }
    getPriority() { return 0; }
    /** Наложение разрешено: подпись не участвует в очереди и отсеве коллизий (векторные знаки). */
    getAllowOverlap() { return !!this.options.allowOverlap; }
    getTitleAlign() { return 'center'; }
    getTitleVerticalAlign() { return 'center'; }
    getTitleOffset() { return [0, 0] as [number, number]; }
    getTextZoomBounds() { return { min: 0, max: 24 }; }
    isVisible() { return this.options.visible !== false; }
}
