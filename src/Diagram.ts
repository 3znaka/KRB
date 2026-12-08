// Diagram.ts
import { Marker, type MarkerOptions, type LonLat } from './Marker.js';
import type { Polygon } from './Polygon.js';
import {
    type DiagramData, type DiagramRenderParams, type DiagramTypeDefinition,
    type DiagramScaleInfo,
    getDiagramType,
    unitPxFromValuePerPx, valuePerPxFromUnitPx,
} from './DiagramTypes.js';

import type { DiagramOrientation, LabelPosition } from './DiagramTypes.js';

export interface DiagramOptions extends Omit<MarkerOptions, 'iconUrl' | 'iconSize' | 'anchor'> {
    /**
     * @desc Тип картодиаграммы. Для круговой — 'pie'.
     * @type string
     * @default -
     * @required
     */
    type: string;
    /**
     * @desc Сегменты диаграммы: по одному объекту на сектор.
     * @type DiagramData[]
     * @default -
     * @required
     */
    data: DiagramData[];
    /**
     * @desc Масштаб диаграммы в пикселях на единицу величины. Смысл зависит от типа.
     * @applies { pie: "Радиус круга в пикселях: r = sqrt(сумма величин) · unitPx.", bar: "Высота самого длинного столбика в пикселях: h = значение · unitPx.", circle: "Диаметр круга в пикселях: d = 2 · sqrt(значение) · unitPx.", cube: "Ребро куба в пикселях: a = cbrt(значение) · unitPx.", coin: "Радиус монеты в пикселях: r = sqrt(номинал) · unitPx.", vienna: "Сторона квадрата сетки в пикселях; величина одного квадрата задаётся unitValue.", vienna_cubes: "Сторона квадрата сетки в пикселях; величина одного кубика задаётся unitValue." }
     * @type number
     * @default 1
     * @unit px
     */
    unitPx?: number;
    /**
     * @desc Альтернатива unitPx: сколько единиц величины укладывается в 1 пиксель.
     * Взаимоисключающе с unitPx.
     * @type number
     * @default -
     */
    valuePerPx?: number;
    /**
     * @desc Ориентация диаграммы.
     * @applies { bar: "Направление столбиков: 'vertical' — вертикальные, 'horizontal' — горизонтальные." }
     * @type 'horizontal' | 'vertical'
     * @default -
     */
    orientation?: DiagramOrientation;
    /**
     * @desc Ширина столбика в пикселях.
     * @applies { bar: "Ширина каждого столбика по поперечной оси в пикселях." }
     * @type number
     * @default -
     * @unit px
     */
    barWidth?: number;
    /**
     * @desc Промежуток между элементами диаграммы в пикселях.
     * @type number
     * @default -
     * @unit px
     */
    gap?: number;
    /**
     * @desc Внутренний отступ вокруг диаграммы в пикселях.
     * @type number
     * @default 4
     * @unit px
     */
    padding?: number;
    /**
     * @desc Цвет обводки секторов.
     * @type string
     * @default '#333'
     */
    stroke?: string;
    /** @deprecated Используйте `stroke`. */
    strokeColor?: string;
    /**
     * @desc Толщина обводки секторов в пикселях.
     * @type number
     * @default 1
     * @unit px
     */
    width?: number;
    /** @deprecated Используйте `width`. */
    strokeWidth?: number;
    /**
     * @desc Подпись диаграммы. Выводится DOM-подписью рядом с диаграммой, не обрезается.
     * @type string
     * @default ''
     */
    label?: string;
    /**
     * @desc Расположение подписи относительно диаграммы.
     * @type 'top' | 'bottom' | 'left' | 'right' | 'inside'
     * @default 'bottom'
     */
    labelPosition?: LabelPosition;
    /**
     * @desc Шрифт подписи в формате CSS.
     * @type string
     * @default '11px sans-serif'
     */
    labelFont?: string;
    /**
     * @desc Цвет подписи.
     * @type string
     * @default '#222'
     */
    labelColor?: string;
    /**
     * @desc Величина одного элемента диаграммы.
     * @applies { vienna: "Величина, которую представляет один квадрат сетки." }
     * @type number
     * @default -
     */
    unitValue?: number;
    /**
     * @desc Максимум колонок при раскладке.
     * @applies { vienna: "Максимальное число колонок сетки; лишние элементы переносятся на следующую строку." }
     * @type number
     * @default -
     */
    maxCols?: number;
    /**
     * @desc Форма элементов.
     * @applies { vienna: "Форма ячеек сетки: квадраты или кружки.", coin: "Форма монет: круги или квадраты." }
     * @type 'square' | 'circle'
     * @default -
     */
    shape?: 'square' | 'circle';
    /**
     * @desc Показывать сумму величин рядом с диаграммой.
     * @type boolean
     * @default false
     */
    showTotal?: boolean;
    /**
     * @desc Функция форматирования суммы, например с разделителями разрядов.
     * @type (total: number) => string
     * @default -
     */
    totalFormat?: (total: number) => string;
    /**
     * @desc Шрифт суммы в формате CSS.
     * @type string
     * @default -
     */
    totalFont?: string;
    /**
     * @desc Цвет подложки суммы.
     * @type string
     * @default -
     */
    totalBg?: string;
    /**
     * @desc Цвет текста суммы.
     * @type string
     * @default -
     */
    totalColor?: string;
    /**
     * @desc Цвет рамки подложки суммы.
     * @type string
     * @default -
     */
    totalBorder?: string;
    /**
     * @desc Проекция объёмных диаграмм.
     * @applies { vienna: "Проекция 3D-кубиков: косоугольная (oblique) или изометрическая (isometric)." }
     * @type 'oblique' | 'isometric'
     * @default -
     */
    projection?: 'oblique' | 'isometric';
    /**
     * @desc Номиналы монет для способа разменной монеты.
     * @type number[]
     * @default -
     */
    coins?: number[];
    /**
     * @desc Размеры сегментов, заданные вручную.
     * @type number[]
     * @default -
     */
    segmentSizes?: number[];
    /**
     * @desc Полигон, к которому привязана диаграмма. Ставится слоем GeoJSONLayer.
     * @type Polygon | null
     * @default null
     */
    parentPolygon?: Polygon | null;
    /**
     * @desc Скрывать диаграмму, если она не помещается в видимую часть полигона.
     * Диаграмма при этом не масштабируется.
     * @type boolean
     * @default true
     */
    fitToPolygon?: boolean;
    /**
     * @desc Порог показа при fitToPolygon: доля видимой части полигона, которую может
     * занять диаграмма. 1 — только если вписывается целиком.
     * @type number
     * @default 0.5
     */
    minScreenScale?: number;
}

