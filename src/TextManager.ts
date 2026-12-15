// TextManager.ts

import { THREE } from './js_TP/tpb.js';

// =====================================================================
// Публичные типы
// =====================================================================

export type LabelType = 'point' | 'line' | 'line-curved' | 'polygon' | 'polygon-curved' | 'image' | 'area3d';

/** Раскладка подписи полигона внутри него: буквы в экранных координатах, уже с углами. */
export interface PolygonCurvedLayout {
    /** Буквы по строкам; каждая строка — отдельный массив символов. */
    lines: CharLayout[][];
}
export type TitleAlignH = 'left' | 'center' | 'right';
export type TitleAlignV = 'top' | 'middle' | 'center' | 'bottom';
export type VariableAnchor =
    | 'center'
    | 'top' | 'bottom' | 'left' | 'right'
    | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type IconPosition = 'left' | 'right' | 'top' | 'bottom';
export type LinePlacement = 'along' | 'horizontal' | 'center';

export interface LabelScreenPoint {
    x: number;
    y: number;
}

export interface IconOptions {
    name: string;
    scale?: number;
    bgColor?: string;
    circleScale?: number;
    glyphRatio?: number;
    offset?: [number, number];
    cssStyle?: any;
    sprite?: any;
     anchor?: [number, number];
}

export interface LabelBBox {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    perChar?: LabelBBox[];
}

export interface LineCandidate {
    t: number;
    isFlipped: boolean;
    bbox: LabelBBox;
}

export interface CharLayout {
    char: string;
    x: number;
    y: number;
    w: number;
    angle: number;
}

/** Контракт источника подписи для TextManager; обязательны getText, getTextStyle, getTextZoomBounds, isVisible, getLabelType. */
export interface LabelSource {
    // ── обязательные ──
    getText(): string;
    getTextStyle(): Record<string, string | number>;
    getTextZoomBounds(): { min: number; max: number };
    isVisible(): boolean;
    getLabelType(): LabelType;

    // ── опциональные (point / line) ──
    getPriority?(): number;
    getAllowOverflow?(): boolean;
    /** Наложение разрешено: подпись вне очереди и отсева коллизий. */
    getAllowOverlap?(): boolean;
    getScreenPosition?(): LabelScreenPoint | null;
    getTitleOffset?(): [number, number] | null;
    getTitleAlign?(): TitleAlignH;
    /** Перенос точечной подписи по пробелам (по умолчанию true). */
    getTitleWrap?(): boolean;
    getTitleVerticalAlign?(): TitleAlignV;
    getTitleVariableAnchor?(): VariableAnchor[] | null;
    getLabelPosition?(): IconPosition;
    getIcon?(): IconOptions | null;
    getPlacement?(): LinePlacement;

    // ── только для линий ──
    getScreenPositionAt?(t: number): LabelScreenPoint | null;
    getScreenAngleAt?(t: number): number;
    getVisibleInterval?(): { min: number; max: number } | null;
    getLabelParameter?(): number;
    setLabelParameter?(t: number): void;
    getCandidates?(): LineCandidate[];
    getCandidateAtT?(t: number): LineCandidate | null;
    getCharLayoutAtT?(t: number, isFlipped: boolean): CharLayout[] | null;
    /**
     * Только для 'polygon-curved': раскладка букв внутри полигона. Вызывается
     * TextManager-ом только в «тихом» состоянии камеры (как у line-curved).
     * Возвращает null, если подпись не помещается внутрь (тогда — откат на точку).
     */
    getPolygonCharLayout?(): PolygonCurvedLayout | null;
    /** Для 'polygon-curved' при откате: экранная точка подписи (центроид), когда внутри не помещается. */
    getPolygonFallbackPosition?(): LabelScreenPoint | null;
    /** Внутренние методы LineLayer — оставляем `any`, чтобы не тянуть типы. */
    _getScreenData?(): any;
    _tToPx?(data: any, t: number): number;
    _samplePx?(data: any, px: number): LabelScreenPoint | null;
}

/** Подписи, раскладываемые по кривой (буквы отдельно): line-curved и polygon-curved. */
function isCurvedType(type: LabelType): boolean {
    return type === 'line-curved' || type === 'polygon-curved';
}

/** Подпись выводится целым текстом (не по буквам): точка и полигон в режиме point. */
function isPlainTitle(type: LabelType): boolean {
    return type === 'point' || type === 'polygon';
}

export interface Label {
    source: LabelSource;
    element: HTMLDivElement & { __lastTransform?: string };
    stableId: any | null;
    t: number;
    width: number;
    height: number;
    hiddenByPriority: boolean;
    priority: number;
    allowOverflow: boolean;
    _fontSize: number;
    _bbox: LabelBBox | null;
    _needsMeasure: boolean;
    _queuedForMeasure: boolean;
    /** Кэш текста на кадр: ключ сортировки внутри прохода раскладки (см. _updateVisibility). */
    _sortText?: string;
    /** Ключи отсева, вычисленные при сборке пула (см. _rebuildCullSet). */
    _cullPriority?: number;
    _cullKind?: number;
    /** Кэш позиции/угла линейной подписи в пределах одного прохода layout. */
    _lineCacheT?: number | null;
    _lineCachePass?: number;
    _lineCachePos?: { x: number; y: number } | null;
    _lineCacheAngle?: number | null;
    /** polygon-curved: последняя раскладка букв и точка отката. */
    _polyLayout?: PolygonCurvedLayout | null;
    _polyFallback?: LabelScreenPoint | null;
    _chosenT: number | null;
    _chosenIsFlipped: boolean;
    _pendingChosenT: number | null;
    _pendingChosenIsFlipped: boolean;
    _staleAt: number | null;
     _lastSourceVisible: boolean; 
    _lastAnchor: LabelScreenPoint | null;
    _display: string;
    _hasIcon: boolean;
    _icon: IconOptions | null;
_iconAnchorX: number | null;
_iconAnchorY: number | null;
    _vectorOwner: any;
    _hideTimeout: ReturnType<typeof setTimeout> | null;
    rect?: LabelScreenPoint[];
    _cachedText: string;
    _cachedStyle: Record<string, string | number>;
    _chosenAnchor: VariableAnchor | null;
    /** Кэш экранной позиции за кадр (заполняется в _updateVisibility). */
    screenPos?: LabelScreenPoint | null;
    /** Кэш грубого экранного контура полигона на время одного layout-прохода. */
    _fitRings?: LabelScreenPoint[][] | null;
    _fitRingsFrame?: number;
}

export interface PruneStaleOptions {
    fade?: boolean;
    graceMs?: number;
}

// =====================================================================
// Пространственный индекс
// =====================================================================

class _GridIndex<T> {
    cellSize: number;
    grid: Map<string, T[]>;

    constructor(cellSize = 128) {
        this.cellSize = cellSize;
        this.grid = new Map();
    }

    _key(col: number, row: number): string {
        return col + ',' + row;
    }

    clear(): void {
        this.grid.clear();
    }

    insert(bbox: LabelBBox, value: T): void {
        const cs = this.cellSize;
        const c0 = Math.floor(bbox.minX / cs);
        const c1 = Math.floor(bbox.maxX / cs);
        const r0 = Math.floor(bbox.minY / cs);
        const r1 = Math.floor(bbox.maxY / cs);
        for (let c = c0; c <= c1; c++) {
            for (let r = r0; r <= r1; r++) {
                const k = this._key(c, r);
                let cell = this.grid.get(k);
                if (!cell) { cell = []; this.grid.set(k, cell); }
                cell.push(value);
            }
        }
    }

    query(bbox: LabelBBox): T[] {
        const cs = this.cellSize;
        const c0 = Math.floor(bbox.minX / cs);
        const c1 = Math.floor(bbox.maxX / cs);
        const r0 = Math.floor(bbox.minY / cs);
        const r1 = Math.floor(bbox.maxY / cs);
        const result: T[] = [];
        const seen = new Set<T>();
        for (let c = c0; c <= c1; c++) {
            for (let r = r0; r <= r1; r++) {
                const cell = this.grid.get(this._key(c, r));
                if (!cell) continue;
                for (let i = 0; i < cell.length; i++) {
                    const v = cell[i];
                    if (seen.has(v)) continue;
                    seen.add(v);
                    result.push(v);
                }
            }
        }
        return result;
    }
}

const STABLE_FRAMES = 5;
const OPACITY_MS = 80;
const OPACITY_CSS = `${OPACITY_MS}ms`;
/** Компаратор без создания нового экземпляра на каждое сравнение. */
const collator = new Intl.Collator();

// =====================================================================
// TextManager
// =====================================================================

export class TextManager {
    map: any;
    labels: Label[] = [];
    _labelsById: Map<any, Label> = new Map();
    pane: HTMLElement | null = null;
    maxLabels = 500;

    _gridIndex: _GridIndex<Label>;
    /** Подписи с наложением (getAllowOverlap): не проверяются на коллизии и не участвуют в очереди. */
    _overlapFree = new Set<Label>();
    /** Удаляем подпись из набора без наложения при снятии (вызывается из removeLabel). */
    _forgetOverlapFree(label: Label): void { this._overlapFree.delete(label); }
    _measureQueue: Label[] = [];
    _measureScheduled = false;
    _dirty = true;
    /** Уникальный id прохода размещения подписей. */
    _layoutPassId = 0;

    _stableFrameCount = 0;
    _wasStable = false;
    _prevStable = false;
    _stableEpoch = 0;

    _stableRefPos: any = null;
    _stableRefQ: any = null;
    _stableRefWp: any = null;
    _stableRefZoom: number | null = null;

    _lastMoved: boolean | null = null;

    // ── Отсев по количеству (cull) ────────────────────────────────────
    /**
     * Режим отсева. Выключен по умолчанию — поведение прежнее.
     * При включении на каждом дискретном зуме выбирается пул из top-K подписей
     * по приоритету; подписи вне пула не участвуют в раскладке, не получают
     * трансформы и не пересчитывают свою экранную позицию в Marker._update.
     */
    cullEnabled = true;
    /** Лимит подписей на дискретный зум: зум -> сколько участвует в раскладке. */
    cullMax = 200;
    /** Лимит вне таблицы (зумы мельче 4 и крупнее 10). */
    
    /** Ключ состояния, для которого последний раз пересобирался пул (зум + вид камеры). */
    _cullZoom: number | null = null;
    _cullKey: string | null = null;
    /** Пул допущенных подписей; null — пул не задан, участвуют все. */
    _cullSet: Set<Label> | null = null;
    /** Пул как массив в порядке top-K (порядок раскладки = порядок пула). */
    _cullActive: Label[] = [];
    /** Подписи, выпавшие из пула, но ещё доигрывающие fade-out. */
    _cullFading: Label[] = [];
    /** Кривые подписи: отдельный список, чтобы не сканировать все подписи. */
    _curvedLabels: Label[] = [];

