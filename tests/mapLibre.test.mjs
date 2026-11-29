// Тесты интерпретатора MapLibre Style Spec (src/styles/mapLibre).
// Запуск: node --test tests/mapLibre.test.mjs
// Модуль подгружается из транспилированной копии в dist-test/ (см. scripts/build-mapLibre-tests.mjs).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
    evaluateExpression,
    evaluateFilter,
    normalizeFilter,
    parseColor,
    parseStyle,
    withApiKey,
    ExpressionError,
    StyleParseError,
} from '../dist-test/mapLibre/index.js';

const ctx = (properties = {}, zoom = 10, geometryType = 3) => ({ properties, zoom, geometryType });

describe('get / has / zoom / geometry-type', () => {
    test('get возвращает свойство фичи', () => {
        assert.equal(evaluateExpression(['get', 'name'], ctx({ name: 'Ocean' })), 'Ocean');
    });
    test('get отсутствующего ключа — undefined', () => {
        assert.equal(evaluateExpression(['get', 'x'], ctx({})), undefined);
    });
    test('has проверяет наличие ключа, даже если значение null', () => {
        assert.equal(evaluateExpression(['has', 'x'], ctx({ x: null })), true);
        assert.equal(evaluateExpression(['has', 'x'], ctx({})), false);
    });
    test('zoom возвращает текущий зум', () => {
        assert.equal(evaluateExpression(['zoom'], ctx({}, 7.5)), 7.5);
    });
    test('geometry-type по коду MVT', () => {
        assert.equal(evaluateExpression(['geometry-type'], ctx({}, 10, 1)), 'Point');
        assert.equal(evaluateExpression(['geometry-type'], ctx({}, 10, 2)), 'LineString');
        assert.equal(evaluateExpression(['geometry-type'], ctx({}, 10, 3)), 'Polygon');
    });
});

describe('interpolate / step — как в ocean-v4 (zoom-зависимые цвета и ширины)', () => {
    // "fill-color": ["interpolate", ["linear"], ["zoom"], 0, "hsl(210,62%,78%)", 6, "hsl(211, 93%, 88%)"]
    test('linear interpolate цвета между стопами 0 и 6 (середина)', () => {
        const expr = ['interpolate', ['linear'], ['zoom'], 0, 'hsl(210,62%,78%)', 6, 'hsl(211, 93%, 88%)'];
        const c = evaluateExpression(expr, ctx({}, 3));
        const [r, g, b] = parseColor(c);
        assert.ok(r >= 0 && g >= 0 && b >= 0 && r <= 255 && g <= 255 && b <= 255);
    });
    test('interpolate ниже первого стопа — значение первого стопа', () => {
        const expr = ['interpolate', ['linear'], ['zoom'], 2, 10, 6, 20];
        assert.equal(evaluateExpression(expr, ctx({}, 0)), 10);
    });
    test('interpolate выше последнего стопа — значение последнего', () => {
        const expr = ['interpolate', ['linear'], ['zoom'], 2, 10, 6, 20];
        assert.equal(evaluateExpression(expr, ctx({}, 12)), 20);
    });
    test('linear: точная середина числового отрезка', () => {
        const expr = ['interpolate', ['linear'], ['zoom'], 0, 0, 10, 100];
        assert.equal(evaluateExpression(expr, ctx({}, 5)), 50);
    });
    test('exponential: при base=1 совпадает с linear', () => {
        const linear = ['interpolate', ['linear'], ['zoom'], 0, 0, 10, 100];
        const exp1 = ['interpolate', ['exponential', 1], ['zoom'], 0, 0, 10, 100];
        assert.equal(evaluateExpression(exp1, ctx({}, 5)), evaluateExpression(linear, ctx({}, 5)));
    });
    test('exponential: base=2 даёт не линейную середину', () => {
        const expr = ['interpolate', ['exponential', 2], ['zoom'], 0, 0, 10, 100];
        const mid = evaluateExpression(expr, ctx({}, 5));
        assert.ok(mid < 50, `ожидалось < 50, получено ${mid}`);
    });
    // "line-width": ["interpolate", ["linear"], ["zoom"], 4, ["match", ...], 8, ...] — вложенные выражения
    test('interpolate с вложенным выражением в стопе', () => {
        const expr = ['interpolate', ['linear'], ['zoom'],
            4, ['match', ['get', 'class'], 'river', 0.75, 0],
            8, 1];
        assert.equal(evaluateExpression(expr, ctx({ class: 'river' }, 4)), 0.75);
        assert.equal(evaluateExpression(expr, ctx({ class: 'lake' }, 4)), 0);
    });
    test('step: значение по порогам', () => {
        const expr = ['step', ['zoom'], 1, 5, 2, 10, 3];
        assert.equal(evaluateExpression(expr, ctx({}, 0)), 1);
        assert.equal(evaluateExpression(expr, ctx({}, 5)), 2);
        assert.equal(evaluateExpression(expr, ctx({}, 12)), 3);
    });
    test('interpolate без стопов — ошибка', () => {
        assert.throws(() => evaluateExpression(['interpolate', ['linear'], ['zoom']], ctx()), ExpressionError);
    });
    test('неизвестный тип интерполяции — ошибка', () => {
        assert.throws(() => evaluateExpression(['interpolate', ['bogus'], ['zoom'], 0, 0, 1, 1], ctx({}, 0.5)), ExpressionError);
    });
});

