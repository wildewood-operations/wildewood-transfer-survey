// Unit tests for the "first look" placement engine. Run: node test/placement.js
const assert = require('assert');
const { buildPreview } = require('../src/shared/placement');

// Build a minimal record: current grade + per-subject answers.
const subj = (subject, course, extra = {}) => ({ subject, course, other_name: null, language_level: null, level: 'Standard', grade: 'B', completed_courses: [], not_taken: false, ...extra });
const skip = subject => ({ subject, course: null, other_name: null, language_level: null, level: null, grade: null, completed_courses: [], not_taken: true });
const rec = (grade, subjects) => ({ current_grade: grade, years: [{ grade, is_current_year: true, subjects, extra_classes: [] }] });
const get = (pv, s) => pv.items.find(i => i.subject === s);
let n = 0; const ok = m => console.log(`ok ${++n} - ${m}`);

// --- Math: Geometry / Algebra II either order ---------------------------------------------------
let pv = buildPreview(rec(9, [subj('Math', 'Geometry')]));        // took Geometry in 9th, no Algebra II yet
assert.equal(get(pv, 'Math').label, 'Algebra II'); assert(/different from our usual sequence/.test(get(pv, 'Math').note)); ok('Geometry in 9th -> Algebra II in 10th (the school’s own example)');
pv = buildPreview(rec(9, [subj('Math', 'Algebra I')]));
assert.equal(get(pv, 'Math').label, 'Geometry'); assert.equal(get(pv, 'Math').review, false); ok('Algebra I in 9th -> Geometry');
pv = buildPreview(rec(10, [subj('Math', 'Algebra II', { completed_courses: [] })]));   // Algebra II first, Geometry not yet
assert.equal(get(pv, 'Math').label, 'Geometry'); assert(/either order/.test(get(pv, 'Math').note)); ok('Algebra II first, Geometry not yet -> Geometry next');
pv = buildPreview(rec(10, [subj('Math', 'Algebra II', { completed_courses: ['Geometry'] })]));
assert.equal(get(pv, 'Math').label, 'Pre-Calculus'); ok('Geometry then Algebra II -> Pre-Calculus');
pv = buildPreview(rec(10, [subj('Math', 'Geometry', { completed_courses: ['Algebra II'] })]));
assert.equal(get(pv, 'Math').label, 'Pre-Calculus'); ok('Algebra II then Geometry -> Pre-Calculus');
pv = buildPreview(rec(11, [subj('Math', 'Algebra II', { completed_courses: ['Geometry'] })]));
assert.equal(get(pv, 'Math').label, 'Pre-Calculus'); assert.equal(get(pv, 'Math').review, false); ok('Algebra II -> Pre-Calculus, even as a senior (decided)');
pv = buildPreview(rec(11, [subj('Math', 'Pre-Calculus', { grade: 'B+' })]));
assert.equal(get(pv, 'Math').label, 'AP Calculus AB'); ok('Pre-Calculus -> AP Calculus AB');
pv = buildPreview(rec(11, [subj('Math', 'AP Calculus AB', { level: 'AP' })]));
assert.equal(get(pv, 'Math').label, 'We’ll talk about options'); assert(get(pv, 'Math').review); ok('top of math sequence -> flagged for a conversation');
pv = buildPreview(rec(10, [subj('Math', 'Algebra I')]));         // an alternate sequence
assert.equal(get(pv, 'Math').label, 'Geometry'); ok('Algebra I in 10th -> Geometry in 11th');
assert(get(pv, 'Math').review, 'alternate math sequence is flagged'); assert.match(get(pv, 'Math').note, /differs from our usual math sequence/); ok('an alternate sequence is flagged for review');
pv = buildPreview(rec(9, [skip('Math')].map(s => ({ ...s, completed_courses: ['Algebra I', 'Geometry'] }))));
assert.equal(get(pv, 'Math').label, 'Algebra II'); assert(get(pv, 'Math').review); ok('not taking math now: uses finished list, flagged to confirm');

