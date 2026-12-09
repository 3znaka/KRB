import { compileFilterExpression as compile } from './FilterExpression.mjs';

const feat = (props, geom = 'Polygon', id) => ({ type: 'Feature', id, geometry: { type: geom }, properties: props });
const f1 = feat({ name: 'Moscow', population: 12000, type: 'city', tags: null });
const f2 = feat({ name: 'Tula', population: 500, type: 'town' }, 'Point');
const f3 = feat({ type: 'village', 'name:ru': 'Село' }, 'LineString', 42);
const feats = { f1, f2, f3 };

const cases = [
    // [label, expr, expected {f1,f2,f3} as booleans or 'THROW']
    ['сравнение >',            'population > 1000',                       { f1: true,  f2: false, f3: false }],
    ['одиночный = как ===',     "type = 'city'",                          { f1: true,  f2: false, f3: false }],
    ['== как ===',              "type == 'city'",                         { f1: true,  f2: false, f3: false }],
    ['!= ',                     "type != 'city'",                         { f1: false, f2: true,  f3: true  }],
    ['&& и ||',                 "population > 1000 || type === 'town'",   { f1: true,  f2: true,  f3: false }],
    ['скобки',                  "(type === 'city' || type === 'town') && population > 100", { f1: true, f2: true, f3: false }],
    ['цепочка || по одному полю', "type === 'city' || type === 'town' || type === 'village'", { f1: true, f2: true, f3: true }],
    ['!',                       "!(type === 'city')",                     { f1: false, f2: true,  f3: true  }],
    ['has через undefined',     "name !== undefined",                     { f1: true,  f2: true,  f3: false }],
    ['null-сравнение',          "tags === null",                          { f1: true,  f2: false, f3: false }],
    ['геометрия',               "geometry === 'Point'",                   { f1: false, f2: true,  f3: false }],
    ['geometryType',            "geometryType === 'LineString'",          { f1: false, f2: false, f3: true  }],
    ['feature.id',              "feature.id === 42",                      { f1: false, f2: false, f3: true  }],
    ['props.явно',              "props.population > 1000",                { f1: true,  f2: false, f3: false }],
    ['поле с двоеточием',       "'name:ru' === 'Село'",                   { f1: false, f2: false, f3: false }],
    ['строка с =',              "name === 'a=b'",                         { f1: false, f2: false, f3: false }],
    ['строка с ||',             "type === 'city||town'",                  { f1: false, f2: false, f3: false }],
    ['в строке === не трогать', "name === 'x === y'",                     { f1: false, f2: false, f3: false }],
    ['пустой фильтр',           "",                                       { f1: 'THROW?', f2: 'THROW?', f3: 'THROW?' }],
    ['синтаксическая ошибка',   "population >",                           { f1: 'THROW?', f2: 'THROW?', f3: 'THROW?' }],
    ['обращение к неизвестной глобали', "alert(1)",                        { f1: 'THROW?', f2: 'THROW?', f3: 'THROW?' }],
    ['ошибка в рантайме',       "tags.length > 0",                        { f1: 'THROW?', f2: 'THROW?', f3: 'THROW?' }],
];

const warns = [];
const origWarn = console.warn;
console.warn = (...a) => warns.push(a.map(String).join(' '));

let pass = 0, fail = 0;
const report = [];
for (const [label, expr, expected] of cases) {
    warns.length = 0;
    let fn, got = {};
    try { fn = compile(expr); } catch (e) { got = { compileError: String(e) }; }
    if (fn) for (const k of Object.keys(feats)) {
        try { got[k] = fn(feats[k]); } catch (e) { got[k] = 'THROW'; }
    }
    const w = warns.length ? ' [warn: ' + warns[0].slice(0, 60) + '…]' : '';
    const exp = expected;
    const ok = Object.keys(exp).every(k => exp[k] === 'THROW?' || exp[k] === got[k]);
    ok ? pass++ : fail++;
    report.push(`${ok ? 'OK  ' : 'DIFF'} ${label.padEnd(34)} ${JSON.stringify(expr)}\n     got=${JSON.stringify(got)}${w}`);
}
console.warn = origWarn;

// Mapbox-эквиваленты для пар «одинаковое условие»
const pairs = [
    ["population > 1000 && type === 'city'", ['all', ['>', 'population', 1000], ['==', 'type', 'city']]],
    ["type in ('city','town')", ['in', 'type', 'city', 'town']],
];
const { mapboxToJsExpr: _m } = {}; console.log(report.join('\n'));
console.log(`\nИтого: ok=${pass}, расхождений=${fail}`);
console.log('\nMapbox → JS:');
for (const [js, mb] of pairs) console.log(' ', JSON.stringify(mb), '\n   →', mapboxToJsExpr(mb), '\n   KRB-запись:', js);

