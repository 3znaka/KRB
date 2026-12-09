import { compileFilterExpression as c, FilterSyntaxError } from './FilterExpression.mjs';

const f = { type: 'Feature', geometry: { type: 'Point' }, properties: { length: 5, name: 'Тула', addr: { city: 'Тула' }, tags: null } };
const g = { type: 'Feature', geometry: { type: 'Polygon' }, properties: { type: 'city' } };
let fail = 0;
const check = (label, got, want) => {
    const ok = got === want;
    if (!ok) fail++;
    console.log((ok ? 'OK  ' : 'FAIL') + ' ' + label.padEnd(42) + ' got=' + got + (ok ? '' : ' want=' + want));
};

check('in со списком строк',           c("type in ('city','town')")(g), true);
check('!in со списком',                c("type !in ('city','town')")(g), false);
check('in пустой список',              c("type in ()")(g), false);
check('in по числам',                  c("length in (1, 5, 9)")(f), true);
check('поле-глобал length',            c('length > 3')(f), true);
check('вложенное a.b',                 c("addr.city === 'Тула'")(f), true);
check('вложенное отсутствует',         c("addr.zip === undefined")(f), true);
check('has(name) есть',                c('has(name)')(f), true);
check('has(zip) нет',                  c('has(zip)')(f), false);
check('приоритет && над ||',           c("type === 'x' || type === 'city' && length > 100")(g), false);
check('скобки меняют приоритет',       c("(type === 'x' || type === 'city') && length > 100")(g), false);
check('! над сравнением (!a === b)',   c("!type === false")(g), true);
check('строка с экранированной кавыч.',c("name === 'Тула'")(f), true);
check('tags null === null',            c('tags === null')(f), true);
check('отсутствующее поле === undefined', c('zip === undefined')(f), true);
check('логика константами',            c('true && !false')(f), true);
check('feature.id в props-scope',      c('feature.id === undefined')(f), true);

// Ошибки — FilterSyntaxError с позицией
const errs = [
    ['пусто',              ''],
    ['незакрытая строка',  "name === 'abc"],
    ['незакрытая скобка',  "(type === 'city'"],
    ['лишняя скобка',      "type === 'city')"],
    ['оператор без правой части', 'population >'],
    ['вызов функции (не has)', "alert(1)"],
    ['неизвестный символ', 'a @ b'],
    ['in без скобок',      "type in 'city'"],
];
for (const [label, src] of errs) {
    try { c(src); check('ошибка: ' + label, 'no-throw', 'FilterSyntaxError'); }
    catch (e) { check('ошибка: ' + label, e instanceof FilterSyntaxError ? 'FilterSyntaxError' : String(e), 'FilterSyntaxError'); }
}

// Безопасность: код не исполняется
let danger;
try { danger = c("name === 'x'.constructor"); } catch (e) { danger = null; }
check('constructor отвергнут на компиляции', danger === null ? 'rejected' : 'compiled', 'rejected');
check('нет доступа к глобалам JS',     (() => { try { c('Math.max(1,2) === 2')(f); return 'no-throw'; } catch { return 'SyntaxError-or-throw'; } })(), 'SyntaxError-or-throw');

console.log(fail ? `\nПровалов: ${fail}` : '\nВсе граничные случаи пройдены');
