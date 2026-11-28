import fs from 'node:fs';
import { parseRsc } from '../../js/sxf/rscParser.js';

const cb = fs.readFileSync('test/sxf/sveta.rsc');
const ab = cb.buffer.slice(cb.byteOffset, cb.byteOffset + cb.byteLength);
const cls = parseRsc(ab);
const dv = new DataView(ab);
const u16 = (o) => dv.getUint16(o, true), u32 = (o) => dv.getUint32(o, true);

const ids = new Map();
for (const o of cls.objects) ids.set(o.internalId, o);

let start = -1;
for (let i = 0; i + 4 <= cb.length; i++) if (cb[i] === 0x50 && cb[i + 1] === 0x41 && cb[i + 2] === 0x52 && cb[i + 3] === 0) { start = i + 4; break; }

let n153 = 0, shown = 0;
const prims = {};
for (let q = start; q + 8 <= ab.byteLength; ) {
  const L = u32(q);
  if (L < 8 || L > 100000) break;
  const fn = u16(q + 6);
  prims[fn] = (prims[fn] || 0) + 1;
  if (fn === 153) {
    n153++;
    const obj = ids.get(u16(q + 4));
    const prm = q + 8;
    if (shown < 6) {
      const hex = Array.from(cb.slice(prm, prm + Math.min(L - 8, 40))).map(x => x.toString(16).padStart(2, '0')).join(' ');
      console.log('code', obj?.code, obj?.name?.slice(0, 20), 'len', L, 'N1', u32(prm), 'angle', u32(prm + 4), 'step', u32(prm + 8), 'lineKind', u32(prm + 12));
      console.log('   ', hex);
      shown++;
    }
  }
  q += L;
}
console.log('primitive counts', JSON.stringify(prims));
console.log('records type 153', n153);
