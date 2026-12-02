// "First look" placement preview. Pure function: record in, preview out. No I/O.
// Works in both Node (tests) and Google Apps Script (production); no require/import.
//
// Wildewood places by SEQUENCE, not by grade slot: the next course is the next one the student
// hasn't completed whose prerequisites are met. A student who took Geometry in 9th gets
// Algebra II in 10th. Order-flexible, per the school:
//   - Geometry and Algebra II (both need Algebra I; Pre-Calculus follows both)
//   - Biology, Chemistry, and Physics (any order; Environmental Science after)
// Anything unusual is flagged "review" so the team confirms it. Always a first look, never a promise.
var Placement = (function () {
  'use strict';

  // 2027-28 founding-year catalog (Norwood School Committee memo, Tab C).
  var CATALOG = {
    version: '2027-28 founding year (Norwood School Committee memo, Tab C)',
    everyGrade: ['Health, Wellness & Physical Education', 'Art or Music'],
    gradeExtras: {
      11: ['Media Literacy', 'SAT Prep'],
      12: ['College Counseling & Career Readiness', 'Creative Conversations and Spoken Word']
    }
  };

  var LOW = ['C-', 'D', 'F'];
  var AP_READY = ['A+', 'A', 'A-', 'B+'];
  function isAP(c) { return /^AP\b/.test(c || ''); }
  function item(subject, label, note, review) { return { subject: subject, label: label, note: note || null, review: !!review }; }

  // ---- Math ----------------------------------------------------------------
  var MATH_IMPLIES = {
    'Algebra I': ['alg1'],
    'Geometry': ['alg1', 'geo'],
    'Algebra II': ['alg1', 'alg2'],
    // Integrated Math I-III cover Algebra I, Geometry and Algebra II between them.
    'Integrated Math I': ['alg1'],
    'Integrated Math II': ['alg1', 'geo'],
    'Integrated Math III': ['alg1', 'geo', 'alg2'],
    // Canton High School's STAG courses combine Algebra, Geometry, Statistics and Precalculus.
    // Conservative mapping; always flagged for the team to confirm.
    'STAG I (Algebra/Geometry/Statistics)': ['alg1'],
    'STAG II (Algebra 2/Geometry/Statistics)': ['alg1', 'geo'],
    'STAG III (Algebra 2/Precalculus/Statistics)': ['alg1', 'geo', 'alg2'],
    'Pre-Calculus': ['alg1', 'geo', 'alg2', 'pre'],
    'Calculus': ['alg1', 'geo', 'alg2', 'calc'],
    'AP Calculus AB': ['alg1', 'geo', 'alg2', 'pre', 'calc'],
    'AP Calculus BC': ['alg1', 'geo', 'alg2', 'pre', 'calc']
  };
  var MATH_STANDARD_GRADE = { 'Algebra I': 9, 'Geometry': 10, 'Algebra II': 11, 'Pre-Calculus': 12, 'Calculus': 12, 'AP Calculus AB': 12 };

  function nextMath(done) {
    if (!done.has('alg1')) return 'Algebra I';
    if (done.has('calc')) return null;                  // top of our math sequence
    if (!done.has('geo')) return 'Geometry';
    if (!done.has('alg2')) return 'Algebra II';
    if (!done.has('pre')) return 'Pre-Calculus';        // decided: Algebra II is followed by Pre-Calculus
    return 'AP Calculus AB';
  }

  function previewMath(o, e) {
    var done = new Set();
    function add(c) { (MATH_IMPLIES[c] || []).forEach(function (k) { done.add(k); }); }
    if (!o.not_taken) add(o.course);
    (o.completed_courses || []).forEach(add);
    var label = nextMath(done);
    if (!label) return item('Math', 'We’ll talk about options', 'AP Calculus is the top math course we offer, so we’ll plan the next step with you.', true);
    var note = null, review = false;
    // Geometry and Algebra II are interchangeable: the first is usual in grade 10, the second in 11.
    var other = label === 'Geometry' ? 'alg2' : label === 'Algebra II' ? 'geo' : null;
    var std = other ? (done.has(other) ? 11 : 10) : MATH_STANDARD_GRADE[label];
    if (label === 'Geometry' && done.has('alg2')) note = 'Geometry and Algebra II can go in either order, so Geometry is next.';
    else if (label === 'Algebra II' && done.has('geo')) note = 'Geometry and Algebra II can go in either order, so Algebra II is next.';
    if (std && e < std) note = (note ? note + ' ' : '') + 'That course order is different from our usual sequence.';
    if (std && e > std) { review = true; note = 'This differs from our usual math sequence. We’ll work with you to plan the next courses.'; }
    if (!o.not_taken && /^Integrated Math/.test(o.course || '')) {
      review = true;
      note = (note ? note + ' ' : '') + 'We’ll confirm how your student’s integrated math lines up with our courses.';
    }
    if (!o.not_taken && /^STAG /.test(o.course || '')) {
      review = true;
      note = 'STAG combines several courses, so we’ll confirm the right next class with you.';
    }
    return item('Math', label, note, review);
  }

  // ---- Science -------------------------------------------------------------
  var SCI_KEY = { 'Biology': 'bio', 'AP Biology': 'bio', 'Chemistry': 'chem', 'AP Chemistry': 'chem', 'Physics': 'phys', 'AP Physics': 'phys', 'Environmental Science': 'env' };
  var SCI_NAME = { bio: 'Biology', chem: 'Chemistry', phys: 'Physics', env: 'Environmental Science' };
  var LABS = ['bio', 'chem', 'phys'];

  function previewScience(o, e) {
    var done = new Set();
    if (!o.not_taken && SCI_KEY[o.course]) done.add(SCI_KEY[o.course]);
    (o.completed_courses || []).forEach(function (c) { if (SCI_KEY[c]) done.add(SCI_KEY[c]); });
    var nextLab = LABS.filter(function (k) { return !done.has(k); })[0];
    var key = nextLab || (!done.has('env') ? 'env' : null);
    if (!key) return item('Science', 'We’ll talk about options', 'Biology, Chemistry, Physics, and Environmental Science are all done, so we’ll plan the next step with you.', true);
    var doneLabs = LABS.filter(function (k) { return done.has(k); });
    var inOrder = doneLabs.every(function (k, i) { return k === LABS[i]; });
    var note = !inOrder ? 'Our three lab sciences can go in any order, so we start with the next one.' : null;
    var missing = LABS.length - doneLabs.length, yearsLeft = 13 - e;   // years at Wildewood, counting the entering year
    var review = false;
    if (missing > yearsLeft) { review = true; note = 'We’ll talk through how to fit in all three lab sciences.'; }
    return item('Science', SCI_NAME[key], note, review);
  }

  // ---- World language (Spanish I-III only) --------------------------------
  function previewLanguage(o, e) {
    var spanish = !o.not_taken && o.course === 'Spanish';
    var n = spanish ? ({ 'Level I': 1, 'Level II': 2, 'Level III': 3, 'Level IV': 4, 'Level V': 5 }[o.language_level] || 0) : 0;
    if (!o.not_taken && o.course && !spanish) {
      return item('World language', 'We’ll talk about options',
        'We teach Spanish I–III. We’ll talk with you about whether to continue ' + (o.course === 'Other' ? 'your current language' : o.course) + ' or move to Spanish.', true);
    }
    if (e >= 12) {
      return item('World language', 'Not offered in grade 12', n >= 2 ? null : 'Massachusetts’ college-prep program asks for two years of one language, so we’ll talk about how to fit that in.', n < 2);
    }
    if (!spanish) return item('World language', 'Spanish I', 'Spanish I, or higher if your student has studied before. We’ll confirm.', true);
    if (n >= 3) return item('World language', 'We’ll talk about options', 'Spanish III is the highest Spanish level we offer, so we’ll plan the next step with you.', true);
    var label = 'Spanish ' + ['I', 'II', 'III'][n];       // next level
    return item('World language', label, e === 11 && n === 2 ? 'Spanish III is an elective in grade 11, alongside Art or Music.' : null);
  }

  // ---- History -------------------------------------------------------------
  // Like math and science, history isn't one class per grade: a junior in World History may have
  // finished U.S. History already. Rule: continue U.S. History first (I, then II), then fill in
  // world history if it's missing, and AP Psychology senior year.
  var HIST_IMPLIES = {
    'Modern World History': ['world'], 'World History': ['world'], 'AP World History': ['world'],
    'U.S. History I': ['us1'], 'U.S. History II': ['us1', 'us2'], 'AP U.S. History': ['us1', 'us2']
  };
  var HIST_STANDARD_GRADE = { 'Modern World History': 9, 'U.S. History I': 10, 'U.S. History II': 11, 'AP Psychology': 12 };

  function previewHistory(o, e) {
    var done = new Set();
    function add(c) { (HIST_IMPLIES[c] || []).forEach(function (k) { done.add(k); }); }
    if (!o.not_taken) add(o.course);
    (o.completed_courses || []).forEach(add);
    var label, note = null, review = false;
    if (!done.has('us1') && !done.has('us2')) label = done.has('world') ? 'U.S. History I' : 'Modern World History';
    else if (!done.has('us1')) label = 'U.S. History I';
    else if (!done.has('us2')) label = 'U.S. History II';
    else if (!done.has('world') && e < 12) { label = 'Modern World History'; note = 'Your student has finished U.S. History, so world history comes next.'; }
    else label = 'AP Psychology';
    if (label === 'AP Psychology' && e < 12) { review = true; note = 'AP Psychology is a senior course, so we’ll talk about options.'; }
    else if (!note && e > HIST_STANDARD_GRADE[label]) {
      review = true;
      note = e === 11 && label === 'U.S. History I' && done.has('world')
        ? 'U.S. History I in grade 11 and U.S. History II in grade 12 is another way to complete our history sequence. We’ll confirm the plan with you.'
        : 'This differs from our usual history sequence. We’ll work with you to plan the next courses.';
    }
    var known = o.not_taken || HIST_IMPLIES[o.course] || o.course === 'Civics' || o.course === 'Psychology';
    if (!known) { review = true; note = (note ? note + ' ' : '') + 'We’ll confirm where your student’s history class fits.'; }
    return item('History', label, note, review);
  }

  // ---- English -------------------------------------------------------------
  var ELA = { 9: 'English Language Arts 9', 10: 'English Language Arts 10 (American literature)', 11: 'English Language Arts 11', 12: 'English Language Arts 12' };
  var AP_ELA = { 11: 'AP Language and Composition', 12: 'AP Literature and Composition' };
  function previewEnglish(o, e) {
    if (e >= 11) {
      // DECIDED: AP Language replaces English 11, and AP Literature replaces English 12, for students
      // in AP English now, or with strong Honors work (A-/B+ or better).
      if (o.level === 'AP' || isAP(o.course)) return item('English', AP_ELA[e], 'In place of ' + ELA[e] + ', based on your student’s current AP class. We’ll confirm.');
      if (o.level === 'Honors' && AP_READY.indexOf(o.grade) >= 0) return item('English', AP_ELA[e], 'In place of ' + ELA[e] + ', based on strong Honors work. We’ll confirm when we review your student’s records.');
    }
    return item('English', ELA[e]);
  }

  // ---- Assemble ------------------------------------------------------------
  function buildPreview(record) {
    var e = record.current_grade + 1;                     // grade at Wildewood
    var year = (record.years || []).filter(function (y) { return y.is_current_year; })[0] || { subjects: [] };
    function by(s) { return year.subjects.filter(function (x) { return x.subject === s; })[0]; }
    var items = [];
    [['English', previewEnglish], ['Math', previewMath], ['Science', previewScience], ['History', previewHistory], ['World language', previewLanguage]].forEach(function (pair) {
      var o = by(pair[0]);
      if (!o) { items.push(item(pair[0], 'We’ll confirm with you', 'We didn’t get enough to suggest a class yet.', true)); return; }
      var it = pair[1](o, e);
      if (!o.not_taken && o.grade && (LOW.indexOf(o.grade) >= 0 || o.grade === 'Different scale')) {
        it.review = true;
        it.note = (it.note ? it.note + ' ' : '') + (o.grade === 'Different scale' ? 'We’ll translate your school’s grading scale.' : 'We’ll look at this term’s grade together before confirming.');
      }
      if (o.not_taken && !it.review) { it.review = true; it.note = (it.note ? it.note + ' ' : '') + 'Your student isn’t taking this now, so we’ll confirm where to start.'; }
      items.push(it);
    });
    return {
      catalog: CATALOG.version,
      entering_grade: e,
      items: items,
      also: CATALOG.everyGrade.concat(CATALOG.gradeExtras[e] || []),
      needs_review: items.some(function (i) { return i.review; })
    };
  }

  return { buildPreview: buildPreview };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Placement;
