// Local preview: serves the GitHub Pages site from docs/ and answers the survey's POST with the
// real Apps Script code running in a sandbox (dev/gas-mock.js). Emails are printed, not sent.
//   node dev/server.js        then open http://localhost:8080/survey/  (add ?kiosk=1 for kiosk mode)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createGas } = require('./gas-mock');

const DOCS = path.join(__dirname, '..', 'docs');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

function start(port = +process.env.PORT || 8080) {
  const gas = createGas({ owner: 'you@example.com' });
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/api/submit' && req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
      req.on('end', () => {
        const before = gas.state.emails.length;
        const out = gas.post(body);
        gas.state.emails.slice(before).forEach(m => console.log(`[email] to=${m.to}${m.cc ? ' cc=' + m.cc : ''} subject="${m.subject}"`));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(out));
      });
      return;
    }
    if (p === '/survey/config.js') {          // point the local survey at the sandboxed Apps Script
      res.writeHead(200, { 'Content-Type': TYPES['.js'] });
      return res.end('window.WW_API_URL = "/api/submit";\n');
    }
    let f = path.normalize(path.join(DOCS, p.endsWith('/') ? p + 'index.html' : p));
    if (!f.startsWith(DOCS) || !fs.existsSync(f)) { res.writeHead(404); return res.end('Not found'); }
    if (fs.statSync(f).isDirectory()) { res.writeHead(301, { Location: p + '/' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise(r => server.listen(port, () => { console.log(`local preview: http://localhost:${server.address().port}/survey/`); r({ server, gas }); }));
}

if (require.main === module) start();
module.exports = { start };