    /**
     * Диагностика «почему на экране нет ни одной точечной подписи».
     * Вызывается по Shift+Y (см. _initDiagnostics) и вручную из консоли:
     *   map.textManager.diagnosePointLabels()
     * Возвращает отчёт и печатает его в консоль таблицами.
     *
     * Каждая подпись проходит цепочку и относится к ПЕРВОЙ ступени, на которой
     * она отваливается, — так сразу видно узкое место.
     */
    diagnosePointLabels(): any {
        const map = this.map;
        const zoom = map?.continuousZoom ?? 0;
        const cz = this.cullEnabled && this._cullSet !== null;
        const pool = this._cullSet;
        const t0 = performance.now();

        // Счётчики ступеней отбраковки точек.
        const stage: Record<string, number> = {
            'всего': 0,
            'не точка (line/polygon/image)': 0,
            'нет в _labels (удалена)': 0,
            'вне пула отсева (cullMax)': 0,
            'зумовый диапазон': 0,
            'источник isVisible()=false': 0,
            'отсеян (_tmSkipped)': 0,
            'вне NDC кадра': 0,
            'нет экранной позиции': 0,
            'перекрыта (коллизия)': 0,
            'перекрыта другой точкой': 0,
            'не помещается в полигон': 0,
            'видна скрытым флагом': 0,
            'ОТРИСОВАНА': 0,
        };
        const examples: Record<string, string[]> = {};
        const note = (k: string, text: string) => {
            stage[k] = (stage[k] ?? 0) + 1;
            const arr = examples[k] ?? (examples[k] = []);
            if (arr.length < 5) arr.push(text);
        };
        const name = (l: Label) => {
            const t = l.source?.getText?.() ?? '';
            return `"${t}" id=${String(l.stableId)}`;
        };

        let points = 0;
        for (let i = 0; i < this.labels.length; i++) {
            const lbl = this.labels[i];
            const src: any = lbl.source;
            stage['всего']++;
            if (!src || src.getLabelType() !== 'point') { note('не точка (line/polygon/image)', name(lbl)); continue; }
            points++;

            if (cz && !pool!.has(lbl)) { note('вне пула отсева (cullMax)', name(lbl)); continue; }
            const zb = src.getTextZoomBounds ? src.getTextZoomBounds() : { min: -Infinity, max: Infinity };
            if (zoom < zb.min || zoom > zb.max) { note('зумовый диапазон', `${name(lbl)} z=${zoom.toFixed(2)} в [${zb.min},${zb.max}]`); continue; }
            if (src._tmSkipped === true) { note('отсеян (_tmSkipped)', name(lbl)); continue; }
            if (!src.isVisible()) { note('источник isVisible()=false', name(lbl)); continue; }
            if (!this._inView(src)) { note('вне NDC кадра', name(lbl)); continue; }
            const pos = src.getScreenPosition ? src.getScreenPosition() : null;
            if (!pos) { note('нет экранной позиции', name(lbl)); continue; }

            const el = lbl.element;
            const displayHidden = !el || el.style.display === 'none';
            const opacityZero = el && parseFloat(el.style.opacity || '1') === 0;

            if (lbl.hiddenByPriority) {
                const why = lbl._bbox == null ? 'перекрыта (коллизия)' : 'перекрыта другой точкой';
                note(why, `${name(lbl)} в (${Math.round(pos.x)},${Math.round(pos.y)})`);
                continue;
            }
            if (displayHidden || opacityZero) {
                note('видна скрытым флагом', `${name(lbl)} display=${el?.style.display} opacity=${el?.style.opacity}`);
                continue;
            }
            note('ОТРИСОВАНА', name(lbl));
        }

        // grid/overlap-информация
        const gridCells = (this._gridIndex as any)?.grid?.size ?? 0;
        const report = {
            время: new Date().toISOString(),
            zoom: { continuous: zoom, discrete: map?.currentDiscreteZoom },
            камера: map?.camera ? {
                position: map.camera.position.toArray().map((v: number) => Math.round(v * 100) / 100),
            } : null,
            режим: { cullEnabled: this.cullEnabled, пул: cz ? pool!.size : null, cullMax: this.cullMax },
            итоги: {
                'всего подписей': this.labels.length,
                'точек': points,
                'на экране': stage['ОТРИСОВАНА'],
                'в пуле отсева': this._cullActive.length,
                'в хвосте fade': this._cullFading.length,
                'ячеек сетки коллизий': gridCells,
                'dirty': this._dirty,
                'stableFrames': this._stableFrameCount,
                'canvas': [this._canvasW, this._canvasH],
            },
            отбраковка: stage,
            примеры: examples,
            мс: Math.round((performance.now() - t0) * 100) / 100,
        };

        const log = (console as any);
        log.group?.('%c[TM] Shift+Y: почему нет POI', 'color:#0a7;font-weight:bold');
        log.table?.(stage);
        console.table ? log.table(report['итоги']) : null;
        console.log(report);
        if (stage['ОТРИСОВАНА'] === 0) {
            // Берём ту ступень, где отвалилось больше всего точек, — вероятная причина.
            let worst = '';
            let worstN = -1;
            for (const k of Object.keys(stage)) {
                if (k === 'всего' || k === 'ОТРИСОВАНА') continue;
                if (stage[k] > worstN) { worstN = stage[k]; worst = k; }
            }
            console.warn('[TM] На экране 0 POI. Вероятная причина:', worst, '->', worstN,
                'из', points, 'точек. Примеры:', examples[worst] ?? []);
        }
        log.groupEnd?.();
        return report;
    }

    _initDiagnostics(): void {
        if (typeof window === 'undefined' || this._diagKeyHandler) return;
        const onKey = (e: KeyboardEvent) => {
            if (!(e.shiftKey && e.code === 'KeyY')) return;
            e.preventDefault();
            this.diagnosePointLabels();
        };
        window.addEventListener('keydown', onKey);
        this._diagKeyHandler = onKey;
    }

    _diagKeyHandler: ((e: KeyboardEvent) => void) | null = null;

    constructor(map: any) {
        this.map = map;
        this._gridIndex = new _GridIndex<Label>(128);

        this._initPane();
        this._initDiagnostics();
    }

    setMaxLabels(max: number): void {
        if (typeof max === 'number' && max > 0) this.maxLabels = max;
    }

    /** Включает/выключает отсев по количеству. При смене режима пул пересобирается. */
    setCullEnabled(on: boolean): void {
        if (this.cullEnabled === !!on) return;
        this.cullEnabled = !!on;
        if (!this.cullEnabled) this._resetCull();
        this._dirty = true;
    }

    /** Сбрасывает пул и снимает пометки отсева со всех источников. */
    _resetCull(): void {
        for (const lbl of this._cullActive) this._markSkipped(lbl, false);
        for (const lbl of this._cullFading) this._markSkipped(lbl, false);
        this._cullSet = null;
        this._cullActive = [];
        this._cullFading = [];
        this._cullZoom = null;
        this._cullKey = null;
    }

    /**
     * Управляется ли подпись пулом отсева. Пул — фича про количество подписей,
     * и работает она только с точечными источниками (Marker и подобные): у них
     * экранная позиция пересчитывается раз за кадр в Marker._update, и её можно
     * даром «заморозить» через _tmSkipped.
     *
     * Линейные подписи ('line' — изолинии и т.п.) и кривые раскладки (line-curved,
     * polygon-curved — улицы, реки) пулом не трогаются: у них своя раскладка по
     * геометрии линии, а за кадром подпись и так гасится сама (getVisibleInterval /
     * visibleIntervalPx).
     */
    _cullable(label: Label): boolean {
        const src: any = label.source;
        // Тип читаем из актуального getLabelType: объект может переключать подпись
        // между точечным и линейным видом, и тогда пул пересобирается.
        if (src.getLabelType() !== 'point') return false;
        // Отсев понимает только источники, умеющие пропускать пересчёт позиции на кадре
        // (Marker._tmSkipped): без этого отсеянная подпись застыла бы в устаревшей точке.
        return '_tmSkipped' in src;
    }

    /**
     * Пересобирает пул ПРИ КАЖДОМ ДВИЖЕНИИ камеры (а не только при смене зума):
     * пул — это «top-K внутри кадра», и после панорамирования/поворота внутри кадра
     * оказываются другие маркеры. Если этого не делать, подпись, которая была вне кадра
     * на момент сборки пула, остаётся помеченной отсеянной (_tmSkipped) на всё время
     * движения камеры: её позиция не пересчитывается в Marker._update, и она пропадает
     * при панорамировании/повороте/смене зума — хотя должно пропадать только
     * «сверхлимитное», а не всё, что было за краем.
     */
    _cullRevisionKey(): string {
        // Ключ пула: дискретный зум + вид камеры + положение мира. Мир входит в ключ,
        // потому что загрузка тайлов сдвигает worldGroup: подписи, отобранные «в кадре»
        // до сдвига, после него оказываются в другой точке экрана.
        const cam = this.map.camera.position;
        const q = this.map.camera.quaternion;
        const wp = this.map.worldGroup ? this.map.worldGroup.position : { x: 0, y: 0, z: 0 };
        return (this.map.currentDiscreteZoom ?? Math.round(this.map.continuousZoom)) + '|'
            + cam.x.toFixed(2) + ',' + cam.y.toFixed(2) + ',' + cam.z.toFixed(2) + '|'
            + q.x.toFixed(3) + ',' + q.y.toFixed(3) + ',' + q.z.toFixed(3) + ',' + q.w.toFixed(3) + '|'
            + wp.x.toFixed(2) + ',' + wp.y.toFixed(2) + ',' + wp.z.toFixed(2);
    }

    /**
     * Помечает источник отсеянным (или наоборот). Сейчас понимается только
     * объектами, которые умеют пропускать пересчёт позиции на кадре (Marker._tmSkipped).
     */
    _markSkipped(label: Label, skipped: boolean): void {
        const src: any = label?.source;
        if (!src) return;
        if ('_tmSkipped' in src) src._tmSkipped = skipped;
    }

    /**
     * Пересобирает пул подписей для дискретного зума: top-K по приоритету.
     * Вызывается только при смене зума. Подписи вне пула сразу помечаются
     * отсеянными, чтобы их источники пропускали пересчёт на кадре.
     * Пул собирается ТОЛЬКО из отсекаемых подписей (см. _cullable); остальные
     * (маркеры вне кадра, а также все линейные) в пул не входят и пулом не гасятся
     * — они живут в общем списке и раскладываются как обычно.
     */
    _rebuildCullSet(zoom: number): void {
        const limit = this.cullMax;

        // Кандидаты: все подписи, применимые к этому зуму. Фильтр по isVisible() здесь
        // не используется: видимость на экране — забота самого пула, а не отбора.
        // Кандидаты — только то, что реально в кадре на текущем виде: отбор по приоритету
        // среди невидимых маркеров давал пул, в котором почти ничего не видно.
        // ВАЖНО: отсеянные источники (уже _tmSkipped) в отборе участвуют, даже если их
        // _isVisible == false. Их _update пропускается (Layers._postUpdate и
        // Marker._update выходят по _tmSkipped), поэтому _isVisible/_lastScreenPos
        // застыли с момента отсева; если верить им, отсеянная подпись никогда не
        // вернётся в пул. Кадр считаем по геометрии, как у обычных кандидатов.
        const live = new Set<Label>(this.labels);
        const candidates: Label[] = [];
        for (let i = 0; i < this.labels.length; i++) {
            const lbl = this.labels[i];
            const src: any = lbl.source;
            if (!this._cullable(lbl)) continue;
            const zb = src.getTextZoomBounds();
            if (zoom < zb.min || zoom > zb.max) continue;
            if (!src.isVisible() && src._tmSkipped !== true) continue;
            if (!this._inView(src)) continue;
            lbl._cullPriority = src.getPriority ? src.getPriority() : 0;
            lbl._cullKind = src.getLabelType() === 'point' ? 0 : 1;
            lbl._sortText = src.getText ? src.getText() : '';
            candidates.push(lbl);
        }

        candidates.sort((a, b) => {
            if (a._cullPriority !== b._cullPriority) return b._cullPriority! - a._cullPriority!;
            if (a._cullKind !== b._cullKind) return a._cullKind! - b._cullKind!;
            return collator.compare(a._sortText ?? '', b._sortText ?? '');
        });
        const kept = candidates.slice(0, limit);
        const keptSet = new Set<Label>(kept);
        const prevSet = this._cullSet;

        // Всё вне пула — выключено и помечено. Гасим один раз при смене зума.
        for (let i = 0; i < candidates.length; i++) {
            const l = candidates[i];
            if (keptSet.has(l)) continue;
            this._deactivate(l);
        }
        // Кандидаты прошлого пула, которые теперь вообще не кандидаты (вышли из кадра,
        // из зумового диапазона или перестали быть отсекаемыми), тоже гасятся: иначе они
        // остаются на экране с устаревшей позицией. Всё прочее (линейные, источники без
        // _tmSkipped) не трогаем — их ведёт обычная раскладка.
        // Подписи, которых уже нет в this.labels (удалены removeLabel/prune), пропускаем:
        // их объекты мертвы, а _markSkipped им уже не нужен. Без этой проверки мёртвые
        // ссылки оставались в пуле и занимали лимит у живых подписей.
        if (prevSet) {
            for (const l of prevSet) {
                if (keptSet.has(l) || !live.has(l)) continue;
                this._deactivate(l);
            }
        }
        // Пул — то, что участвует в раскладке на этом зуме. Для вернувшихся в пул
        // снимаем пометку отсева и ПЕРЕСЧИТЫВАЕМ источник сразу: пока он был отсеян,
        // Layers._postUpdate его пропускал, и _isVisible/_lastScreenPos застыли на
        // моменте отсева — без пересчёта подпись вернётся на экран из устаревшей точки
        // (а при _isVisible == false вообще не получит позиции).
        for (const l of kept) {
            const src: any = l.source;
            const wasSkipped = src._tmSkipped === true;
            this._markSkipped(l, false);
            if (wasSkipped && typeof src._update === 'function') {
                try { src._update(this.map); } catch { /* источник решает сам */ }
                if (typeof src.isVisible === 'function') l._lastSourceVisible = src.isVisible();
            }
        }

        this._cullSet = keptSet;
        this._cullActive = kept;
        // Хвост сохраняем: _deactivate дописал в него подписи, которые ещё доигрывают.
        this._cullFading = this._cullFading.filter((l) => !keptSet.has(l));
    }

