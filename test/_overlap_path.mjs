/** Путь воркера целиком: processTile на эталонном тайле -> result.buildings[].overlap */
import { readFileSync } from 'node:fs';
const m = await import('file:///C:/GitHub/KRB/js/vectorTileWorkerCode.js');
const src = m.createWorkerCode('data:x', 'data:y');

// Тело воркера: всё после строки импорта библиотек и до конца.
// Убираем объявление let VectorTile... и обработчики сообщений — они не нужны.
let body = src.slice(src.indexOf('let VectorTile, Protobuf, earcut;') + 'let VectorTile, Protobuf, earcut;'.length);
body = body.replace(/\bself\.onmessage\b[^;]*;?/g, '').replace(/^\s*init\(\);\s*$/m, '');

const tpb = await import('file:///C:/GitHub/KRB/js/js_TP/tpb.js');
const earcutMod = await import('file:///C:/GitHub/KRB/js/js_TP/earcut.js');
const defs = await import('file:///C:/GitHub/KRB/js/vectorTileDefaults.js');

// Тело воркера само объявляет DEFAULT_STYLES/LAYER_RENDER_ORDER — параметры не передаём.
const factory = new Function(
    'VectorTile', 'Protobuf', 'earcut',
    body + '\nreturn { processTile, workerStyles };'
);
const api = factory(tpb.VectorTile, tpb.Protobuf, earcutMod.default);

const z = 14, x = 9903, y = 5121;
const buf = await (await fetch(`https://storage.mwsapis.ru/b-winzaf/pbf/${z}/${x}/${y}.pbf`)).arrayBuffer();
const tile = new tpb.VectorTile(new tpb.Protobuf(buf));
const half = 20037508.342789244;
const ts = (2 * half) / (1 << z);

// Стили: без глобуса, 3D включён, buildingEdges включены.
const result = api.processTile(
    tile, z, x, y, ts, ts, half, half, /*is3d*/ true,
    null, null, /*buildingEdges*/ true,
    [], [], 300, 30, /*styleZoom*/ 16, /*globeParams*/ null,
    /*buildingDedup*/ 'sameHeight', /*prefer*/ 'parts',
);

const bl = result.buildings || [];
console.log('зданий в result.buildings:', bl.length);
console.log('из них overlap === true:', bl.filter(b => b.overlap === true).length);
console.log('поля первого здания:', bl[0] ? Object.keys(bl[0]).join(', ') : '—');
