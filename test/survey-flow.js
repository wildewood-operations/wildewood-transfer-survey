// Run after npm run build. Requires jsdom, e.g. NODE_PATH=/your/test-deps/node_modules node test/survey-flow.js
// Only the in-memory Apps Script mock receives submissions; fetch cannot contact any live endpoint.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { createGas } = require('../dev/gas-mock');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const html = read('docs/survey/index.html');
const ui = read('docs/survey/survey.js');
const tick = () => new Promise(resolve => setImmediate(resolve));

async function survey(kiosk = false) {
  const dom = new JSDOM(html, { url: 'https://survey.example.test/survey/' + (kiosk ? '?kiosk=1' : ''), runScripts: 'outside-only' });
  const w = dom.window, d = w.document;
  const gas = createGas({ owner: 'staff@example.test' }), posts = [];
  let now = Date.now(), checkIdle, timers = [];
  w.Date.now = () => now;
  w.scrollTo = () => {};
  w.setInterval = cb => { checkIdle = cb; return 1; };
  w.setTimeout = (cb, delay) => { timers.push([cb, now + delay]); return timers.length; };
  w.WW_API_URL = 'https://mock.example.test/exec';
  w.fetch = async (url, o) => {
    if (url === 'schools.json') return { ok: true, json: async () => JSON.parse(read('docs/survey/schools.json')) };
    assert.equal(url, w.WW_API_URL);
    assert.equal(o.method, 'POST');
    posts.push(JSON.parse(o.body));
    return { ok: true, json: async () => gas.post(o.body) };
  };
  w.eval(read('docs/survey/placement.js'));
  w.eval(ui);
  await tick();
  const q = s => d.querySelector(s);
  const click = s => { const b = q(s); assert(b, 'Missing control ' + s); b.focus(); b.click(); };
  const act = (a, v) => click('[data-act="' + a + '"]' + (v ? '[data-v="' + v + '"]' : ''));
  const input = (s, v) => { const n = q(s); n.value = v; n.dispatchEvent(new w.Event('input', { bubbles: true })); };
  const next = () => click('#next');
  const subject = s => {
    assert.equal(q('#active-subject')?.textContent, s);
    assert.equal(d.activeElement, q('#active-subject'));
    assert.equal(d.querySelectorAll('#app h3').length, 1);
  };
  const unknownAll = () => { for (let i = 0; i < 5; i++) { act('unknown'); next(); } };
  const submit = () => {
    act('school', 'Homeschool'); next(); input('#cs', 'Sequence TEST Student'); input('#cp', 'Sequence TEST Parent');
    input('#ce', 'sequence-test@example.test'); click('#cc'); next();
    assert.match(q('#app .review').textContent, /Not sure/);
    next();
  };
  return { w, d, gas, posts, q, click, input, next, act, subject, unknownAll, submit,
    advance(ms) { now += ms; const due = timers.filter(x => x[1] <= now); timers = timers.filter(x => x[1] > now); due.forEach(([cb]) => cb()); checkIdle?.(); },
    close: () => w.close() };
}
async function main() {
  const t = await survey();
  try {
    t.act('grade', '10'); t.next(); t.subject('English');
    t.next(); t.next();
    assert.match(t.q('#err').textContent, /For English, choose a class/);
    t.act('course', 'Other'); t.act('level', 'Honors'); t.act('gradepick', 'B+'); t.act('donenone');
    t.next(); t.next();
    assert.match(t.q('#err').textContent, /enter the class name for English/);
    assert.equal(t.d.activeElement, t.q('[data-bind="other"]'));
    t.input('[data-bind="other"]', 'Literature seminar'); t.next(); t.subject('Math');
    t.click('[aria-label="Edit English"]'); t.subject('English');
    assert.equal(t.q('[data-bind="other"]').value, 'Literature seminar');
    t.act('gradepick', 'A-'); t.next(); t.subject('Math');
    t.act('unknown'); t.next(); t.subject('Science');
    assert.match(t.q('[aria-label="Edit Math"]').parentElement.textContent, /MathNot sure/);
    t.act('skip'); t.next();
    assert.match(t.q('#err').textContent, /past classes question for Science/);
    t.act('doneunknown'); t.next(); t.subject('History');
    t.act('course', 'U.S. History I'); t.act('level', 'Standard'); t.act('gradepick', 'Not yet'); t.act('donenone'); t.next();
    assert.match(t.q('#err').textContent, /history credit question/);
    t.act('historyyears', 'unknown'); t.next(); t.subject('World language');
    t.act('course', 'Spanish'); t.act('lvl', 'unknown'); t.act('level', 'Not sure'); t.act('gradepick', 'Not yet');
    t.act('addextra'); t.next(); assert.match(t.q('#err').textContent, /finish the extra class or remove it/);
    t.act('rmextra'); t.next(); assert.match(t.q('#app h2').textContent, /take in grade 9/);
    assert.equal(t.q('[data-act="gradepick"]'), null);
    t.act('priorcourse', 'Biology'); t.input('#prior-other-9','Studio Art\nBiology'); t.click('#back');
    assert.equal(t.q('.tally').textContent, '5 of 5 subjects done');
    t.next(); assert.equal(t.q('[data-act="priorcourse"][data-v="Biology"]').getAttribute('aria-pressed'), 'true');
    t.next(); assert.match(t.q('#app h2').textContent, /go now/);
    t.submit(); await tick();
    assert.match(t.q('#app h2').textContent, /Thank you, Sequence!/);
    assert.equal(t.gas.state.emails.length, 2);
    assert.equal(t.posts.length, 1);
    const subjects = t.posts[0].record.years[0].subjects;
    assert.equal(subjects.some(s => s.subject === 'Math'), false, 'unknown must not become a false absence');
    assert.equal(subjects.find(s => s.subject === 'Science').not_taken, true);
    assert.equal(subjects.find(s => s.subject === 'World language').language_level, null);
    assert.equal(subjects.find(s => s.subject === 'English').grade, 'A-');
    assert.equal(subjects.find(s => s.subject === 'History').history_years, 'unknown');
    assert.deepEqual(t.posts[0].record.prior_coursework,[{grade:9,courses:['Biology','Studio Art']}]);
    assert.match(t.q('#app').textContent,/include your student’s transcript with the Wildewood application/i);
    console.log('PASS: one subject at a time, repeat Continue blocked, named Other, edits, unknown and skipped answers, history, extras, mock submission and email.');
  } finally { t.close(); }

  const senior = await survey();
  try {
    senior.act('grade', '11'); senior.next(); senior.unknownAll();
    for (const [year, course] of [[9, 'Biology'], [10, 'Chemistry']]) {
      assert.match(senior.q('#app h2').textContent, new RegExp('take in grade ' + year));
      assert.equal(senior.q('[data-act="gradepick"]'), null);
      senior.act('priorcourse', course); senior.next();
    }
    senior.submit(); await tick();
    assert.match(senior.q('#app h2').textContent, /Thank you/);
    assert.deepEqual(senior.posts[0].record.prior_coursework, [
      { grade: 9, courses: ['Biology'] }, { grade: 10, courses: ['Chemistry'] }
    ]);
    assert.equal(senior.gas.state.emails.length, 2);
    console.log('PASS: incoming senior submits two separate past grades, with course names only.');
  } finally { senior.close(); }

  const k = await survey(true);
  try {
    k.act('grade', '11'); k.next(); k.unknownAll(); assert.match(k.q('#app h2').textContent,/take in grade 9/);
    k.act('priorcourse','Biology'); k.next(); assert.match(k.q('#app h2').textContent,/take in grade 10/);
    assert.equal(k.q('[data-act="priorcourse"][data-v="Biology"]').getAttribute('aria-pressed'),'false');
    k.advance(101_000); assert.equal(k.q('#idle').hidden, false);
    k.advance(20_000); assert.match(k.q('#app h2').textContent, /grade is your student in now/);
    k.act('grade', '9'); k.next(); k.subject('English');
    assert.equal(k.q('.tally').textContent, '0 of 5 subjects done');
    assert.equal(k.q('[aria-label="Edit English"]'), null);
    k.unknownAll(); k.submit(); await tick();
    assert.match(k.q('#app h2').textContent, /Thank you/);
    k.advance(91_000);
    assert.match(k.q('#app h2').textContent, /grade is your student in now/);
    assert.doesNotMatch(k.q('#app').textContent, /Sequence TEST/);
    assert.equal(k.gas.state.emails.length, 2);
    console.log('PASS: kiosk idle warning/reset and ordinary thank-you reset start an empty survey.');
  } finally { k.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
