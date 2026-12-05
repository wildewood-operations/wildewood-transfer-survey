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
  ADMISSIONS_URL: 'https://www.wildewoodsecondaryschool.org/admissions',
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
    if (typeof s.history_years === 'number') fin += ' · history credit by year end: ' + (s.history_years === 3 ? '3+ years' : s.history_years + ' year(s)');
    if (s.completed_precalculus_grade) fin += ' · completed Pre-Calculus grade: ' + s.completed_precalculus_grade;
    if (s.not_taken) { lines.push(s.subject + ': not taking' + fin); return; }
    var name = (s.course === 'Other' ? (s.other_name || 'Other') : s.course) + (s.language_level ? ' ' + s.language_level : '');
    lines.push(s.subject + ': ' + name + (s.level ? ' (' + s.level + ')' : '') + (s.grade ? ' – ' + s.grade : '') + fin);
  });
  y.extra_classes.forEach(function (x) { lines.push('Other: ' + x.name + (x.level ? ' (' + x.level + ')' : '') + (x.grade ? ' – ' + x.grade : '')); });
  return lines.join('\n');
}

function priorText_(rec) {
  return (rec.prior_coursework || []).map(function (y) {
    return 'Grade ' + y.grade + ': ' + y.courses.map(oneLine_).join(', ');
  }).join('\n');
}