pv = buildPreview(rec(9, [subj('Math', 'Integrated Math I')]));
assert.equal(get(pv, 'Math').label, 'Geometry'); assert(get(pv, 'Math').review && /integrated/.test(get(pv, 'Math').note)); ok('Integrated Math I -> Geometry, flagged to confirm');
pv = buildPreview(rec(10, [subj('Math', 'Integrated Math III')]));
assert.equal(get(pv, 'Math').label, 'Pre-Calculus'); assert(get(pv, 'Math').review); ok('Integrated Math III -> Pre-Calculus, flagged to confirm');
pv = buildPreview(rec(9, [subj('Math', 'Integrated Math II', { completed_courses: ['Algebra II'] })]));
assert.equal(get(pv, 'Math').label, 'Pre-Calculus'); ok('Integrated Math II plus Algebra II -> Pre-Calculus');

pv = buildPreview(rec(9, [subj('Math', 'STAG I (Algebra/Geometry/Statistics)')]));
assert.equal(get(pv, 'Math').label, 'Geometry'); assert(get(pv, 'Math').review && /STAG/.test(get(pv, 'Math').note)); ok('STAG I -> likely Geometry, flagged to confirm');
pv = buildPreview(rec(10, [subj('Math', 'STAG III (Algebra 2/Precalculus/Statistics)')]));
assert.equal(get(pv, 'Math').label, 'Pre-Calculus'); assert(get(pv, 'Math').review); ok('STAG III -> likely Pre-Calculus, flagged to confirm');
pv = buildPreview(rec(10, [subj('Math', 'STAG III (Algebra 2/Precalculus/Statistics)', { completed_courses: ['Pre-Calculus'], completed_precalculus_grade: 'B+' })]));
assert.equal(get(pv, 'Math').label, 'AP Calculus AB'); ok('STAG III plus finished Pre-Calculus -> AP Calculus AB, flagged');

// --- Science: any order -----------------------------------------------------------------------
pv = buildPreview(rec(9, [subj('Science', 'Biology')]));
assert.equal(get(pv, 'Science').label, 'Chemistry'); ok('Biology -> Chemistry');
pv = buildPreview(rec(9, [subj('Science', 'Physics')]));
assert.equal(get(pv, 'Science').label, 'Biology'); assert(/any order/.test(get(pv, 'Science').note)); ok('Physics first -> Biology next (any order)');
pv = buildPreview(rec(10, [subj('Science', 'Chemistry', { completed_courses: ['Physics'] })]));
assert.equal(get(pv, 'Science').label, 'Biology'); ok('Physics + Chemistry done -> Biology');
pv = buildPreview(rec(10, [subj('Science', 'Physics', { completed_courses: ['Biology', 'Chemistry'] })]));
assert.equal(get(pv, 'Science').label, 'Environmental Science'); ok('all three labs -> Environmental Science');
pv = buildPreview(rec(11, [subj('Science', 'Physical Science')]));
assert(get(pv, 'Science').review); ok('only one year left but three labs missing -> flagged');

// --- Language ----------------------------------------------------------------------------------
pv = buildPreview(rec(9, [subj('World language', 'Spanish', { language_level: 'Level I' })]));
assert.equal(get(pv, 'World language').label, 'Spanish II'); ok('Spanish I -> Spanish II');
pv = buildPreview(rec(9, [subj('World language', 'French', { language_level: 'Level II' })]));
assert(get(pv, 'World language').review && /Spanish/.test(get(pv, 'World language').note)); ok('French -> flagged, mentions Spanish');
pv = buildPreview(rec(11, [subj('World language', 'Spanish', { language_level: 'Level III' })]));
assert.equal(get(pv, 'World language').label, 'Not offered in grade 12'); ok('grade 12 has no language class');
pv = buildPreview(rec(10, [subj('World language', 'Spanish', { language_level: 'Level III' })]));
assert(get(pv, 'World language').review); ok('beyond Spanish III before senior year -> flagged');

