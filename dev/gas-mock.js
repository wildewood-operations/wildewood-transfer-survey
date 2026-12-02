// Runs the real apps-script/Code.gs (the exact file you paste into Google) inside a sandbox with
// stand-ins for SpreadsheetApp, MailApp, CacheService and friends. Used by the tests and the
// local dev server. Nothing here talks to Google.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

function createGas(opts = {}) {
  const owner = opts.owner || 'owner@example.com';
  const props = { SUBMISSIONS_SPREADSHEET_ID: 'TEST', ...opts.props };
  let webRequest = false;
  const state = { rows: [], emails: [], cache: new Map(), logs: [], failMail: false, quota: opts.quota || 1500, sheetExists: false };

  const range = (row, col) => ({
    setFontWeight() { return this; },
    setValue(v) { state.rows[row - 1][col - 1] = v; return this; }
  });
  const sheet = {
    appendRow(r) { state.rows.push(r.slice()); },
    getLastRow() { return state.rows.length; },
    setFrozenRows() {},
    getSheetId() { return 123; },
    getParent() { return ss; },
    getRange: range
  };
  const ss = {
    getId() { return 'TEST'; },
    getSheetByName() { return state.sheetExists ? sheet : null; },
    insertSheet() { state.sheetExists = true; return sheet; },
    getUrl() { return 'https://docs.google.com/spreadsheets/d/TEST/edit'; }
  };
  const log = prefix => (...a) => state.logs.push(prefix + a.join(' '));

  const ctx = vm.createContext({
    console: { log: log(''), warn: log('WARN '), error: log('ERROR ') },
    Logger: { log: m => state.logs.push(String(m)) },
    SpreadsheetApp: {
      getActiveSpreadsheet() { if (webRequest) throw new Error('No active spreadsheet in a web request'); return ss; },
      openById(id) { if (id !== ss.getId()) throw new Error('Unexpected spreadsheet ID'); return ss; }
    },
    MailApp: {
      sendEmail(m) { if (state.failMail) throw new Error('mail service down'); state.emails.push(JSON.parse(JSON.stringify(m))); },
      getRemainingDailyQuota() { return state.quota - state.emails.length; }
    },
    ContentService: { MimeType: { JSON: 'application/json' }, createTextOutput: text => ({ text, setMimeType() { return this; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: k => (state.cache.has(k) ? state.cache.get(k) : null), put: (k, v) => { state.cache.set(k, v); } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => owner }) },
    Utilities: {
      base64Decode: value => Array.from(Buffer.from(value, 'base64')),
      newBlob: (bytes, mimeType, name) => ({ bytes, mimeType, name }),
      getUuid: () => crypto.randomUUID(),
      formatDate: (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d)   // only yyyy-MM-dd is used
    }
  });
  const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
  vm.runInContext(code, ctx, { filename: 'Code.gs' });

  return {
    ctx, state,
    // What the browser would get back from doPost (Apps Script always answers 200 with JSON).
    post(body) {
      webRequest = true;
      try {
        const out = ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } });
        return JSON.parse(out.text);
      } finally { webRequest = false; }
    }
  };
}

module.exports = { createGas };