    /**
     * Попадает ли источник в кадр на текущем виде. Проекция выполняется здесь и не
     * требует полного Marker._update. Для источников без координат (не маркер) считаем,
     * что в кадре, — отбор по ним остаётся по приоритету.
     *
     * ВАЖНО: проекция идёт в СОБСТВЕННЫЙ буфер. src._worldPos — рабочий буфер самого
     * Marker._update: он заполняется без подъёма над поверхностью (высота, рельеф,
     * clampToGround) и переиспользуется дальше для экранной позиции, проверки дистанции
     * и горизонта. Перезапись его из отсева ставила маркер на «сырую» поверхность и
     * ломала поворот/наклон камеры: подписи, отобранные перед пересборкой пула, получали
     * это положение и пропадали в конце жеста.
     */
    _inView(src: any): boolean {
        const map = this.map;
        if (!map || typeof map.projectSurfacePoint !== 'function' || !src._coord) return true;
        const wp = this._tmpInViewWorld;
        const sp = map.projectSurfacePoint(src._coord, src._crs, 0, wp);
        if (!sp) return false;
        const p = this._tmpInViewNdc.copy(wp).project(map.camera);
        return p.z <= 1 && Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1;
    }

    /** Буферы _inView: не делятся с _worldPos маркера и не создают мусор на кадр. */
    _tmpInViewWorld = new THREE.Vector3();
    _tmpInViewNdc = new THREE.Vector3();

    /** Экранная точка внутри холста карты (с небольшим запасом на сам текст). */
    _inCanvas(pos: { x: number; y: number }): boolean {
        // Размер холста читаем один раз на кадр: clientWidth/clientHeight — принудительный
        // reflow браузера, и при чтении на каждую подпись (5000 штук) он съедал FPS.
        const w = this._canvasW, h = this._canvasH;
        if (!(w > 0 && h > 0)) return true; // размер неизвестен — не режем
        const m = 16; // запас: подпись может начинаться чуть за точкой привязки
        return pos.x >= -m && pos.y >= -m && pos.x <= w + m && pos.y <= h + m;
    }

    /** Размер холста на кадр (читается в update(), см. _inCanvas). */
    _canvasW = 0;
    _canvasH = 0;

    /** Выключает подпись вне пула: скрыть, пометить источник, не трогать позже. */
    _deactivate(l: Label): void {
        // Повторная деактивация не должна ничего делать: при движении камеры пул
        // пересобирается каждый кадр, и подпись, уже отсеянная, была бы погашена снова —
        // это сбрасывало бы её позицию и давало мигание вместо плавного скрытия.
        if ((l.source as any)._tmSkipped === true && l.hiddenByPriority) return;
        l.hiddenByPriority = true;
        l._lastSourceVisible = false;
        l._chosenAnchor = null;
        // Гасим элемент сразу (fade-out), иначе он останется на экране на последней позиции:
        // отсеянные не обходятся _applyTransforms и не получают новый transform.
        // Позиция отсеянного источника устарела (его _update не выполняется), поэтому
        // fade-out с последним transform не годится — гасим мгновенно.
        if (l.element && l.element.style.display !== 'none') {
            this._forceHide(l);
        }
        this._markSkipped(l, true);
        // Держим в хвосте, пока fade-out не завершён (display станет 'none').
        if (l._hideTimeout != null || (l.element && l.element.style.display !== 'none')) {
            this._cullFading.push(l);
        }
    }

    /**
     * Капители: все подписи выводятся заглавными буквами. Глобальная настройка;
     * источник может переопределить её своим getTitleCaps() (true/false).
     */
    titleCaps = false;

    setTitleCaps(on: boolean): void {
        if (this.titleCaps === !!on) return;
        this.titleCaps = !!on;
        // Текст уже созданных подписей пересчитываем при следующем проходе.
        for (const lbl of this.labels) {
            if (lbl.source) this._updateLabelSource(lbl, lbl.source, false);
        }
        this._dirty = true;
    }

    /** Включены ли капители для источника: override объекта, иначе глобальная настройка. */
    _capsOn(source: any): boolean {
        const caps = source.getTitleCaps ? source.getTitleCaps() : null;
        return caps == null ? this.titleCaps : !!caps;
    }

    /** Текст подписи для вывода: с учётом капителей. Раскладка (inside) меряет этот же текст. */
    _displayText(source: any): string {
        const raw: string = source.getText ? source.getText() : '';
        return this._capsOn(source) ? raw.toLocaleUpperCase('ru') : raw;
    }

    /**
     * Стиль подписи для DOM: источниковый getTextStyle() плюс textTransform при капителях.
     * Текст уже заглавный (_displayText), поэтому CSS-преобразование дублирует его, а не меняет.
     */
    _displayStyle(source: any): Record<string, any> {
        const style = source.getTextStyle ? source.getTextStyle() : {};
        if (this._capsOn(source)) return { ...style, textTransform: 'uppercase' };
        return style;
    }

    getDebugStats(): {
        total: number;
        visible: number;
        hiddenByPriority: number;
        withIcon: number;
        maxLabels: number;
        stableIds: number;
        stableFrames: number;
        isStable: boolean;
    } {
        let visible = 0, hidden = 0, icons = 0;
        for (const l of this.labels) {
            if (l.hiddenByPriority) hidden++;
            else if (l.element && l.element.style.display !== 'none') visible++;
            if (l._hasIcon) icons++;
        }
        return {
            total: this.labels.length,
            visible,
            hiddenByPriority: hidden,
            withIcon: icons,
            maxLabels: this.maxLabels,
            stableIds: this._labelsById.size,
            stableFrames: this._stableFrameCount,
            isStable: this._stableFrameCount >= STABLE_FRAMES,
        };
    }

    _initPane(): void {
        const target: HTMLElement = this.map.targetElement;
        let pane = target.querySelector('#krb-label-pane') as HTMLElement | null;
        if (!pane) {
            pane = document.createElement('div');
            pane.id = 'krb-label-pane';
            Object.assign(pane.style, {
                position: 'absolute',
                top: '0', left: '0',
                width: '100%', height: '100%',
                pointerEvents: 'none',
                zIndex: '625',

                userSelect: 'none',
            webkitUserSelect: 'none',
            mozUserSelect: 'none',
            msUserSelect: 'none',
            webkitTouchCallout: 'none',
            webkitUserDrag: 'none',
            });
            target.appendChild(pane);
        }
        this.pane = pane;
    }

    dispose(): void {
        for (const label of this.labels) {
            if (label._hideTimeout) { clearTimeout(label._hideTimeout); label._hideTimeout = null; }
            if (label.element && label.element.parentNode) {
                label.element.parentNode.removeChild(label.element);
            }
        }
        this.labels.length = 0;
        this._curvedLabels.length = 0;
        this._cullSet = null;
        this._cullActive = [];
        this._cullFading = [];
        this._cullZoom = null;
        this._cullKey = null;
        this._labelsById.clear();
        this._measureQueue.length = 0;
        this._measureScheduled = false;
        if (this.pane && this.pane.parentNode) this.pane.parentNode.removeChild(this.pane);
        this.pane = null;
        this._dirty = true;
        this._gridIndex.clear();
        this._stableFrameCount = 0;
        this._wasStable = false;
        this._stableRefPos = null;
        this._stableRefQ = null;
        this._stableRefWp = null;
        this._stableRefZoom = null;
    }

    _resolveIconStyle(icon: IconOptions | null): any | null {
        if (!icon) return null;
        if (icon.cssStyle) return icon.cssStyle;

        const sprite = icon.sprite || (this.map && this.map.sprite);
        if (sprite && typeof sprite.cssStyle === 'function') {
            return sprite.cssStyle(
                icon.name,
                icon.scale || 1,
                icon.bgColor,
                icon.circleScale,
                icon.glyphRatio
            );
        }
        return null;
    }

    /** Преобразует haloColor/haloWidth/haloBlur в CSS text-shadow; явный textShadow приоритетнее. */
    _applyHalo(style: Record<string, string | number>, el: HTMLElement): void {
        if (style.textShadow !== undefined) return;

        const color = style.haloColor ?? style.textHaloColor;
        const widthRaw = style.haloWidth ?? style.textHaloWidth;

        if (!color || widthRaw == null) {
            if ((el as any).__haloApplied) {
                el.style.textShadow = '';
                (el as any).__haloApplied = false;
            }
            return;
        }

        const w = Number(widthRaw);
        if (!(w > 0)) return;
        const blur = Number(style.haloBlur ?? style.textHaloBlur ?? 0);

        const parts = [
            `-${w}px -${w}px ${blur}px ${color}`,
            ` ${w}px -${w}px ${blur}px ${color}`,
            `-${w}px  ${w}px ${blur}px ${color}`,
            ` ${w}px  ${w}px ${blur}px ${color}`,
        ];
        el.style.textShadow = parts.join(', ');
        (el as any).__haloApplied = true;
    }

