// ===== Wildewood transfer survey: Google Apps Script backend =========================
// Paste this whole file into the Apps Script editor of the Google Sheet that will hold the
// submissions (Extensions > Apps Script). It runs as the Google account that deploys it:
//   - each submission becomes one row in the "Submissions" tab of that Sheet
//   - two emails are sent with MailApp, which can SEND only. It cannot read anyone's mail.
// Nothing here is a secret, and no password is stored anywhere.
// Who can see submissions: whoever the Sheet is shared with. Share it with the Head of School
// and the COO only.

var SETTINGS = {
  FROM_NAME: 'Wildewood Secondary School',      // display name on emails (sent from your account)
  CC: 'info@wildewoodschool.org',               // family confirmations are cc'd here
  REPLY_TO: 'info@wildewoodschool.org',         // family replies go here
  APPLICATION_DEADLINE: 'February 1, 2027',
  REPLY_BY_DATE: '2026-12-14',                  // "hear from us by Monday, December 14"; hidden once passed
  REPLY_BUSINESS_DAYS: null,                    // used after REPLY_BY_DATE passes; null = "soon"
  // Apps Script can't see visitors' IP addresses, so this is one overall cap for everyone.
  // The Open House room shares one connection anyway. Generous on purpose.
  RATE_LIMIT: { max: 60, windowMinutes: 10 },
  SHEET_NAME: 'Submissions',
  MAX_BODY_CHARS: 100000                        // a real submission is a few KB
};

var HEADERS = ['Submitted', 'Student', 'Parent', 'Parent email', 'Parent phone', 'Current grade', 'Entering grade',
  'Current school', 'Needs review', 'First look shown to family', 'This year’s classes (self-reported)', 'Emails', 'Record ID', 'Full record (JSON)'];

// ---- Web endpoints ---------------------------------------------------------------------
function doGet() {
  return json_({ ok: true, service: 'Wildewood transfer survey' });
}

function doPost(e) {
  var out;
  try { out = handleSubmit_(e && e.postData ? e.postData.contents : ''); }
  catch (err) {
    console.error('submit failed: ' + (err && err.stack ? err.stack : err));
    out = fail_('server', 'Something went wrong on our end. Please try again in a moment. Your answers are still here.');
  }
  return json_(out);
}

function handleSubmit_(raw) {
  if (!raw || raw.length > SETTINGS.MAX_BODY_CHARS) return fail_('invalid', 'We couldn’t read that submission. Please try again.');
  var payload;
  try { payload = JSON.parse(raw); } catch (_) { return fail_('invalid', 'We couldn’t read that submission. Please try again.'); }
  var reply = Reply.replyInfo({ replyByDate: SETTINGS.REPLY_BY_DATE, replyBusinessDays: SETTINGS.REPLY_BUSINESS_DAYS });

  // Honeypot: people never see this field. Pretend success so bots learn nothing; store nothing.
  if (payload && payload.website) return { ok: true, replyBy: reply.by, replyBusinessDays: reply.days };

  var rec;
  try { rec = Validate.validateRecord(payload && payload.record); }
  catch (err) { if (err instanceof Validate.ValidationError) return fail_('invalid', err.message); throw err; }

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);                         // one writer at a time: rows never collide
  var sheet, row;
  try {
    if (!allowRate_()) return fail_('rate', 'We’re getting a lot of submissions right now. Please wait a minute and try again. Your answers are still here.');
    rec.id = Utilities.getUuid().replace(/-/g, '');
    rec.submitted_at = new Date().toISOString();
    rec.placement_preview = Placement.buildPreview(rec);
    sheet = sheet_();
    sheet.appendRow(rowFor_(rec, 'sending…'));
    row = sheet.getLastRow();
  } finally { lock.releaseLock(); }

  var emails = sendEmails_(rec, sheet, row);   // never throws: a mail problem must not lose the row
  sheet.getRange(row, HEADERS.indexOf('Emails') + 1).setValue(emails);
  return { ok: true, replyBy: reply.by, replyBusinessDays: reply.days, preview: rec.placement_preview };
}

