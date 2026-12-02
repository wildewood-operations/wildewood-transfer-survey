// "You can expect to hear from us by Monday, December 14."
// A fixed-date promise (YYYY-MM-DD). Once that date has passed in Eastern time it stops being
// shown, and we fall back to a business-day count if one is set, or to "soon". That way a late
// submitter is never promised a date that's already gone.
// Works in both Node (tests) and Google Apps Script (production); no require/import.
var Reply = (function () {
  'use strict';
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function todayInNY(now) {
    if (typeof Utilities !== 'undefined' && Utilities.formatDate) return Utilities.formatDate(now, 'America/New_York', 'yyyy-MM-dd');
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now);   // YYYY-MM-DD
  }
  function pretty(d) {
    var x = new Date(d + 'T12:00:00Z');
    return DAYS[x.getUTCDay()] + ', ' + MONTHS[x.getUTCMonth()] + ' ' + x.getUTCDate();
  }

  function replyInfo(settings, now) {
    now = now || new Date();
    var d = settings.replyByDate;
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d) && todayInNY(now) <= d) return { by: pretty(d), days: null };
    return { by: null, days: settings.replyBusinessDays || null };
  }

  return { replyInfo: replyInfo };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Reply;