function rowFor_(rec, emails) {
  var pv = rec.placement_preview;
  return [new Date(rec.submitted_at), cell_(rec.student_name), cell_(rec.parent_name), cell_(rec.parent_email), cell_(rec.parent_phone || ''),
    rec.current_grade, rec.current_grade + 1, cell_(schoolName_(rec)), pv.needs_review ? 'Yes' : 'No',
    cell_(firstLookText_(pv)), cell_(classesText_(rec) + (rec.prior_coursework ? '\n\nPast courses (names only):\n' + priorText_(rec) : '')),
    emails, rec.id, cell_(JSON.stringify(rec))];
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


function emailLogo_() {
  return { wildewoodLogo: Utilities.newBlob(Utilities.base64Decode(EMAIL_LOGO_B64), 'image/png', 'wildewood-secondary-school.png') };
}
function emailCard_(body) {
  return '<div style="background:#f5f0eb;padding:18px 10px;color:#37433d;font:14px/1.58 Arial,Helvetica,sans-serif">' +
    '<table role="presentation" align="center" width="100%" cellspacing="0" cellpadding="0" style="width:100%;max-width:560px;background:#ffffff;border:1px solid #e8e0d8;border-radius:12px">' +
    '<tr><td style="padding:16px 24px 14px;border-bottom:1px solid #e7ece6;border-top:3px solid #2d6a4f;border-radius:11px 11px 0 0">' +
    '<img src="cid:wildewoodLogo" width="192" alt="Wildewood Secondary School" style="display:block;width:192px;max-width:100%;height:auto;color:#2d6a4f;font-weight:600"></td></tr>' +
    '<tr><td style="padding:20px 24px 23px">' + body +
    '<p style="margin:20px 0 0;padding-top:12px;border-top:1px solid #e7ece6;color:#59635d;font:12px/1.4 Georgia,Garamond,serif;letter-spacing:0.25px">Wildewood Secondary School &middot; Norwood, MA</p></td></tr></table></div>';
}
function emailHeading_(label) {
  return '<h2 style="font-size:15px;font-weight:600;margin:0 0 5px;color:#315846">' + esc_(label) + '</h2>';
}
function emailButton_(label, link) {
  return '<a href="' + esc_(link) + '" style="display:inline-block;background:#2d6a4f;color:#ffffff;font-weight:600;font-size:13px;text-decoration:none;padding:9px 14px;border-radius:6px">' + esc_(label) + '</a>';
}

function familyEmail_(rec) {
  var first = oneLine_(rec.parent_name).split(/\s+/)[0] || 'there';
  var kid = oneLine_(rec.student_name).split(/\s+/)[0] || 'your student';
  var pv = rec.placement_preview;
  var next = 'Our team will review what you shared and follow up to confirm placement. ' + replyLine_();
  var apply = 'Applications for our founding class are due ' + SETTINGS.APPLICATION_DEADLINE + '.';
  var transcript = 'Please include your student’s transcript with your application. No transcript is needed for this survey.';
  var intro = 'Here’s a first look at what grade ' + pv.entering_grade + ' could look like for ' + kid + '. These are suggestions, not final placements.';
  function shareNote(i) { return i.note && (i.label === 'Optional elective' || i.label === 'We’ll plan the next English course'); }
  var lines = pv.items.map(function (i) { return '  • ' + i.subject + ': ' + i.label + (shareNote(i) ? ' — ' + oneLine_(i.note) : i.review ? ' (we’ll confirm together)' : ''); });
  var rows = pv.items.map(function (i) {
    return '<tr><th scope="row" align="left" style="padding:10px 8px 10px 0;border-bottom:1px solid #e8e0d8;font-size:13px;font-weight:600;color:#315846;vertical-align:top">' + esc_(i.subject) +
      '</th><td style="padding:10px 0;border-bottom:1px solid #e8e0d8;font-size:13px;vertical-align:top">' + esc_(i.label) +
      (shareNote(i) ? '<br><span style="font-size:12px;color:#59635d">' + esc_(oneLine_(i.note)) + '</span>' : i.review ? '<br><span style="font-size:12px;color:#59635d">We’ll confirm together</span>' : '') + '</td></tr>';
  }).join('');
  var html = emailCard_(
    '<h1 style="font-size:21px;font-weight:500;line-height:1.3;margin:0 0 9px;color:#293a31">Thanks, ' + esc_(first) + '!</h1>' +
    '<p style="margin:0 0 17px">We received your transfer survey. ' + esc_(intro) + '</p>' +
    emailHeading_('Your student’s first look') +
    '<table aria-label="Suggested courses" width="100%" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse">' + rows + '</table>' +
    '<p style="margin:11px 0 18px;font-size:13px"><strong>Also:</strong> ' + esc_(pv.also.join('; ')) + '</p>' +
    emailHeading_('What happens next') +
    '<p style="margin:0 0 12px">' + esc_(next) + '</p><p style="margin:0 0 10px;font-size:13px">' + esc_(apply + ' ' + transcript) + '</p>' +
    emailButton_('See admissions and how to apply', SETTINGS.ADMISSIONS_URL));
  return {
    to: rec.parent_email,
    cc: SETTINGS.CC,
    replyTo: SETTINGS.REPLY_TO,
    name: SETTINGS.FROM_NAME,
    subject: 'We received your information | Wildewood Secondary School',
    body: 'Thanks, ' + first + '!\n\nWe received your transfer survey. ' + intro + '\n\nYour student’s first look:\n' +
      lines.join('\n') + '\n  • Also: ' + pv.also.join('; ') + '\n\nWhat happens next\n' + next +
      '\n\n' + apply + '\n' + transcript + '\nSee admissions and how to apply: ' + SETTINGS.ADMISSIONS_URL +
      '\n\nWildewood Secondary School · Norwood, MA',
    htmlBody: html,
    inlineImages: emailLogo_()
  };
}

function ownerEmail_(rec, sheet, row, to) {
  var pv = rec.placement_preview;
  // Opens the exact row. Only people the Sheet is shared with can open it; no personal data in the link.
  var link = sheet.getParent().getUrl() + '#gid=' + sheet.getSheetId() + '&range=A' + row;
  var prior = priorText_(rec);
  var lines = [
    'Student: ' + oneLine_(rec.student_name),
    'Applying for grade: ' + (rec.current_grade + 1) + ' (currently grade ' + rec.current_grade + ')',
    'Current school: ' + oneLine_(schoolName_(rec)),
    'Parent: ' + oneLine_(rec.parent_name) + ' <' + oneLine_(rec.parent_email) + '>' + (rec.parent_phone ? ', ' + oneLine_(rec.parent_phone) : ''),
    'Submitted: ' + rec.submitted_at,
    '',
    'First look shown to the family (grade ' + pv.entering_grade + ')' + (pv.needs_review ? ' - NEEDS REVIEW' : '') + ':'
  ].concat(pv.items.map(function (i) { return '  ' + (i.review ? '[review] ' : '') + i.subject + ': ' + oneLine_(i.label) + (i.note ? ' (' + oneLine_(i.note) + ')' : ''); }))
   .concat(['', 'This year’s classes (self-reported):', classesText_(rec)])
   .concat(prior ? ['', 'Past courses (names only):', prior] : [])
   .concat(['', 'Open the row: ' + link]);
  var detailRows = lines.slice(0, 5).map(function (value) {
    var separator = value.indexOf(': ');
    return '<tr><th scope="row" align="left" style="padding:6px 10px 6px 0;color:#315846;font-weight:600;font-size:13px;vertical-align:top">' +
      esc_(value.slice(0, separator)) + '</th><td style="padding:6px 0;font-size:13px;word-break:break-word;vertical-align:top">' +
      esc_(value.slice(separator + 2)) + '</td></tr>';
  }).join('');
  var courseRows = pv.items.map(function (i) {
    return '<li style="margin:0 0 5px"><strong>' + esc_(i.subject) + ':</strong> ' + esc_(i.label) +
      (i.review ? ' <span style="color:#59635d">(confirm with family)</span>' : '') +
      (i.note ? '<br><span style="font-size:12px;color:#59635d">' + esc_(oneLine_(i.note)) + '</span>' : '') + '</li>';
  }).join('');
  var submittedCourses = classesText_(rec).split('\n').filter(Boolean).map(function (line) {
    return '<li style="margin:0 0 4px">' + esc_(line) + '</li>';
  }).join('');
  var staffHtml = emailCard_(
    '<p style="font-size:12px;color:#59635d;margin:0 0 4px">Staff notification</p>' +
    '<h1 style="font-size:21px;font-weight:500;line-height:1.3;margin:0 0 11px;color:#293a31">New transfer survey</h1>' +
    (pv.needs_review ? '<p style="display:inline-block;margin:0 0 10px;padding:3px 9px;background:#ecf2ea;color:#315846;border-radius:4px;font-size:12px">Placement to confirm</p>' : '') +
    '<table aria-label="Submission details" width="100%" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;margin:0 0 15px">' + detailRows + '</table>' +
    emailHeading_('First look shown to the family') +
    '<ul style="font-size:13px;margin:0 0 14px;padding-left:19px">' + courseRows + '</ul>' +
    emailHeading_('Current classes, self-reported') +
    (submittedCourses ? '<ul style="font-size:13px;margin:0 0 15px;padding-left:19px">' + submittedCourses + '</ul>' : '<p style="margin:0 0 15px">None listed.</p>') +
    (prior ? emailHeading_('Past courses, names only') + '<p style="font-size:13px;margin:0 0 15px">' + esc_(prior).replace(/\n/g, '<br>') + '</p>' : '') +
    emailButton_('Open submission in Google Sheets', link) +
    '<p style="font-size:12px;color:#59635d;margin:8px 0 0">Requires access to the private submissions Sheet.</p>');
  return {
    to: to.join(','),
    cc: SETTINGS.CC,
    name: SETTINGS.FROM_NAME + ' survey',
    subject: 'New transfer survey: ' + oneLine_(rec.student_name) + ' (grade ' + rec.current_grade + ')' + (pv.needs_review ? ' - needs review' : ''),
    body: lines.join('\n'),
    htmlBody: staffHtml,
    inlineImages: emailLogo_()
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
