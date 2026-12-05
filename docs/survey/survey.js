/* Wildewood "Where does your student fit?" survey.
   Nothing is stored in the browser (no localStorage, cookies, or URL state). The only network
   calls are this site's own files and one POST to the school's Google Apps Script (WW_API_URL,
   set in config.js). No analytics, no tracking. */
(function () {
'use strict';

const KIOSK = new URLSearchParams(location.search).get('kiosk') === '1'; // not personal data
const IDLE_RESET_MS = 120000;   // two minutes idle -> fresh survey (kiosk only)
const IDLE_WARN_MS = 100000;
const THANKYOU_RESET_MS = 90000; // kiosk: first-look screen -> fresh survey (long enough to read it)
const API_URL = window.WW_API_URL || '';

const SUBJECTS = {
  "English": ["English 8", "English 9", "English 10", "English 11", "English 12", "AP Language", "AP Literature"],
  "Math": ["Pre-Algebra", "Algebra I", "Geometry", "Algebra II", "Integrated Math I", "Integrated Math II", "Integrated Math III", "STAG I (Algebra/Geometry/Statistics)", "STAG II (Algebra 2/Geometry/Statistics)", "STAG III (Algebra 2/Precalculus/Statistics)", "Pre-Calculus", "Calculus", "AP Calculus AB", "AP Calculus BC", "Statistics", "AP Statistics"],
  "Science": ["Physical Science", "Earth Science", "Biology", "Chemistry", "Physics", "Environmental Science", "AP Biology", "AP Chemistry", "AP Physics"],
  "History": ["World History", "Modern World History", "U.S. History I", "U.S. History II", "Civics", "AP U.S. History", "AP World History", "Psychology"],
  "World language": ["Spanish", "French", "Latin", "Mandarin", "Portuguese"]
};
const LEVELS = ["Standard", "College prep", "Honors", "AP", "Not sure"];
const LANG_LEVELS = ["Level I", "Level II", "Level III", "Level IV", "Level V"];
const GRADES = ["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D", "F", "Pass"];

// Fallback if /schools.json can't load (it is same-origin and precached by the page load).
// Current 8th graders pick from the middle schools that feed the high schools on our list;
// everyone else picks from the high schools. The high-school lists are a fallback if schools.json
// can't load; the middle-school lists only come from schools.json.
let SCHOOLS = {
  high: { "Public": ["Norwood High School", "Westwood High School", "Dedham High School", "Walpole High School", "Canton High School", "Sharon High School", "Needham High School", "Medfield High School", "Dover-Sherborn High School", "Milton High School", "Foxborough High School", "Stoughton High School", "Blue Hills Regional Technical"], "Private": ["Xaverian Brothers", "Ursuline Academy", "Archbishop Williams", "Noble and Greenough", "Milton Academy", "Dana Hall", "Al-Noor Academy", "Thayer Academy"] },
  middle: { "Public": [], "Private": [] }
};
const OTHER_SCHOOLS = ["Homeschool", "Another school"];
fetch('schools.json', { credentials: 'omit' }).then(r => r.ok ? r.json() : null).then(list => {
  if (!Array.isArray(list)) return;
  const g = { high: { "Public": [], "Private": [] }, middle: { "Public": [], "Private": [] } };
  list.forEach(x => { if (x.type !== 'public' && x.type !== 'private') return; g[x.level === 'middle' ? 'middle' : 'high'][x.type === 'public' ? 'Public' : 'Private'].push(x.name); });
  if (g.high.Public.length) { SCHOOLS = g; if (steps()[st.step] === 'school') render(); }
}).catch(() => {});
function schoolGroups() { return Object.assign({}, SCHOOLS[st.grade === 8 ? 'middle' : 'high'], { "Other": OTHER_SCHOOLS }); }

const fresh = () => ({ grade: null, years: {}, prior: {}, school: null, schoolOther: "",
  c: { parent: "", email: "", phone: "", student: "" }, consent: false, step: 0, activeSubject: null, sending: false, done: false });
let st = fresh();
const app = document.getElementById('app');
const esc = t => String(t ?? "").replace(/[&<>"]/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m]));

function yearsList() { return st.grade === null ? [] : [{ g: st.grade, current: true }]; }
function priorGrades() { return st.grade >= 10 ? Array.from({length: st.grade - 9}, (_, i) => 9 + i) : []; }
function steps() { return ["grade", ...yearsList().map(y => "year:" + y.g), ...priorGrades().map(g => "prior:" + g), "school", "contact", "review"]; }
const ADMISSIONS_URL = 'https://www.wildewoodsecondaryschool.org/admissions';
function transcriptNote() {
  return `<p class="hint">Please include your student’s transcript with the <a href="${ADMISSIONS_URL}" target="_blank" rel="noopener noreferrer">Wildewood application</a>. No transcript is needed for this survey.</p>`;
}
function priorYear(g) { return st.prior[g] ||= { choices: [], other: '' }; }
function otherPrior(g) { return priorYear(g).other.split(/\r?\n/).map(n => n.trim()).filter(Boolean); }
function priorCourses(g) { return [...new Set([...priorYear(g).choices, ...otherPrior(g)])]; }
function priorBlock(g) {
  const y = priorYear(g);
  let h = `<h2>What classes did your student take in grade ${g}?</h2>
    <p class="lede">Select all that apply. Just the course names are enough. If you’re not sure, leave this blank and continue.</p>`;
  for (const [s, choices] of Object.entries(SUBJECTS)) {
    const opts = s === 'English' ? choices.filter(c => c === 'English ' + g || isAP(c)) : choices;
    const labels = s === 'World language' ? opts.flatMap(c => [c, ...LANG_LEVELS.map((_, i) => c + ' ' + ['I','II','III','IV','V'][i])]) : opts;
    h += `<div class="subj"><h3>${s}</h3><div class="chips">` + labels.map(c =>
      chipH(y.choices.includes(c), `data-act="priorcourse" data-g="${g}" data-v="${esc(c)}"`, esc(c))).join('') + '</div></div>';
  }
  return h + `<label class="f" for="prior-other-${g}">Other courses or electives (optional)</label>
    <textarea id="prior-other-${g}" rows="3" maxlength="2400" data-bind="priorOther" data-g="${g}" placeholder="One course name per line">${esc(y.other)}</textarea>`;
}
function yr(g) { if (!st.years[g]) st.years[g] = { subj: {}, extras: [] }; return st.years[g]; }
function sub(g, s) { const y = yr(g); if (!y.subj[s]) y.subj[s] = {}; return y.subj[s]; }
const subjectNames = Object.keys(SUBJECTS);
function nextSubject(g) { return subjectNames.find(s => !complete(sub(g, s), s)); }

function render(anim) {
  if (st.done) return;
  const S = steps(), k = S[st.step];
  document.getElementById('pbar').style.width = ((st.step) / (S.length)) * 100 + '%';
  document.getElementById('plbl').textContent = `Step ${st.step + 1} of ${S.length}`;
  document.getElementById('back').style.visibility = st.step === 0 ? 'hidden' : 'visible';
  const next = document.getElementById('next');
  next.textContent = st.sending ? "Sending…" : k === "review" ? "Send for review" : "Continue";
  next.disabled = st.sending;
  document.getElementById('back').disabled = st.sending;
  let h = '';
  if (k === "grade") {
    h = `<h2>What grade is your student in now?</h2><p class="lede">Next, we’ll ask about this year’s classes and how they’re going so far.</p><div class="cards big">` +
      [[8, "Applying for grade 9"], [9, "Applying for grade 10"], [10, "Applying for grade 11"], [11, "Applying for grade 12"]].map(([g, t]) =>
        `<button class="card big ${st.grade === g ? 'on' : ''}" data-act="grade" data-v="${g}">Grade ${g}<small>${t}</small></button>`).join('') + `</div>`;
  } else if (k.startsWith("year:")) {
    const g = +k.split(':')[1], cur = g === st.grade;
    const active = st.activeSubject = st.activeSubject || nextSubject(g) || null;
    h = `<h2>Grade ${g}${cur ? ', this year' : ''}</h2><p class="lede">Let’s do one subject at a time. If your student isn’t taking a subject, or you’re not sure, say so instead of guessing.</p>`;
    const done = subjectNames.filter(s => complete(sub(g, s), s)).length;
    h += `<p class="tally">${done} of ${subjectNames.length} subjects done</p><div class="err" id="err" role="alert"></div>`;
    if (active) h += subjBlock(g, active);
    const answered = subjectNames.filter(s => s !== active && complete(sub(g, s), s));
    if (answered.length) {
      h += '<p class="hint">Answered subjects</p>';
      answered.forEach(s => { h += subjectSummary(g, s); });
    }
    if (!nextSubject(g)) {
      yr(g).extras.forEach((e, i) => { h += extraBlock(g, i, e, cur); });
      h += `<button class="linkbtn" data-act="addextra" data-g="${g}">+ Add another class (elective, arts, or anything else)</button>`;
    }
  } else if (k.startsWith("prior:")) {
    h = priorBlock(+k.split(':')[1]);
  } else if (k === "school") {
    h = `<h2>Where does your student go now?</h2><p class="lede">So we know who we’ll coordinate with about records and placement.</p>`;
    for (const [grp, list] of Object.entries(schoolGroups())) {
      if (!list.length) continue;
      h += `<div class="subj" style="border:0;padding:0;background:none"><div class="q" style="margin-top:6px">${grp === "Other" ? "Something else" : grp + " schools"}</div><div class="chips">` +
        list.map(n => `<button class="chip ${st.school === n ? 'on' : ''}" data-act="school" data-v="${esc(n)}">${esc(n)}</button>`).join('') + `</div></div>`;
    }
    if (st.school === "Another school") h += `<label class="f" for="so">School name</label><input type="text" id="so" data-bind="schoolOther" maxlength="120" value="${esc(st.schoolOther)}">`;
    if (st.school && st.school !== "Homeschool" && st.school !== "Another school") h += `<div class="coord">We’ll coordinate with the <strong>${esc(st.school)}</strong> counseling office to request records and confirm placement.</div>`;
    if (st.school === "Homeschool") h += `<div class="coord">We’ll work with <strong>you directly</strong> on records, portfolios, and placement.</div>`;
  } else if (k === "contact") {
    h = `<h2>How can we reach you?</h2><p class="lede">We’ll send your placement preview here.</p>
      <label class="f" for="cs">Student’s name</label><input type="text" id="cs" data-bind="c.student" autocomplete="off" maxlength="120" value="${esc(st.c.student)}">
      <label class="f" for="cp">Parent or guardian name</label><input type="text" id="cp" data-bind="c.parent" autocomplete="name" maxlength="120" value="${esc(st.c.parent)}">
      <label class="f" for="ce">Email</label><input type="email" id="ce" data-bind="c.email" autocomplete="email" maxlength="200" value="${esc(st.c.email)}">
      <label class="f" for="ct">Phone (optional)</label><input type="tel" id="ct" data-bind="c.phone" autocomplete="tel" maxlength="40" value="${esc(st.c.phone)}">
      <label class="consent"><input type="checkbox" id="cc" ${st.consent ? 'checked' : ''}><span>Wildewood Secondary School may use this information to review my student’s placement and contact me about admissions. It won’t be shared outside the school.</span></label>`;
  } else if (k === "review") {
    h = `<h2>Look good?</h2><p class="lede">Here’s everything you shared. Tap Back to change anything.</p><div class="review">`;
    for (const y of yearsList()) {
      const Y = yr(y.g); const rows = [];
      for (const s of Object.keys(SUBJECTS)) {
        const o = Y.subj[s]; if (!o) continue;
        if (o.unknown) { rows.push([s, 'Not sure', '', '']); continue; }
        const fin = o.done && o.done.length ? '<br><small>Also finished: ' + o.done.map(esc).join(', ') + '</small>' :
          o.doneUnknown ? '<br><small>Past classes: not sure</small>' : '';
        if (o.skip) { rows.push([s, 'Not taken' + fin, '', '']); continue; }
        if (o.course) rows.push([s, courseLabel(o) + fin, o.level || '', o.grade || '']);
      }
      const hYears = Y.subj.History && Y.subj.History.historyYears;
      if (y.g >= 9 && hYears !== undefined) rows.push(['History credit', hYears === 3 ? '3 or more years' : hYears === 'unknown' ? 'Not sure' : hYears + ' full year(s)', '', '']);
      Y.extras.forEach(e => { if (e.name) rows.push(['Other', esc(e.name), e.level || '', e.grade || '']); });
      h += `<h3>Grade ${y.g}${y.current ? ' (this year)' : ''}</h3>` + (rows.length ? `<div class="scroll"><table><tr><th>Subject</th><th>Class</th><th>Level</th><th>Grade so far</th></tr>` + rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${esc(r[2])}</td><td>${esc(r[3])}</td></tr>`).join('') + `</table></div>` : `<p>No classes added.</p>`);
    }
    for (const g of priorGrades()) {
      const courses = priorCourses(g);
      h += `<h3>Grade ${g} (past courses)</h3>` + (courses.length
        ? '<ul>' + courses.map(c => '<li>' + esc(c) + '</li>').join('') + '</ul>'
        : '<p>No past courses listed.</p>');
    }
    h += `<h3>Everything else</h3><div class="scroll"><table>
      <tr><td>Current school</td><td>${esc(st.school === "Another school" ? st.schoolOther : st.school) || '—'}</td></tr>
      <tr><td>Student</td><td>${esc(st.c.student)}</td></tr>
      <tr><td>Parent or guardian</td><td>${esc(st.c.parent)}<br>${esc(st.c.email)}${st.c.phone ? '<br>' + esc(st.c.phone) : ''}</td></tr></table></div></div>`;
    // The first look is calculated right here in the browser, so families see it before sending.
    h += transcriptNote() + previewHtml(localPreview(), st.c.student.trim().split(/\s+/)[0] || 'your student');
  }
  if (!k.startsWith("year:")) h += `<div class="err" id="err" role="alert"></div>`;
  if (k === "review" || k === "contact") h += `<p class="legal">Wildewood Secondary School admits students of any race, color, and national or ethnic origin.</p>`;
  app.innerHTML = `<div class="${anim ? 'fade' : ''}">${h}</div>`;
  const cc = document.getElementById('cc'); if (cc) cc.addEventListener('change', () => { st.consent = cc.checked; });
}

// ---- Smart helpers -------------------------------------------------------
const isAP = c => /^AP\b/.test(c || '');                       // "AP Calculus AB" already implies level AP
function inferLevel(name) {                                       // for typed class names ("AP Art History", "Honors Chem")
  const n = name || '';
  if (/^\s*(AP|A\.P\.)(\s|$)|advanced placement/i.test(n)) return 'AP';
  if (/\bhonou?rs?\b/i.test(n)) return 'Honors';
  if (/\bcollege[\s-]?prep\b/i.test(n)) return 'College prep';
  return null;
}
const EXTRA_IDEAS = ["Studio Art", "Band or Chorus", "PE or Health", "Computer Science", "Robotics or Engineering", "Theater", "Business"];
// A 10th grader is almost certainly in English 10, so don't show seven chips. "Other" covers the rest.
function coursesFor(g, s) {
  if (s !== "English") return SUBJECTS[s];
  return SUBJECTS[s].filter(c => c === "English " + g || (isAP(c) && g >= 10));
}

// Math and science can be taken in more than one order (Geometry / Algebra II; Biology /
// Chemistry / Physics), so the current class alone doesn't say what's next. Ask only when the
// answer isn't already implied by the class they picked.
const MATH_DONE = ["Algebra I", "Geometry", "Algebra II", "Pre-Calculus"];
const SCI_DONE = ["Biology", "Chemistry", "Physics"];
const HIST_DONE = ["Modern World History", "U.S. History I", "U.S. History II"];
function doneOpts(s, o) {
  if (!o.skip && !o.course) return null;
  const c = o.skip ? '' : o.course;
  // Always ask, like science: courses can come in different orders, and it confirms the path.
  if (s === "English" && st.grade >= 10) {
    const english = c === "Other" ? o.other || "" : c;
    const opts = ["AP Language", "AP Literature"].filter(course => !new RegExp("^AP (?:English )?" + (course === "AP Language" ? "Lang(?:uage)?" : "Lit(?:erature)?") + "(?: (?:and|&) Composition)?$", "i").test(english.trim()));
    return { q: "Has your student already finished either of these English classes?", opts };
  }
  if (s === "Math") return { q: "Which of these has your student already finished?", opts: MATH_DONE.filter(x => x !== c) };
  if (s === "History") {
    if (st.grade === 8) return null;          // no high school history yet
    const covers = { "World History": ["Modern World History"], "AP World History": ["Modern World History"], "Modern World History": ["Modern World History"],
      "U.S. History I": ["U.S. History I"], "U.S. History II": ["U.S. History II"], "AP U.S. History": ["U.S. History I", "U.S. History II"] }[c] || [];
    const opts = HIST_DONE.filter(x => !covers.includes(x));
    return opts.length ? { q: "Which of these has your student already taken?", opts } : null;
  }
  if (s === "Science") {
    const base = { "Biology": "Biology", "AP Biology": "Biology", "Chemistry": "Chemistry", "AP Chemistry": "Chemistry", "Physics": "Physics", "AP Physics": "Physics" }[c];
    return { q: "Which of these has your student already taken?", opts: base ? SCI_DONE.filter(x => x !== base) : SCI_DONE };
  }
  return null;
}
function complete(o, s) {
  if (o.unknown) return true;
  if (s === "History" && st.grade >= 9 && o.historyYears === undefined) return false;
  const d = doneOpts(s, o), answered = !d || o.doneAnswered;
  if (o.skip) return answered;
  if (o.course === "Other" && !(o.other || "").trim()) return false;
  return !!(o.course && (s === "World language" ? o.lvl : true) && o.level && o.grade) && answered;
}

const courseLabel = o => esc(o.course === "Other" ? (o.other || 'Other') : o.course) + (o.lvl === 'unknown' ? ' (level not sure)' : o.lvl ? ' ' + esc(o.lvl) : '');
const chipH = (on, attrs, label, extra) => `<button class="chip ${extra || ''} ${on ? 'on' : ''}" aria-pressed="${!!on}" ${attrs}>${label}</button>`;

function historyYearsBlock(g) {
  const value = sub(g, "History").historyYears;
  return `<div class="q">By the end of this school year, how many full years of high school history or social studies will your student have completed?</div>
    <p class="hint">Include classes from any school. Count this year’s class only if you expect it to earn a full year of credit.</p><div class="chips">` +
    [[0, 'None'], [1, '1 year'], [2, '2 years'], [3, '3 or more years'], ['unknown', 'Not sure']].map(([n, label]) =>
      chipH(value === n, `data-act="historyyears" data-g="${g}" data-s="History" data-v="${n}"`, label)).join('') + '</div>';
}

function doneBlock(g, s, o, d) {
  const at = `data-g="${g}" data-s="${s}"`, picked = o.done || [], single = d.opts.length === 1;
  let h = `<div class="q">${d.q}</div><div class="chips">` +
    d.opts.map(c => chipH(picked.includes(c), `data-act="done" ${at} data-v="${c}"`, c)).join('') +
    chipH(o.doneAnswered && !picked.length && !o.doneUnknown, `data-act="donenone" ${at}`, single ? 'Not yet' : 'None of these yet', 'ghost') +
    chipH(o.doneUnknown, `data-act="doneunknown" ${at}`, 'I’m not sure', 'ghost') + `</div>`;
  h += s === "History"
    ? `<p class="hint">This helps us suggest the next history class based on what your student has already completed.</p>`
    : s === "English" ? `<p class="hint">This helps us avoid suggesting a class your student has already taken.</p>`
    : `<p class="hint">This helps us pick the right next class, since these can be taken in any order.</p>`;
  return h;
}

function subjectSummary(g, s) {
  const o = sub(g, s);
  const lvl = isAP(o.course) || !o.level ? '' : ` · ${esc(o.level)}`;  // AP courses: don't repeat "AP · AP"
  let txt = o.unknown ? 'Not sure' : o.skip ? 'Not taken' : `${courseLabel(o)}${lvl} · ${esc(o.grade)}`;
  if (o.done && o.done.length) txt += ` · also finished ${o.done.map(esc).join(', ')}`;
  else if (o.doneUnknown) txt += ' · past classes not sure';
  return `<div class="subj done"><div class="summary"><span><strong style="color:var(--head)">${s}</strong><br>${txt}</span><button class="linkbtn" aria-label="Edit ${s}" data-act="edit" data-g="${g}" data-s="${s}">Edit</button></div></div>`;
}

function subjBlock(g, s) {
  const o = sub(g, s), isLang = s === "World language";
  const at = `data-g="${g}" data-s="${s}"`;
  let h = `<div class="subj" aria-labelledby="active-subject"><h3 id="active-subject" tabindex="-1">${s}</h3><div class="chips">` + coursesFor(g, s).map(c => chipH(o.course === c, `data-act="course" ${at} data-v="${c}"`, c)).join('') +
    chipH(o.course === "Other", `data-act="course" ${at} data-v="Other"`, 'Other') +
    chipH(o.skip, `data-act="skip" ${at}`, 'Not taking this', 'ghost') +
    chipH(o.unknown, `data-act="unknown" ${at}`, 'I’m not sure', 'ghost') + `</div>`;
  if (o.course === "Other") h += `<label class="f" for="o${g}${s.replace(/\s/g, '')}">Class name</label><input type="text" id="o${g}${s.replace(/\s/g, '')}" data-bind="other" ${at} maxlength="120" value="${esc(o.other)}">`;
  if (o.course && isLang) h += `<div class="q">Which level?</div><div class="chips">` + LANG_LEVELS.map(l => chipH(o.lvl === l, `data-act="lvl" ${at} data-v="${l}"`, l)).join('') +
    chipH(o.lvl === 'unknown', `data-act="lvl" ${at} data-v="unknown"`, 'I’m not sure', 'ghost') + `</div>`;
  if (isAP(o.course)) h += `<p class="hint">That’s an AP course, so there’s no level to pick.</p>`;
  else if (o.course && (!isLang || o.lvl)) h += `<div class="q">Course level</div><div class="chips">` + LEVELS.map(l => chipH(o.level === l, `data-act="level" ${at} data-v="${l}"`, l)).join('') + `</div>`;
  if (o.level) {
    h += `<div class="q">Grade so far (first term or quarter)</div><div class="chips">` + GRADES.map(x => chipH(o.grade === x, `data-act="gradepick" ${at} data-v="${x}"`, x)).join('') +
      chipH(o.grade === 'Different scale', `data-act="gradepick" ${at} data-v="Different scale"`, 'Different scale', 'ghost') +
      chipH(o.grade === 'Not yet', `data-act="gradepick" ${at} data-v="Not yet"`, 'Not sure yet', 'ghost') + `</div>`;
  }
  const d = doneOpts(s, o);
  if (d && (o.skip || o.grade)) h += doneBlock(g, s, o, d);
  if (s === "History" && g >= 9 && (o.skip || o.grade)) h += historyYearsBlock(g);
  return h + `</div>`;
}

function extraBlock(g, i, e, cur) {
  const at = `data-g="${g}" data-i="${i}"`;
  let h = `<div class="subj"><h3>Another class <button class="linkbtn" data-act="rmextra" ${at}>Remove</button></h3>`;
  if (!e.name.trim()) h += `<div class="chips" style="margin-bottom:10px">` + EXTRA_IDEAS.map(n => chipH(false, `data-act="idea" ${at} data-v="${n}"`, n, 'ghost')).join('') + `</div>`;
  h += `<input type="text" id="x${g}-${i}" placeholder="Or type it: Studio Art, Robotics, AP Art History" data-bind="extra" ${at} maxlength="120" value="${esc(e.name)}">`;
  if (e.name.trim()) {
    h += `<div class="q">Course level</div><div class="chips">` + LEVELS.map(l => chipH(e.level === l, `data-act="xlevel" ${at} data-v="${l}"`, l)).join('') + `</div>`;
    if (e.levelAuto) h += `<p class="hint">We picked ${esc(e.level)} from the class name. Change it if that’s wrong.</p>`;
  }
  if (e.name.trim() && e.level) h += `<div class="q">Grade so far (first term or quarter)</div><div class="chips">` + GRADES.concat(["Different scale"]).map(x => chipH(e.grade === x, `data-act="xgrade" ${at} data-v="${x}"`, x)).join('') +
    chipH(e.grade === 'Not yet', `data-act="xgrade" ${at} data-v="Not yet"`, 'Not sure yet', 'ghost') + `</div>`;
  return h + `</div>`;
}

// Keep the keyboard open and the caret in place when a typed class name changes what we ask next.
function renderKeep() {
  const a = document.activeElement, id = a && a.id, pos = a && a.selectionStart, y = window.scrollY;
  render(); window.scrollTo(0, y);
  const n = id && document.getElementById(id);
  if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (_) {} }
}
function autoLevel(o, name) {
  if (o.level && !o.levelAuto) return;           // never override a choice the parent made
  const inf = inferLevel(name);
  if (inf === (o.level || null)) return;
  o.level = inf; o.levelAuto = !!inf; o.grade = inf ? o.grade : null;
  renderKeep();
}

app.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act, g = b.dataset.g, s = b.dataset.s, v = b.dataset.v;
  const focused = document.activeElement === b;
  if (a === "again") { reset(); return; }
  if (a === "grade") { setGrade(+v); }
  if (a === "historyyears") { sub(g, s).historyYears = v === 'unknown' ? v : +v; }
  if (a === "priorcourse") {
    const list = priorYear(g).choices, i = list.indexOf(v);
    if (i < 0) list.push(v); else list.splice(i, 1);
  }
  if (a === "course") {
    const o = sub(g, s); o.skip = false; o.unknown = false;
    if (o.course !== v) { o.course = v; o.level = isAP(v) ? "AP" : null; o.levelAuto = false; o.grade = null; o.lvl = null; o.other = ""; const d = doneOpts(s, o); o.done = d ? (o.done || []).filter(c => d.opts.includes(c)) : []; o.doneAnswered = o.done.length > 0; o.doneUnknown = false; }
  }
  if (a === "skip") {
    const o = sub(g, s);
    if (!o.skip) st.years[g].subj[s] = { skip: true, historyYears: o.historyYears, done: o.done || [], doneAnswered: !!(o.done || []).length };
  }
  if (a === "unknown") st.years[g].subj[s] = { unknown: true };
  if (a === "done") {
    const o = sub(g, s); o.done = o.done || [];
    const i = o.done.indexOf(v); if (i < 0) o.done.push(v); else o.done.splice(i, 1);
    o.doneAnswered = !!o.done.length; o.doneUnknown = false;
  }
  if (a === "donenone" || a === "doneunknown") { const o = sub(g, s); o.done = []; o.doneAnswered = true; o.doneUnknown = a === "doneunknown"; }
  if (a === "lvl") { sub(g, s).lvl = v; }
  if (a === "level") { const o = sub(g, s); o.level = v; o.levelAuto = false; }
  if (a === "gradepick") sub(g, s).grade = v;
  if (a === "edit") { st.activeSubject = s; render(); focusSubject(); return; }
  if (a === "addextra") { yr(g).extras.push({ name: "", level: null, grade: null }); }
  if (a === "rmextra") { yr(g).extras.splice(+b.dataset.i, 1); }
  if (a === "idea") { const x = yr(g).extras[+b.dataset.i]; x.name = v; x.level = null; x.levelAuto = false; }
  if (a === "xlevel") { const x = yr(g).extras[+b.dataset.i]; x.level = v; x.levelAuto = false; }
  if (a === "xgrade") { const x = yr(g).extras[+b.dataset.i]; x.grade = v; }
  if (a === "school") { st.school = v; }
  const y = window.scrollY; render(); window.scrollTo(0, y);
  if (a === "addextra") document.getElementById(`x${g}-${yr(g).extras.length - 1}`)?.focus();
  else if (focused) {
    const same = Array.from(app.querySelectorAll('[data-act]')).find(n => ['act', 'g', 's', 'v', 'i'].every(key => n.dataset[key] === b.dataset[key]));
    same?.focus({ preventScroll: true });
  }
});
app.addEventListener('input', e => {
  const t = e.target, k = t.dataset.bind; if (!k) return;
  if (k === "schoolOther") st.schoolOther = t.value;
  else if (k === "priorOther") priorYear(t.dataset.g).other = t.value;
  else if (k.startsWith("c.")) st.c[k.slice(2)] = t.value;
  else if (k === "other") { const o = sub(t.dataset.g, t.dataset.s); o.other = t.value; autoLevel(o, t.value); }
  else if (k === "extra") { const x = yr(t.dataset.g).extras[+t.dataset.i], had = !!x.name.trim(); x.name = t.value; autoLevel(x, t.value); if (had !== !!x.name.trim()) renderKeep(); }
});

// A parent may tap the wrong grade first. Carry their answers to the new grade, and drop an English
// choice that doesn't fit it (we only list the matching English course for each grade).
function setGrade(nv) {
  if (st.grade !== null && nv !== st.grade && st.years[st.grade]) {
    st.years[nv] = st.years[st.grade]; delete st.years[st.grade];
    const en = st.years[nv].subj.English;
    if (en && en.course && en.course !== 'Other' && !coursesFor(nv, 'English').includes(en.course)) st.years[nv].subj.English = {};
    if (nv === 8 && st.years[nv].subj.History) delete st.years[nv].subj.History.historyYears;
    st.activeSubject = null;
  }
  st.grade = nv;
  for (const g of Object.keys(st.prior)) if (!priorGrades().includes(+g)) delete st.prior[g];
  // Switching between 8th grade and high school changes the school list; drop a choice that no longer applies.
  if (st.school && !Object.values(schoolGroups()).some(l => l.includes(st.school))) { st.school = null; st.schoolOther = ""; }
}

function err(m) { const el = document.getElementById('err'); if (el) el.textContent = m; }
function focusSubject() {
  const heading = document.getElementById('active-subject');
  if (heading) heading.focus();
}
function moveStep() {
  render(true); window.scrollTo(0, 0);
  if (steps()[st.step].startsWith('year:')) focusSubject();
}

function subjectError(g, s) {
  const o = sub(g, s);
  if (!o.course && !o.skip) return `For ${s}, choose a class, “Not taking this”, or “I’m not sure”.`;
  if (o.course === "Other" && !(o.other || "").trim()) return `Please enter the class name for ${s} or choose another option.`;
  if (!o.skip && s === "World language" && !o.lvl) return 'Please choose the language level or “I’m not sure”.';
  if (!o.skip && (!o.level || !o.grade)) return `Please finish the course level and grade for ${s}. It’s okay to say you’re not sure.`;
  if (doneOpts(s, o) && !o.doneAnswered) return `Please answer the past classes question for ${s}. It’s okay to say you’re not sure.`;
  return 'Please answer the history credit question. It’s okay to say you’re not sure.';
}

document.getElementById('next').addEventListener('click', () => {
  if (st.sending) return;
  const k = steps()[st.step];
  if (k === "grade" && st.grade === null) return err("Pick your student’s current grade to continue.");
  if (k.startsWith("prior:")) {
    const courses = priorCourses(+k.split(':')[1]);
    if (courses.length > 60 || courses.some(c => c.length > 120)) return err('Please enter up to 60 classes, with each course name under 120 characters.');
  }
  if (k === "school" && !st.school) return err("Pick your student’s current school, or choose Something else.");
  if (k === "contact") {
    if (!st.c.student.trim() || !st.c.parent.trim()) return err("Please add your student’s name and your name.");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(st.c.email.trim())) return err("Please add an email we can reach you at.");
    if (!st.consent) return err("Please check the box so we can follow up with you.");
  }
  if (k.startsWith("year:")) {
    const g = +k.split(':')[1], active = st.activeSubject || nextSubject(g);
    if (active && !complete(sub(g, active), active)) {
      err(subjectError(g, active));
      const name = app.querySelector('[data-bind="other"]');
      if (name && !name.value.trim()) name.focus();
      else focusSubject();
      return;
    }
    const pending = nextSubject(g);
    if (pending) {
      st.activeSubject = pending;
      render();
      focusSubject();
      return;
    }
    const i = yr(g).extras.findIndex(e => !e.name.trim() || !(e.level && e.grade));
    if (i >= 0) {
      err('Please finish the extra class or remove it. It’s okay to say you’re not sure about its level or grade.');
      document.getElementById(`x${g}-${i}`)?.focus();
      return;
    }
    st.activeSubject = null;
  }
  if (k === "review") return finish();
  st.step++; moveStep();
});
document.getElementById('back').addEventListener('click', () => { if (!st.sending && st.step > 0) { st.step--; moveStep(); } });

// Convert the on-screen state into the production record shape.
function buildRecord() {
  const years = yearsList().map(y => {
    const Y = yr(y.g), subjects = [];
    for (const s of Object.keys(SUBJECTS)) {
      const o = Y.subj[s]; if (!o || o.unknown) continue; // An unknown subject is not a claim that it wasn't taken.
      const facts = {};
      if (s === "History" && y.g >= 9) facts.history_years = o.historyYears ?? null;
      if (s === "History" && o.historyYears !== undefined && !o.course && !o.skip) {
        subjects.push({ subject: s, completed_courses: [], not_taken: true, ...facts });
        continue;
      }
      if (o.skip) subjects.push({ subject: s, course: null, other_name: null, language_level: null, level: null, grade: null, completed_courses: o.done || [], not_taken: true, ...facts });
      else if (o.course) subjects.push({ subject: s, course: o.course, other_name: o.course === "Other" ? ((o.other || '').trim() || null) : null,
        language_level: o.lvl === 'unknown' ? null : o.lvl || null, level: o.level || null, grade: o.grade || null, completed_courses: o.done || [], not_taken: false, ...facts });
    }
    const extra_classes = Y.extras.filter(e => e.name.trim()).map(e => ({ name: e.name.trim(), level: e.level || null, grade: e.grade || null }));
    return { grade: y.g, is_current_year: y.current, subjects, extra_classes };
  });
  const other = st.school === "Another school";
  const prior = priorGrades().map(g => ({ grade: g, courses: priorCourses(g) })).filter(y => y.courses.length);
  return {
    current_grade: st.grade, years,
    ...(prior.length ? { prior_coursework: prior } : {}),
    current_school: { name: st.school, other_name: other ? (st.schoolOther.trim() || null) : null },
    student_name: st.c.student.trim(), parent_name: st.c.parent.trim(), parent_email: st.c.email.trim(),
    parent_phone: st.c.phone.trim(), consent: st.consent === true
  };
}

async function finish() {
  st.sending = true; render();
  const payload = JSON.stringify({ record: buildRecord(), website: document.getElementById('hp').value }); // website = honeypot
  let body = null;
  try {
    // A plain-text body lets the browser post to Google Apps Script without a CORS preflight.
    const res = await fetch(API_URL, { method: 'POST', body: payload, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', credentials: 'omit' });
    body = await res.json();
  } catch (_) { body = null; }
  st.sending = false;
  if (body && body.ok) return showThanks(body);
  render();
  if (!body) err("We couldn’t send that. Check your connection and try again. Your answers are still here.");
  else err(body.error || "Something went wrong on our end. Please try again in a moment. Your answers are still here.");
}

// Same rules as the Apps Script (placement.js is loaded before this file).
function localPreview() {
  try { return typeof Placement !== 'undefined' && st.grade !== null ? Placement.buildPreview(buildRecord()) : null; } catch (_) { return null; }
}

function previewHtml(pv, kid) {
  if (!pv || !Array.isArray(pv.items)) return '';
  return `<div class="review preview"><h3>A first look at ${esc(kid)}’s year at Wildewood</h3>
    <p class="hint">Grade ${esc(pv.entering_grade)}, based on what you told us. We’ll confirm everything when we review your student’s records.</p>
    <div class="scroll"><table><tr><th>Subject</th><th>Likely class</th></tr>` +
    pv.items.map(i => `<tr><td>${esc(i.subject)}</td><td><strong style="color:var(--head)">${esc(i.label)}</strong>${i.review ? ' <span class="pill">We’ll confirm</span>' : ''}${i.note ? `<br><small>${esc(i.note)}</small>` : ''}</td></tr>`).join('') +
    `<tr><td>Also</td><td>${esc((pv.also || []).join(' · '))}</td></tr></table></div></div>`;
}

function showThanks(body) {
  st.done = true;
  document.getElementById('pbar').style.width = '100%';
  document.getElementById('plbl').textContent = 'All done';
  document.getElementById('foot').style.display = 'none';
  const first = (st.c.parent.trim().split(/\s+/)[0]) || 'there';
  const kid = st.c.student.trim().split(/\s+/)[0] || 'your student';
  const days = body && Number.isInteger(body.replyBusinessDays) && body.replyBusinessDays > 0 ? body.replyBusinessDays : null;
  const by = body && typeof body.replyBy === 'string' && body.replyBy ? body.replyBy : null;
  const when = by ? ` You can expect to hear from us by <strong>${esc(by)}</strong>.`
    : days ? ` You can expect to hear from us within <strong>${days} business day${days === 1 ? '' : 's'}</strong>.` : '';
  app.innerHTML = `<div class="finished fade"><div class="mark" aria-hidden="true">✓</div>
    <h2>Thank you, ${esc(first)}!</h2>
    <p class="lede">We received ${esc(kid)}’s information. A member of the Wildewood team will review it and email you a placement preview.${when}</p>
    ${previewHtml((body && body.preview) || localPreview(), kid)}
    <p class="lede" style="margin-top:22px">A confirmation, with this first look, is on its way to your inbox. In the meantime, applications for our founding class are due <strong>February 1, 2027</strong>.</p>
    ${transcriptNote()}
    <button class="btn" data-act="again" style="margin-top:8px">Tell us about another student</button></div>`;
  window.scrollTo(0, 0);
  if (KIOSK) setTimeout(() => { if (st.done) reset(); }, THANKYOU_RESET_MS);
}

// Wipe every answer and return to step one.
function reset() {
  st = fresh();
  document.getElementById('hp').value = '';
  document.getElementById('foot').style.display = '';
  document.getElementById('idle').hidden = true;
  render(true); window.scrollTo(0, 0);
}

// Kiosk: one family's answers must never show for the next.
if (KIOSK) {
  let last = Date.now();
  const touch = () => { last = Date.now(); document.getElementById('idle').hidden = true; };
  ['pointerdown', 'keydown', 'input', 'scroll', 'touchstart'].forEach(ev => document.addEventListener(ev, touch, { passive: true, capture: true }));
  setInterval(() => {
    const idle = Date.now() - last;
    const dirty = st.done || st.step > 0 || st.grade !== null;
    if (!dirty) return;
    if (idle >= IDLE_RESET_MS) { reset(); last = Date.now(); }
    else if (idle >= IDLE_WARN_MS && !st.done) document.getElementById('idle').hidden = false;
  }, 5000);
  window.addEventListener('pageshow', e => { if (e.persisted) reset(); }); // back/forward cache
}

render(true);
})();