const DIAGRAM_PRIORITY_BASE = 1e6;

export class Diagram extends Marker {
    private _typeName: string;
    private _type: DiagramTypeDefinition;
    private _data: DiagramData[];
    private _params: DiagramRenderParams;
    private _width: number;
    private _height: number;
    private _dpr: number;
    private _canvas: HTMLCanvasElement;
    private _ctx: CanvasRenderingContext2D;
    private _parentPolygon: Polygon | null;
    private _fitToPolygon: boolean;
    private _minScreenScale: number;

    /** Заданный valuePerPx, пересчитываемый при смене типа. */
    private _valuePerPxInput: number | null = null;

    constructor(options: DiagramOptions) {
        const dpr = (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1;
        const type = getDiagramType(options.type);

        // Резолв unitPx: явный unitPx > valuePerPx (через scaleKind) > 1
        let unitPx: number;
        if (typeof options.unitPx === 'number') {
            unitPx = options.unitPx;
        } else if (typeof options.valuePerPx === 'number') {
            unitPx = unitPxFromValuePerPx(type.scaleKind, options.valuePerPx);
        } else {
            unitPx = 1;
        }

        const params: DiagramRenderParams = {
            data: options.data,
            width: 0, height: 0, dpr,
            unitPx,
            orientation: options.orientation,
            barWidth: options.barWidth,
            gap: options.gap,
            padding: options.padding,
            strokeColor: options.stroke ?? options.strokeColor,
            strokeWidth: options.width ?? options.strokeWidth,
            label: options.label,
            labelPosition: options.labelPosition,
            labelFont: options.labelFont,
            labelColor: options.labelColor,
            coins: options.coins,
            unitValue: options.unitValue,
            maxCols: options.maxCols,
            shape: options.shape,
            showTotal: options.showTotal,
            totalFormat: options.totalFormat,
            totalFont: options.totalFont,
            totalBg: options.totalBg,
            totalColor: options.totalColor,
            totalBorder: options.totalBorder,
            projection: options.projection,
            segmentSizes: options.segmentSizes,
        };

        const size = type.computeSize(params);
        params.width  = size.width;
        params.height = size.height;

        // Подпись диаграммы выводится DOM-подписью маркера (title), а НЕ на канвасе:
        // иначе она обрезалась бы по размеру диаграммы. label — алиас title.
        // titleOffset здесь НЕ задаём: смещение подписи задаётся в getTitleOffset()
        // и не должно попадать в измерение якоря иконки (иначе точка привязки
        // диаграммы уезжает вверх вместе с ростом подписи).
        const domTitle = options.title ?? options.label ?? '';
        super({
            ...options,
            title: domTitle,
            iconUrl: null,
            iconSize: [size.width, size.height],
            anchor: size.anchor ?? [0.5, 0.5],
            clusterable: false,
        });

        this._typeName = options.type;
        this._type     = type;
        this._data     = options.data;
        this._params   = params;
        this._width    = size.width;
        this._height   = size.height;
        this._dpr      = dpr;
        this._parentPolygon = options.parentPolygon ?? null;
        this._fitToPolygon  = options.fitToPolygon ?? !!options.parentPolygon;
        this._minScreenScale = options.minScreenScale ?? 0.5;

        // Запоминаем, что именно пользователь задал
        if (typeof options.unitPx !== 'number' && typeof options.valuePerPx === 'number') {
            this._valuePerPxInput = options.valuePerPx;
        }

        this._canvas = document.createElement('canvas');
        this._applyCanvasSize();
        this._canvas.style.display = 'block';
        this._canvas.style.pointerEvents = 'auto';
        this._ctx = this._canvas.getContext('2d')!;
        this._redraw();
    }

    // ── Контракт TextManager ────────────────────────────────────────
    override getIcon(): {
        name: string;
        anchor: [number, number];
        cssStyle: Record<string, any>;
    } {
        return {
            name: 'diagram',
            anchor: this.getAnchor(),
            cssStyle: {
                _element: this._canvas,
                display: 'block',
                width:  `${this._width}px`,
                height: `${this._height}px`,
                pointerEvents: 'auto',
                cursor: 'pointer',
            },
        };
    }

    override getPriority(): number {
        return DIAGRAM_PRIORITY_BASE + this.getIconPriority();
    }

    // =================================================================
    // Геттеры и Сеттеры
    // =================================================================

    /**
     * @desc Возвращает текущий тип картодиаграммы.
     * @returns Название типа, например 'pie'.
     * @example console.log({obj}.getType());
     */
    getType(): string { return this._typeName; }

    /**
     * @desc Меняет тип картодиаграммы и перерисовывает её.
     * @param name Название типа, например 'bar' или 'pie'.
     * @returns this для цепочки вызовов.
     * @example {obj}.setType('bar');
     */
    setType(name: string): this {
        if (this._typeName === name) return this;
        this._typeName = name;
        this._type = getDiagramType(name);
        // Если пользователь задавал valuePerPx — пересчитываем под новый scaleKind
        if (this._valuePerPxInput != null) {
            this._params.unitPx = unitPxFromValuePerPx(this._type.scaleKind, this._valuePerPxInput);
        }
        this._recompute();
        return this;
    }

    /**
     * @desc Возвращает копию сегментов диаграммы.
     * @returns Массив сегментов `{ name, value, color? }`.
     * @example console.log({obj}.getData());
     */
    getData(): DiagramData[] { return this._data.map(d => ({ ...d })); }

    /**
     * @desc Заменяет сегменты диаграммы и перерисовывает её.
     * @param data Новые сегменты: массив `{ name, value, color? }`.
     * @returns this для цепочки вызовов.
     * @example {obj}.setData([{ name: 'A', value: 60 }, { name: 'B', value: 40 }]);
     */
    setData(data: DiagramData[]): this {
        this._data = data;
        this._params.data = data;
        this._recompute();
        return this;
    }

    /**
     * @desc Возвращает текущий масштаб диаграммы.
     * @returns Пикселей на единицу значения; для пая — радиус на sqrt(суммы).
     * @example console.log({obj}.getUnitPx());
     */
    getUnitPx(): number { return this._params.unitPx; }

    /**
     * @desc Задаёт масштаб диаграммы в пикселях на единицу значения.
     * @param px Новый масштаб; значения ≤ 0 игнорируются.
     * @returns this для цепочки вызовов.
     * @example {obj}.setUnitPx(0.02);
     */
    setUnitPx(px: number): this {
        if (!(px > 0)) return this;
        this._valuePerPxInput = null;   // явный unitPx отменяет «семантический» вход
        if (this._params.unitPx === px) return this;
        this._params.unitPx = px;
        this._recompute();
        return this;
    }

    /** «1 px [размерность] = N ед.» для текущего типа. */
    /**
     * @desc Возвращает масштаб как количество единиц величины на 1 пиксель.
     * @returns Единиц величины, приходящихся на пиксель.
     * @example console.log({obj}.getValuePerPx());
     */
    getValuePerPx(): number {
        return valuePerPxFromUnitPx(this._type.scaleKind, this._params.unitPx);
    }
    /**
     * @desc Задаёт масштаб через количество единиц величины на 1 пиксель.
     * @param v Единиц величины на пиксель; значения ≤ 0 игнорируются.
     * @returns this для цепочки вызовов.
     * @example {obj}.setValuePerPx(22000);
     */
    setValuePerPx(v: number): this {
        if (!(v > 0)) return this;
        this._valuePerPxInput = v;
        this._params.unitPx = unitPxFromValuePerPx(this._type.scaleKind, v);
        this._recompute();
        return this;
    }

    /** Описание масштаба для легенды или null. */
    /**
     * @desc Возвращает описание масштаба для легенды.
     * @returns Описание масштаба или null, если способ его не поддерживает.
     * @example console.log({obj}.getScaleInfo());
     */
    getScaleInfo(): DiagramScaleInfo | null {
        return this._type.describeScale?.(this._params) ?? null;
    }

    getOrientation(): DiagramOrientation | undefined { return this._params.orientation; }
    setOrientation(o: DiagramOrientation): this {
        if (this._params.orientation === o) return this;
        this._params.orientation = o;
        this._recompute();
        return this;
    }

    getBarWidth(): number | undefined { return this._params.barWidth; }
    setBarWidth(w: number): this {
        if (this._params.barWidth === w) return this;
        this._params.barWidth = w;
        this._recompute();
        return this;
    }

    getGap(): number | undefined { return this._params.gap; }
    setGap(g: number): this {
        if (this._params.gap === g) return this;
        this._params.gap = g;
        this._recompute();
        return this;
    }

    /**
     * @desc Возвращает внутренний отступ вокруг диаграммы.
     * @returns Отступ в пикселях или undefined.
     * @example console.log({obj}.getPadding());
     */
    getPadding(): number | undefined { return this._params.padding; }

    /**
     * @desc Меняет внутренний отступ вокруг диаграммы.
     * @param p Отступ в пикселях.
     * @returns this для цепочки вызовов.
     * @example {obj}.setPadding(6);
     */
    setPadding(p: number): this {
        if (this._params.padding === p) return this;
        this._params.padding = p;
        this._recompute();
        return this;
    }

    /**
     * @desc Возвращает цвет обводки секторов.
     * @returns Цвет в формате CSS или undefined.
     * @example console.log({obj}.getStrokeColor());
     */
    getStrokeColor(): string | undefined { return this._params.strokeColor; }

    /**
     * @desc Меняет цвет обводки секторов.
     * @param c Цвет в формате CSS.
     * @returns this для цепочки вызовов.
     * @example {obj}.setStrokeColor('#333');
     */
    setStrokeColor(c: string): this {
        if (this._params.strokeColor === c) return this;
        this._params.strokeColor = c;
        this._recompute();
        return this;
    }

    /**
     * @desc Возвращает толщину обводки секторов.
     * @returns Толщина в пикселях или undefined.
     * @example console.log({obj}.getStrokeWidth());
     */
    getStrokeWidth(): number | undefined { return this._params.strokeWidth; }

    /**
     * @desc Меняет толщину обводки секторов.
     * @param w Толщина в пикселях.
     * @returns this для цепочки вызовов.
     * @example {obj}.setStrokeWidth(2);
     */
    setStrokeWidth(w: number): this {
        if (this._params.strokeWidth === w) return this;
        this._params.strokeWidth = w;
        this._recompute();
        return this;
    }

    // ── Подпись ──
    // label — алиас DOM-подписи маркера (title): хранится в _params и выводится
    // через TextManager, поэтому не обрезается по размеру канваса.
    /**
     * @desc Возвращает подпись диаграммы.
     * @returns Текст подписи или undefined.
     * @example console.log({obj}.getLabel());
     */
    getLabel(): string | undefined { return this._params.label; }

    /**
     * @desc Меняет подпись диаграммы. Подпись выводится DOM-подписью рядом с диаграммой.
     * @param l Новый текст подписи.
     * @returns this для цепочки вызовов.
     * @example {obj}.setLabel('Состав населения');
     */
    setLabel(l: string | undefined): this {
        if (this._params.label === l) return this;
        this._params.label = l;
        this.setTitle(l ?? '');
        return this;
    }

    /**
     * @desc Возвращает расположение подписи относительно диаграммы.
     * @returns 'top', 'bottom', 'left', 'right' или 'inside'.
     * @example console.log({obj}.getDiagramLabelPosition());
     */
    getDiagramLabelPosition(): LabelPosition | undefined { return this._params.labelPosition; }

    /**
     * @desc Меняет расположение подписи относительно диаграммы.
     * @param p Новое положение подписи.
     * @returns this для цепочки вызовов.
     * @example {obj}.setDiagramLabelPosition('top');
     */
    setDiagramLabelPosition(p: LabelPosition | undefined): this {
        if (this._params.labelPosition === p) return this;
        this._params.labelPosition = p;
        // Смещение подписи вычисляет getTitleOffset() по this._params.labelPosition;
        // DOM-подпись обновляется на следующем кадре TextManager.
        this._refreshLabel?.();
        return this;
    }

    /**
     * @desc Возвращает шрифт подписи в формате CSS.
     * @returns Строка шрифта или undefined.
     * @example console.log({obj}.getLabelFont());
     */
    getLabelFont(): string | undefined { return this._params.labelFont; }

    /**
     * @desc Меняет шрифт подписи.
     * @param f Шрифт в формате CSS, например '12px sans-serif'.
     * @returns this для цепочки вызовов.
     * @example {obj}.setLabelFont('12px sans-serif');
     */
    setLabelFont(f: string | undefined): this {
        if (this._params.labelFont === f) return this;
        this._params.labelFont = f;
        this._recompute();
        return this;
    }

    /**
     * @desc Возвращает цвет подписи.
     * @returns Цвет в формате CSS или undefined.
     * @example console.log({obj}.getLabelColor());
     */
    getLabelColor(): string | undefined { return this._params.labelColor; }

    /**
     * @desc Меняет цвет подписи.
     * @param c Цвет в формате CSS.
     * @returns this для цепочки вызовов.
     * @example {obj}.setLabelColor('#222');
     */
    setLabelColor(c: string | undefined): this {
        if (this._params.labelColor === c) return this;
        this._params.labelColor = c;
        this._recompute();
        return this;
    }

    // ── Венский способ ──
    getUnitValue(): number | undefined { return this._params.unitValue; }
    setUnitValue(u: number | undefined): this {
        if (this._params.unitValue === u) return this;
        this._params.unitValue = u;
        this._recompute();
        return this;
    }

    getMaxCols(): number | undefined { return this._params.maxCols; }
    setMaxCols(m: number | undefined): this {
        if (this._params.maxCols === m) return this;
        this._params.maxCols = m;
        this._recompute();
        return this;
    }

    getShape(): 'square' | 'circle' | undefined { return this._params.shape; }
    setShape(s: 'square' | 'circle' | undefined): this {
        if (this._params.shape === s) return this;
        this._params.shape = s;
        this._recompute();
        return this;
    }

    /**
     * @desc Возвращает признак показа суммы величин.
     * @returns true, если сумма показывается.
     * @example console.log({obj}.getShowTotal());
     */
    getShowTotal(): boolean | undefined { return this._params.showTotal; }

    /**
     * @desc Включает или выключает показ суммы величин рядом с диаграммой.
     * @param s true — показывать сумму.
     * @returns this для цепочки вызовов.
     * @example {obj}.setShowTotal(true);
     */
    setShowTotal(s: boolean | undefined): this {
        if (this._params.showTotal === s) return this;
        this._params.showTotal = s;
        this._recompute();
        return this;
    }

    /**
     * @desc Возвращает функцию форматирования суммы.
     * @returns Функция `(total) => string` или undefined.
     * @example console.log({obj}.getTotalFormat());
     */
    getTotalFormat(): ((total: number) => string) | undefined { return this._params.totalFormat; }

    /**
     * @desc Задаёт функцию форматирования суммы, например с разделителями разрядов.
     * @param f Функция `(total) => string` или undefined.
     * @returns this для цепочки вызовов.
     * @example {obj}.setTotalFormat((t) => t.toLocaleString('ru-RU'));
     */
    setTotalFormat(f: ((total: number) => string) | undefined): this {
        this._params.totalFormat = f;
        this._recompute();
        return this;
    }

    /**
     * @desc Возвращает шрифт суммы.
     * @returns Шрифт в формате CSS или undefined.
     * @example console.log({obj}.getTotalFont());
     */
    getTotalFont(): string | undefined { return this._params.totalFont; }

    /**
     * @desc Меняет шрифт суммы.
     * @param f Шрифт в формате CSS.
     * @returns this для цепочки вызовов.
     * @example {obj}.setTotalFont('11px sans-serif');
     */
    setTotalFont(f: string | undefined): this {
        if (this._params.totalFont === f) return this;
        this._params.totalFont = f;
        this._recompute();
        return this;
    }

    /**
     * @desc Возвращает цвет подложки суммы.
     * @returns Цвет в формате CSS или undefined.
     * @example console.log({obj}.getTotalBg());
     */
    getTotalBg(): string | undefined { return this._params.totalBg; }

    /**
     * @desc Меняет цвет подложки суммы.
     * @param c Цвет в формате CSS.
     * @returns this для цепочки вызовов.
     * @example {obj}.setTotalBg('rgba(255,255,255,0.8)');
     */
    setTotalBg(c: string | undefined): this {
        if (this._params.totalBg === c) return this;
        this._params.totalBg = c;
        this._recompute();
        return this;
    }

    /**
     * @desc Возвращает цвет текста суммы.
     * @returns Цвет в формате CSS или undefined.
     * @example console.log({obj}.getTotalColor());
     */
    getTotalColor(): string | undefined { return this._params.totalColor; }

    /**
     * @desc Меняет цвет текста суммы.
     * @param c Цвет в формате CSS.
     * @returns this для цепочки вызовов.
     * @example {obj}.setTotalColor('#222');
     */
    setTotalColor(c: string | undefined): this {
        if (this._params.totalColor === c) return this;
        this._params.totalColor = c;
        this._recompute();
        return this;
    }

    /**
     * @desc Возвращает цвет рамки подложки суммы.
     * @returns Цвет в формате CSS или undefined.
     * @example console.log({obj}.getTotalBorder());
     */
    getTotalBorder(): string | undefined { return this._params.totalBorder; }

    /**
     * @desc Меняет цвет рамки подложки суммы.
     * @param c Цвет в формате CSS.
     * @returns this для цепочки вызовов.
     * @example {obj}.setTotalBorder('#999');
     */
    setTotalBorder(c: string | undefined): this {
        if (this._params.totalBorder === c) return this;
        this._params.totalBorder = c;
        this._recompute();
        return this;
    }

    // ── Vienne Cubes & Bar Segments ──
    getProjection(): 'oblique' | 'isometric' | undefined { return this._params.projection; }
    setProjection(p: 'oblique' | 'isometric' | undefined): this {
        if (this._params.projection === p) return this;
        this._params.projection = p;
        this._recompute();
        return this;
    }

    getCoins(): number[] | undefined { return this._params.coins; }
    setCoins(c: number[] | undefined): this {
        this._params.coins = c;
        this._recompute();
        return this;
    }

    getSegmentSizes(): number[] | undefined { return this._params.segmentSizes; }
    setSegmentSizes(s: number[] | undefined): this {
        this._params.segmentSizes = s;
        this._recompute();
        return this;
    }

    // ── Полигон и Fit ──
    /**
     * @desc Возвращает полигон, к которому привязана диаграмма.
     * @returns Полигон или null.
     * @example console.log({obj}.getParentPolygon());
     */
    getParentPolygon(): Polygon | null { return this._parentPolygon; }

    /**
     * Клик по умолчанию: диаграмма может стоять не в исходной точке, поэтому
     * для диаграммы полигона — fitTo к bounds полигона-владельца, а не к позиции маркера.
     */
    protected override _defaultClickAction(): void {
        const poly = this._parentPolygon;
        if (poly && this._map) {
            this._map.fitTo(poly);
            return;
        }
        super._defaultClickAction();
    }
    setParentPolygon(p: Polygon | null): this {
        this._parentPolygon = p;
        return this;
    }

    /**
     * Диаграмма, привязанная к полигону, стоит в точке подписи полигона
     * (она ищется по видимой части — см. Polygon._updateDiagramAnchorIfStable).
     * Так диаграмма не уезжает за кадр и не расходится с подписью.
     */
    override getScreenPosition(): { x: number; y: number } | null {
        // Скрытую диаграмму не позиционируем: иначе её DOM-подпись (title) остаётся
        // на экране «оторванной» от карты, когда сама диаграмма ушла за кадр
        // или не помещается в полигон по fitToPolygon. _isVisible выставляет
        // Diagram._update на каждом кадре.
        if (!this._isVisible) return null;
        const poly = this._parentPolygon;
        if (poly && typeof (poly as any).getDiagramScreenPosition === 'function') {
            // С полигоном позиция только подтверждённая (внутри полигона) — иначе не показываем.
            return (poly as any).getDiagramScreenPosition() ?? null;
        }
        return super.getScreenPosition();
    }

    /**
     * @desc Возвращает текущий флаг подгонки под полигон.
     * @returns true, если диаграмма скрывается при нехватке места.
     * @example console.log({obj}.getFitToPolygon());
     */
    getFitToPolygon(): boolean { return this._fitToPolygon; }

    /**
     * @desc Включает или выключает скрытие диаграммы, не поместившейся в полигон.
     * @param f true — скрывать, если диаграмма не помещается.
     * @returns this для цепочки вызовов.
     * @example {obj}.setFitToPolygon(false);
     */
    setFitToPolygon(f: boolean): this {
        this._fitToPolygon = f;
        return this;
    }

    /**
     * @desc Возвращает порог показа диаграммы относительно видимой части полигона.
     * @returns Доля видимой части, которую может занять диаграмма.
     * @example console.log({obj}.getMinScreenScale());
     */
    getMinScreenScale(): number { return this._minScreenScale; }

    /**
     * @desc Задаёт порог показа диаграммы относительно видимой части полигона.
     * @param s Доля видимой части полигона (0–1).
     * @returns this для цепочки вызовов.
     * @example {obj}.setMinScreenScale(1);
     */
    setMinScreenScale(s: number): this {
        this._minScreenScale = s;
        return this;
    }

    getCanvas(): HTMLCanvasElement { return this._canvas; }

    /**
     * Габариты DOM-подписи диаграммы на экране: смещение центра подписи от точки
     * привязки и её полуразмеры. Нужны, чтобы подпись полигона не наезжала на
     * текст диаграммы (диаграмма с label занимает больше места, чем одна иконка).
     * null — подписи нет.
     */
    getTitleFootprint(): { dx: number; dy: number; halfW: number; halfH: number } | null {
        const lbl = (this as any)._textLabel;
        if (!lbl || !this.getText?.()) return null;
        const w = Number(lbl.width) || 0;
        const h = Number(lbl.height) || 0;
        if (!(w > 0) || !(h > 0)) {
            // Ещё не измерена: оцениваем по шрифту и длине строки.
            const fs = 12;
            return { dx: 0, dy: this._height / 2 + fs, halfW: String(this.getText()).length * fs * 0.3, halfH: fs };
        }
        // Иконка в контейнере стоит от его верха; подпись — ниже (labelPosition: bottom).
        return { dx: 0, dy: h / 2, halfW: w / 2, halfH: h / 2 };
    }

    /**
     * Смещение DOM-подписи относительно иконки диаграммы.
     *
     * Возвращаем [0, 0]: контейнер подписи сам добавляет текстовую строку рядом
     * с иконкой, и любое дополнительное смещение сдвигает её вместе с иконкой
     * (точка привязки диаграммы уезжает вверх). Пользовательский `titleOffset`
     * если задан — уважаем, он применяется только к тексту.
     */
    override getTitleOffset(): [number, number] {
        const user = (this as any)._userTitleOffset as [number, number] | null;
        return user ?? [0, 0];
    }

    // ── Универсальный setStyle (для обратной совместимости) ──
    setStyle(patch: Partial<Pick<DiagramRenderParams,
        'barWidth'|'gap'|'padding'|'strokeColor'|'strokeWidth'>>): this {
        Object.assign(this._params, patch);
        this._recompute();
        return this;
    }

    // =================================================================
    // Логика обновления
    // =================================================================

    override _update(map?: any): void {
        if (this._parentPolygon && !this._parentPolygon.isVisible()) {
            this._applyHidden();
            return;
        }
        if (this._parentPolygon && this._fitToPolygon) {
            const bbox = (this._parentPolygon as any).getScreenBBox?.();
            if (!bbox || bbox.width < 1 || bbox.height < 1) {
                this._applyHidden();
                return;
            }
            // Диаграмма НЕ масштабируется: если натуральный размер не помещается
            // в видимую часть полигона — она просто скрывается. minScreenScale
            // задаёт порог: 0.5 — показываем, если диаграмма занимает не более
            // половины видимой части; 1 — только если вписывается целиком.
            const scale = Math.min(bbox.width / this._width, bbox.height / this._height);
            if (scale < this._minScreenScale) {
                this._applyHidden();
                return;
            }
        }
        // Диаграмма у полигона стоит в ТОЧКЕ ПОДПИСИ полигона, а не в визуальном
        // центре: иначе при выносе центра за кадр диаграмма пропадала бы, хотя
        // видимая часть полигона на экране есть. Проверки видимости по центроиду
        // (в Marker._update) здесь не применяем.
        if (this._parentPolygon) {
            const m = this._map;
            // Диаграмма — в СВОЕЙ точке (центр видимой части), отдельной от подписи.
            const pos = (this._parentPolygon as any).getDiagramScreenPosition?.();
            if (!m || !pos) {
                this._applyHidden();
                return;
            }
            (this as any)._lastScreenPos = pos;
            (this as any)._isVisible = true;
            return;
        }
        super._update(map);
    }

    private _recompute(): void {
        const size = this._type.computeSize(this._params);
        if (size.width !== this._width || size.height !== this._height) {
            this._width  = size.width;
            this._height = size.height;
            this._params.width  = size.width;
            this._params.height = size.height;
            this._applyCanvasSize();
            this.setIconSize([size.width, size.height]);
            if (size.anchor) this.setAnchor(size.anchor);
        }
        this._redraw();
        this._refreshLabel(true);
    }

    private _applyCanvasSize(): void {
        this._canvas.width  = Math.max(1, Math.round(this._width  * this._dpr));
        this._canvas.height = Math.max(1, Math.round(this._height * this._dpr));
        this._canvas.style.width  = `${this._width}px`;
        this._canvas.style.height = `${this._height}px`;
    }

    private _redraw(): void {
        const ctx = this._ctx;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this._canvas.width, this._canvas.height);
        ctx.scale(this._dpr, this._dpr);
        this._type.render(ctx, this._params);
    }
}