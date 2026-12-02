// Reply-by-date promise. Run: node test/reply.js
const assert = require('assert');
const { replyInfo } = require('../src/shared/reply');
const cfg = { replyByDate: '2026-12-14', replyBusinessDays: 5 };
let n = 0; const ok = m => console.log(`ok ${++n} - ${m}`);

assert.deepEqual(replyInfo(cfg, new Date('2026-12-10T15:00:00Z')), { by: 'Monday, December 14', days: null }); ok('open house day: promises Monday, December 14');
assert.equal(replyInfo(cfg, new Date('2026-12-14T23:00:00Z')).by, 'Monday, December 14'); ok('still promised on the day itself (6pm Eastern)');
assert.deepEqual(replyInfo(cfg, new Date('2026-12-15T15:00:00Z')), { by: null, days: 5 }); ok('after the date: falls back to business days');
assert.deepEqual(replyInfo({ replyByDate: '2026-12-14', replyBusinessDays: null }, new Date('2026-12-20T15:00:00Z')), { by: null, days: null }); ok('after the date with no days set: no promise (screens say "soon")');
assert.deepEqual(replyInfo({ replyByDate: '', replyBusinessDays: 3 }, new Date('2026-11-20T15:00:00Z')), { by: null, days: 3 }); ok('empty date turns the promise off');
assert.equal(replyInfo({ replyByDate: 'not-a-date' }, new Date()).by, null); ok('malformed date is ignored');
console.log(`\nall ${n} reply checks passed`);
