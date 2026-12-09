import { readFileSync } from 'node:fs';
import { compileFilterExpression as c } from '../js/FilterExpression.js';

const load = (f) => JSON.parse(readFileSync(new URL('../data/' + f, import.meta.url), 'utf8')).features;

const cases = {
    'point.geojson': [
        ['(нет фильтра)',                 null],
        ['population > 500000',           'population > 500000'],
        ["type === 'город'",              "type === 'город'"],
        ["adm_group in ('Города','Деревни')", "adm_group in ('Города','Деревни')"],
        ['name !== undefined',            'name !== undefined'],
        ['has(prom)',                     'has(prom)'],
        ["nation === 'Эльфы'",            "nation === 'Эльфы'"],
        ["nation in ('Эльфы','Люди')",    "nation in ('Эльфы','Люди')"],
        ['zzz === undefined',             'zzz === undefined'],
        ['population >',                  'population >'],
    ],
    'polygon.geojson': [
        ["type === 'область'",            "type === 'область'"],
        ['population > 300000',           'population > 300000'],
        ["name === 'Салищевская'",        "name === 'Салищевская'"],
        ["nation === 'Люди'",             "nation === 'Люди'"],
    ],
    'line.geojson': [
        ["class === 'Автомагистрали'",    "class === 'Автомагистрали'"],
        ["geometryType === 'MultiLineString'", "geometryType === 'MultiLineString'"],
    ],
    'continent.geojson': [
        ['population > 10000000',         'population > 10000000'],
        ["geometryType === 'MultiPolygon'", "geometryType === 'MultiPolygon'"],
    ],
};

for (const [file, list] of Object.entries(cases)) {
    const feats = load(file);
    console.log(`\n== ${file} (${feats.length} фич)`);
    for (const [label, expr] of list) {
        if (expr === null) { console.log(`  ${label.padEnd(40)} → ${feats.length}`); continue; }
        try {
            const pred = c(expr);
            const n = feats.filter(f => pred(f)).length;
            console.log(`  ${label.padEnd(40)} → ${n}`);
        } catch (e) {
            console.log(`  ${label.padEnd(40)} → ОШИБКА: ${e.name}: ${e.message.slice(0, 60)}`);
        }
    }
}

// Типы population в point.geojson
const pts = load('point.geojson');
const types = new Set(pts.map(f => typeof f.properties.population));
console.log('\nтипы population в point.geojson:', [...types]);
console.log('population > 500000 — пример сравнения строки с числом:', '337368' > 500000, '1000000' > 500000);
