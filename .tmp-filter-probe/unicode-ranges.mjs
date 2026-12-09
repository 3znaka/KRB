import { readFileSync } from 'node:fs';
import { compileFilterExpression as c, FilterSyntaxError } from '../js/FilterExpression.js';
import { pickStyleRange, resolveStyle, expandDiagramFields, resolveColorMapValue } from '../js/GeojsonUtils.js';

const load = (f) => JSON.parse(readFileSync(new URL('../data/' + f, import.meta.url), 'utf8')).features;
const pts = load('point.geojson');
let fail = 0;
const check = (label, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log((ok ? 'OK  ' : 'FAIL') + ' ' + label + (ok ? '' : `  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`)); };

// ── 1. Unicode-идентификаторы в фильтре
const elfCount = (expr) => pts.filter(c(expr)).length;
const quoted = elfCount('nation."Эльфы" > 50000');
const bare   = elfCount('nation.Эльфы > 50000');
check('nation.Эльфы без кавычек = с кавычками', bare, quoted);
check('nation.Эльфы без кавычек > 0', bare > 0, true);
check('кириллическое поле: тип = город', elfCount("тип === 'город'"), 0); // поля 'тип' нет — 0, без ошибки
check('кириллический идентификатор не ломает парсер', (() => { try { c('имя === 1'); return 'ok'; } catch { return 'err'; } })(), 'ok');
check('латиница по-прежнему работает', elfCount("type === 'город'") > 0, true);
check('смешанные ключи: nation.Люди и prom."Машиностроение"', elfCount('nation.Люди > 100000 && prom."Машиностроение" > 5') >= 0, true);

// Идентификатор не может начинаться с цифры
try { c('1nation > 0'); check('цифра в начале — ошибка', 'no-throw', 'FilterSyntaxError'); }
catch (e) { check('цифра в начале — ошибка', e instanceof FilterSyntaxError, true); }

// ── 2. ranges в стиле
const RANGES = [
    { min: 0,      max: 100000, color: '#aaaaaa', width: 1 },
    { min: 100000, max: 300000, color: '#3388ff', width: 3 },
    { min: 300000,              color: '#ff3300', width: 5 },
];
check('pickStyleRange 50000 → первый диапазон', pickStyleRange(RANGES, 50000)?.color, '#aaaaaa');
check('pickStyleRange граница 100000 → min включён', pickStyleRange(RANGES, 100000)?.color, '#3388ff');
check('pickStyleRange 999999 → открытый max', pickStyleRange(RANGES, 999999)?.color, '#ff3300');
check('pickStyleRange строка-число', pickStyleRange(RANGES, '150000')?.color, '#3388ff');
check('pickStyleRange нечисловое → null', pickStyleRange(RANGES, 'abc'), null);
check('pickStyleRange пустая строка → null', pickStyleRange(RANGES, ''), null);
check('pickStyleRange undefined → null', pickStyleRange(RANGES, undefined), null);

// resolveStyle: точное значение > диапазон > default
const style = {
    by: 'population',
    point: {
        ranges: RANGES,
        cases: { '337368': { color: '#exact' } },
        default: { color: '#def' },
    },
};
check('resolveStyle: точное значение побеждает диапазон', resolveStyle(style, { population: '337368' }, 'point')?.color, '#exact');
check('resolveStyle: строка-число попадает в диапазон', resolveStyle(style, { population: '150000' }, 'point')?.color, '#3388ff');
check('resolveStyle: нет совпадения → default', resolveStyle(style, { population: 'abc' }, 'point')?.color, '#def');

// Без ranges — прежнее поведение не меняется
const legacy = { by: 'class', line: { cases: { 'Основные': { color: 'x' } }, default: { color: 'd' } } };
check('без ranges: точное совпадение', resolveStyle(legacy, { class: 'Основные' }, 'line')?.color, 'x');
check('без ranges: default', resolveStyle(legacy, { class: 'Other' }, 'line')?.color, 'd');

// ── 3. colorMap не изменился
const colorMap = { 'nation.Эльфы': '#f1c40f' };
check('colorMap nation.Эльфы по-прежнему работает', expandDiagramFields(['nation'], pts[0].properties, colorMap).find(s => s.label === 'Эльфы')?.color, '#f1c40f');
check('colorMap min/max по-прежнему работает', resolveColorMapValue([{ min: 0, max: 5, color: 'a' }], 3), 'a');

console.log(fail ? `\nПровалов: ${fail}` : '\nВсе проверки пройдены');
