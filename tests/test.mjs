// node tests/test.mjs — no dependencies
import assert from 'node:assert/strict';
import { toRoman } from '../js/translit.js';
import { encode, decode, merge } from '../js/sync.js';
import { LEVELS } from '../js/curriculum.js';

const cases = {
  'นโม ตสฺส ภควโต อรหโต สมฺมาสมฺพุทฺธสฺส': 'namo tassa bhagavato arahato sammāsambuddhassa',
  'พุทฺธํ สรณํ คจฺฉามิ': 'buddhaṃ saraṇaṃ gacchāmi',
  'มโนเสฏฺฐา': 'manoseṭṭhā', 'ทุกฺขมนฺเวติ': 'dukkhamanveti', 'เทฺว': 'dve', 'ปุริสสฺมึ': 'purisasmiṃ',
  'กุสลสฺสูปสมฺปทา': 'kusalassūpasampadā', 'อิติปิ โส ภควา': 'itipi so bhagavā',
};
for (const [th, ro] of Object.entries(cases)) assert.equal(toRoman(th), ro, th);

const st = { lessons: { a: { best: 80, done: true, attempts: 2, at: 5 } }, vocab: { x: { box: 2, at: 3 } }, days: ['2026-12-01'], updated: 5 };
assert.deepEqual(await decode(await encode(st, 'รหัส'), 'รหัส'), st);
await assert.rejects(decode(await encode(st, 'รหัส')), /ต้องใส่รหัสผ่าน/);
assert.deepEqual(await decode('https://x/#import=' + await encode(st)), st);
await assert.rejects(decode(await encode(st, 'a'), 'b'), /รหัสผ่านไม่ถูกต้อง/);
const m = merge(st, { lessons: { a: { best: 90, done: false, at: 9 }, b: { best: 10 } }, vocab: { y: { at: 1 } }, days: ['2026-12-02'], updated: 9 });
assert.equal(m.lessons.a.best, 90); assert.equal(m.lessons.a.done, true); assert.ok(m.lessons.b && m.vocab.x && m.vocab.y); assert.equal(m.days.length, 2);

// curriculum sanity: unique ids, every line token has a meaning
const ids = LEVELS.flatMap(l => l.lessons.map(x => x.id));
assert.equal(new Set(ids).size, ids.length);
for (const l of LEVELS) for (const x of l.lessons) for (const ln of x.lines) for (const w of ln.pali.split(/\s+/))
  assert.ok(x.words?.[w], `${x.id}: no meaning for ${w}`);
console.log('ok');