    _getVariableAnchors(label: Label): VariableAnchor[] | null {
        let raw: any = null;
        if (label.source.getTitleVariableAnchor) {
            raw = label.source.getTitleVariableAnchor();
        }
        if (raw == null) raw = label._cachedStyle?.variableAnchor;
        if (!raw) return null;

        let arr: VariableAnchor[];
        if (Array.isArray(raw)) arr = raw as VariableAnchor[];
        else if (typeof raw === 'string') {
            arr = raw.split(',').map(s => s.trim()) as VariableAnchor[];
        } else return null;
        if (!arr.length) return null;

        const cur = label._chosenAnchor;
        if (cur && arr.includes(cur)) {
            arr = [cur, ...arr.filter(a => a !== cur)];
        }
        return arr;
    }

_setupIcon(el: HTMLDivElement, iconStyle: any, icon: IconOptions | null): void {
    let iconEl = el.querySelector('.krb-icon') as HTMLSpanElement | null;
    if (!iconEl) {
        iconEl = document.createElement('span');
        iconEl.className = 'krb-icon';
        el.insertBefore(iconEl, el.firstChild);
    }
    const off = (icon && icon.offset) || [0, 0];

    if (iconStyle._element) {
        // ── CUSTOM DOM (canvas, svg, ...) ──
        while (iconEl.firstChild) iconEl.removeChild(iconEl.firstChild);
        iconEl.appendChild(iconStyle._element);
        Object.assign(iconEl.style, {
            display: iconStyle.display || 'block',
            flex: '0 0 auto',
            width:  iconStyle.width  || '',
            height: iconStyle.height || '',
            transform: (off[0] || off[1]) ? `translate(${off[0]}px, ${off[1]}px)` : '',
            pointerEvents: iconStyle.pointerEvents || '',
            cursor: iconStyle.cursor || '',
        });
        return;                          // ← важно: не проваливаемся в CSS-ветку
    }

    if (iconStyle._inner) {
        Object.assign(iconEl.style, {
            display: iconStyle.display,
            alignItems: iconStyle.alignItems,
            justifyContent: iconStyle.justifyContent,
            width: iconStyle.width,
            height: iconStyle.height,
            borderRadius: iconStyle.borderRadius,
            backgroundColor: iconStyle.backgroundColor,
            boxShadow: iconStyle.boxShadow,
            boxSizing: iconStyle.boxSizing,
            flex: '0 0 auto',
            transform: (off[0] || off[1]) ? `translate(${off[0]}px, ${off[1]}px)` : '',
            pointerEvents: iconStyle.pointerEvents || '',
            cursor: iconStyle.cursor || '',
        });

        let innerEl = iconEl.querySelector('.krb-icon-inner') as HTMLSpanElement | null;
        if (!innerEl) {
            innerEl = document.createElement('span');
            innerEl.className = 'krb-icon-inner';
            iconEl.appendChild(innerEl);
        }
        Object.assign(innerEl.style, iconStyle._inner);
    } else {
        // ── CSS / BACKGROUND-IMAGE ──
        const innerEl = iconEl.querySelector('.krb-icon-inner');
        if (innerEl) innerEl.remove();

        Object.assign(iconEl.style, {
            display: 'inline-block',
            flex: '0 0 auto',
            backgroundRepeat: 'no-repeat',
            backgroundImage: iconStyle.backgroundImage || '',
            backgroundPosition: iconStyle.backgroundPosition || '',
            backgroundSize: iconStyle.backgroundSize || '',
            width: iconStyle.width || '',
            height: iconStyle.height || '',
            transform: (off[0] || off[1]) ? `translate(${off[0]}px, ${off[1]}px)` : '',
            pointerEvents: iconStyle.pointerEvents || '',
            cursor: iconStyle.cursor || '',
        });
    }
}

    _removeIcon(el: HTMLDivElement): void {
        const iconEl = el.querySelector('.krb-icon');
        if (iconEl) iconEl.remove();
    }

    addLabel(source: LabelSource, stableId: any = null, owner: any = null): Label {
        if (stableId != null) {
            const existing = this._labelsById.get(stableId);
            if (existing) {
                existing._vectorOwner = owner;
                if (existing._staleAt != null) existing._staleAt = null;
                this._updateLabelSource(existing, source);
                this._dirty = true;
                return existing;
            }
        }

        const type: LabelType = source.getLabelType ? source.getLabelType() : 'point';
        const isCurved = isCurvedType(type);

        const icon = (!isCurved && source.getIcon) ? source.getIcon() : null;
        const iconStyle = icon ? this._resolveIconStyle(icon) : null;
        const hasIcon = !!iconStyle;

        const initialText = this._displayText(source);
        const initialStyle = this._displayStyle(source);

        const el = document.createElement('div') as HTMLDivElement & { __lastTransform?: string };
        el.className = 'krb-text-label';
        Object.assign(el.style, {
            position: 'absolute',
            display: 'none',
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
            fontFamily: 'sans-serif',
            color: '#333',
            fontSize: '12px',
            lineHeight: '1',
            padding: '0',
            margin: '0',
            transformOrigin: '0 0',
            left: '0',
            top: '0',
            willChange: this._lastMoved === false ? 'auto' : 'transform',
                userSelect: 'none',
    webkitUserSelect: 'none',
    mozUserSelect: 'none',
    msUserSelect: 'none',
    webkitTouchCallout: 'none',
    webkitUserDrag: 'none',
        });

        if (hasIcon) {
            const pos: IconPosition = source.getLabelPosition ? source.getLabelPosition() : 'right';
            let flexDirection: string;
            if (pos === 'left')        flexDirection = 'row-reverse';
            else if (pos === 'top')    flexDirection = 'column-reverse';
            else if (pos === 'bottom') flexDirection = 'column';
            else                       flexDirection = 'row';

            Object.assign(el.style, {
                display: 'inline-flex',
                flexDirection,
                alignItems: 'center',
                justifyContent: 'center',
                gap: '4px',
            });
            if (pos === 'top' || pos === 'bottom') {
                el.style.textAlign = 'center';
            }

            this._setupIcon(el, iconStyle, icon);
            if (initialText) {
                const textSpan = document.createElement('span');
                textSpan.className = 'krb-text';
                textSpan.style.whiteSpace = isPlainTitle(type) ? 'pre-line' : 'nowrap';
                textSpan.textContent = isPlainTitle(type)
                    ? this._pointLabelText(source, initialText, el.style.fontSize)
                    : initialText;
                el.appendChild(textSpan);
            }
        } else if (isPlainTitle(type)) {
            el.style.whiteSpace = 'pre-line';
            // Многострочная подпись выравнивается по центру.
            el.style.textAlign = 'center';
            el.textContent = this._pointLabelText(source, initialText, el.style.fontSize);
        } else if (!isCurved) {
            el.textContent = initialText;
        }

        Object.assign(el.style, initialStyle);
        this._applyHalo(initialStyle, el);
        el.style.transition = `opacity ${OPACITY_CSS} linear`;
        el.style.opacity = '0';

        this.pane!.appendChild(el);

        const label: Label = {
            source,
            element: el,
            stableId,
            t: 0,
            width: 0,
            height: 0,
            hiddenByPriority: true,
            priority: source.getPriority ? source.getPriority() : 0,
            allowOverflow: source.getAllowOverflow ? source.getAllowOverflow() : false,
            _fontSize: parseFloat(initialStyle.fontSize as string) || 12,
            _bbox: null,
            _needsMeasure: !isCurved,
            _queuedForMeasure: false,
            _chosenT: null,
            _chosenAnchor: null,
            _chosenIsFlipped: false,
            _pendingChosenT: null,
            _pendingChosenIsFlipped: false,
            _staleAt: null,
            _lastAnchor: null,
            _display: hasIcon ? 'inline-flex' : 'block',
            _hasIcon: hasIcon,
            _icon: icon || null,
            _iconAnchorX: null,
            _iconAnchorY: null,
            _vectorOwner: owner,
            _hideTimeout: null,
            _cachedText: initialText,
            _cachedStyle: { ...initialStyle },
             _lastSourceVisible: source.isVisible ? source.isVisible() : true,
            screenPos: null,
        };

        this.labels.push(label);
        if (isCurved) this._curvedLabels.push(label);
        // Состав подписей изменился: пул отсева устарел, пересоберём на следующем проходе.
        this._cullZoom = null;
        this._cullKey = null;
        if (stableId != null) this._labelsById.set(stableId, label);

        if (!isCurved) this._scheduleMeasure(label);

        this._dirty = true;
        return label;
    }

updateLabel(label: Label, refreshIcon = false): void {
    if (!label) return;
    this._updateLabelSource(label, label.source, refreshIcon);
    this._dirty = true;
}

_updateLabelSource(label: Label, newSource: LabelSource, refreshIcon = false): void {
    const prevSource = label.source;
    const el = label.element;
    const newType: LabelType = newSource.getLabelType ? newSource.getLabelType() : 'point';

    const oldText = label._cachedText;
    const newText = this._displayText(newSource);
    const oldStyle = label._cachedStyle;
    const newStyle = this._displayStyle(newSource);

    label.source = newSource;
    label._cachedText = newText;
    label._cachedStyle = { ...newStyle };

    if (prevSource !== newSource && !isCurvedType(newType)) {
        label._chosenT = null;
        label._chosenIsFlipped = false;
    }

    Object.assign(el.style, newStyle);
    this._applyHalo(newStyle, el);

    if (isCurvedType(newType)) {
        label._fontSize = parseFloat(newStyle.fontSize as string) || 12;
        return;
    }

    // ═══ ICON REFRESH ══════════════════════════════════════════════
    let iconChanged = false;
    if (refreshIcon) {
        const newIcon = newSource.getIcon ? newSource.getIcon() : null;
        const iconStyle = newIcon ? this._resolveIconStyle(newIcon) : null;

        if (iconStyle) {
            if (!label._hasIcon) {
                // Иконка появилась у label, созданного без неё — это
                // перестройка DOM-структуры (flex + span), не поддержано.
                console.warn(
                    '[TextManager] updateLabel(refreshIcon) на label без иконки ' +
                    'не поддерживается. Пересоздайте label (removeLabel+addLabel).'
                );
            } else {
                // Обновляем flexDirection — позиция иконки могла измениться
                const pos: IconPosition = newSource.getLabelPosition
                    ? newSource.getLabelPosition() : 'right';
                el.style.flexDirection =
                    pos === 'left'   ? 'row-reverse' :
                    pos === 'top'    ? 'column-reverse' :
                    pos === 'bottom' ? 'column' : 'row';
                el.style.textAlign = (pos === 'top' || pos === 'bottom') ? 'center' : '';

                this._setupIcon(el, iconStyle, newIcon);
                label._icon = newIcon;   // anchor читается отсюда в _flushMeasurements
                iconChanged = true;
            }
        }
    }
    // ═══════════════════════════════════════════════════════════════

    const textChanged = oldText !== newText;
    const fontChanged = [
        'fontSize', 'fontFamily', 'fontWeight', 'fontStyle',
        'letterSpacing', 'lineHeight', 'textTransform',
    ].some(key => oldStyle[key] !== newStyle[key]);

    if (label._hasIcon) {
        // ТОЛЬКО текстовое содержимое; измерение — в _flushMeasurements.
        if (textChanged || fontChanged) {
            let textSpan = el.querySelector('.krb-text') as HTMLSpanElement | null;
            if (newText) {
                if (!textSpan) {
                    textSpan = document.createElement('span');
                    textSpan.className = 'krb-text';
                    textSpan.style.whiteSpace = newType === 'point' ? 'pre-line' : 'nowrap';
                    el.appendChild(textSpan);
                }
                textSpan.textContent = newType === 'point'
                    ? this._pointLabelText(newSource, newText, el.style.fontSize)
                    : newText;
            } else if (textSpan) {
                textSpan.remove();
            }
        }
    } else if (textChanged || (newType === 'point' && fontChanged)) {
        if (newType === 'point') {
            el.style.whiteSpace = 'pre-line';
            el.style.textAlign = 'center';
            el.textContent = this._pointLabelText(newSource, newText, el.style.fontSize);
        } else {
            el.textContent = newText;
        }
    }

    if (textChanged || fontChanged || iconChanged) {
        label._needsMeasure = true;
        this._scheduleMeasure(label);
    }
}

    removeLabel(label: Label): void {
        if (!label) return;
        if (label._hideTimeout) { clearTimeout(label._hideTimeout); label._hideTimeout = null; }
        label._staleAt = null;
        this._forgetOverlapFree(label);
        const idx = this.labels.indexOf(label);
        if (idx > -1) {
            this.labels.splice(idx, 1);
            const ci = this._curvedLabels.indexOf(label);
            if (ci > -1) this._curvedLabels.splice(ci, 1);
            const ai = this._cullActive.indexOf(label);
            if (ai > -1) {
                this._cullActive.splice(ai, 1);
                this._cullSet?.delete(label);
            }
            const fi = this._cullFading.indexOf(label);
            if (fi > -1) this._cullFading.splice(fi, 1);
            this._cullZoom = null;
            this._cullKey = null;
            if (label.element && label.element.parentNode) {
                label.element.parentNode.removeChild(label.element);
            }
        }
        if (label.stableId != null && this._labelsById.get(label.stableId) === label) {
            this._labelsById.delete(label.stableId);
        }
        label._queuedForMeasure = false;
        this._dirty = true;
    }

