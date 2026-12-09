import { compileFilterExpression as c } from '../js/FilterExpression.js';
const f = { properties: { nation: ['Эльфы: 60000'], addr: { city: 'Тула' } } };
console.log('addr.city === "Тула":', c("addr.city === 'Тула'")(f));
console.log('nation.Эльфы > 50000 (bare):', c('nation.Эльфы > 50000')(f));
console.log('nation.Эльфы > 70000 (bare):', c('nation.Эльфы > 70000')(f));
