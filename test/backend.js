// Tests the real apps-script/Code.gs in a sandbox. Run: node test/backend.js
const assert = require('assert');
const { createGas } = require('../dev/gas-mock');
const Reply = require('../src/shared/reply');

const S = (subject, course, extra = {}) => ({ subject, course, other_name: null, language_level: null, level: 'Honors', grade: 'A-', completed_courses: [], not_taken: false, ...extra });
const recFor = (grade, over = {}) => ({
  current_grade: grade,
  years: [{ grade, is_current_year: true,
    subjects: [S('English', 'English ' + grade), S('Math', 'Geometry'), S('Science', 'Biology'), S('History', 'World History'),
      S('World language', 'Spanish', { language_level: 'Level I', level: 'Standard', grade: 'B+' })],
    extra_classes: [{ name: 'Studio Art', level: 'Standard', grade: 'A' }] }],
  current_school: { name: 'Dedham High School', other_name: null },
  student_name: 'Test Student', parent_name: 'Pat Parent', parent_email: 'pat@example.com', parent_phone: '', consent: true, ...over
});
const H = name => ['Submitted', 'Student', 'Parent', 'Parent email', 'Parent phone', 'Current grade', 'Entering grade',
  'Current school', 'Needs review', 'First look shown to family', 'This year’s classes (self-reported)', 'Emails', 'Record ID', 'Full record (JSON)'].indexOf(name);
let n = 0; const ok = m => console.log(`ok ${++n} - ${m}`);

// 1. A normal submission
let gas = createGas({ owner: 'shay@example.org' });
let r = gas.post({ record: recFor(9), website: '' });
assert.equal(r.ok, true); assert.equal(r.preview.entering_grade, 10);
assert.equal(r.preview.items.find(i => i.subject === 'Math').label, 'Algebra II'); ok('submission succeeds; first look: Geometry in 9th -> Algebra II');
assert.equal(gas.state.rows.length, 2, 'header + 1 row'); assert.equal(gas.state.rows[0][0], 'Submitted'); ok('Sheet gets a header row and one row per submission');
const row = gas.state.rows[1];
assert.equal(row[H('Student')], 'Test Student'); assert.equal(row[H('Entering grade')], 10); assert.equal(row[H('Current school')], 'Dedham High School');
assert(/Math: Geometry \(Honors\) – A-/.test(row[H('This year’s classes (self-reported)')])); ok('row has the readable class list');
const full = JSON.parse(row[H('Full record (JSON)')]);
assert.deepEqual(Object.keys(full.years[0].subjects[0]), ['subject', 'course', 'other_name', 'language_level', 'level', 'grade', 'completed_courses', 'not_taken']);
assert(full.placement_preview && full.submitted_at && full.id && !('transcript_file' in full)); ok('full record matches the data shape, no transcript field');
assert.equal(row[H('Emails')], 'team: sent, family: sent'); ok('Emails column records delivery');