describe('match / case / coalesce', () => {
    // "text-color": ["match", ["get", "class"], "Trench", "hsl(200, 87%, 79%)", "hsl(210, 87%, 15%)"]
    test('match со строковой меткой', () => {
        const expr = ['match', ['get', 'class'], 'Trench', 'A', 'B'];
        assert.equal(evaluateExpression(expr, ctx({ class: 'Trench' })), 'A');
        assert.equal(evaluateExpression(expr, ctx({ class: 'Other' })), 'B');
    });
    test('match со списком меток', () => {
        const expr = ['match', ['get', 'class'], ['lake', 'pond'], 'water', 'land'];
        assert.equal(evaluateExpression(expr, ctx({ class: 'pond' })), 'water');
        assert.equal(evaluateExpression(expr, ctx({ class: 'forest' })), 'land');
    });
    test('match со значением-числом (depth как в ocean-v4)', () => {
        // ["match", ["get","depth"], [-250,-200], true, false]
        const expr = ['match', ['get', 'depth'], [-250, -200], true, false];
        assert.equal(evaluateExpression(expr, ctx({ depth: -200 })), true);
        assert.equal(evaluateExpression(expr, ctx({ depth: -500 })), false);
    });
    test('match без значения по умолчанию при несовпадении — ошибка', () => {
        // ["match", x, 'a', 1] — пары есть, fallback нет
        assert.throws(() => evaluateExpression(['match', ['get', 'x'], 'a', 1], ctx({ x: 'b' })), ExpressionError);
    });
    test('match с fallback возвращает его при несовпадении', () => {
        assert.equal(evaluateExpression(['match', ['get', 'x'], 'a', 1, 'fb'], ctx({ x: 'b' })), 'fb');
    });
    test('case выбирает первое истинное условие', () => {
        const expr = ['case', ['==', ['get', 'a'], 1], 'one', ['==', ['get', 'a'], 2], 'two', 'other'];
        assert.equal(evaluateExpression(expr, ctx({ a: 2 })), 'two');
        assert.equal(evaluateExpression(expr, ctx({ a: 9 })), 'other');
    });
    test('coalesce берёт первое не-null значение (name:en → name из ocean-v4)', () => {
        const expr = ['coalesce', ['get', 'name:en'], ['get', 'name']];
        assert.equal(evaluateExpression(expr, ctx({ name: 'Atlantic' })), 'Atlantic');
        assert.equal(evaluateExpression(expr, ctx({ 'name:en': 'Atlantic EN', name: 'Atlantic' })), 'Atlantic EN');
    });
});