    pruneStaleLabels(activeIds: Set<any> | null, owner: any = null, opts: PruneStaleOptions = {}): void {
        if (!activeIds) return;
        const fade = opts.fade === true;
        const graceMs = opts.graceMs ?? Math.max(OPACITY_MS + 10, 10);
        const now = performance.now();
        const toRemove: Label[] = [];
        let changed = false;

        for (const [id, label] of this._labelsById) {
            if ((label._vectorOwner ?? null) !== owner) continue;

            if (activeIds.has(id)) {
                if (label._staleAt != null) {
                    label._staleAt = null;
                    changed = true;
                }
                continue;
            }

            if (!fade || isCurvedType(label.source.getLabelType())) {
                toRemove.push(label);
                continue;
            }

            if (label._staleAt == null) {
                label._staleAt = now;
                label.hiddenByPriority = true;
                this._setLabelVisible(label, false);
                changed = true;
            }
            if (now - label._staleAt > graceMs) {
                toRemove.push(label);
            }
        }

        for (const label of toRemove) this.removeLabel(label);
        if (changed || toRemove.length > 0) this._dirty = true;
    }

    /** Текст точечной подписи с учётом опции переноса (wrap по умолчанию включён). */
    _pointLabelText(source: any, text: string, fontSize: string | number): string {
        const wrap = source?.getTitleWrap ? source.getTitleWrap() !== false : true;
        return wrap ? this._wrapPointText(text, fontSize) : text;
    }

    _wrapPointText(text: string, fontSize: string | number): string {
        if (!text || text.indexOf(' ') === -1) return text;
        const words = text.split(/\s+/).filter(w => w.length > 0);
        if (words.length <= 1) return text;
        const fontPx = parseFloat(String(fontSize)) || 12;
        const charWidth = fontPx * 0.6;
        const spaceWidth = fontPx * 0.3;
        const wordWidths = words.map(w => w.length * charWidth);
        const totalSingleLineWidth = wordWidths.reduce((s, w) => s + w, 0) +
            (words.length - 1) * spaceWidth;
        const lineHeight = fontPx * 1.2;
        let targetLines = Math.max(2, Math.round(Math.sqrt(totalSingleLineWidth / lineHeight)));
        targetLines = Math.min(targetLines, 5);
        const targetLineWidth = totalSingleLineWidth / targetLines;
        const lines: string[] = [];
        let currentLine: string[] = [];
        let currentWidth = 0;
        for (let i = 0; i < words.length; i++) {
            const word = words[i], w = wordWidths[i];
            if (currentLine.length === 0) {
                currentLine.push(word); currentWidth = w;
            } else {
                const addedWidth = currentWidth + spaceWidth + w;
                if (addedWidth <= targetLineWidth) {
                    currentLine.push(word); currentWidth = addedWidth;
                } else {
                    lines.push(currentLine.join(' '));
                    currentLine = [word]; currentWidth = w;
                }
            }
        }
        if (currentLine.length > 0) lines.push(currentLine.join(' '));
        if (lines.length <= 1) return text;
        return lines.join('\n');
    }

    _scheduleMeasure(label: Label): void {
        if (label._queuedForMeasure) return;
        label._queuedForMeasure = true;
        this._measureQueue.push(label);
        if (this._measureScheduled) return;
        this._measureScheduled = true;
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => this._flushMeasurements());
        }
    }

    _flushMeasurements(): void {
        if (!this._measureScheduled) return;
        this._measureScheduled = false;

        const queue = this._measureQueue;
        this._measureQueue = [];
        const states: Array<{ label: Label; el: HTMLDivElement; display: string; visibility: string }> = [];

        try {
            for (const label of queue) {
                label._queuedForMeasure = false;
                const el = label.element;
                if (!el || el.parentNode !== this.pane) continue;

                states.push({ label, el, display: el.style.display, visibility: el.style.visibility });
                if (el.style.display === 'none' || !el.style.display) {
                    el.style.display = label._display || 'block';
                }
                el.style.visibility = 'hidden';
            }

            for (const { label, el } of states) {
                label.width = el.offsetWidth;
                label.height = el.offsetHeight;
                label._fontSize = parseFloat(window.getComputedStyle(el).fontSize) || 12;

               if (label._hasIcon) {
    const iconEl = el.querySelector('.krb-icon') as HTMLElement | null;
    if (iconEl) {
        // Замер в un-rotated системе контейнера: снимаем rotate у контейнера и
        // держим translate(offset) у иконки — он входит в её реальную позицию.
        const savedLabelTx = el.style.transform;
        el.style.transform = 'none';
        try {
            const labelRect = el.getBoundingClientRect();
            const iconRect  = iconEl.getBoundingClientRect();
            const iconLeft  = iconRect.left - labelRect.left;
            const iconTop   = iconRect.top  - labelRect.top;
            const [ax, ay]  = label._icon?.anchor ?? [0.5, 0.5];
            label._iconAnchorX = iconLeft + ax * iconRect.width;
            label._iconAnchorY = iconTop  + ay * iconRect.height;
        } finally {
            el.style.transform = savedLabelTx;
        }
    }
}

                label._needsMeasure = false;
            }
        } finally {
            for (const { el, display, visibility } of states) {
                el.style.display = display;
                el.style.visibility = visibility;
            }
        }

        if (states.length) this._dirty = true;
    }

    _setLabelVisible(label: Label, visible: boolean): void {
        const el = label.element;
        if (visible) {
            if (label._hideTimeout) { clearTimeout(label._hideTimeout); label._hideTimeout = null; }
            if (el.style.display === 'none') {
                el.style.display = label._display || 'block';
                el.style.opacity = '0';
                void el.offsetWidth;
                el.style.opacity = '1';
            } else {
                el.style.opacity = '1';
            }
        } else {
            if (el.style.display === 'none') return;
            el.style.opacity = '0';
            if (label._hideTimeout) clearTimeout(label._hideTimeout);
            label._hideTimeout = setTimeout(() => {
                if (parseFloat(el.style.opacity) === 0) el.style.display = 'none';
                label._hideTimeout = null;
            }, OPACITY_MS);
        }
    }

    /**
     * Мгновенно скрывает подпись без fade. Используется, когда позиция
     * источника стала недоступна, а подпись уже была в fade-out —
     * иначе она «залипает» на устаревшей экранной точке.
     */
    _forceHide(label: Label): void {
        const el = label.element;
        if (label._hideTimeout) { clearTimeout(label._hideTimeout); label._hideTimeout = null; }
        el.style.opacity = '0';
        el.style.display = 'none';
        if (isCurvedType(label.source.getLabelType())) {
            label._chosenT = null;
            label._chosenIsFlipped = false;
            label._pendingChosenT = null;
            label._pendingChosenIsFlipped = false;
        }
    }

    _hideAllLineLabels(): void {
        for (let i = 0; i < this.labels.length; i++) {
            const label = this.labels[i];
            if (!isCurvedType(label.source.getLabelType())) continue;
            const el = label.element;
            if (label._hideTimeout) { clearTimeout(label._hideTimeout); label._hideTimeout = null; }
            if (el.style.display !== 'none') {
                el.style.opacity = '0';
                el.style.display = 'none';
                void el.offsetWidth;
                el.style.transition = `opacity ${OPACITY_CSS} linear`;
            }
            label.hiddenByPriority = true;
            label._chosenT = null;
            label._pendingChosenT = null;
            label._pendingChosenIsFlipped = false;
            label._polyLayout = null;
            label._polyFallback = null;
        }
    }

    _computeAnchor(
        label: Label,
        rotationDeg: number,
        anchorOverride?: VariableAnchor | null,
    ): { dx: number; dy: number; offX: number; offY: number; w: number; h: number; cos: number; sin: number; } {
        const src = label.source;
        if (label._needsMeasure) this._flushMeasurements();
        const w = label.width;
        const h = label.height;

        let offX = 0, offY = 0;
        let align: TitleAlignH = 'center';
        let vAlign: TitleAlignV = 'center';

        if (anchorOverride) {
            const gap = Math.max(4, label._fontSize * 0.3);
            switch (anchorOverride) {
                case 'center':        align = 'center'; vAlign = 'center'; break;
                case 'top':           align = 'center'; vAlign = 'bottom'; offY = -gap; break;
                case 'bottom':        align = 'center'; vAlign = 'top';    offY =  gap; break;
                case 'left':          align = 'right';  vAlign = 'center'; offX = -gap; break;
                case 'right':         align = 'left';   vAlign = 'center'; offX =  gap; break;
                case 'top-left':      align = 'right';  vAlign = 'bottom'; offX = -gap; offY = -gap; break;
                case 'top-right':     align = 'left';   vAlign = 'bottom'; offX =  gap; offY = -gap; break;
                case 'bottom-left':   align = 'right';  vAlign = 'top';    offX = -gap; offY =  gap; break;
                case 'bottom-right':  align = 'left';   vAlign = 'top';    offX =  gap; offY =  gap; break;
            }
        } else {
            const offset = src.getTitleOffset ? src.getTitleOffset() : null;
            offX = offset ? offset[0] : 0;
            offY = offset ? offset[1] : 0;
            align = src.getTitleAlign ? src.getTitleAlign() : 'center';
            vAlign = src.getTitleVerticalAlign ? src.getTitleVerticalAlign() : 'center';
        }

        const rad = rotationDeg * Math.PI / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);