// 2. Emails: from your account, family cc + reply-to info@
assert.equal(gas.state.emails.length, 2);
const team = gas.state.emails.find(m => /New transfer survey/.test(m.subject));
const fam = gas.state.emails.find(m => m.to === 'pat@example.com');
assert.equal(team.to, 'shay@example.org'); assert.equal(team.cc, 'info@wildewoodschool.org'); assert(/#gid=123&range=A2$/.test(team.body.trim())); ok('team email goes to the script owner, copies info@, and links to the exact row');
assert.equal(fam.cc, 'info@wildewoodschool.org'); assert.equal(fam.replyTo, 'info@wildewoodschool.org'); assert.equal(fam.name, 'Wildewood Secondary School'); ok('family email: cc and reply-to info@wildewoodschool.org');
assert(fam.body.includes('February 1, 2027') && /first look/i.test(fam.body) && fam.body.includes('Math: Algebra II')); ok('family email repeats the first look and deadline');
assert(fam.body.includes('https://www.wildewoodsecondaryschool.org/admissions')); assert(fam.htmlBody.includes('See admissions and how to apply')); ok('family confirmation links to official admissions in both formats');
const rb = Reply.replyInfo({ replyByDate: '2026-12-14' });
assert.equal(r.replyBy, rb.by); if (rb.by) assert(fam.body.includes('by Monday, December 14')); ok('reply-by date matches today’s rule (' + (rb.by || 'date passed') + ')');
assert.match(fam.body, /include your student’s transcript with your application/i);
assert.match(fam.htmlBody, /No transcript is needed for this survey/);
assert.doesNotMatch(team.body, /transcript/i);
ok('family email points to the application for transcripts; the survey does not collect them');

for (const message of [team, fam]) {
  assert(message.htmlBody.includes('src="cid:wildewoodLogo"'));
  assert(message.htmlBody.includes('Wildewood Secondary School &middot; Norwood, MA'));
  assert.equal(message.inlineImages.wildewoodLogo.mimeType, 'image/png');
  assert.deepEqual(message.inlineImages.wildewoodLogo.bytes.slice(0, 8), [137,80,78,71,13,10,26,10]);
}
assert(team.htmlBody.includes('Open submission in Google Sheets'));
assert(!fam.htmlBody.includes('Open submission in Google Sheets'));
assert(!fam.htmlBody.includes('Current classes, self-reported'));
ok('both emails have inline school logos and the private row link stays in the staff notice');

// 3. Formula guard
r = gas.post({ record: recFor(10, { student_name: '=IMPORTXML("http://x","//a")', parent_name: '+Pat' }) });
assert.equal(r.ok, true);
const evil = gas.state.rows[gas.state.rows.length - 1];
assert(evil[H('Student')].startsWith("'=") && evil[H('Parent')].startsWith("'+")); ok('cells that look like formulas are stored as text');

// 4. Honeypot, bad input
const rowsBefore = gas.state.rows.length, mailBefore = gas.state.emails.length;
r = gas.post({ record: recFor(9, { student_name: 'Bot' }), website: 'http://spam' });
assert.equal(r.ok, true); assert.equal(gas.state.rows.length, rowsBefore); assert.equal(gas.state.emails.length, mailBefore); ok('honeypot: fake success, nothing saved or sent');
r = gas.post({ record: recFor(9, { consent: false }) }); assert.equal(r.ok, false); assert.equal(r.code, 'invalid'); assert(/check the box/.test(r.error));
r = gas.post('not json'); assert.equal(r.code, 'invalid');
r = gas.post('x'.repeat(200000)); assert.equal(r.code, 'invalid');
const multi = recFor(10); multi.years.push({ grade: 9, is_current_year: false, subjects: [], extra_classes: [] });
assert.equal(gas.post({ record: multi }).code, 'invalid'); ok('invalid, oversized, and old multi-year payloads are rejected kindly');

const priorGas = createGas();
const withPrior = recFor(11, {prior_coursework:[
  {grade:10,courses:['Biology',' Chemistry ','Biology'],grade_value:'A'},
  {grade:9,courses:['English 9','Ceramics <advanced>'],transcript:'do not store'}
]});
const priorReply = priorGas.post({record:withPrior});
assert.equal(priorReply.ok,true);
const priorRow = priorGas.state.rows[1];
assert.deepEqual(JSON.parse(priorRow[H('Full record (JSON)')]).prior_coursework,[
  {grade:9,courses:['English 9','Ceramics <advanced>']},{grade:10,courses:['Biology','Chemistry']}
]);
assert.match(priorRow[H('This year’s classes (self-reported)')],/Grade 9: English 9, Ceramics <advanced>/);
assert.match(priorGas.state.emails[0].htmlBody,/Ceramics &lt;advanced&gt;/);
assert.doesNotMatch(priorGas.state.emails[1].body,/Ceramics/);
assert.deepEqual(priorReply.preview, priorGas.post({record:recFor(11)}).preview);
for (const [g, Coursework] of [
  [9,[{grade:8,courses:['Biology']}]],
  [10,[{grade:10,courses:['Biology']}]],
  [11,[{grade:9,courses:['Biology']},{grade:9,courses:['Chemistry']}]],
  [11,[{grade:9,courses:[{course:'Biology',grade:'A'}]}]],
  [11,[{grade:9,courses:['x'.repeat(121)]}]]
]) assert.equal(priorGas.post({record:recFor(g,{prior_coursework:Coursework})}).code,'invalid');
ok('names-only prior courses are saved and shown to staff, with no grade, transcript, or placement changes');

// 5. Every grade
for (const g of [8, 9, 10, 11]) { const x = gas.post({ record: recFor(g) }); assert.equal(x.ok, true, 'grade ' + g); assert.equal(x.preview.entering_grade, g + 1); }
ok('grades 8, 9, 10 and 11 each submit and get a first look for the next grade');

// 6. Rate cap
const capped = createGas();
for (let i = 0; i < 60; i++) assert.equal(capped.post({ record: recFor(9) }).ok, true);
r = capped.post({ record: recFor(9) }); assert.equal(r.ok, false); assert.equal(r.code, 'rate'); assert(/wait a minute/.test(r.error)); ok('overall cap: the 61st submission in 10 minutes is asked to wait');

// 7. Mail failure never loses the row
const down = createGas(); down.state.failMail = true;
r = down.post({ record: recFor(9) }); assert.equal(r.ok, true); assert.equal(down.state.rows.length, 2);
assert(/FAILED/.test(down.state.rows[1][H('Emails')])); ok('if email fails, the row is still saved and marked FAILED');

// 8. Extra notification address, test email, setup
const extra = createGas({ owner: 'shay@example.org', props: { NOTIFY_EMAILS: 'liaison@example.org, shay@example.org' } });
extra.post({ record: recFor(9) });
assert.equal(extra.state.emails.find(m => /New transfer/.test(m.subject)).to, 'shay@example.org,liaison@example.org'); ok('NOTIFY_EMAILS adds a liaison later without code changes');
const t = createGas({ owner: 'shay@example.org' }); t.ctx.sendTestEmail();
assert.equal(t.state.emails.length, 1); assert(/^\[TEST\]/.test(t.state.emails[0].subject)); assert.equal(t.state.emails[0].to, 'shay@example.org'); assert.equal(t.state.rows.length, 0); ok('sendTestEmail() mails you a sample, writes nothing');
const s = createGas({ props: { SUBMISSIONS_SPREADSHEET_ID: '' } });
assert.equal(s.post({ record: recFor(9) }).code, 'server');
assert.equal(s.state.rows.length, 0); assert.equal(s.state.emails.length, 0);
s.ctx.setup(); assert.equal(s.state.rows.length, 1);
assert.equal(s.post({ record: recFor(9) }).ok, true);
assert.equal(s.state.rows.length, 2); ok('setup saves the sheet ID; web requests work without an active spreadsheet');

const routes = createGas();
const senior = recFor(11);
senior.years[0].subjects = [
  S('English','AP Language',{grade:'B+',level:'AP'}),
  S('Math','Other',{other_name:'Statistics',completed_courses:['Pre-Calculus'],completed_precalculus_grade:'B+'}),
  S('History','Other',{other_name:'Global Studies',history_years:3})
];
r = routes.post({record:senior});
assert(r.ok);
assert.equal(r.preview.items.find(x => x.subject === 'History').label,'Optional elective');
assert.equal(r.preview.items.find(x => x.subject === 'English').label,'AP Literature and Composition');
assert.equal(r.preview.items.find(x => x.subject === 'Math').label,'AP Calculus AB');
const resultsMail = routes.state.emails.find(x => x.to === 'pat@example.com');
assert.match(resultsMail.body,/Optional elective/);
assert.match(resultsMail.body,/AP Psychology or another elective/);
assert.match(resultsMail.body,/AP Literature and Composition/);
assert.match(resultsMail.body,/AP Calculus AB/);
const routesSaved = routes.state.rows[1][H('This year’s classes (self-reported)')];
assert.match(routesSaved,/completed Pre-Calculus grade: B\+/);
assert.match(routesSaved,/history credit by year end: 3\+ years/);
ok('new facts survive validation and produce the same suggestions in stored record and mock family email');

senior.years[0].subjects[2].history_years = 4;
assert.equal(routes.post({record:senior}).ok,false);
ok('invalid history credit input is rejected');

console.log(`\nall ${n} backend checks passed`);