// --- History: what's been taken ------------------------------------------------------------------
pv = buildPreview(rec(11, [subj('History', 'World History', { completed_courses: ['U.S. History I', 'U.S. History II'] })]));
assert.equal(get(pv, 'History').label, 'Optional elective'); assert.equal(get(pv, 'History').review, false); ok('three distinct history years -> optional elective');
pv = buildPreview(rec(11, [subj('History', 'World History', { completed_courses: ['U.S. History I'] })]));
assert.equal(get(pv, 'History').label, 'U.S. History II'); ok('junior in World History with U.S. History I done -> U.S. History II');
pv = buildPreview(rec(11, [subj('History', 'World History')]));
assert.equal(get(pv, 'History').label, 'U.S. History I'); assert(get(pv, 'History').review); ok('junior with no U.S. History yet -> U.S. History I, flagged');
pv = buildPreview(rec(10, [subj('History', 'World History')]));
assert.equal(get(pv, 'History').label, 'U.S. History I'); assert.match(get(pv, 'History').note, /U.S. History I in grade 11 and U.S. History II in grade 12/); ok('grade 11 U.S. History I and grade 12 U.S. History II are described as a valid path');
pv = buildPreview(rec(9, [subj('History', 'U.S. History I')]));
assert.equal(get(pv, 'History').label, 'U.S. History II'); assert.equal(get(pv, 'History').review, false); ok('U.S. History I in 9th -> U.S. History II, no flag');
pv = buildPreview(rec(10, [subj('History', 'AP U.S. History')]));
assert.equal(get(pv, 'History').label, 'Modern World History'); assert(/world history is one option/.test(get(pv, 'History').note)); ok('U.S. History done early, no world history -> Modern World History');
pv = buildPreview(rec(10, [subj('History', 'AP U.S. History', { completed_courses: ['Modern World History'] })]));
assert.equal(get(pv, 'History').label, 'We’ll confirm remaining history credit'); assert(get(pv, 'History').review); ok('AP U.S. History plus world history covers topics but is not automatically three years');
pv = buildPreview(rec(8, [subj('History', 'Civics')]));
assert.equal(get(pv, 'History').label, 'Modern World History'); assert.equal(get(pv, 'History').review, false); ok('8th-grade Civics -> Modern World History');
pv = buildPreview(rec(9, [subj('History', 'Other', { other_name: 'Ancient Civilizations' })]));
assert(get(pv, 'History').review && /fits/.test(get(pv, 'History').note)); ok('unknown history class -> flagged to confirm');

