// Validates and normalizes a submission. The server never trusts the browser: it rebuilds the
// record from allowed fields only, with length caps, so nothing unexpected is stored.
// Works in both Node (tests) and Google Apps Script (production); no require/import.
var Validate = (function () {
  'use strict';
  class ValidationError extends Error {}

  var SUBJECTS = ['English', 'Math', 'Science', 'History', 'World language'];
  var LEVELS = ['Standard', 'College prep', 'Honors', 'AP', 'Not sure'];
  var LANG_LEVELS = ['Level I', 'Level II', 'Level III', 'Level IV', 'Level V'];
  // Self-reported first term / quarter grades. An estimate is fine. "Not yet" = not sure yet.
  var GRADES = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D', 'F', 'Pass', 'Different scale', 'Not yet'];
  // Courses a parent can tick as already finished (Geometry/Algebra II and the lab sciences can
  // be taken in any order, so the current class alone doesn't say what's next).
  var COMPLETED_OK = ['Pre-Algebra', 'Algebra I', 'Geometry', 'Algebra II', 'Pre-Calculus', 'Calculus', 'Biology', 'Chemistry', 'Physics', 'Environmental Science', 'Modern World History', 'U.S. History I', 'U.S. History II', 'AP Language', 'AP Literature'];

  function str(v, max, field) {
    if (v === null || v === undefined) return null;
    if (typeof v !== 'string') throw new ValidationError('Something looks off in the ' + field + ' field.');
    var t = v.trim();
    if (t.length > max) throw new ValidationError('The ' + field + ' field is too long.');
    return t || null;
  }
  function oneOf(v, allowed, field) {
    if (v === null || v === undefined) return null;
    if (allowed.indexOf(v) < 0) throw new ValidationError('Something looks off in the ' + field + ' field.');
    return v;
  }
  function completed(v) {
    if (v === null || v === undefined) return [];
    if (!Array.isArray(v) || v.length > 10) throw new ValidationError('Something looks off in the finished-classes field.');
    var out = [];
    v.forEach(function (c) { c = oneOf(c, COMPLETED_OK, 'finished classes'); if (out.indexOf(c) < 0) out.push(c); });
    return out;
  }

  function priorCoursework(v, currentGrade) {
    if (v == null) return [];
    if (!Array.isArray(v) || v.length > Math.max(0, currentGrade - 9)) {
      throw new ValidationError('Please check the past grade levels in the class list.');
    }
    var seen = [];
    return v.map(function (y) {
      if (!y || !Number.isInteger(y.grade) || y.grade < 9 || y.grade >= currentGrade || seen.indexOf(y.grade) >= 0 ||
          !Array.isArray(y.courses) || y.courses.length > 60) {
        throw new ValidationError('Please check the past grade levels and course names.');
      }
      seen.push(y.grade);
      var courses = [];
      y.courses.forEach(function (c) {
        var name = str(c, 120, 'past course name');
        if (name && courses.indexOf(name) < 0) courses.push(name);
      });
      return { grade: y.grade, courses: courses };
    }).filter(function (y) { return y.courses.length; }).sort(function (a, b) { return a.grade - b.grade; });
  }

  function validateRecord(raw) {
    if (!raw || typeof raw !== 'object') throw new ValidationError('We couldn’t read that submission. Please try again.');
    var grade = raw.current_grade;
    if ([8, 9, 10, 11].indexOf(grade) < 0) throw new ValidationError('Please pick your student’s current grade.');

    // Keep placement inputs separate from the optional, names-only prior coursework.
    if (!Array.isArray(raw.years) || raw.years.length !== 1)
      throw new ValidationError('Something is missing from the class list. Please go back and check this year’s classes.');

    var years = raw.years.map(function (y) {
      if (!y || y.grade !== grade || y.is_current_year !== true) throw new ValidationError('The class list looks off. Please try again.');
      var subjects = (Array.isArray(y.subjects) ? y.subjects : []).slice(0, 5).map(function (s) {
        var subject = oneOf(s.subject, SUBJECTS, 'subject');
        var notTaken = s.not_taken === true;
        var course = notTaken ? null : str(s.course, 120, 'class name');
        if (!notTaken && !course) throw new ValidationError('A class is missing its name.');
        var past = completed(s.completed_courses);
        var historyYears = subject === 'History' && grade >= 9 ? oneOf(s.history_years, [0, 1, 2, 3, 'unknown'], 'history credit') : null;
        var precalcGrade = subject === 'Math' && past.indexOf('Pre-Calculus') >= 0 ? oneOf(s.completed_precalculus_grade, GRADES, 'Pre-Calculus grade') : null;
        return {
          subject: subject, course: course,
          other_name: course === 'Other' ? str(s.other_name, 120, 'class name') : null,
          language_level: subject === 'World language' && !notTaken ? oneOf(s.language_level, LANG_LEVELS, 'language level') : null,
          level: notTaken ? null : oneOf(s.level, LEVELS, 'course level'),
          grade: notTaken ? null : oneOf(s.grade, GRADES, 'grade'),
          completed_courses: past,
          ...(subject === 'History' && historyYears !== null ? { history_years: historyYears } : {}),
          ...(precalcGrade !== null ? { completed_precalculus_grade: precalcGrade } : {}),
          not_taken: notTaken
        };
      });
      var extra_classes = (Array.isArray(y.extra_classes) ? y.extra_classes : []).slice(0, 20).map(function (x) {
        return { name: str(x.name, 120, 'class name'), level: oneOf(x.level, LEVELS, 'course level'), grade: oneOf(x.grade, GRADES, 'grade') };
      }).filter(function (x) { return x.name; });
      return { grade: grade, is_current_year: true, subjects: subjects, extra_classes: extra_classes };
    });

    var prior = priorCoursework(raw.prior_coursework, grade);
    var cs = raw.current_school || {};
    var schoolName = str(cs.name, 120, 'current school');
    if (!schoolName) throw new ValidationError('Pick your student’s current school, or choose Something else.');

    var student = str(raw.student_name, 120, 'student name');
    var parent = str(raw.parent_name, 120, 'parent name');
    if (!student || !parent) throw new ValidationError('Please add your student’s name and your name.');
    var email = str(raw.parent_email, 200, 'email');
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ValidationError('Please add an email we can reach you at.');
    if (raw.consent !== true) throw new ValidationError('Please check the box so we can follow up with you.');

    return {
      current_grade: grade,
      years: years,
      ...(prior.length ? { prior_coursework: prior } : {}),
      current_school: { name: schoolName, other_name: schoolName === 'Another school' ? str(cs.other_name, 120, 'school name') : null },
      student_name: student, parent_name: parent, parent_email: email,
      parent_phone: str(raw.parent_phone, 40, 'phone'),
      consent: true
    };
  }

  return { validateRecord: validateRecord, ValidationError: ValidationError };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Validate;
