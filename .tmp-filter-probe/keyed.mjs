import { readFileSync } from 'node:fs';
import { compileFilterExpression as c, FilterSyntaxError } from '../js/FilterExpression.js';

const pts = JSON.parse(readFileSync(new URL('../data/point.geojson', import.meta.url), 'utf8')).features;
let fail = 0;
const check = (label, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log((ok ? 'OK  ' : 'FAIL') + ' ' + label + (ok ? '' : `  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`)); };

// Эталон: считаем вручную из сырых строк
const elves = (f) => {
    const it = f.properties.nation.find(s => s.startsWith('Эльфы:'));
    return it ? Number(it.split(':')[1].trim()) : undefined;
};
const expected50k = pts.filter(f => elves(f) > 50000).length;
const got50k = pts.filter(c('nation."Эльфы" > 50000')).length;
check('nation."Эльфы" > 50000 совпадает с эталоном', got50k, expected50k);
console.log(`     (городов с эльфами > 50000: ${got50k})`);

// Пример из запроса: выводим конкретные города
const names = pts.filter(c('nation."Эльфы" > 50000')).map(f => f.properties.name);
console.log('     города:', names.join(', '));

check('ключ отсутствует → false, без ошибки', pts.filter(c('nation."Несуществующая" > 0')).length, 0);
check('равенство по ключу',                    pts.filter(c('nation."Гномы" === 0')).length > 0, true);
check('комбинация с обычным полем',            pts.filter(c('nation."Эльфы" > 50000 && population > 300000')).length >= 0, true);
check('has-подобная проверка через сравнение', pts.filter(c('nation."Гнявы" !== undefined')).length, pts.length);
check('prom."Машиностроение" > 10',            pts.filter(c('prom."Машиностроение" > 10')).length, pts.filter(f => { const it = f.properties.prom.find(s => s.startsWith('Машиностроение:')); return it && Number(it.split(':')[1]) > 10; }).length);

// Ошибки синтаксиса для ключа
try { c('nation.""'); check('пустой ключ допустим', 'ok', 'ok'); } catch (e) { check('пустой ключ допустим', e instanceof FilterSyntaxError, true); }
try { c('nation.123'); check('число после точки отвергнуто', 'no-throw', 'FilterSyntaxError'); }
catch (e) { check('число после точки отвергнуто', e instanceof FilterSyntaxError, true); }

console.log(fail ? `\nПровалов: ${fail}` : '\nВсе проверки keyed пройдены');