// --- English / history / extras ------------------------------------------------------------------
pv = buildPreview(rec(8, [subj('English', 'English 8')]));
assert.equal(pv.entering_grade, 9); assert(/Language Arts 9/.test(get(pv, 'English').label)); ok('grade 8 applicant enters grade 9');
pv = buildPreview(rec(10, [subj('English', 'English 10', { level: 'Honors', grade: 'A-' })]));
assert.equal(get(pv, 'English').label, 'AP Language and Composition'); assert(/option for junior year/.test(get(pv, 'English').note)); ok('strong Honors student: AP Language replaces English 11');
pv = buildPreview(rec(11, [subj('English', 'English 11', { level: 'Honors', grade: 'A' })]));
assert.equal(get(pv, 'English').label, 'AP Literature and Composition'); ok('strong Honors student: AP Literature replaces English 12');
pv = buildPreview(rec(10, [subj('English', 'English 10', { level: 'Honors', grade: 'B' })]));
assert(/Language Arts 11/.test(get(pv, 'English').label)); ok('Honors with B stays in English 11');
pv = buildPreview(rec(10, [subj('English', 'English 10', { level: 'College prep', grade: 'A' })]));
assert.equal(get(pv, 'English').label, 'AP Language and Composition'); ok('strong non-Honors English 10 student can consider AP Language');
pv = buildPreview(rec(10, [subj('English', 'AP Language', { level: 'AP' })]));
assert.equal(get(pv, 'English').label, 'English Language Arts 11'); assert(get(pv, 'English').review); ok('do not repeat AP Language or automatically move AP Literature to junior year');
pv = buildPreview(rec(9, [subj('History', 'Modern World History')]));
assert.equal(get(pv, 'History').label, 'U.S. History I'); ok('Modern World -> U.S. History I');
pv = buildPreview(rec(10, [subj('History', 'U.S. History I')]));
assert.equal(get(pv, 'History').label, 'U.S. History II'); ok('U.S. History I -> II');
pv = buildPreview(rec(11, [subj('History', 'U.S. History II')]));
assert.equal(get(pv, 'History').label, 'Modern World History'); assert(get(pv, 'History').review); ok('senior with U.S. History topics and fewer than three years -> review remaining history');
pv = buildPreview(rec(11, [subj('English', 'English 11')]));
assert(pv.also.includes('College Counseling & Career Readiness')); ok('grade 12 extras listed');
pv = buildPreview(rec(10, [subj('Math', 'Geometry', { grade: 'D' })]));
assert(get(pv, 'Math').review && /grade/.test(get(pv, 'Math').note)); ok('low term-1 grade flagged');
pv = buildPreview(rec(9, [subj('Math', 'Algebra I')]));
assert(get(pv, 'English').review && /confirm/.test(get(pv, 'English').label)); ok('subject with no answer -> "we’ll confirm", flagged');
assert.equal(pv.needs_review, true); ok('overall needs_review rolls up');



// Boundary cases for the B+ option and three-year credit.
for (const grade of ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D', 'F', 'Pass', 'Different scale', 'Not yet', null]) {
  const eligible = ['A+', 'A', 'A-', 'B+'].includes(grade);
  for (const [subject, year, course, ap, extra] of [
    ['English', 10, 'English 10', 'AP Language and Composition', {}],
    ['English', 11, 'English 11', 'AP Literature and Composition', {}],
    ['English', 11, 'AP Language', 'AP Literature and Composition', {level:'AP'}],
    ['Math', 11, 'Pre-Calculus', 'AP Calculus AB', {}],
    ['Math', 11, 'Other', 'AP Calculus AB', {other_name:'Precalc'}],
  ]) {
    assert.equal(get(buildPreview(rec(year,[subj(subject,course,{ grade,...extra })])),subject).label === ap, eligible);
  }
}
ok('75 grade/route checks: B+ is inclusive; B, unknown and other scales do not trigger AP');
for (const [course, extra] of [
  ['AP Literature', { grade: 'A' }], ['Other', { other_name: 'AP English Literature and Composition', grade: 'A' }],
  ['English 11', { grade:'A+', completed_courses:['AP Literature'] }],
]) {
  assert.match(get(buildPreview(rec(11,[subj('English',course,extra)])),'English').note,/won’t need to repeat/);
}
ok('never repeat AP Literature for current, previous or equivalent named course');
for (const current of [10,11]) {
  const history = extra => get(buildPreview(rec(current,[subj('History','Other',{other_name:'Global studies',...extra})])),'History');
  assert.equal(history({history_years:3}).label,'Optional elective'); assert.equal(history({history_years:3}).review,false);
  assert.notEqual(history({history_years:2}).label,'Optional elective');
}
assert.equal(get(buildPreview(rec(11,[{...skip('History'),history_years:3}])),'History').review,false);
assert.notEqual(get(buildPreview(rec(8,[subj('History','World History',{history_years:3})])),'History').label,'Optional elective');
ok('three years applies to other credits and students not taking history now, never to middle school');

console.log(`\nall ${n} placement checks passed`);