describe('сравнение, логика и строки', () => {
    test('== и != для строк и чисел', () => {
        assert.equal(evaluateExpression(['==', ['get', 'a'], 1], ctx({ a: 1 })), true);
        assert.equal(evaluateExpression(['!=', ['get', 'a'], 1], ctx({ a: 2 })), true);
    });
    test('< > на числах', () => {
        assert.equal(evaluateExpression(['<', ['get', 'rank'], 10], ctx({ rank: 3 })), true);
        assert.equal(evaluateExpression(['>=', ['get', 'rank'], 10], ctx({ rank: 3 })), false);
    });
    test('сравнение разных типов: < даёт false, а не падение', () => {
        assert.equal(evaluateExpression(['<', ['get', 'a'], 5], ctx({ a: 'x' })), false);
    });
    test('in со списком литералов (плоский вариант)', () => {
        assert.equal(evaluateExpression(['in', ['get', 'class'], 'a', 'b'], ctx({ class: 'b' })), true);
        assert.equal(evaluateExpression(['in', ['get', 'class'], 'a', 'b'], ctx({ class: 'c' })), false);
    });
    test('in с ["literal", [...]]', () => {
        const expr = ['in', ['get', 'class'], ['literal', ['a', 'b']]];
        assert.equal(evaluateExpression(expr, ctx({ class: 'a' })), true);
    });
    test('!in — инверсия in', () => {
        assert.equal(evaluateExpression(['!in', ['get', 'class'], 'a'], ctx({ class: 'b' })), true);
    });
    test('all / any / ! ', () => {
        assert.equal(evaluateExpression(['all', true, true], ctx()), true);
        assert.equal(evaluateExpression(['any', false, true], ctx()), true);
        assert.equal(evaluateExpression(['!', true], ctx()), false);
    });
    test('concat строит подпись из полей (как Undersea labels в ocean-v4)', () => {
        const expr = ['concat', ['get', 'name'], ' ', ['get', 'class']];
        assert.equal(evaluateExpression(expr, ctx({ name: 'Mariana', class: 'Trench' })), 'Mariana Trench');
    });
    test('concat пропускает null/undefined как пустую строку', () => {
        assert.equal(evaluateExpression(['concat', ['get', 'x'], 'y'], ctx({})), 'y');
    });
    test('to-number приводит строку-число', () => {
        assert.equal(evaluateExpression(['to-number', ['get', 'rank']], ctx({ rank: '7' })), 7);
    });
    test('to-number не-число — ошибка', () => {
        assert.throws(() => evaluateExpression(['to-number', ['get', 'x']], ctx({ x: 'abc' })), ExpressionError);
    });
    test('литерал-массив без оператора остаётся массивом', () => {
        assert.deepEqual(evaluateExpression([1, 2, 3], ctx()), [1, 2, 3]);
    });
    test('неизвестный оператор — ExpressionError', () => {
        assert.throws(() => evaluateExpression(['no-such-op', 1], ctx()), ExpressionError);
    });
});

describe('parseColor', () => {
    test('hex #rrggbb и #rgb', () => {
        assert.deepEqual(parseColor('#ff0000'), [255, 0, 0, 1]);
        assert.deepEqual(parseColor('#0f0'), [0, 255, 0, 1]);
    });
    test('rgb и rgba', () => {
        assert.deepEqual(parseColor('rgb(10, 20, 30)'), [10, 20, 30, 1]);
        assert.deepEqual(parseColor('rgba(10, 20, 30, 0.5)'), [10, 20, 30, 0.5]);
    });
    test('hsl задаёт чистый красный при 0 градусов', () => {
        assert.deepEqual(parseColor('hsl(0, 100%, 50%)'), [255, 0, 0, 1]);
    });
    test('нераспознанный формат — null', () => {
        assert.equal(parseColor('not-a-color'), null);
    });
});

describe('фильтры: legacy и expression формы', () => {
    // Фильтры из ocean-v4: ["==", ["geometry-type"], "LineString"], ["==", "depth", -50]
    test('legacy ["==", "key", value] эквивалентен expression-форме', () => {
        const legacy = ['==', 'depth', -50];
        const modern = ['==', ['get', 'depth'], -50];
        assert.deepEqual(normalizeFilter(legacy), modern);
        assert.equal(evaluateFilter(legacy, ctx({ depth: -50 })), true);
        assert.equal(evaluateFilter(legacy, ctx({ depth: -100 })), false);
    });
    test('["==", ["geometry-type"], "LineString"] отбирает линии', () => {
        const f = ['==', ['geometry-type'], 'LineString'];
        assert.equal(evaluateFilter(f, ctx({}, 10, 2)), true);
        assert.equal(evaluateFilter(f, ctx({}, 10, 3)), false);
    });
    test('["all", ...] с вложенными any/has (как Water в ocean-v4)', () => {
        const f = ['all',
            ['==', ['geometry-type'], 'Polygon'],
            ['any', ['==', ['get', 'covered'], false], ['!', ['has', 'covered']]],
        ];
        assert.equal(evaluateFilter(f, ctx({ covered: false }, 10, 3)), true);
        assert.equal(evaluateFilter(f, ctx({}, 10, 3)), true);
        assert.equal(evaluateFilter(f, ctx({ covered: true }, 10, 3)), false);
    });
    test('["none", ...] через normalizeFilter', () => {
        const f = ['none', ['==', 'class', 'x']];
        assert.equal(evaluateFilter(f, ctx({ class: 'y' })), true);
        assert.equal(evaluateFilter(f, ctx({ class: 'x' })), false);
    });
    test('legacy ["has", key] и ["!has", key]', () => {
        assert.equal(evaluateFilter(['has', 'name'], ctx({ name: 'a' })), true);
        assert.equal(evaluateFilter(['!has', 'name'], ctx({})), true);
    });
    test('отсутствующий фильтр пропускает всё', () => {
        assert.equal(evaluateFilter(undefined, ctx()), true);
    });
    test('ошибка выражения в фильтре отбрасывает фичу, а не бросает', () => {
        assert.equal(evaluateFilter(['no-such-op', 1], ctx()), false);
    });
});