// ---- Helpers ---------------------------------------------------------------------------
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function fail_(code, error) { return { ok: false, code: code, error: error }; }

function allowRate_() {
  var win = SETTINGS.RATE_LIMIT.windowMinutes * 60 * 1000;
  var key = 'rate:' + Math.floor(Date.now() / win);
  var cache = CacheService.getScriptCache();
  var n = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(n), Math.ceil(win / 1000) + 60);
  return n <= SETTINGS.RATE_LIMIT.max;
}

function submissionsSpreadsheet_() {
  var id = PropertiesService.getScriptProperties().getProperty('SUBMISSIONS_SPREADSHEET_ID');
  if (!id) throw new Error('Run setup from the submissions spreadsheet before deploying.');
  return SpreadsheetApp.openById(id);
}
function sheet_() {
  var ss = submissionsSpreadsheet_();
  var sh = ss.getSheetByName(SETTINGS.SHEET_NAME) || ss.insertSheet(SETTINGS.SHEET_NAME);
  if (sh.getLastRow() === 0) {
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
  }
  return sh;
}

// A family could type "=IMPORTXML(...)" as a name. In a Sheet that would run as a formula, so
// anything that starts like a formula is stored as plain text instead.
function cell_(v) {
  var s = v === null || v === undefined ? '' : String(v);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

function schoolName_(rec) { return rec.current_school.other_name || rec.current_school.name; }

function firstLookText_(pv) {
  return pv.items.map(function (i) { return (i.review ? '[review] ' : '') + i.subject + ': ' + i.label; }).join('\n');
}

function classesText_(rec) {
  var y = rec.years[0], lines = [];
  y.subjects.forEach(function (s) {
    var fin = s.completed_courses && s.completed_courses.length ? ' · finished: ' + s.completed_courses.join(', ') : '';
    if (s.not_taken) { lines.push(s.subject + ': not taking' + fin); return; }
    var name = (s.course === 'Other' ? (s.other_name || 'Other') : s.course) + (s.language_level ? ' ' + s.language_level : '');
    lines.push(s.subject + ': ' + name + (s.level ? ' (' + s.level + ')' : '') + (s.grade ? ' – ' + s.grade : '') + fin);
  });
  y.extra_classes.forEach(function (x) { lines.push('Other: ' + x.name + (x.level ? ' (' + x.level + ')' : '') + (x.grade ? ' – ' + x.grade : '')); });
  return lines.join('\n');
}

function rowFor_(rec, emails) {
  var pv = rec.placement_preview;
  return [new Date(rec.submitted_at), cell_(rec.student_name), cell_(rec.parent_name), cell_(rec.parent_email), cell_(rec.parent_phone || ''),
    rec.current_grade, rec.current_grade + 1, cell_(schoolName_(rec)), pv.needs_review ? 'Yes' : 'No',
    cell_(firstLookText_(pv)), cell_(classesText_(rec)), emails, rec.id, cell_(JSON.stringify(rec))];
}

// ---- Email -----------------------------------------------------------------------------
function esc_(t) { return String(t === null || t === undefined ? '' : t).replace(/[&<>"]/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]; }); }
function oneLine_(t) { return String(t === null || t === undefined ? '' : t).replace(/[\r\n]+/g, ' ').trim(); }

function replyLine_() {
  var r = Reply.replyInfo({ replyByDate: SETTINGS.REPLY_BY_DATE, replyBusinessDays: SETTINGS.REPLY_BUSINESS_DAYS });
  if (r.by) return 'You can expect to hear from us by ' + r.by + '.';
  if (r.days) return 'You can expect to hear from us within ' + r.days + ' business day' + (r.days === 1 ? '' : 's') + '.';
  return 'We’ll be in touch soon.';
}

function familyEmail_(rec) {
  var first = oneLine_(rec.parent_name).split(/\s+/)[0] || 'there';
  var kid = oneLine_(rec.student_name).split(/\s+/)[0] || 'your student';
  var pv = rec.placement_preview;
  var body = 'We received ' + kid + '’s information. A member of the Wildewood team will review it and email you a placement preview. ' + replyLine_() +
    '\n\nIn the meantime, applications for our founding class are due ' + SETTINGS.APPLICATION_DEADLINE + '.';
  var lines = pv.items.map(function (i) { return '  • ' + i.subject + ': ' + i.label + (i.review ? ' (we’ll confirm)' : ''); });
  var look = 'A first look at ' + kid + '’s year at Wildewood (grade ' + pv.entering_grade + '), based on what you told us. We’ll confirm everything when we review your student’s records:\n' +
    lines.join('\n') + '\n  • Also: ' + pv.also.join('; ');
  return {
    to: rec.parent_email,
    cc: SETTINGS.CC,
    replyTo: SETTINGS.REPLY_TO,
    name: SETTINGS.FROM_NAME,
    subject: 'We received your information | Wildewood Secondary School',
    body: 'Thank you, ' + first + '!\n\n' + body + '\n\n' + look + '\n\nWildewood Secondary School\n68 Vanderbilt Avenue, Norwood, MA',
    htmlBody: '<div style="font-family:Raleway,Helvetica,Arial,sans-serif;color:#3D4A40;max-width:560px">' +
      '<h2 style="font-family:Georgia,serif;color:#1F2A22">Thank you, ' + esc_(first) + '!</h2>' +
      '<p>' + esc_(body).replace(/\n\n/g, '</p><p>') + '</p>' +
      '<h3 style="font-family:Georgia,serif;color:#1F2A22">A first look at ' + esc_(kid) + '’s year (grade ' + pv.entering_grade + ')</h3>' +
      '<p style="font-size:14px">Based on what you told us. We’ll confirm everything when we review your student’s records.</p><ul>' +
      pv.items.map(function (i) { return '<li><strong>' + esc_(i.subject) + ':</strong> ' + esc_(i.label) + (i.review ? ' <em>(we’ll confirm)</em>' : '') + '</li>'; }).join('') +
      '<li><strong>Also:</strong> ' + esc_(pv.also.join('; ')) + '</li></ul>' +
      '<p>Wildewood Secondary School<br>68 Vanderbilt Avenue, Norwood, MA</p></div>'
  };
}

function ownerEmail_(rec, sheet, row, to) {
  var pv = rec.placement_preview;
  // Opens the exact row. Only people the Sheet is shared with can open it; no personal data in the link.
  var link = sheet.getParent().getUrl() + '#gid=' + sheet.getSheetId() + '&range=A' + row;
  var lines = [
    'Student: ' + oneLine_(rec.student_name),
    'Applying for grade: ' + (rec.current_grade + 1) + ' (currently grade ' + rec.current_grade + ')',
    'Current school: ' + oneLine_(schoolName_(rec)),
    'Parent: ' + oneLine_(rec.parent_name) + ' <' + oneLine_(rec.parent_email) + '>' + (rec.parent_phone ? ', ' + oneLine_(rec.parent_phone) : ''),
    'Submitted: ' + rec.submitted_at,
    '',
    'First look shown to the family (grade ' + pv.entering_grade + ')' + (pv.needs_review ? ' - NEEDS REVIEW' : '') + ':'
  ].concat(pv.items.map(function (i) { return '  ' + (i.review ? '[review] ' : '') + i.subject + ': ' + oneLine_(i.label) + (i.note ? ' (' + oneLine_(i.note) + ')' : ''); }))
   .concat(['', 'This year’s classes (self-reported):', classesText_(rec), '', 'Open the row: ' + link]);
  return {
    to: to.join(','),
    cc: SETTINGS.CC,
    name: SETTINGS.FROM_NAME + ' survey',
    subject: 'New transfer survey: ' + oneLine_(rec.student_name) + ' (grade ' + rec.current_grade + ')' + (pv.needs_review ? ' - needs review' : ''),
    body: lines.join('\n'),
    htmlBody: '<div style="font-family:Raleway,Helvetica,Arial,sans-serif;color:#3D4A40"><pre style="font-family:inherit;white-space:pre-wrap">' + esc_(lines.slice(0, -1).join('\n')) +
      '</pre><p><a href="' + esc_(link) + '" style="background:#3E6B47;color:#fff;padding:10px 20px;border-radius:99px;text-decoration:none">Open the row</a></p></div>'
  };
}

// Team notifications go to the account that runs the script, plus anyone listed in the
// script property NOTIFY_EMAILS (comma-separated), e.g. a future transfer liaison.
function ownerRecipients_() {
  var me = Session.getEffectiveUser().getEmail();
  var extra = String(PropertiesService.getScriptProperties().getProperty('NOTIFY_EMAILS') || '')
    .split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  return [me].concat(extra).filter(function (x, i, a) { return x && a.indexOf(x) === i; });
}

function sendEmails_(rec, sheet, row) {
  var status = [];
  var team = ownerRecipients_();
  var recipients = team.length + 1 + (SETTINGS.CC ? 2 : 0);
  if (MailApp.getRemainingDailyQuota() < recipients) { console.error('MailApp daily quota exhausted'); return 'not sent: daily email limit reached'; }
  try { MailApp.sendEmail(ownerEmail_(rec, sheet, row, team)); status.push('team: sent'); }
  catch (e) { status.push('team: FAILED'); console.error('team email failed: ' + e); }
  try { MailApp.sendEmail(familyEmail_(rec)); status.push('family: sent'); }
  catch (e) { status.push('family: FAILED'); console.error('family email failed: ' + e); }
  return status.join(', ');
}

// ---- Run these once from the editor ------------------------------------------------------
// setup(): creates the Submissions tab and asks you to approve the two permissions
// (Google Sheets access and sending email as you). Only the saved sheet ID is used by doPost.
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Run setup from the spreadsheet-bound script editor.');
  PropertiesService.getScriptProperties().setProperty('SUBMISSIONS_SPREADSHEET_ID', ss.getId());
  sheet_();
  MailApp.getRemainingDailyQuota();
  Logger.log('Ready. Submissions will appear in: ' + ss.getUrl());
}

// sendTestEmail(): sends YOU the family confirmation exactly as a family would get it, with a
// sample first look (cc and reply-to info@ as configured). Nothing is written to the Sheet.
function sendTestEmail() {
  var me = Session.getEffectiveUser().getEmail();
  var rec = Validate.validateRecord({
    current_grade: 10,
    years: [{ grade: 10, is_current_year: true, extra_classes: [], subjects: [
      { subject: 'English', course: 'English 10', level: 'Honors', grade: 'A-', completed_courses: [], not_taken: false },
      { subject: 'Math', course: 'Geometry', level: 'Honors', grade: 'B+', completed_courses: [], not_taken: false },
      { subject: 'Science', course: 'Biology', level: 'Standard', grade: 'B', completed_courses: [], not_taken: false },
      { subject: 'History', course: 'World History', level: 'Standard', grade: 'B', completed_courses: [], not_taken: false },
      { subject: 'World language', course: 'Spanish', language_level: 'Level I', level: 'Standard', grade: 'B', completed_courses: [], not_taken: false }] }],
    current_school: { name: 'Dedham High School' }, student_name: 'Sample Student', parent_name: 'Sample Parent', parent_email: me, consent: true
  });
  rec.placement_preview = Placement.buildPreview(rec);
  var msg = familyEmail_(rec);
  msg.subject = '[TEST] ' + msg.subject;
  MailApp.sendEmail(msg);
  Logger.log('Test email sent to ' + me + ' (cc ' + SETTINGS.CC + ').');
}
