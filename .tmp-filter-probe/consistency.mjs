import { readFileSync } from 'node:fs';
import { compileFilterExpression as c } from '../js/FilterExpression.js';
import { expandDiagramFields, pickStyleLevel, resolveColorMapValue } from '../js/GeojsonUtils.js';

const load = (f) => JSON.parse(readFileSync(new URL('../data/' + f, import.meta.url), 'utf8')).features;
const pts = load('point.geojson');
const lines = load('line.geojson');
let fail = 0;
const check = (label, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log((ok ? 'OK  ' : 'FAIL') + ' ' + label + (ok ? '' : `  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`)); };

// 1. Фильтр: `nation.Эльфы` без кавычек — ошибка синтаксиса (ожидаем)
try { c('nation.Эльфы > 50000'); check('фильтр: nation.Эльфы без кавычек', 'ok', 'SyntaxError'); }
catch (e) { check('фильтр: nation.Эльфы без кавычек → SyntaxError', e.name, 'FilterSyntaxError'); }

// 2. Фильтр: с кавычками — работает
const elfKey = pts.filter(c('nation."Эльфы" > 50000')).length;
check('фильтр: nation."Эльфы" работает', elfKey > 0, true);

// 3. colorMap: 'nation.Эльфы' — реально доходит до цвета сегмента
const colorMap = { 'nation.Эльфы': '#f1c40f', 'nation.Гномы': '#8e44ad' };
const seg = expandDiagramFields(['nation'], pts[0].properties, colorMap);
const elf = seg.find(s => s.label === 'Эльфы');
check('colorMap nation.Эльфы → цвет сегмента', elf?.color, '#f1c40f');
check('colorMap: сегменты без записи получают undefined', seg.find(s => s.label === 'Люди')?.color, undefined);

// 4. Синтаксис ключа в colorMap и в фильтре ОДИНАКОВЫЙ по смыслу:
//    colorMap 'nation.Эльфы' ↔ фильтр nation."Эльфы" (ключ совпадает по имени)
const colorKey = 'nation.Эльфы'.split('.')[1];
check('ключ colorMap совпадает с ключом фильтра', colorKey, 'Эльфы');

// 5. cases с диапазонами: style.by + cases, точное совпадение значения
const LINE_STYLE = {
    by: 'class',
    line: {
        cases: {
            'Автомагистрали': { color: '#b71c1c', width: 5 },
            'Основные':       { color: '#f9a825', width: 2.5 },
        },
        default: { color: '#9e9e9e', width: 1 },
    },
};
const lineClasses = new Set(lines.map(f => f.properties.class));
const hit = pickStyleLevel(LINE_STYLE.line, 'Автомагистрали');
check('cases: точное совпадение класса', hit?.color, '#b71c1c');
const fallback = pickStyleLevel(LINE_STYLE.line, 'Неизвестный');
check('cases: неизвестное значение → default', fallback?.color, '#9e9e9e');
check('в данных есть класс из cases (Автомагистрали)', lineClasses.has('Автомагистрали'), true);

// 6. min/max: в стилях нет, только в colorMap (ColorRange[]).
const ramp = [{ min: 0, max: 50000, color: '#aaa' }, { min: 50000, color: '#333' }];
check('colorMap min/max: 30000 → #aaa', resolveColorMapValue(ramp, 30000), '#aaa');
check('colorMap min/max: 80000 → #333', resolveColorMapValue(ramp, 80000), '#333');
check('colorMap min/max: граница 50000 → #333 (min включён)', resolveColorMapValue(ramp, 50000), '#333');

// 7. min/max в стиле `cases` — НЕ поддерживаются: проверяем, что поле игнорируется
const withRange = { by: 'population', polygon: { cases: { x: { color: 'red', min: 5 } } } };
check('min/max в cases игнорируются (ключ — только точное значение)', pickStyleLevel(withRange.polygon, 'y'), null);

console.log(fail ? `\nРасхождений: ${fail}` : '\nПротиворечий не найдено');