if (!anchorOverride
    && label._hasIcon
    && label._iconAnchorX != null
    && label._iconAnchorY != null) {
    const anchorX = label._iconAnchorX;
    const anchorY = label._iconAnchorY;
    const dx = -anchorX * cos + anchorY * sin;
    const dy = -anchorX * sin - anchorY * cos;
    return { dx, dy, offX, offY, w, h, cos, sin };
}

        let anchorX: number;
        if (align === 'left')       anchorX = 0;
        else if (align === 'right') anchorX = w;
        else                        anchorX = w / 2;

        let anchorY: number;
        if (vAlign === 'top')         anchorY = 0;
        else if (vAlign === 'bottom') anchorY = h;
        else                          anchorY = h / 2;

        const dx = -anchorX * cos + anchorY * sin;
        const dy = -anchorX * sin - anchorY * cos;
        return { dx, dy, offX, offY, w, h, cos, sin };
    }

    _getLabelCorners(
        label: Label,
        tOverride: number | null = null,
        anchorOverride?: VariableAnchor | null,
    ): LabelScreenPoint[] | null {
        const src = label.source;
        const isLine = src.getLabelType() === 'line';
        let scrX: number, scrY: number, rotation = 0;
        if (isLine) {
            const t = tOverride !== null ? tOverride : label.t;
            // Позиция и угол на одном и том же t в пределах одного прохода layout:
            // значения кэшируются на подписи, чтобы перебор якорей не запрашивал их заново.
            const cacheValid = label._lineCacheT === t && label._lineCachePass === this._layoutPassId;
            if (cacheValid) {
                scrX = label._lineCachePos!.x; scrY = label._lineCachePos!.y;
                rotation = label._lineCacheAngle!;
            } else {
                const pos = src.getScreenPositionAt!(t);
                if (!pos) return null;
                scrX = pos.x; scrY = pos.y;
                rotation = src.getScreenAngleAt!(t);
                label._lineCacheT = t;
                label._lineCachePass = this._layoutPassId;
                label._lineCachePos = pos;
                label._lineCacheAngle = rotation;
            }
        } else {
            // Используем кэш, заполненный в _updateVisibility. Это важно
            // для variableAnchor: без кэша getScreenPosition() вызывался
            // бы по разу на каждый anchor.
            const pos = label.screenPos || src.getScreenPosition!();
            if (!pos) return null;
            scrX = pos.x; scrY = pos.y;
        }
        const a = this._computeAnchor(label, rotation, anchorOverride);
        const { dx, dy, offX, offY, w, h, cos, sin } = a;
        const top = scrY + dy + offY;
        const left = scrX + dx + offX;
        const corners: LabelScreenPoint[] = [
            { x: left,      y: top },
            { x: left + w,  y: top },
            { x: left + w,  y: top + h },
            { x: left,      y: top + h },
        ];
        if (rotation !== 0) {
            const cx = left, cy = top;
            for (const pt of corners) {
                const rx = cx + (pt.x - cx) * cos - (pt.y - cy) * sin;
                const ry = cy + (pt.x - cx) * sin + (pt.y - cy) * cos;
                pt.x = rx; pt.y = ry;
            }
        }
        return corners;
    }

    /** Помещается ли подпись полигона в его экранный контур (центр и середины сторон внутри); отключается titleAllowOverflow. */
    _fitsInsidePolygon(label: Label, corners: LabelScreenPoint[]): boolean {
        const src = label.source as any;
        if (typeof src.getLabelType !== 'function' || src.getLabelType() !== 'polygon') return true;
        // Явный обход: пользователь разрешил подписям выходить за пределы.
        if (label.allowOverflow) return true;
        if (typeof src.getScreenPolygonRings !== 'function') return true;

        let rings: LabelScreenPoint[][] | null = null;
        // Контур грубо семплируется (24 точки на кольцо), но обновляется
        // в каждом layout-проходе: видимость должна следовать за камерой
        // и при панорамировании, а не только после её остановки.
        if (label._fitRingsFrame === this._layoutPassId) {
            rings = label._fitRings ?? null;
        } else {
            try { rings = src.getScreenPolygonRings(24); } catch { rings = null; }
            label._fitRings = rings;
            label._fitRingsFrame = this._layoutPassId;
        }
        // Контур недоступен (полигон ещё не построен) — не мешаем размещению.
        if (!rings || !rings.length) return true;

        // Если размеры ещё не измерены, `_getLabelCorners()` вернёт
        // совпадающие точки; в этом случае проверяем только anchor, а не
        // искусственные «середины стороны» длиной 0.
        const measured = label.width > 0 && label.height > 0;
        const [tl, tr, br, bl] = corners;
        const mid = (a: LabelScreenPoint, b: LabelScreenPoint) =>
            ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

        const probes: LabelScreenPoint[] = measured
            ? [mid(tl, br), mid(tl, tr), mid(tr, br), mid(br, bl), mid(bl, tl)]
            : [tl];
        for (const p of probes) {
            if (!this._pointInRings(p, rings)) return false;
        }
        return true;
    }

    /** Точка внутри набора колец (even-odd: дыры учитываются). */
    _pointInRings(pt: LabelScreenPoint, rings: LabelScreenPoint[][]): boolean {
        let inside = false;
        for (const ring of rings) {
            const n = ring.length;
            if (n < 3) continue;
            for (let i = 0, j = n - 1; i < n; j = i++) {
                const xi = ring[i].x, yi = ring[i].y;
                const xj = ring[j].x, yj = ring[j].y;
                if ((yi > pt.y) !== (yj > pt.y)
                    && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi) {
                    inside = !inside;
                }
            }
        }
        return inside;
    }

    _getBBox(corners: LabelScreenPoint[]): LabelBBox {
        let minX = Infinity, minY = Infinity;
        let maxX = -Infinity, maxY = -Infinity;
        for (const c of corners) {
            if (c.x < minX) minX = c.x;
            if (c.y < minY) minY = c.y;
            if (c.x > maxX) maxX = c.x;
            if (c.y > maxY) maxY = c.y;
        }
        return { minX, minY, maxX, maxY };
    }

    _bboxOverlap(a: LabelBBox, b: LabelBBox): boolean {
        return !(a.maxX < b.minX || b.maxX < a.minX || a.maxY < b.minY || b.maxY < a.minY);
    }

    _projectPolygon(axis: LabelScreenPoint, poly: LabelScreenPoint[]): { min: number; max: number } {
        let min = axis.x * poly[0].x + axis.y * poly[0].y;
        let max = min;
        for (let i = 1; i < poly.length; i++) {
            const proj = axis.x * poly[i].x + axis.y * poly[i].y;
            if (proj < min) min = proj;
            if (proj > max) max = proj;
        }
        return { min, max };
    }

    _rectsIntersect(rectA: LabelScreenPoint[], rectB: LabelScreenPoint[]): boolean {
        if (!rectA || !rectB) return false;
        const polys = [rectA, rectB];
        for (const poly of polys) {
            for (let i = 0; i < poly.length; i++) {
                const p1 = poly[i];
                const p2 = poly[(i + 1) % poly.length];
                const edge = { x: p2.x - p1.x, y: p2.y - p1.y };
                const axis = { x: -edge.y, y: edge.x };
                const projA = this._projectPolygon(axis, rectA);
                const projB = this._projectPolygon(axis, rectB);
                if (projA.max < projB.min || projB.max < projA.min) return false;
            }
        }
        return true;
    }

    _perCharOverlap(a: LabelBBox[], b: LabelBBox[]): boolean {
        for (let i = 0; i < a.length; i++) {
            const ca = a[i];
            for (let j = 0; j < b.length; j++) {
                const cb = b[j];
                if (!(ca.maxX < cb.minX || cb.maxX < ca.minX ||
                      ca.maxY < cb.minY || cb.maxY < ca.minY)) {
                    return true;
                }
            }
        }
        return false;
    }

    _collidesWithGrid(bbox: LabelBBox, selfLabel: Label | null = null): boolean {
        const others = this._gridIndex.query(bbox);
        for (let i = 0; i < others.length; i++) {
            const other = others[i];
            if (other === selfLabel) continue;
            if (this._overlapFree.has(other)) continue;
            if (!other._bbox) continue;
            if (!this._bboxOverlap(bbox, other._bbox)) continue;

            if (bbox.perChar && other._bbox.perChar) {
                if (this._perCharOverlap(bbox.perChar, other._bbox.perChar)) return true;
            } else {
                return true;
            }
        }
        return false;
    }

    _clearLineChars(label: Label): void {
        const el = label.element;
        while (el.children.length > 0) el.removeChild(el.lastChild!);
    }

    _renderLineChars(label: Label, charLayout: CharLayout[]): void {
        const el = label.element;
        const need = charLayout.length;
        while (el.children.length < need) {
            const span = document.createElement('span');
            span.style.cssText =
    'position:absolute;left:0;top:0;' +
    'transform-origin:50% 50%;white-space:nowrap;' +
    'line-height:1;' +
    '-webkit-user-select:none;-moz-user-select:none;' +
    '-ms-user-select:none;user-select:none;';
            el.appendChild(span);
        }
        while (el.children.length > need) {
            el.removeChild(el.lastChild!);
        }
        const fs = label._fontSize || 12;
        for (let i = 0; i < need; i++) {
            const c = charLayout[i];
            const span = el.children[i] as HTMLSpanElement;
            if (span.textContent !== c.char) span.textContent = c.char;
            const tx = c.x - c.w * 0.5;
            const ty = c.y - fs * 0.5;
            span.style.transform = `translate3d(${tx}px, ${ty}px, 0) rotate(${c.angle}deg)`;
        }
        el.style.transform = 'translate3d(0,0,0)';
    }

    // ═══════════════════════════════════════════════════════════════
    // Главный цикл
    // ═══════════════════════════════════════════════════════════════

    update(): void {
        // Размер холста читаем один раз на кадр (принудительный reflow — только здесь).
        {
            const target: any = this.map?.targetElement;
            this._canvasW = target?.clientWidth || target?.offsetWidth || 0;
            this._canvasH = target?.clientHeight || target?.offsetHeight || 0;
        }
        if (this._measureQueue.length > 0) {
            if (!this._measureScheduled) this._measureScheduled = true;
            this._flushMeasurements();
        }

        const map = this.map;
        const zoom = map.continuousZoom;
        const cam = map.camera.position;
        const q = map.camera.quaternion;
        const wp = map.worldGroup.position;

        if (!this._stableRefPos) {
            this._stableRefPos = new THREE.Vector3().copy(cam);
            this._stableRefQ = new THREE.Quaternion().copy(q);
            this._stableRefWp = new THREE.Vector3().copy(wp);
            this._stableRefZoom = zoom;
        }

        const dPos = this._stableRefPos.distanceToSquared(cam);
        const dWp = this._stableRefWp.distanceToSquared(wp);
        const dZoom = Math.abs(this._stableRefZoom - zoom);
        const dQ = this._quatDeltaSq(this._stableRefQ, q);

        const moved = dPos > 0.01 || dWp > 1 || dZoom > 0.01 || dQ > 1e-5;
        const zoomChanged = dZoom > 0.01;
        const wasStable = this._wasStable;

        if (moved !== this._lastMoved) {
            // will-change держит композитный слой. Ставим только на отсекаемый пул:
            // у отсеянных подписей слой не нужен, а 5000 слоёв давали бы падение FPS.
            const wc = moved ? 'transform' : 'auto';
            const list = (this.cullEnabled && this._cullSet) ? this._cullActive : this.labels;
            for (const lbl of list) {
                if (lbl.element) lbl.element.style.willChange = wc;
            }
            if (this.cullEnabled && this._cullSet) {
                // Отсеянным снимаем слой (auto), чтобы браузер его не держал. Неотсекаемые
                // подписи (линейные) пулом не управляются — им слой оставляем как раньше.
                const pool = this._cullSet;
                for (const lbl of this.labels) {
                    if (!lbl.element || pool.has(lbl) || !this._cullable(lbl)) continue;
                    lbl.element.style.willChange = 'auto';
                }
            }
            this._lastMoved = moved;
        }

        if (moved) {
            if (zoomChanged && (this._stableFrameCount > 0 || wasStable)) {
                this._hideAllLineLabels();
            }
            this._stableFrameCount = 0;
            this._stableRefPos.copy(cam);
            this._stableRefQ.copy(q);
            this._stableRefWp.copy(wp);
            this._stableRefZoom = zoom;
            // КЛЮЧЕВОЙ ФИКС: пересчитывать коллизии каждый кадр движения.
            // Без этого при панорамировании/наклоне подписи «кучкуются»,
            // пока камера не остановится и не отсчитаются STABLE_FRAMES.
            this._dirty = true;
        } else {
            this._stableFrameCount++;
        }

        const isStable = this._stableFrameCount >= STABLE_FRAMES;
        this._wasStable = isStable;
        // Эпоха стабильности: растёт на каждом переходе «движется → стабильно».
        // Позиции подписи/диаграммы полигонов пересчитываются один раз на эпоху.
        if (isStable && !this._prevStable) this._stableEpoch = (this._stableEpoch ?? 0) + 1;
        this._prevStable = isStable;

        if (isStable && !wasStable) this._dirty = true;


if (!this._dirty && this.labels.length > 0) {
    // В режиме отсева проверяем только пул: остальные подписи не рисуются.
    const scan: Label[] = (this.cullEnabled && this._cullSet) ? this._cullActive : this.labels;
    for (let i = 0; i < scan.length; i++) {
        const label = scan[i];
        const srcVisible = label.source.isVisible();
        if (label._lastSourceVisible !== srcVisible) {
            label._lastSourceVisible = srcVisible;
            this._dirty = true;
            
        }
    }
}

        // Пул отсева: пересобираем при смене зума, при СМЕЩЕНИИ МИРА/камеры и при изменении
        // состава подписей. Реакция на worldGroup нужна потому, что загрузка векторных тайлов
        // сдвигает мир: отсеянные подписи при этом остаются привязанными к старому кадру
        // и пропадают. Небольшой допуск по position/кватерниону — чтобы покачивание камеры
        // на покое не пересобирало пул каждый кадр.
        if (this.cullEnabled) {
            const key = this._cullRevisionKey();
            if (this._cullKey !== key) {
                this._cullKey = key;
                this._rebuildCullSet(zoom);
                this._dirty = true;
            }
        }

        if (this._dirty) {
            this._updateVisibility(zoom, isStable);
            this._dirty = false;
        }

        this._applyTransforms();
    }

    _quatDeltaSq(a: any, b: any): number {
        const dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
        return 2 * (1 - Math.abs(dot));
    }

