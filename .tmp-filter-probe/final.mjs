import { compileFilterExpression as c, FilterSyntaxError } from '../js/FilterExpression.js';
import { compileObjectFilter } from '../js/GeojsonUtils.js';

const feat = (props, geom = 'Polygon', id) => ({ type: 'Feature', id, geometry: { type: geom }, properties: props });
const f1 = feat({ name: 'Moscow', population: 12000, type: 'city', tags: null });
const f2 = feat({ name: 'Tula', population: 500, type: 'town' }, 'Point');
const f3 = feat({ type: 'village', 'name:ru': 'Село' }, 'LineString', 42);

let fail = 0;
const eq = (label, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fail++; console.log((ok ? 'OK  ' : 'FAIL') + ' ' + label + (ok ? '' : `  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`)); };
const run = (expr) => [f1, f2, f3].map(f => c(expr)(f));

eq('population > 1000',                    run('population > 1000'),                 [true, false, false]);
eq("type = 'city' (одиночный =)",          run("type = 'city'"),                     [true, false, false]);
eq("type != 'city'",                       run("type != 'city'"),                    [false, true, true]);
eq("type in ('city','town')",              run("type in ('city','town')"),           [true, true, false]);
eq("type !in ('city','town')",             run("type !in ('city','town')"),          [false, false, true]);
eq('name !== undefined (поле есть/нет)',   run('name !== undefined'),                [true, true, false]);
eq('has(name)',                            run('has(name)'),                         [true, true, false]);
eq("геометрия geometry === 'Point'",       run("geometry === 'Point'"),              [false, true, false]);
eq('geometryType LineString',              run("geometryType === 'LineString'"),    [false, false, true]);
eq('feature.id === 42',                    run('feature.id === 42'),                 [false, false, true]);
eq("tags === null",                        run('tags === null'),                     [true, false, false]);
eq("'name:ru' === 'Село' (поле с :)",      run("'name:ru' === 'Село'"),              [false, false, false]);

// Синтаксические ошибки — исключение, а не тихий false
let thrown = false;
try { c('population >'); } catch (e) { thrown = e instanceof FilterSyntaxError; }
eq('ошибка синтаксиса → FilterSyntaxError', thrown, true);

// Объектный фильтр не затронут
const obj = compileObjectFilter({ type: 'city' });
eq('compileObjectFilter без изменений',    [obj(f1), obj(f2)],                       [true, false]);

console.log(fail ? `\nПровалов: ${fail}` : '\nФинальная проверка собранного js: всё совпало');
