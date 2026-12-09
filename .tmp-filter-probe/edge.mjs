import { compileExpressionFilter as c } from '../js/GeojsonUtils.js';
const f = { type: 'Feature', geometry: { type: 'Point' }, properties: { length: 5 } };
console.log('нет поля, name !== undefined :', c('name !== undefined')(f));
console.log('поле length > 3 (имя глобала) :', c('length > 3')(f));
console.log('Math.max(1,2) === 2           :', c('Math.max(1,2) === 2')(f));