_updateVisibility(zoom: number, placeLines: boolean): void {
    this._layoutPassId++;

    // Отсев управляет только точечными подписями (см. _cullable): в режиме отсева
    // обходим пул, иначе — все подписи. Линейные ('line', line-curved, polygon-curved)
    // не входят в пул и обходятся отдельными проходами ниже.
    const inCullMode = this.cullEnabled && this._cullSet !== null;
    let active: Label[];
    if (inCullMode) {
        // Подпись могли переклассифицировать в линейную уже после сборки пула —
        // такие добираем из общего списка, чтобы они не выпали из раскладки.
        // ВАЖНО: это КОПИЯ пула. Раскладка (и особенно этот push) не должна мутировать
        // _cullActive: раньше active === this._cullActive и каждый проход добавлял в
        // сам пул все не-отсекаемые подписи (линейные) ещё раз. Пул рос —
        // 118 записей при 59 подписях, — и лимит cullMax занимали дубли вместо живых
        // точек; при этом _cullSet оставалcя старым набором, и точки не попадали в
        // раскладку.
        active = this._cullActive.slice();
        const pool = this._cullSet!;
        for (let i = 0; i < this.labels.length; i++) {
            const lbl = this.labels[i];
            if (pool.has(lbl) || this._cullable(lbl)) continue;
            active.push(lbl);
        }
    } else {
        active = this.labels;
    }

    const visibleLabels: Label[] = [];
    for (let i = 0; i < active.length; i++) {
        const label = active[i];
        const src = label.source;

        const srcVisible = src.isVisible();
        label._lastSourceVisible = srcVisible;   

        const zb = src.getTextZoomBounds();
        if (zoom < zb.min || zoom > zb.max) { label.hiddenByPriority = true; continue; }
        if (!srcVisible)                    { label.hiddenByPriority = true; continue; }

            const type = src.getLabelType();
            if (isCurvedType(type)) continue;

            if (label._staleAt != null) {
                label.hiddenByPriority = true;
                continue;
            }

            label.priority = src.getPriority ? src.getPriority() : 0;
            label.allowOverflow = src.getAllowOverflow ? src.getAllowOverflow() : false;
            label.hiddenByPriority = false;

            // Наложение разрешено (например, векторные знаки): не участвуют в очереди и отсеве коллизий.
            if (src.getAllowOverlap && src.getAllowOverlap()) {
                const pos = src.getScreenPosition!();
                if (!pos) { label.screenPos = null; label.hiddenByPriority = true; continue; }
                label.screenPos = pos;
                const rect = this._getLabelCorners(label);
                if (!rect) { label.hiddenByPriority = true; continue; }
                label.rect = rect;
                label._bbox = this._getBBox(rect);
                label.hiddenByPriority = false;
                this._overlapFree.add(label);
                continue;
            }

            if (type === 'line') {
                const iv = src.getVisibleInterval!();
                if (!iv) { label.hiddenByPriority = true; continue; }
                label.t = src.getLabelParameter!();
                if (!label.allowOverflow) {
                    if (label.t < iv.min || label.t > iv.max) {
                        label.t = Math.max(iv.min, Math.min(iv.max, label.t));
                        src.setLabelParameter!(label.t);
                    }
                } else {
                    label.t = Math.max(0, Math.min(1, label.t));
                }
                const rect = this._getLabelCorners(label);
                if (!rect) { label.hiddenByPriority = true; continue; }
                label.rect = rect;
            } else {
                // Кэшируем экранную позицию: _getLabelCorners для point
                // будет использовать её при переборе variableAnchor-ов.
                const pos = src.getScreenPosition!();
                if (!pos) {
                    label.screenPos = null;
                    label.hiddenByPriority = true;
                    continue;
                }
                label.screenPos = pos;
                const rect = this._getLabelCorners(label);
                if (!rect) { label.hiddenByPriority = true; continue; }
                label.rect = rect;
            }
            visibleLabels.push(label);
        }

        // Раскладка в ДВА прохода, как в версии 9dff1ba: сначала строятся все точечные
    // подписи, затем все линейные ('line'). Сетка коллизий между проходами НЕ чистится,
    // поэтому линейная подпись не может занять место, уже занятое точкой, — даже если
    // её приоритет выше. В общем сортируемом списке (как я ошибочно сделал в прошлой
    // правке) линия с большим приоритетом забирала место у маркера.
    const plain: Label[] = [];
    const linePlain: Label[] = [];
    for (let i = 0; i < visibleLabels.length; i++) {
        const lbl = visibleLabels[i];
        if (lbl.source.getLabelType() === 'point') plain.push(lbl);
        else linePlain.push(lbl);
    }

    // Ключи сортировки вычисляем один раз на подпись: раньше getLabelType/getText
    // и localeCompare вызывались на каждом сравнении (O(n log n) вызовов локали).
    for (let i = 0; i < plain.length; i++) plain[i]._sortText = plain[i].source.getText();
    for (let i = 0; i < linePlain.length; i++) linePlain[i]._sortText = linePlain[i].source.getText();

    const byPriority = (a: Label, b: Label): number => {
        if (a.priority !== b.priority) return b.priority - a.priority;
        return a._sortText.localeCompare(b._sortText);
    };
    plain.sort(byPriority);
    linePlain.sort(byPriority);

    this._gridIndex.clear();
    // Проход 1 — точечные подписи. Подписи с наложением видимы сами по себе:
    // они уже помечены в visibleLabels и сюда не попадают.
    this._placePlainQueue(plain);
    // Проход 2 — линейные подписи ('line') только в оставшееся место.
    this._placePlainQueue(linePlain);

    if (placeLines) {
        this._placeLineLabels(zoom);
        this._placePolygonLabels(zoom);
    }

    const sorted = plain.concat(linePlain);
    const visibleSet = new Set<Label>(sorted);
        // Подписи с наложением видимы без очереди: добавляем те, что прошли проверку видимости.
        for (const lbl of this._overlapFree) if (!lbl.hiddenByPriority) visibleSet.add(lbl);
        if (placeLines) {
            for (let i = 0; i < this._curvedLabels.length; i++) {
                const lbl = this._curvedLabels[i];
                if (!lbl.hiddenByPriority) visibleSet.add(lbl);
            }
        }
        // В режиме отсева показ/скрытие решаем для отсекаемых подписей пула и хвоста
        // fade-out (выпавшие уже погашены в _rebuildCullSet). Неотсекаемые подписи —
        // линейные ('line') и прочие источники без _tmSkipped — идут из общего списка:
        // пул про них ничего не знает, и раньше они выпадали из этого цикла целиком.
        const culling = this.cullEnabled && this._cullSet !== null;
        const showList: Label[] = culling
            ? this._cullActive.concat(this._cullFading, this._uncullableLabels())
            : this.labels;
        for (let i = 0; i < showList.length; i++) {
            const lbl = showList[i];
            const isCurved = isCurvedType(lbl.source.getLabelType());

            if (isCurved && !placeLines) {
                const zb = lbl.source.getTextZoomBounds();
                // Прочная раскладка: line-curved держит _chosenT, polygon-curved — _polyLayout/_polyFallback.
                const hasLayout = lbl._chosenT != null
                    || lbl._polyLayout != null
                    || lbl._polyFallback != null;
                const stillValid =
                    hasLayout &&
                    lbl.source.isVisible() &&
                    zoom >= zb.min && zoom <= zb.max;
                if (!stillValid) {
                    lbl.hiddenByPriority = true;
                    this._setLabelVisible(lbl, false);
                }
                continue;
            }
            if (isCurved && lbl._pendingChosenT != null) continue;

            const shouldBeVisible = visibleSet.has(lbl) && !lbl.hiddenByPriority;
            this._setLabelVisible(lbl, shouldBeVisible);
        }
    }

    /**
     * Жадная раскладка очереди: подписи в порядке убывания приоритета занимают место
     * в пространственной сетке. Сетку между вызовами НЕ чистить — второй проход
     * (линейные) обязан видеть прямоугольники, занятые первым (точечными).
     */
    _placePlainQueue(queue: Label[]): void {
        for (let i = 0; i < queue.length; i++) {
            const lbl = queue[i];

            const anchors = this._getVariableAnchors(lbl);
            const tryList: (VariableAnchor | null)[] = anchors ?? [null];

            let placed = false;
            for (const anchor of tryList) {
                const corners = this._getLabelCorners(lbl, null, anchor);
                if (!corners) continue;
                const bbox = this._getBBox(corners);

                let overlaps = false;
                const others = this._gridIndex.query(bbox);
                for (let j = 0; j < others.length; j++) {
                    const other = others[j];
                    if (!other._bbox || !this._bboxOverlap(bbox, other._bbox)) continue;
                    if (this._rectsIntersect(corners, other.rect!)) { overlaps = true; break; }
                }
                if (overlaps) continue;

                // Подпись полигона должна целиком помещаться в его видимую
                // часть; иначе она читается как подпись соседнего региона.
                if (!this._fitsInsidePolygon(lbl, corners)) continue;

                lbl.rect = corners;
                lbl._bbox = bbox;
                lbl._chosenAnchor = anchor;
                this._gridIndex.insert(bbox, lbl);
                lbl.hiddenByPriority = false;
                placed = true;
                break;
            }

            if (!placed) {
                lbl.hiddenByPriority = true;
                lbl._chosenAnchor = null;
            }
        }
    }

    _uncullableLabels(): Label[] {
        const out: Label[] = [];
        for (let i = 0; i < this.labels.length; i++) {
            const lbl = this.labels[i];
            if (this._cullable(lbl)) continue;
            // Уже доигрывающие fade-out неотсекаемые подписи и так в хвосте.
            if (this._cullFading.indexOf(lbl) > -1) continue;
            out.push(lbl);
        }
        return out;
    }

    /**
     * Пересчёт раскладки polygon-curved. Вызывается только в «тихом» состоянии
     * камеры (placeLines), как и размещение line-curved: во время движения
     * последняя раскладка сохраняется, а не пересчитывается.
     */
    _placePolygonLabels(zoom: number): void {
        // Препятствия для подписей полигонов: экранные прямоугольники уже размещённых
        // и линейных подписей (сетка заполнена в основном цикле _updateVisibility).
        // Подписи полигонов сами в сетку не попадают, поэтому не мешают друг другу
        // через препятствия — они обходят только чужие маркеры и полилинии.
        // Учитываем и полилинии (line-curved): их bbox по буквам уже в сетке (_placeLineLabels).
        // Пропускаем только подписи полигонов — у них своя раскладка, а не препятствие.
        const obstacles: LabelBBox[] = [];
        for (let i = 0; i < this.labels.length; i++) {
            const other = this.labels[i];
            if (other.hiddenByPriority || !other._bbox) continue;
            if (other.source.getLabelType() === 'polygon-curved') continue;
            obstacles.push(other._bbox);
        }
        for (const lbl of this._overlapFree) {
            if (lbl._bbox && !lbl.hiddenByPriority) obstacles.push(lbl._bbox);
        }

        for (let i = 0; i < this.labels.length; i++) {
            const label = this.labels[i];
            const src = label.source as any;
            if (src.getLabelType() !== 'polygon-curved') continue;
            const zb = src.getTextZoomBounds();
            if (zoom < zb.min || zoom > zb.max || !src.isVisible()) {
                label._polyLayout = null;
                label._polyFallback = null;
                label.hiddenByPriority = true;
                continue;
            }
            if (src.setPolygonObstacles) src.setPolygonObstacles(obstacles);
            const layout = src.getPolygonCharLayout ? src.getPolygonCharLayout() : null;
            if (layout) {
                label._polyLayout = layout;
                label._polyFallback = null;
                label.hiddenByPriority = false;
            } else {
                // Внутри не помещается — откат на точку (если она есть), иначе пустота.
                label._polyLayout = null;
                label._polyFallback = src.getPolygonFallbackPosition
                    ? src.getPolygonFallbackPosition() : null;
                label.hiddenByPriority = label._polyFallback == null;
            }
        }
    }

    /** Рендер polygon-curved: буквы по раскладке, при откате — текст в точке. */
    _applyPolygonCurvedLabel(label: Label, shouldBeVisible: boolean): void {
        const src = label.source as any;
        const layout = label._polyLayout;
        const fb = label._polyFallback;

        if (!shouldBeVisible || (!layout && !fb)) {
            if (label.element.style.display !== 'none') this._setLabelVisible(label, false);
            this._clearLineChars(label);
            return;
        }

        if (layout) {
            // Буквы хранятся в мировых координатах и проецируются заново каждый
            // кадр (как line-curved): при панораме/повороте они остаются на своих
            // местах в мире. Раскладку пересчитываем только в тихом состоянии.
            const flat: CharLayout[] = [];
            for (const line of layout.lines) {
                // Экранные точки строки в текущей камере.
                const pts: Array<{ x: number; y: number } | null> = line.map((c: any) =>
                    c.worldBase && src._worldCharToScreen ? src._worldCharToScreen(c) : { x: c.x, y: c.y });
                const n = line.length;
                for (let k = 0; k < n; k++) {
                    const c: any = line[k];
                    const s = pts[k];
                    if (!s) continue; // буква за камерой/вне кадра — пропускаем
                    // Касательная по широкому окну (не по соседним буквам): при сильном
                    // наклоне камеры база между соседями слишком коротка, и угол «дрожит».
                    const win = Math.max(1, Math.min(3, n - 1));
                    let lo = k - win, hi = k + win;
                    while (lo > 0 && !pts[lo]) lo--;
                    while (hi < n - 1 && !pts[hi]) hi++;
                    const a = pts[lo] ?? s;
                    const b = pts[hi] ?? s;
                    let dx = b.x - a.x, dy = b.y - a.y;
                    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) { dx = 1; dy = 0; }
                    const angle = Math.atan2(dy, dx) * 180 / Math.PI;
                    flat.push({ char: c.char, x: s.x, y: s.y, w: c.w, angle });
                }
            }
            this._renderLineChars(label, flat);
            label.element.style.transform = 'translate3d(0,0,0)';
            this._setLabelVisible(label, true);
            return;
        }

        // Откат: обычная точечная подпись.
        this._clearLineChars(label);
        const fbPos = fb as LabelScreenPoint;
        const a = this._computeAnchor(label, 0, null);
        const transform = `translate3d(${fbPos.x + a.dx + a.offX}px, ${fbPos.y + a.dy + a.offY}px, 0)`;
        if (label.element.__lastTransform !== transform) {
            label.element.style.transform = transform;
            label.element.__lastTransform = transform;
        }
        this._setLabelVisible(label, true);
    }

    _placeLineLabels(zoom: number): void {
        const lineLabels: Label[] = [];
        for (let i = 0; i < this.labels.length; i++) {
            const label = this.labels[i];
            const src = label.source;
            if (src.getLabelType() !== 'line-curved') continue;
            const zb = src.getTextZoomBounds();
            if (zoom < zb.min || zoom > zb.max) { label.hiddenByPriority = true; continue; }
            if (!src.isVisible()) { label.hiddenByPriority = true; continue; }
            lineLabels.push(label);
        }
        lineLabels.sort((a, b) => {
            const ap = a.source.getPriority ? a.source.getPriority() : 0;
            const bp = b.source.getPriority ? b.source.getPriority() : 0;
            return bp - ap;
        });
        for (let i = 0; i < lineLabels.length; i++) {
            const lbl = lineLabels[i];
            const src = lbl.source;

            let chosen: LineCandidate | null = null;
            if (lbl._chosenT != null) {
                const keep = src.getCandidateAtT!(lbl._chosenT);
                if (keep && !this._collidesWithGrid(keep.bbox, lbl)) chosen = keep;
            }

            if (!chosen) {
                const candidates = src.getCandidates!();
                for (let j = 0; j < candidates.length; j++) {
                    const c = candidates[j];
                    if (!this._collidesWithGrid(c.bbox, lbl)) { chosen = c; break; }
                }
            }

            if (chosen) {
                lbl._bbox = chosen.bbox;
                this._gridIndex.insert(chosen.bbox, lbl);
                lbl.hiddenByPriority = false;

                if (lbl._chosenT == null) {
                    lbl._chosenT = chosen.t;
                    lbl._chosenIsFlipped = chosen.isFlipped;
                    lbl._pendingChosenT = null;
                    lbl._pendingChosenIsFlipped = false;
                } else {
                    const sameAsCurrent =
                        lbl._chosenT === chosen.t &&
                        lbl._chosenIsFlipped === chosen.isFlipped;
                    const sameAsPending =
                        lbl._pendingChosenT != null &&
                        lbl._pendingChosenT === chosen.t &&
                        lbl._pendingChosenIsFlipped === chosen.isFlipped;

                    if (sameAsCurrent) {
                        lbl._pendingChosenT = null;
                        lbl._pendingChosenIsFlipped = false;
                    } else if (sameAsPending) {
                        // уже ждём
                    } else {
                        lbl._pendingChosenT = chosen.t;
                        lbl._pendingChosenIsFlipped = chosen.isFlipped;
                    }
                }
            } else {
                lbl._pendingChosenT = null;
                lbl._pendingChosenIsFlipped = false;
                lbl._bbox = null;
                lbl.hiddenByPriority = true;
            }
        }
    }

    _applyTransforms(): void {
        const zoom = this.map.continuousZoom;
        const culling = this.cullEnabled && this._cullSet !== null;
        if (culling && this._cullFading.length) {
            // Снимаем из хвоста уже погашенные подписи: их fade завершён.
            this._cullFading = this._cullFading.filter(
                (l) => l._hideTimeout != null || (l.element && l.element.style.display !== 'none'));
        }
        const scan: Label[] = culling ? this._cullActive : this.labels;
        const tail: Label[] = culling ? this._cullFading : [];
        // Неотсекаемые подписи (линейные 'line', line-curved, polygon-curved и прочие
        // источники без _tmSkipped) пулом не покрываются: раньше в режиме отсева они
        // не попадали в этот цикл вообще — не получали transform и не показывались.
        const rest: Label[] = culling ? this._uncullableLabels() : [];
        const total = scan.length + tail.length + rest.length;

        for (let i = 0; i < total; i++) {
            const label = i < scan.length
                ? scan[i]
                : (i < scan.length + tail.length
                    ? tail[i - scan.length]
                    : rest[i - scan.length - tail.length]);
            const src = label.source;
            const type = src.getLabelType();
            const isCurved = isCurvedType(type);

            const zb = src.getTextZoomBounds();
            const sourceVisible = src.isVisible() && zoom >= zb.min && zoom <= zb.max;
            let shouldBeVisible = sourceVisible && !label.hiddenByPriority;

            // «Тихая» подпись, у которой нет раскладки, видимой быть не может —
            // иначе ниже мы бы включили её, не поставив transform. Для line-curved это
            // сброс _chosenT после гашения (см. ветку isFullyHidden ниже): без этой
            // проверки подпись воскрешалась на нулевом transform и через кадр гасла
            // снова, мигая во время и сразу после движения камеры. Для точечных
            // подписей условие всегда ложно: у них раскладки нет в принципе.
            if (!isCurved && shouldBeVisible && !label._needsMeasure) {
                if (type === 'line' && label.rect == null) shouldBeVisible = false;
            }

            // ── Фаза скрытия ───────────────────────────────────────────
            // Если подпись должна быть невидимой — запускаем fade-out один
            // раз, но НЕ пропускаем transform ниже: пока идёт fade-out,
            // подпись должна продолжать следовать за якорем, иначе она
            // «залипает» на краю экрана при панорамировании.
            if (!shouldBeVisible) {
                const el = label.element;
                const isFadingOut = label._hideTimeout != null;
                const isFullyHidden = !isFadingOut && el.style.display === 'none';

                if (isFullyHidden) {
                    if (isCurved) {
                        label._chosenT = null;
                        label._chosenIsFlipped = false;
                        label._pendingChosenT = null;
                        label._pendingChosenIsFlipped = false;
                    }
                    continue;
                }

                if (!isFadingOut) {
                    if (isCurved && label._pendingChosenT != null) {
                        label._pendingChosenT = null;
                        label._pendingChosenIsFlipped = false;
                    }
                    this._setLabelVisible(label, false);
                }
            }

            // ── Полигоны внутри (polygon-curved) ───────────────────────
            if (type === 'polygon-curved') {
                this._applyPolygonCurvedLabel(label, shouldBeVisible);
                continue;
            }

            // ── Кривые (line-curved) ───────────────────────────────────
            if (isCurved) {
                let inTransition = false;

                if (shouldBeVisible && label._pendingChosenT != null) {
                    const el = label.element;
                    const fadeOutDone = label._hideTimeout == null && el.style.display === 'none';
                    if (!fadeOutDone) {
                        if (label._hideTimeout == null) this._setLabelVisible(label, false);
                        inTransition = true;
                    } else {
                        label._chosenT = label._pendingChosenT;
                        label._chosenIsFlipped = label._pendingChosenIsFlipped;
                        label._pendingChosenT = null;
                        label._pendingChosenIsFlipped = false;
                    }
                }

                if (label._chosenT == null) {
                    if (shouldBeVisible) this._setLabelVisible(label, false);
                    continue;
                }

                const charLayout = src.getCharLayoutAtT!(label._chosenT, label._chosenIsFlipped);

                if (charLayout) {
                    this._renderLineChars(label, charLayout);

                    const data = src._getScreenData?.();
                    if (data) {
                        const anchorPx = src._tToPx!(data, label._chosenT);
                        const anchor = src._samplePx!(data, anchorPx);
                        if (anchor) label._lastAnchor = anchor;
                    }

                    if (shouldBeVisible && !inTransition) this._setLabelVisible(label, true);
                    continue;
                }

                // Раскладки нет (полилиния временно вне кадра / пересчёт),
                // старые буквы НЕ должны оставаться на экране: иначе они
                // «призраком» висят в прежних местах до следующего пересчёта.
                if (shouldBeVisible && !inTransition) this._setLabelVisible(label, false);
                this._clearLineChars(label);
                label._lastAnchor = null;
                continue;
            }

            // ── Точечные и обычные линии ───────────────────────────────
            let pos: LabelScreenPoint | null | undefined;
            if (type === 'line') pos = src.getScreenPositionAt!(label.t);
            else                 pos = src.getScreenPosition!();

            // Точка за пределами холста — подпись уходит из кадра: помечаем её скрытой по приоритету,
            // иначе shouldBeVisible=true вернёт opacity=1 на следующем кадре и подпись залипнет у края.
            // Только для подписей, которые не пересчитывают раскладку каждый кадр (линии, кривые):
            // точечная подпись получает новую позицию в Marker._update на том же кадре, и «залипания»
            // у края у неё не бывает. Помечать её здесь нельзя: при панорамировании/повороте точка
            // уезжает за край, помечается скрытой, а снять пометку может только следующий проход
            // раскладки — до него подпись пропадает на всё время движения камеры.
            if (pos && type !== 'point' && !this._inCanvas(pos)) {
                label.hiddenByPriority = true;
                pos = null;
            }

            if (!pos) {
                // Как до 987fa77: если подпись не должна показываться — гасим мгновенно,
                // чтобы она не «прилипла» к краю в устаревшей точке; иначе — обычный fade-out.
                // _forceHide здесь рвал подпись с проходящим fade-in и давал мерцание
                // у точечных подписей при движении камеры.
                if (!shouldBeVisible) {
                    this._forceHide(label);
                    continue;
                }
                this._setLabelVisible(label, false);
                continue;
            }

            const rotation = type === 'line' ? src.getScreenAngleAt!(label.t) : 0;
            const a = this._computeAnchor(label, rotation, label._chosenAnchor);
            const { dx, dy, offX, offY } = a;
            const top = pos.y + dy + offY;

            let transform = `translate3d(${pos.x + dx + offX}px, ${top}px, 0)`;
            if (type === 'line' && src.getPlacement?.() === 'along') {
                transform += ` rotate(${rotation}deg)`;
            }
            if (label.element.__lastTransform !== transform) {
                label.element.style.transform = transform;
                label.element.__lastTransform = transform;
            }

            if (shouldBeVisible) this._setLabelVisible(label, true);
        }
    }
}
