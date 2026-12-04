// Faux Dropbox pour les tests : autorisation PKCE, compte, dossiers, recherche et envoi de fichier (rien ne part sur Internet)
const http = require('http'), crypto = require('crypto'), fs = require('fs');
const FOLDERS = ['/Documents', '/Documents/Santé', '/Documents/Santé/2026', '/Maison', '/Maison/Factures'];
const codes = new Map(); const uploads = [];
const json = (res, c, o) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); const chunks = [];
  req.on('data', c => chunks.push(c)); req.on('end', () => {
    const raw = Buffer.concat(chunks), txt = raw.toString();
    if (u.pathname === '/oauth2/authorize') {  // accord immédiat : renvoie vers le relais avec un code
      const code = crypto.randomBytes(6).toString('hex'); codes.set(code, u.searchParams.get('code_challenge'));
      res.writeHead(302, { Location: u.searchParams.get('redirect_uri') + '?' + new URLSearchParams({ code, state: u.searchParams.get('state') }) }); return res.end();
    }
    if (u.pathname === '/oauth2/token') {
      const p = new URLSearchParams(txt);
      if (p.get('grant_type') === 'authorization_code') {
        const ch = codes.get(p.get('code')); const ok = ch && crypto.createHash('sha256').update(p.get('code_verifier') || '').digest('base64url') === ch;
        return ok ? json(res, 200, { access_token: 'at', expires_in: 14400, refresh_token: 'rt' }) : json(res, 400, { error: 'invalid_grant' });
      }
      return json(res, 200, { access_token: 'at2', expires_in: 14400 });
    }
    if (req.headers.authorization !== 'Bearer at' && req.headers.authorization !== 'Bearer at2') return json(res, 401, { error_summary: 'invalid_access_token/' });
    if (u.pathname === '/2/users/get_current_account') return json(res, 200, { name: { display_name: 'Test Dropbox' }, email: 'd@ex.fr' });
    if (u.pathname === '/2/files/list_folder') { const p = JSON.parse(txt).path || ''; return json(res, 200, { entries: FOLDERS.filter(f => f.startsWith(p + '/') && !f.slice(p.length + 1).includes('/')).map(f => ({ '.tag': 'folder', name: f.split('/').pop(), path_display: f })), has_more: false }); }
    if (u.pathname === '/2/files/search_v2') { const q = JSON.parse(txt).query.toLowerCase(); return json(res, 200, { matches: FOLDERS.filter(f => f.split('/').pop().toLowerCase() === q).map(f => ({ metadata: { metadata: { '.tag': 'folder', name: f.split('/').pop(), path_display: f } } })) }); }
    if (u.pathname === '/2/files/upload') {
      const arg = req.headers['dropbox-api-arg'] || ''; const ascii = /^[\x20-\x7e]*$/.test(arg); const a = JSON.parse(arg);
      uploads.push({ path: a.path, size: raw.length, ascii, head: raw.slice(0, 8).toString('latin1') }); fs.writeFileSync('/tmp/dbx_up.json', JSON.stringify(uploads));
      return ascii ? json(res, 200, { name: a.path.split('/').pop(), path_display: a.path }) : json(res, 400, { error_summary: 'header non ASCII' });
    }
    json(res, 404, { error_summary: 'introuvable' });
  });
}).listen(8896);