describe('withApiKey', () => {
    test('добавляет ключ к URL без параметров', () => {
        assert.equal(withApiKey('https://a/x.json', 'K'), 'https://a/x.json?key=K');
    });
    test('добавляет ключ через & если уже есть параметры', () => {
        assert.equal(withApiKey('https://a/x?v=1', 'K'), 'https://a/x?v=1&key=K');
    });
    test('не дублирует уже присутствующий ключ', () => {
        assert.equal(withApiKey('https://a/x?key=OLD', 'NEW'), 'https://a/x?key=OLD');
    });
    test('без ключа URL не меняется', () => {
        assert.equal(withApiKey('https://a/x', undefined), 'https://a/x');
    });
    test('кодирует спецсимволы ключа', () => {
        assert.equal(withApiKey('https://a/x', 'a b'), 'https://a/x?key=a%20b');
    });
});

describe('parseStyle', () => {
    const minimal = {
        version: 8,
        name: 'Ocean',
        sources: {
            maptiler_planet_v4: { type: 'vector', url: 'https://api.maptiler.com/tiles/v4/tiles.json' },
            ocean_rgb: { type: 'raster-dem', url: 'https://api.maptiler.com/tiles/ocean-rgb/tiles.json' },
        },
        layers: [
            { id: 'Background', type: 'background', paint: { 'background-color': 'hsl(212, 93%, 88%)' } },
            { id: 'Water', type: 'fill', source: 'maptiler_planet_v4', 'source-layer': 'water',
              filter: ['==', ['geometry-type'], 'Polygon'] },
        ],
        glyphs: 'https://api.maptiler.com/fonts/{fontstack}/{range}.pbf',
        sprite: 'https://api.maptiler.com/sprites/general/sprite',
    };

    test('разбирает минимальный стиль и сохраняет порядок слоёв', () => {
        const p = parseStyle(minimal, { apiKey: 'K' });
        assert.equal(p.version, 8);
        assert.deepEqual(p.layers.map((l) => l.id), ['Background', 'Water']);
        assert.equal(p.layers[1].index, 1);
        assert.equal(p.layers[1].sourceLayer, 'water');
    });
    test('подставляет apiKey во все URL: sources, glyphs, sprite', () => {
        const p = parseStyle(minimal, { apiKey: 'K' });
        assert.equal(p.sources.maptiler_planet_v4.url, 'https://api.maptiler.com/tiles/v4/tiles.json?key=K');
        assert.equal(p.glyphs, 'https://api.maptiler.com/fonts/{fontstack}/{range}.pbf?key=K');
        assert.equal(p.sprite, 'https://api.maptiler.com/sprites/general/sprite?key=K');
    });
    test('без apiKey URL остаются как в исходнике', () => {
        const p = parseStyle(minimal);
        assert.equal(p.sources.maptiler_planet_v4.url, 'https://api.maptiler.com/tiles/v4/tiles.json');
    });
    test('сохраняет исходный объект источника в raw', () => {
        const p = parseStyle(minimal);
        assert.equal(p.sources.ocean_rgb.raw.type, 'raster-dem');
    });
    test('версия не 8 — ошибка', () => {
        assert.throws(() => parseStyle({ ...minimal, version: 7 }), StyleParseError);
    });
    test('слой ссылается на несуществующий source — ошибка', () => {
        const bad = { ...minimal, layers: [{ id: 'X', type: 'fill', source: 'nope' }] };
        assert.throws(() => parseStyle(bad), /не объявлен/);
    });
    test('повторяющийся id слоя — ошибка', () => {
        const bad = { ...minimal, layers: [{ id: 'A', type: 'background' }, { id: 'A', type: 'background' }] };
        assert.throws(() => parseStyle(bad), /повторяющийся/);
    });
    test('слой без type — ошибка', () => {
        const bad = { ...minimal, layers: [{ id: 'A' }] };
        assert.throws(() => parseStyle(bad), /type/);
    });
    test('пустой style без source/layers разбирается', () => {
        const p = parseStyle({ version: 8 });
        assert.deepEqual(p.layers, []);
        assert.deepEqual(p.sources, {});
    });
});
