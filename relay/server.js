/* MailBox relais : Gmail permanent, notifications push, boîte Free.
   Aucun secret dans ce fichier : tout vient des variables d'environnement (.env sur le VPS). */
'use strict';
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { ImapFlow } = require('imapflow');
const nodemailer = require('nodemailer');
const MailComposer = require('nodemailer/lib/mail-composer');
const { simpleParser } = require('mailparser');
const webpush = require('web-push');

const C = {
  port: +(process.env.PORT || 8787),
  token: process.env.RELAY_TOKEN || '',
  appUrl: process.env.APP_URL || 'https://masuel254.github.io/Mailbox/',
  publicUrl: (process.env.PUBLIC_URL || '').replace(/\/$/, ''),
  gClientId: process.env.GOOGLE_CLIENT_ID || '',
  gClientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
  encKey: Buffer.from(process.env.ENC_KEY || '', 'hex'),
  vapidPub: process.env.VAPID_PUBLIC || '',
  vapidPriv: process.env.VAPID_PRIVATE || '',
  vapidSubject: process.env.VAPID_SUBJECT || 'mailto:admin@example.com',
  dataDir: process.env.DATA_DIR || '/data',
  gBase: process.env.GAPI_BASE || 'https://gmail.googleapis.com',
  phishFeeds: (process.env.PHISH_FEEDS || 'https://openphish.com/feed.txt https://raw.githubusercontent.com/Phishing-Database/Phishing.Database/master/phishing-domains-ACTIVE.txt').split(/\s+/).filter(Boolean),
  dbxApi: process.env.DBX_API || 'https://api.dropboxapi.com', dbxContent: process.env.DBX_CONTENT || 'https://content.dropboxapi.com', dbxWeb: process.env.DBX_WEB || 'https://www.dropbox.com',
  oauthUrl: process.env.GOAUTH_URL || 'https://oauth2.googleapis.com/token',
  pollMs: +(process.env.POLL_SECONDS || 60) * 1000,
  aiUrl: process.env.AI_URL || 'https://api.groq.com/openai/v1/chat/completions',
  aiModel: process.env.AI_MODEL || 'openai/gpt-oss-20b',
  imap: { host: process.env.FREE_IMAP_HOST || 'imap.free.fr', port: +(process.env.FREE_IMAP_PORT || 993), secure: process.env.FREE_IMAP_SECURE !== 'false' },
  smtp: { host: process.env.FREE_SMTP_HOST || 'smtp.free.fr', port: +(process.env.FREE_SMTP_PORT || 465), secure: process.env.FREE_SMTP_SECURE !== 'false', tls: { rejectUnauthorized: process.env.FREE_TLS_STRICT !== 'false' } }
};
const SCOPE = 'https://mail.google.com/ https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.settings.basic https://www.googleapis.com/auth/contacts https://www.googleapis.com/auth/calendar';
const BLOCK_LABEL = 'Indésirables';
const appOrigin = new URL(C.appUrl).origin;
const log = (...a) => console.log(new Date().toISOString(), ...a);

for (const k of ['token', 'publicUrl', 'gClientId', 'gClientSecret', 'vapidPub', 'vapidPriv']) if (!C[k]) { console.error('Variable manquante : ' + k); process.exit(1); }
if (C.encKey.length !== 32) { console.error('ENC_KEY doit faire 64 caractères hexadécimaux'); process.exit(1); }
webpush.setVapidDetails(C.vapidSubject, C.vapidPub, C.vapidPriv);

/* ---------- État persistant (chiffré pour les secrets) ---------- */
const STATE_FILE = path.join(C.dataDir, 'state.json');
let S = { gmail: null, free: null, subs: [], seen: { gmail: [], freeUid: 0 }, badge: { gmail: 0, free: 0 }, names: {}, prefs: { silent: true, quiet: true, quietStart: 22, quietEnd: 7, tz: 'Europe/Paris' }, pending: [] };
try { S = Object.assign(S, JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))); } catch (e) {}
function save() { fs.mkdirSync(C.dataDir, { recursive: true }); fs.writeFileSync(STATE_FILE + '.tmp', JSON.stringify(S)); fs.renameSync(STATE_FILE + '.tmp', STATE_FILE); }
function enc(txt) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', C.encKey, iv); const d = Buffer.concat([c.update(txt, 'utf8'), c.final()]); return [iv, c.getAuthTag(), d].map(b => b.toString('base64')).join('.'); }
function dec(s) { const [iv, tag, d] = s.split('.').map(x => Buffer.from(x, 'base64')); const c = crypto.createDecipheriv('aes-256-gcm', C.encKey, iv); c.setAuthTag(tag); return Buffer.concat([c.update(d), c.final()]).toString('utf8'); }

/* ---------- HTTP ---------- */
function cors(req, res) {
  if (req.headers.origin === appOrigin) {
    res.setHeader('Access-Control-Allow-Origin', appOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
  }
}
function send(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }
function redirect(res, url) { res.writeHead(302, { Location: url, 'Cache-Control': 'no-store' }); res.end(); }
function authed(req, q) {
  const h = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || (q && q.get('t')) || '';
  const a = Buffer.from(h), b = Buffer.from(C.token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function body(req) {
  return new Promise((ok, ko) => {
    let n = 0; const chunks = [];
    req.on('data', c => { n += c.length; if (n > 30 * 1024 * 1024) { ko(new Error('trop gros')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { ok(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { ko(new Error('JSON invalide')); } });
    req.on('error', ko);
  });
}

function rawBody(req) {
  return new Promise((ok, ko) => {
    let n = 0; const chunks = [];
    req.on('data', c => { n += c.length; if (n > 30 * 1024 * 1024) { ko(Object.assign(new Error('fichier trop gros (30 Mo maximum)'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => ok(Buffer.concat(chunks)));
    req.on('error', ko);
  });
}
const SHARE_DIR = path.join(C.dataDir, 'share');
function shareClean() {
  S.shareFiles = (S.shareFiles || []).filter(f => { const keep = Date.now() - f.at < 2 * 3600e3; if (!keep) { try { fs.unlinkSync(path.join(SHARE_DIR, f.id)); } catch (e) {} } return keep; });
}
// Formulaire (multipart) envoyé par Raccourcis, ou fichier brut (nom dans ?name=)
function shareFileIn(buf, ct, q) {
  const files = [];
  const bnd = (/boundary=("?)([^";]+)\1/i.exec(ct) || [])[2];
  if (/multipart\/form-data/i.test(ct) && bnd) {
    const sep = Buffer.from('--' + bnd); let i = buf.indexOf(sep);
    while (i >= 0) {
      const next = buf.indexOf(sep, i + sep.length); if (next < 0) break;
      const part = buf.subarray(i + sep.length + 2, next - 2), he = part.indexOf('\r\n\r\n');
      if (he > 0) {
        const head = part.subarray(0, he).toString('utf8'), data = part.subarray(he + 4);
        const fn = (/filename\*=UTF-8''([^;\r\n]+)/i.exec(head) || [])[1], fn2 = (/filename="([^"]*)"/i.exec(head) || [])[1];
        const name = fn ? decodeURIComponent(fn) : fn2;
        if (name !== undefined && data.length) files.push({ name: name || 'fichier', mime: ((/content-type:\s*([^\r\n;]+)/i.exec(head) || [])[1] || 'application/octet-stream').trim(), data });
      }
      i = next;
    }
  } else if (buf.length) files.push({ name: String(q.get('name') || 'fichier').slice(0, 200), mime: (ct.split(';')[0] || 'application/octet-stream').trim(), data: buf });
  if (!files.length) throw Object.assign(new Error('aucun fichier reçu : partage un fichier vers le raccourci'), { code: 400 });
  fs.mkdirSync(SHARE_DIR, { recursive: true }); shareClean();
  files.forEach(f => {
    const id = crypto.randomBytes(9).toString('hex');
    fs.writeFileSync(path.join(SHARE_DIR, id), enc(f.data.toString('base64')));
    S.shareFiles.push({ id, name: f.name.replace(/[\/\\]/g, '_').slice(0, 200), mime: f.mime, size: f.data.length, at: Date.now() });
  });
  S.shareFiles = S.shareFiles.slice(-10); save(); log('Fichier partagé reçu (' + files.length + ')');
  // notification : la toucher ouvre MailBox directement sur un nouveau mail avec le fichier joint
  push({ title: files.length > 1 ? files.length + ' fichiers reçus' : 'Fichier reçu', body: (files.length > 1 ? files.map(f => f.name).join(', ') : files[0].name) + ' : touche pour écrire un mail avec', tag: 'share', url: './#/shared' }).catch(() => {});
  return { ok: true, message: 'Envoyé à MailBox : touche la notification MailBox pour écrire le mail' };
}

/* ---------- Gmail ---------- */
let gTok = null;
const oauthStates = new Map();
async function gmailToken() {
  if (!S.gmail) throw Object.assign(new Error('Gmail non relié au relais'), { code: 409 });
  if (gTok && gTok.exp > Date.now() + 60000) return gTok;
  const r = await fetch(C.oauthUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: C.gClientId, client_secret: C.gClientSecret, refresh_token: dec(S.gmail.refresh), grant_type: 'refresh_token' }) });
  const j = await r.json();
  if (!r.ok) { if (j.error === 'invalid_grant') { S.gmail = null; save(); } throw Object.assign(new Error('Google : ' + (j.error_description || j.error)), { code: 401 }); }
  gTok = { access_token: j.access_token, exp: Date.now() + j.expires_in * 1000, scope: j.scope || SCOPE };
  return gTok;
}
/* Pause générale quand Google demande de ralentir : le relais arrête ses lectures de fond un moment */
let gBackoff = { until: 0, ms: 0 };
const gRateHit = (msg) => {
  const m = /retry after (\d{4}-\d\d-\d\dT[\d:.]+Z)/i.exec(msg || ''), at = m ? Date.parse(m[1]) : 0;
  if (at && at > Date.now()) { gBackoff.until = at + 3000; gBackoff.ms = Math.max(60000, at - Date.now()); log('Gmail demande de ralentir jusqu’à ' + m[1]); return; }
  gBackoff.ms = Math.min(20 * 60000, gBackoff.ms ? gBackoff.ms * 2 : 3 * 60000); gBackoff.until = Date.now() + gBackoff.ms; log('Gmail demande de ralentir : pause des lectures de fond ' + Math.round(gBackoff.ms / 60000) + ' min'); };
const gPaused = () => Date.now() < gBackoff.until;
async function gapi(p, opt = {}) {
  const t = await gmailToken();
  const r = await fetch(C.gBase + '/gmail/v1/users/me/' + p, { method: opt.method || 'GET', headers: Object.assign({ Authorization: 'Bearer ' + t.access_token }, opt.body ? { 'Content-Type': 'application/json' } : {}), body: opt.body ? JSON.stringify(opt.body) : undefined });
  if (!r.ok) { let why = '', msg = ''; try { const j = await r.json(); msg = (j.error && j.error.message) || ''; why = (j.error && ((j.error.errors && j.error.errors[0] && j.error.errors[0].reason) || j.error.status || j.error.message)) || ''; } catch (e) {} if (r.status === 429 || /rate|quota/i.test(why)) { if (!gPaused()) gRateHit(msg); } throw new Error('Gmail ' + r.status + (why ? ' ' + why : '')); }
  if (gBackoff.ms && !gPaused()) gBackoff.ms = 0;
  return r.status === 204 ? null : r.json().catch(() => null);
}

/* ---------- Transfert d'un dossier Free vers Gmail ---------- */
async function gImport(raw) {
  const t = await gmailToken();
  const r = await fetch('https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/import?uploadType=media&internalDateSource=dateHeader&neverMarkSpam=true', { method: 'POST', headers: { Authorization: 'Bearer ' + t.access_token, 'Content-Type': 'message/rfc822' }, body: raw, signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error('Gmail ' + r.status);
  return r.json();
}
async function gEnsureLabel(name) {
  const all = ((await gapi('labels')) || {}).labels || [];
  const find = n => all.find(l => l.name.toLowerCase() === n.toLowerCase());
  const parts = name.split('/');
  let id = null;
  for (let i = 1; i <= parts.length; i++) {
    const n = parts.slice(0, i).join('/');
    let l = find(n);
    if (!l) { try { l = await gapi('labels', { method: 'POST', body: { name: n, labelListVisibility: 'labelShow', messageListVisibility: 'show' } }); all.push(l); } catch (e) { if (i === parts.length) throw e; } }
    if (i === parts.length) id = l.id;
  }
  return id;
}
async function runTransfer(job) {
  const client = new ImapFlow(Object.assign({}, C.imap, { auth: { user: S.free.user, pass: dec(S.free.pass) }, logger: false }));
  try {
    await client.connect();
    const list = await client.list();
    const norm = p => String(p || '').normalize('NFC').toLowerCase().replace(/[./]/g, '/');
    const root = list.find(m => m.path === job.path) || list.find(m => norm(m.path) === norm(job.path)) || list.find(m => norm(m.name) === norm(job.path.split(/[./]/).pop()));
    if (!root) { log('transfert : dossiers Free disponibles', list.map(m => m.path).join(' | ')); throw new Error('Dossier Free introuvable : ' + job.path); }
    job.path = root.path;
    const d = root.delimiter || '/';
    const dirs = list.filter(m => m.path === job.path || m.path.startsWith(job.path + d)).sort((a, b) => a.path.length - b.path.length);
    const trash = (await folders(client)).trash;
    for (const dir of dirs) {
      const st = await client.status(dir.path, { messages: true }).catch(() => ({ messages: 0 }));
      job.total += st.messages || 0;
    }
    save();
    for (const dir of dirs) {
      const labelName = job.label + dir.path.slice(job.path.length).split(d).join('/');
      const labelId = await gEnsureLabel(labelName);
      const lock = await client.getMailboxLock(dir.path);
      try {
        const uids = ((await client.search({ all: true }, { uid: true })) || []).filter(u => !(job.doneUids[dir.path] || []).includes(u));
        for (let i = 0; i < uids.length; i += 10) {
          const part = uids.slice(i, i + 10), moved = [];
          for await (const m of client.fetch(part, { source: true, flags: true }, { uid: true })) {
            try {
              const r = await gImport(m.source);
              await gapi('messages/' + r.id + '/modify', { method: 'POST', body: { addLabelIds: [labelId].concat(m.flags.has('\\Seen') ? [] : ['UNREAD']), removeLabelIds: ['INBOX'] } });
              job.done++; moved.push(m.uid);
            } catch (e) { job.failed++; log('transfert', dir.path, m.uid, e.message); }
          }
          (job.doneUids[dir.path] = job.doneUids[dir.path] || []).push(...moved);
          if (job.deleteSource && moved.length && trash) await client.messageMove(moved, trash, { uid: true }).catch(e => log('transfert corbeille', e.message));
          save();
        }
      } finally { lock.release(); }
    }
    if (job.deleteSource && !job.failed) {
      for (const dir of dirs.slice().reverse()) {
        const st = await client.status(dir.path, { messages: true }).catch(() => ({ messages: 1 }));
        if (!st.messages) await client.mailboxDelete(dir.path).catch(() => {});
      }
    }
    job.state = 'done';
  } catch (e) { job.state = 'error'; job.error = e.message; log('transfert', e.message); }
  finally { job.endedAt = Date.now(); save(); await client.logout().catch(() => {}); }
}

/* ---------- Free (IMAP / SMTP) ---------- */
let imapQueue = Promise.resolve();
function withImap(fn) {
  const run = async () => {
    if (!S.free) throw Object.assign(new Error('Compte Free non configuré'), { code: 409 });
    const client = new ImapFlow(Object.assign({}, C.imap, { auth: { user: S.free.user, pass: dec(S.free.pass) }, logger: false }));
    await client.connect();
    try { return await fn(client); } finally { await client.logout().catch(() => {}); }
  };
  const p = imapQueue.then(run, run);
  imapQueue = p.catch(() => {});
  return p;
}
async function folders(client) {
  const list = await client.list();
  const find = (use, re) => (list.find(m => m.specialUse === use) || list.find(m => re.test(m.path)) || list.find(m => re.test(m.name)) || {}).path;
  return {
    all: list.map(m => ({ path: m.path, name: m.name, special: m.specialUse || '' })),
    sent: find('\\Sent', /^(sent|envoy|éléments envoyés|sent messages|sent items)/i) || 'Sent',
    trash: find('\\Trash', /^(trash|corbeille|deleted)/i) || 'Trash',
    junk: find('\\Junk', /^(junk|spam|courrier ind)/i) || 'Junk',
    drafts: find('\\Drafts', /^(drafts|brouillons)/i) || 'Drafts',
    archive: find('\\Archive', /^(archive|archives)$/i) || null
  };
}
/* Dossiers spam du fournisseur (Junk, Spam, Courrier indésirable…) : leur contenu est regroupé dans « Indésirables » */
const JUNK_RE = /^(junk|spam|bulk|courrier ind|junk e-?mail)/i;
function junkPaths(list) {
  return list.filter(m => nfc(m.path) !== nfc(BLOCK_LABEL) && nfc(m.name) !== nfc(BLOCK_LABEL) && !(m.flags && m.flags.has('\\Noselect')) && (m.specialUse === '\\Junk' || JUNK_RE.test(m.name || '') || JUNK_RE.test(m.path))).map(m => m.path);
}
async function sweepJunk(client) {
  let n = 0;
  for (const path of junkPaths(await client.list())) {
    let st; try { st = await client.status(path, { messages: true }); } catch (e) { continue; }
    if (!st.messages) continue;
    const lock = await client.getMailboxLock(path);
    try {
      const uids = (await client.search({ all: true }, { uid: true })) || [];
      if (uids.length) { await client.messageFlagsAdd(uids, ['\\Seen'], { uid: true }); await client.messageMove(uids, await blockPath(client), { uid: true }); n += uids.length; }
    } finally { lock.release(); }
  }
  return n;
}
/* Retrouve le vrai dossier « Indésirables » chez Free, même si son nom est encodé autrement (accents, casse, préfixe) */
const nfc = x => String(x || '').normalize('NFC').toLowerCase();
async function blockPath(client) {
  const list = await client.list();
  const hit = list.find(m => nfc(m.path) === nfc(BLOCK_LABEL)) || list.find(m => nfc(m.name) === nfc(BLOCK_LABEL));
  return hit ? hit.path : ensureFolder(client, BLOCK_LABEL);
}
async function ensureFolder(client, name) { try { await client.mailboxCreate(name); } catch (e) { /* existe déjà */ } return name; }
// Dossier « Ménage IA » côté Free : retrouvé même s'il est rangé sous INBOX (INBOX.Ménage IA), créé sinon
async function menagePath(client) {
  const all = await client.list(), hit = all.find(m => m.path === MENAGE || m.name === MENAGE);
  if (hit) return hit.path;
  try { await client.mailboxCreate(MENAGE); return MENAGE; } catch (e) { const d = (all.find(m => m.path.toUpperCase().startsWith('INBOX')) || {}).delimiter || '.'; const p = 'INBOX' + d + MENAGE; await client.mailboxCreate(p).catch(() => {}); return p; }
}
async function resolveFolder(client, key) {
  const f = await folders(client);
  if (key === 'INBOX') return 'INBOX';
  if (key === 'SENT') return f.sent;
  if (key === 'TRASH') return f.trash;
  if (key === 'JUNK') return f.junk;
  if (key === 'ARCHIVE') return f.archive || ensureFolder(client, 'Archives');
  if (key === 'BLOCKED') return blockPath(client);
  if (key === 'MENAGE') return menagePath(client);
  if (f.all.find(m => m.path === key)) return key;
  throw Object.assign(new Error('Dossier inconnu'), { code: 400 });
}
const snip = t => (t || '').replace(/(^|\s)[^\s{}][^{}]{0,300}\{[^{}]*\}/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
// Pièce jointe réelle : les images intégrées au corps d'une newsletter (avec Content-ID) ne comptent pas
const hasAtt = n => !!n && ((n.disposition === 'attachment' && !(n.id && /^image\//.test(n.type || ''))) || (n.disposition === 'inline' && !/^(text|image)\//.test(n.type || '') && n.parameters && n.dispositionParameters && n.dispositionParameters.filename) || (n.childNodes || []).some(hasAtt));
function headerText(src, name) {
  const head = src.toString('utf8', 0, Math.min(src.length, 65536)).split(/\r?\n\r?\n/)[0].replace(/\r?\n[ \t]+/g, ' ');
  const m = head.match(new RegExp('^' + name + ':[ \\t]*(.*)$', 'im'));
  return m ? m[1].trim() : '';
}
const addr = a => (a && a[0]) ? { name: a[0].name || a[0].address || '', email: (a[0].address || '').toLowerCase() } : { name: '', email: '' };
const addrList = a => (a || []).map(x => (x.name ? `"${x.name.replace(/"/g, '')}" <${x.address}>` : x.address)).join(', ');
async function freeList(folderKey, unread, before, limit) {
  if (folderKey === 'FLAGGED') return freeFlagged();
  return withImap(async client => {
    const flaggedOnly = false;
    const folder = flaggedOnly ? 'INBOX' : await resolveFolder(client, folderKey);
    const lock = await client.getMailboxLock(folder);
    try {
      let uids = await client.search(flaggedOnly ? { flagged: true } : unread ? { seen: false } : { all: true }, { uid: true }) || [];
      uids.sort((a, b) => b - a);
      if (before) uids = uids.filter(u => u < before);
      const total = uids.length;
      uids = uids.slice(0, limit);
      const items = [];
      if (uids.length) {
        for await (const m of client.fetch(uids, { envelope: true, flags: true, internalDate: true, bodyStructure: true, source: { start: 0, maxLength: 6000 } }, { uid: true })) {
          let snippet = '';
          try { const p = await simpleParser(m.source); snippet = snip(p.text); } catch (e) {}
          items.push({ uid: m.uid, folder, subject: m.envelope.subject || '(sans objet)', from: addr(m.envelope.from), to: (m.envelope.to || []).map(x => x.name || x.address).join(', '), date: +new Date(m.internalDate || m.envelope.date), seen: m.flags.has('\\Seen'), flagged: m.flags.has('\\Flagged'), snippet, att: hasAtt(m.bodyStructure) });
        }
      }
      items.sort((a, b) => b.date - a.date);
      return { folder, items, more: total > uids.length };
    } finally { lock.release(); }
  });
}
// « Suivis » : mails marqués d'un drapeau, dans la réception ET dans les envoyés (un mail envoyé qu'on veut suivre)
async function freeFlagged() {
  const out = [];
  for (const key of ['INBOX', 'SENT']) {
    const r = await withImap(async client => {
      const folder = key === 'INBOX' ? 'INBOX' : await resolveFolder(client, key);
      if (!folder) return [];
      const lock = await client.getMailboxLock(folder);
      try {
        const uids = ((await client.search({ flagged: true }, { uid: true })) || []).sort((a, b) => b - a).slice(0, 100);
        const items = [];
        if (uids.length) for await (const m of client.fetch(uids, { envelope: true, flags: true, internalDate: true, bodyStructure: true, source: { start: 0, maxLength: 6000 } }, { uid: true })) {
          let snippet = ''; try { const p = await simpleParser(m.source); snippet = snip(p.text); } catch (e) {}
          items.push({ uid: m.uid, folder, subject: m.envelope.subject || '(sans objet)', from: addr(m.envelope.from), to: (m.envelope.to || []).map(x => x.name || x.address).join(', '), date: +new Date(m.internalDate || m.envelope.date), seen: m.flags.has('\\Seen'), flagged: true, snippet, att: hasAtt(m.bodyStructure) });
        }
        return items;
      } finally { lock.release(); }
    }).catch(() => []);
    out.push(...r);
  }
  out.sort((a, b) => b.date - a.date);
  return { folder: 'FLAGGED', items: out, more: false };
}
async function freeSearch(q, limit, deep) {
  const crit = {}; const words = []; const alts = []; let anyOf = false;
  for (const tok of (q.match(/\S+:"[^"]*"|\S+:\S+|"[^"]*"|\S+/g) || [])) {
    const m = tok.match(/^(from|de|to|cc|subject|objet|newer_than|after|before|older_than|larger|size):(.+)$/i);
    const v = (m ? m[2] : tok).replace(/^"|"$/g, '').replace(/^\(|\)$/g, '');
    if (/^is:unread$/i.test(tok)) { crit.seen = false; continue; }
    if (!m) { if (tok === 'OR') anyOf = true; else if (!/^(is|in|has|label|category|-)/i.test(tok)) words.push(v.toLowerCase()); continue; }
    const k = m[1].toLowerCase();
    if (k === 'from' || k === 'de' || k === 'to' || k === 'cc' || k === 'subject' || k === 'objet') { const kk = k === 'de' ? 'from' : k === 'objet' ? 'subject' : k; alts.push({ [kk]: v }); crit[kk] = v; }
    else if (k === 'larger' || k === 'size') { const n = v.match(/^(\d+(?:\.\d+)?)([kKmM]?)$/); if (n) crit.larger = Math.round(+n[1] * ({ k: 1024, m: 1048576 })[n[2].toLowerCase()] || +n[1]); }
    else if (k === 'newer_than') { const n = v.match(/^(\d+)([dmy])$/); if (n) crit.since = new Date(Date.now() - (+n[1]) * ({ d: 1, m: 30, y: 365 })[n[2]] * 86400000); }
    else if (k === 'older_than') { const n = v.match(/^(\d+)([dmy])$/); if (n) crit.before = new Date(Date.now() - (+n[1]) * ({ d: 1, m: 30, y: 365 })[n[2]] * 86400000); }
    else { const d = new Date(v.replace(/\//g, '-')); if (!isNaN(d)) crit[k === 'after' ? 'since' : 'before'] = d; }
  }
  const base = {}; ['since', 'before', 'larger', 'seen'].forEach(k => { if (crit[k] !== undefined) base[k] = crit[k]; });
  const queries = anyOf
    ? alts.map(x => Object.assign({}, base, x)).concat(words.map(w => Object.assign({}, base, { text: w })))
    : words.length ? [Object.assign({}, crit, { text: words[0] })] : [crit];
  if (anyOf) words.length = 0;
  // une requête sans aucun mot, expéditeur ni objet (ex. seulement une période) ramènerait tous les mails : on l'ignore
  const useful = qq => ['text', 'from', 'to', 'cc', 'subject', 'larger'].some(k => qq[k]);
  if (!queries.length || !queries.every(useful)) { const u = queries.filter(useful); if (!u.length) return { items: [] }; queries.length = 0; queries.push(...u); }
  return withImap(async client => {
    const f = await folders(client);
    const items = [], seen = new Set();
    const skip = new Set([f.trash, f.junk, f.drafts, 'Mis de côté'].filter(Boolean));
    const extra = (f.all || []).filter(m => !(m.flags && m.flags.has('\\Noselect')) && !skip.has(m.path) && !['INBOX', f.sent, f.archive, BLOCK_LABEL].includes(m.path) && !/^(contacts|chats|calendar|notes|emailed contacts|deleted messages)$/i.test(m.path)).map(m => m.path);
    const list = await client.list();
    const blk = (list.find(m => nfc(m.path) === nfc(BLOCK_LABEL)) || {}).path || BLOCK_LABEL;
    // deep : seconde passe dans la corbeille et le spam seulement (mails supprimés ou jugés indésirables)
    const order = deep
      ? [...new Set([f.trash, ...list.filter(m => /^deleted messages$/i.test(m.path)).map(m => m.path), f.junk, ...junkPaths(list)].filter(p => p && list.some(m => m.path === p)))]
      : ['INBOX', f.sent, f.archive, blk].filter(Boolean).concat(extra.filter(p => nfc(p) !== nfc(BLOCK_LABEL))).slice(0, limit > 50 ? 400 : 40);  // recherche « tous les échanges » : tous les dossiers
    for (const folder of order) {
      let lock; try { lock = await client.getMailboxLock(folder); } catch (e) { continue; }
      try {
        let uids = [];
        for (const qq of queries) uids.push(...((await client.search(qq, { uid: true })) || []));
        uids = [...new Set(uids)].sort((a, b) => b - a).slice(0, limit * 2);
        if (uids.length) for await (const m of client.fetch(uids, { envelope: true, flags: true, internalDate: true, size: true, source: { start: 0, maxLength: 20000 } }, { uid: true })) {
          let snippet = '', text = '';
          try { const p = await simpleParser(m.source); text = p.text || ''; snippet = snip(text); } catch (e) {}
          if (!anyOf && words.length > 1) { const hay = ((m.envelope.subject || '') + ' ' + JSON.stringify(m.envelope.from || []) + ' ' + text).toLowerCase(); if (!words.slice(1).every(w => hay.includes(w))) continue; }
          const key = folder + ':' + m.uid; if (seen.has(key)) continue; seen.add(key);
          items.push({ text: text.replace(/\s+/g, ' ').slice(0, 4000), uid: m.uid, folder, subject: m.envelope.subject || '(sans objet)', from: addr(m.envelope.from), to: (m.envelope.to || []).map(x => x.name || x.address).join(', '), toEmail: ((m.envelope.to || [])[0] || {}).address || '', date: +new Date(m.internalDate || m.envelope.date), seen: m.flags.has('\\Seen'), flagged: m.flags.has('\\Flagged'), snippet, size: m.size || 0, mine: folder === f.sent });
        }
      } finally { lock.release(); }
    }
    items.sort(crit.larger ? (a, b) => b.size - a.size : (a, b) => b.date - a.date);
    return { items: items.slice(0, limit) };
  });
}
/* Suivi : mails envoyés sans réponse, mails reçus de personnes sans réponse de ma part */
async function freeWaiting() {
  return withImap(async client => {
    const f = await folders(client);
    const now = Date.now(), day = 86400000;
    const sent = [], inbox = [];
    const grab = async (folder, since, arr, withHead) => {
      let lock; try { lock = await client.getMailboxLock(folder); } catch (e) { return; }
      try {
        const uids = ((await client.search({ since: new Date(since) }, { uid: true })) || []).sort((a, b) => b - a).slice(0, 300);
        if (uids.length) for await (const m of client.fetch(uids, Object.assign({ envelope: true, flags: true, internalDate: true }, withHead ? { headers: ['list-unsubscribe', 'precedence', 'auto-submitted'] } : {}), { uid: true })) {
          const h = withHead && m.headers ? m.headers.toString() : '';
          arr.push({ uid: m.uid, folder, env: m.envelope, flags: m.flags, date: +new Date(m.internalDate || m.envelope.date), bulk: /list-unsubscribe|precedence:\s*(bulk|list)|auto-submitted:\s*auto/i.test(h) });
        }
      } finally { lock.release(); }
    };
    await grab(f.sent, now - 30 * day, sent, false);
    await grab('INBOX', now - 45 * day, inbox, true);
    const me = S.free.user.toLowerCase();
    const repliedTo = new Set(inbox.map(m => m.env.inReplyTo).filter(Boolean));
    const answeredIds = new Set(sent.map(m => m.env.inReplyTo).filter(Boolean));
    const item = (m, who) => ({ uid: m.uid, folder: m.folder, subject: m.env.subject || '(sans objet)', from: who, to: (m.env.to || []).map(x => x.name || x.address).join(', '), date: m.date, seen: m.flags.has('\\Seen'), flagged: m.flags.has('\\Flagged'), snippet: '' });
    const theirs = sent.filter(m => m.date < now - 3 * day && m.env.messageId && !repliedTo.has(m.env.messageId) && (m.env.to || []).some(x => (x.address || '').toLowerCase() !== me))
      .map(m => item(m, addr(m.env.to)));
    const mine = inbox.filter(m => m.date > now - 14 * day && !m.bulk && !m.flags.has('\\Answered') && !answeredIds.has(m.env.messageId) && addr(m.env.from).email !== me && !/no-?reply|ne-pas-repondre|notification|newsletter/i.test(addr(m.env.from).email))
      .map(m => item(m, addr(m.env.from)));
    return { theirs: theirs.slice(0, 40), mine: mine.slice(0, 40) };
  });
}
/* Recherche en langage naturel : seule la question part vers l'IA */
async function aiJSON(sys, user, maxTokens) {
  const call = async (model, extra) => {
    const r = await fetch(C.aiUrl, { method: 'POST', headers: { Authorization: 'Bearer ' + dec(S.ai.key), 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(60000),
      body: JSON.stringify(Object.assign({ model, temperature: 0.1, max_tokens: maxTokens, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] }, extra)) });
    if (r.status === 401) throw Object.assign(new Error('Clé Groq refusée'), { code: 502 });
    if (r.status === 429) throw Object.assign(new Error('Groq demande de patienter un instant'), { code: 503 });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { log('IA', model, r.status, JSON.stringify(j).slice(0, 300)); return null; }
    const txt = (((j.choices || [])[0] || {}).message || {}).content || '';
    const mm = txt.match(/\{[\s\S]*\}/);
    try { return JSON.parse(mm ? mm[0] : txt); } catch (e) { log('IA réponse illisible', model, txt.slice(0, 200)); return null; }
  };
  return (await call(C.aiModel, /gpt-oss/.test(C.aiModel) ? { reasoning_effort: 'low', include_reasoning: false } : {})) || (await call('llama-3.3-70b-versatile', {}));
}
async function aiCall(sys, user, maxTokens) {
  if (!S.ai) throw Object.assign(new Error('Assistant IA non configuré (Réglages)'), { code: 400 });
  const out = await aiJSON(sys, user, maxTokens);
  if (!out) throw Object.assign(new Error('Réponse de l’IA illisible, réessaie'), { code: 502 });
  return out;
}
async function aiFolders(list, focus) {
  if (!S.ai) throw Object.assign(new Error('IA non configurée'), { code: 400 });
  const names = list.filter(x => x && typeof x.name === 'string').slice(0, 400);
  const sys = 'Tu aides à ranger des dossiers de messagerie personnels. Tu reçois la liste des dossiers (chemin, sous-dossiers séparés par « / », et nombre de mails). ' +
    'Propose un plan pour améliorer la lisibilité. Réponds UNIQUEMENT en JSON : {"actions":[{"type":"move"|"merge","from":"chemin existant","to":"nouveau chemin","why":"raison en 12 mots max"}]}. ' +
    '"move" déplace ou renomme un dossier avec ses sous-dossiers ; "merge" verse tous les mails de "from" dans "to" puis supprime "from". ' +
    'Règles : ne supprime jamais de mails ; ne touche pas au dossier « Indésirables » ; garde les noms choisis par l’utilisateur sauf doublon évident ; ' +
    'sors du niveau « INBOX/ » ou « [Imap]/ » les dossiers personnels rangés dessous par un ancien logiciel ; fusionne les doublons (même nom à la casse près, mêmes thèmes évidents) ; ' +
    'regroupe sous quelques grands thèmes en français (ex. Administratif, Travail, Famille, Voyages, Maison, Achats) seulement si cela réduit nettement le nombre de dossiers au premier niveau ; ' +
    'quand plusieurs sous-dossiers vont ensemble (ex. INBOX/CRYPTO/ATC, INBOX/CRYPTO/Binance), déplace le dossier parent entier (INBOX/CRYPTO → Banque & Assurances/Crypto) : ses sous-dossiers suivent, ne les déplace pas un par un ; ' +
    'n’agis pas sur les dossiers vides (ils sont traités à part) ; ' + (focus === 'themes' ? '80' : '40') + ' actions maximum, les plus utiles d’abord ; "from" doit être recopié exactement depuis la liste.' +
    (focus === 'themes' ? ' PRIORITÉ : remplace le regroupement « INBOX/ » (et « [Imap]/ », « [Gmail]/ » s’ils contiennent des dossiers personnels) par 5 à 8 grands thèmes en français adaptés aux noms rencontrés (par exemple Administratif, Banque & Assurances, Travail, Famille, Voyages, Maison, Santé, Achats). Chaque dossier situé sous INBOX/ doit recevoir une action "move" vers « Thème/NomDuDossier ». Range aussi dans ces thèmes les dossiers de premier niveau qui s’y rattachent clairement (ex. ASSURANCES → Banque & Assurances/Assurances). Ne crée pas de thème pour un seul dossier.' : '');
  const user = names.map(x => x.name + ' (' + (x.n >= 0 ? x.n : '?') + ')').join('\n');
  const out = await aiJSON(sys, user, 6000);
  if (!out || !Array.isArray(out.actions)) throw Object.assign(new Error('Réponse de l’IA illisible, réessaie'), { code: 502 });
  const known = new Set(names.map(x => x.name));
  const acts = out.actions.filter(a => a && (a.type === 'move' || a.type === 'merge') && known.has(a.from) && typeof a.to === 'string' && a.to.trim() && a.to.trim() !== a.from && a.from !== BLOCK_LABEL && !a.to.startsWith(BLOCK_LABEL))
    .slice(0, focus === 'themes' ? 80 : 40).map(a => ({ type: a.type, from: a.from, to: a.to.trim().replace(/\s*\/\s*/g, '/').replace(/^\/|\/$/g, ''), why: String(a.why || '').slice(0, 120) }));
  // si un dossier parent est déplacé, ses sous-dossiers suivent : on retire les actions redondantes
  const moved = acts.map(a => a.from);
  return { actions: acts.filter(a => !moved.some(p => p !== a.from && a.from.startsWith(p + '/'))) };
}
async function aiSearch(question, today) {
  if (!S.ai) throw Object.assign(new Error('IA non configurée'), { code: 400 });
  if (!question) throw Object.assign(new Error('Question vide'), { code: 400 });
  const sys = 'Tu convertis une demande en français en requête de recherche Gmail. Date du jour : ' + (today || new Date().toISOString().slice(0, 10)) + '. ' +
    'Réponds UNIQUEMENT par un objet JSON {"q": "...", "resume": "..."}. ' +
    '"q" utilise la syntaxe Gmail : from:, to:, subject:, mots-clés, OR, newer_than:7d/3m/1y, after:AAAA/MM/JJ, before:AAAA/MM/JJ, has:attachment, is:unread. ' +
    'Pour une demande sur la taille ou la place prise (gros mails, plus lourds, pièces jointes volumineuses), utilise larger:5M (ou larger:10M pour « très gros », larger:2M pour « assez gros ») sans autre mot-clé sauf précision ; l’appli triera alors du plus gros au plus petit. ' +
    'RÈGLES IMPORTANTES : n’ajoute JAMAIS de limite de date (newer_than, after, before) si la demande ne parle pas d’une période ; n’utilise JAMAIS subject: sauf si la demande parle explicitement de l’objet ; des mots-clés simples sans opérateur cherchent dans tout le mail (objet ET corps), c’est ce qu’il faut par défaut ; n’utilise OR qu’entre synonymes d’un même mot, entre parenthèses, ex. devis (porte OR portail). ' +
    'Garde 1 à 4 mots-clés distinctifs, sans mots vides ; pour une marque, utilise from:marque (sans .com) ; n\'invente pas d\'adresse. ' +
    '"resume" décrit la recherche en une courte phrase en français, par exemple « Mails de Devred des 3 derniers mois contenant anniversaire ».';
  const call = async (model, extra) => {
    const r = await fetch(C.aiUrl, { method: 'POST', headers: { Authorization: 'Bearer ' + dec(S.ai.key), 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(25000),
      body: JSON.stringify(Object.assign({ model, temperature: 0.1, max_tokens: 1500, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: sys }, { role: 'user', content: question }] }, extra)) });
    if (r.status === 401) throw Object.assign(new Error('Clé Groq refusée'), { code: 502 });
    if (r.status === 429) throw Object.assign(new Error('Groq demande de patienter un instant'), { code: 503 });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { log('IA', model, r.status, JSON.stringify(j).slice(0, 300)); return null; }
    const txt = (((j.choices || [])[0] || {}).message || {}).content || '';
    const mm = txt.match(/\{[\s\S]*\}/);
    try { const o = JSON.parse(mm ? mm[0] : txt); if (o && o.q) return o; } catch (e) {}
    log('IA réponse illisible', model, txt.slice(0, 200));
    return null;
  };
  // modèle à raisonnement : effort bas, raisonnement masqué ; sinon repli sur un modèle rapide
  let out = await call(C.aiModel, /gpt-oss/.test(C.aiModel) ? { reasoning_effort: 'low', include_reasoning: false } : {});
  if (!out) out = await call('llama-3.1-8b-instant', {});
  if (!out) throw Object.assign(new Error('Réponse de l’IA illisible, reformule'), { code: 502 });
  return { q: String(out.q).slice(0, 300), resume: String(out.resume || '').slice(0, 200) };
}
/* ---------- Listes publiques de sites d'hameçonnage (4.39) ----------
   OpenPhish (communauté, mise à jour toutes les 12 h) et Phishing.Database.
   Téléchargées deux fois par jour sur le relais ; l'appli n'envoie que les noms de sites des liens d'un mail. */
const phish = { hosts: new Set(), at: 0, n: 0, err: '' };
async function phishLoad() {
  const next = new Set(); let ok = 0;
  for (const u of C.phishFeeds) {
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(60000), headers: { 'User-Agent': 'MailBox-relay' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const t = await r.text();
      t.split(/\r?\n/).forEach(l => { l = l.trim().toLowerCase(); if (!l || l[0] === '#') return; const h = /^[a-z]+:\/\//.test(l) ? (l.match(/^[a-z]+:\/\/([^/:?#]+)/) || [])[1] : l.split(/[/\s]/)[0]; if (h && h.includes('.')) next.add(h.replace(/^www\./, '')); });
      ok++;
    } catch (e) { phish.err = String(e.message || e).slice(0, 120); }
  }
  if (ok) { phish.hosts = next; phish.at = Date.now(); phish.n = next.size; phish.err = ok === C.phishFeeds.length ? '' : phish.err; }
}
function phishHit(h) {
  h = String(h || '').toLowerCase().replace(/^www\./, '');
  for (let x = h; x.includes('.'); x = x.slice(x.indexOf('.') + 1)) if (phish.hosts.has(x)) return x;
  return '';
}
setTimeout(() => phishLoad().catch(() => {}), 5000);
setInterval(() => phishLoad().catch(() => {}), 12 * 3600e3).unref();

/* ---------- Contrôle d'authenticité des mails Free (4.40) ----------
   Free n'ajoute pas d'en-tête Authentication-Results : le relais vérifie lui-même
   la signature DKIM, le SPF (adresse du serveur d'envoi lue dans le premier « Received » de Free) et le DMARC. */
const authCache = new Map();
let mailauthMod;
async function freeAuth(source, key) {
  if (process.env.FREE_AUTH === '0') return '';
  if (authCache.has(key)) return authCache.get(key);
  try {
    mailauthMod = mailauthMod || require('mailauth');
    const head = source.toString('latin1', 0, Math.min(source.length, 64000)).split(/\r?\n\r?\n/)[0].replace(/\r?\n[ \t]+/g, ' ');
    const rec = head.split(/\r?\n/).filter(l => /^received:/i.test(l));
    const fromFree = rec.find(l => /\bby [^ ]*(free\.fr|proxad\.net)\b/i.test(l) && !/^received:\s*from\s+\S*(free\.fr|proxad\.net)\b/i.test(l) && !/\[(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(l) && /\[(\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]{3,})\]/i.test(l)) || '';
    const ip = (fromFree.match(/\[(?:IPv6:)?(\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]{3,})\]/i) || [])[1] || '';
    const helo = (fromFree.match(/^received:\s*from\s+([^\s(]+)/i) || [])[1] || '';
    const rp = (head.match(/^return-path:\s*<?([^>\s]*)>?/im) || [])[1] || '';
    const job = mailauthMod.authenticate(source, Object.assign({ trustReceived: false, disableArc: true, disableBimi: true, mta: 'relais-mailbox' }, ip ? { ip, helo, sender: rp } : {}));
    const res = await Promise.race([job, new Promise((_, no) => setTimeout(() => no(new Error('délai')), 3500))]);
    const parts = [];
    const dk = (res.dkim && res.dkim.results) || [];
    if (dk.length) dk.forEach(d => parts.push('dkim=' + ((d.status && d.status.result) || 'none') + (d.signingDomain ? ' header.d=' + d.signingDomain : '')));
    else parts.push('dkim=none');
    if (ip && res.spf && res.spf.status) parts.push('spf=' + res.spf.status.result + (res.spf.domain ? ' smtp.mailfrom=' + res.spf.domain : ''));
    if (res.dmarc && res.dmarc.status) parts.push('dmarc=' + res.dmarc.status.result + (res.dmarc.domain ? ' header.from=' + res.dmarc.domain : ''));
    const out = 'relais-mailbox; ' + parts.join('; ');
    authCache.set(key, out); if (authCache.size > 500) authCache.delete(authCache.keys().next().value);
    return out;
  } catch (e) { return ''; }
}

async function freeMessage(folderKey, uid) {
  return withImap(async client => {
    const folder = await resolveFolder(client, folderKey);
    const lock = await client.getMailboxLock(folder);
    try {
      const m = await client.fetchOne(uid, { source: true, flags: true }, { uid: true });
      if (!m) throw Object.assign(new Error('Message introuvable'), { code: 404 });
      const p = await simpleParser(m.source);
      return {
        uid, folder, subject: p.subject || '(sans objet)', from: p.from ? { name: p.from.value[0].name || p.from.value[0].address, email: (p.from.value[0].address || '').toLowerCase() } : { name: '', email: '' },
        fromRaw: p.from ? p.from.text : '', to: p.to ? p.to.text : '', cc: p.cc ? p.cc.text : '', replyTo: p.replyTo ? p.replyTo.text : '',
        date: +(p.date || Date.now()), html: p.html || null, text: p.text || '', messageId: p.messageId || '', references: [].concat(p.references || []).join(' '),
        seen: m.flags.has('\\Seen'), flagged: m.flags.has('\\Flagged'),
        unsub: headerText(m.source, 'List-Unsubscribe'),
        auth: (await freeAuth(m.source, folder + ':' + uid)) || headerText(m.source, 'Authentication-Results'),
        unsubPost: headerText(m.source, 'List-Unsubscribe-Post'),
        attachments: (p.attachments || []).map((a, i) => ({ idx: i, name: a.filename || 'piece-jointe-' + (i + 1), mime: a.contentType, size: a.size, cid: a.cid || '', data: a.size < 300000 && a.cid ? a.content.toString('base64') : undefined,
          // Images intégrées au corps HTML (logos, pictos d'une newsletter) : déjà affichées dans le mail, pas de vraies pièces jointes
          inline: !!(a.related || (a.cid && a.contentDisposition !== 'attachment' && /^image\//i.test(a.contentType || ''))) }))
      };
    } finally { lock.release(); }
  });
}
async function freeAttachment(folderKey, uid, idx) {
  return withImap(async client => {
    const folder = await resolveFolder(client, folderKey);
    const lock = await client.getMailboxLock(folder);
    try {
      const m = await client.fetchOne(uid, { source: true }, { uid: true });
      const p = await simpleParser(m.source);
      const a = (p.attachments || [])[idx];
      if (!a) throw Object.assign(new Error('Pièce jointe introuvable'), { code: 404 });
      return { name: a.filename, mime: a.contentType, data: a.content.toString('base64') };
    } finally { lock.release(); }
  });
}
async function freeFlags(folderKey, uids, seen, flagged) {
  return withImap(async client => {
    const folder = await resolveFolder(client, folderKey);
    const lock = await client.getMailboxLock(folder);
    try {
      if (seen === true) await client.messageFlagsAdd(uids, ['\\Seen'], { uid: true });
      if (seen === false) await client.messageFlagsRemove(uids, ['\\Seen'], { uid: true });
      if (flagged === true) await client.messageFlagsAdd(uids, ['\\Flagged'], { uid: true });
      if (flagged === false) await client.messageFlagsRemove(uids, ['\\Flagged'], { uid: true });
      return { ok: true };
    } finally { lock.release(); }
  });
}
async function freeMove(folderKey, uids, toKey) {
  return withImap(async client => {
    const folder = await resolveFolder(client, folderKey);
    const dest = await resolveFolder(client, toKey);
    const lock = await client.getMailboxLock(folder);
    try {
      if (toKey === 'BLOCKED' || toKey === 'JUNK') await client.messageFlagsAdd(uids, ['\\Seen'], { uid: true });
      const r = await client.messageMove(uids, dest, { uid: true });
      const map = r && r.uidMap ? r.uidMap : null;
      // contrôle : les mails ont-ils vraiment quitté le dossier d'origine ?
      let left = [];
      try { left = (await client.search({ uid: uids.join(',') }, { uid: true })) || []; } catch (e) {}
      log('Free : déplacement ' + folder + ' → ' + dest + ' de ' + uids.length + ' mail(s)' + (left.length ? ', ENCORE PRÉSENTS : ' + left.join(',') : ', ok'));
      if (left.length) throw Object.assign(new Error('Free n’a pas déplacé le mail (encore dans ' + folder + ')'), { code: 502 });
      return { ok: true, dest, from: folder, uids: map ? uids.map(u => map.get(u)).filter(Boolean) : [] };
    } finally { lock.release(); }
  });
}
async function freeFolderSize(folderKey) {
  return withImap(async client => {
    const folder = await resolveFolder(client, folderKey);
    const lock = await client.getMailboxLock(folder);
    try {
      let count = 0, bytes = 0;
      if (client.mailbox.exists) for await (const m of client.fetch('1:*', { size: true })) { count++; bytes += m.size || 0; }
      return { count, bytes };
    } finally { lock.release(); }
  });
}
/* Vider la corbeille Gmail + Free côté serveur : continue même si l'iPhone se met en veille.
   On relit toujours la première page (pas de pageToken : effacer décale les pages et en ferait sauter). */
let trashJob = null;
const pause = ms => new Promise(r => setTimeout(r, ms));
async function runEmptyTrash(job) {
  log('vidage corbeille : début' + (S.gmail ? '' : ' (Gmail non relié au relais)'));
  if (S.free) { try { job.free = (await freePurge('TRASH', n => { job.free = n; })).deleted || 0; } catch (e) { job.error = 'Free : ' + e.message; log('vidage corbeille Free :', e.message); } }
  if (S.gmail) {
    let tries = 0;
    while (true) {
      try {
        const r = (await gapi('messages?' + new URLSearchParams({ labelIds: 'TRASH', includeSpamTrash: 'true', maxResults: 500 }))) || {};
        const ids = (r.messages || []).map(m => m.id);
        if (!ids.length) break;
        await gapi('messages/batchDelete', { method: 'POST', body: { ids } });
        job.gmail += ids.length; tries = 0;
        await pause(400);
      } catch (e) {
        log('vidage corbeille Gmail :', e.message);
        if (/insufficient|scope|PERMISSION/i.test(e.message)) { job.error = 'scope'; break; }
        if (/ 429| 403|rate|quota|5\d\d/i.test(e.message) && tries < 12) { tries++; await pause(3000 * tries); continue; }
        job.error = e.message; break;
      }
    }
  }
  job.running = false; job.end = Date.now();
  log('corbeille vidée : Gmail ' + job.gmail + ', Free ' + job.free + (job.error ? ' (' + job.error + ')' : ''));
}
/* Corbeille Free : effacement définitif (uniquement la corbeille) */
async function freePurge(folderKey, onProgress) {
  if (folderKey !== 'TRASH') throw Object.assign(new Error('Seule la corbeille peut être vidée définitivement'), { code: 400 });
  return withImap(async client => {
    const folder = await resolveFolder(client, 'TRASH');
    const lock = await client.getMailboxLock(folder);
    try {
      const uids = (await client.search({ all: true }, { uid: true })) || [];
      // Par lots de 200 : un seul ordre pour des milliers de mails est refusé ou trop long chez Free
      let deleted = 0;
      for (let i = 0; i < uids.length; i += 200) { await client.messageDelete(uids.slice(i, i + 200), { uid: true }); deleted += Math.min(200, uids.length - i); if (onProgress) onProgress(deleted); }
      return { ok: true, deleted };
    } finally { lock.release(); }
  });
}
async function freeEmpty(folderKey) {
  return withImap(async client => {
    const folder = await resolveFolder(client, folderKey);
    const dest = (await folders(client)).trash;
    const lock = await client.getMailboxLock(folder);
    try {
      const uids = (await client.search({ all: true }, { uid: true })) || [];
      // Par lots : un seul ordre IMAP pour des milliers de mails peut échouer ou dépasser le délai du téléphone
      let moved = 0;
      for (let i = 0; i < uids.length; i += 200) {
        const part = uids.slice(i, i + 200);
        await client.messageFlagsAdd(part, ['\\Seen'], { uid: true }).catch(() => {});
        await client.messageMove(part, dest, { uid: true });
        moved += part.length;
      }
      log('Free : ' + moved + ' mails de « ' + folder + ' » mis à la corbeille');
      return { ok: true, moved };
    } finally { lock.release(); }
  });
}
/* Range dans « Indésirables » les mails Free déjà présents dont l'expéditeur est bloqué (client IMAP déjà verrouillé sur INBOX) */
async function sweepInbox(client, targets) {
  const found = new Set();
  for (const t of targets) {
    const uids = (await client.search({ from: t.startsWith('name:') ? t.slice(5) : t }, { uid: true }).catch(() => [])) || [];
    if (!uids.length) continue;
    for await (const m of client.fetch(uids, { envelope: true }, { uid: true })) { const f = addr(m.envelope.from); if (isBlocked(f.email, [t], f.name)) found.add(m.uid); }
  }
  const uids = [...found];
  if (uids.length) { await client.messageFlagsAdd(uids, ['\\Seen'], { uid: true }); await client.messageMove(uids, await blockPath(client), { uid: true }); }
  return uids.length;
}
// Un envoi = une seule fois : l'appli donne un identifiant par mail ; une nouvelle tentative (coupure réseau, file « À envoyer »)
// renvoie le résultat du premier envoi au lieu de renvoyer le mail.
const sentOnce = new Map();
function freeSend(o) {
  const id = /^<[^<>\s]{6,200}>$/.test(String(o.msgId || '')) ? o.msgId : null;
  if (!id) return freeSend1(o);
  const old = sentOnce.get(id) || ((S.sentIds || {})[id] ? Promise.resolve(S.sentIds[id].r) : null);
  if (old) { log('Envoi Free en double évité : ' + (o.subject || '')); return old; }
  const p = freeSend1(o).then(r => { S.sentIds = S.sentIds || {}; const now = Date.now(); for (const k in S.sentIds) if (now - S.sentIds[k].at > 3 * 864e5) delete S.sentIds[k]; S.sentIds[id] = { at: now, r }; save(); return r; })
    .catch(e => { sentOnce.delete(id); throw e; });
  sentOnce.set(id, p); setTimeout(() => sentOnce.delete(id), 3600e3);
  return p;
}
async function freeSend1(o) {
  const from = S.free.name ? { name: S.free.name, address: S.free.user } : S.free.user;
  const mail = { from, to: o.to || undefined, cc: o.cc || undefined, bcc: o.bcc || undefined, subject: o.subject || '', text: o.text || '', html: o.html || undefined,
    inReplyTo: o.inReplyTo || undefined, references: o.references || undefined,
    messageId: /^<[^<>\s]{6,200}>$/.test(String(o.msgId || '')) ? o.msgId : undefined,
    // accusé de lecture (le destinataire choisit de l'envoyer ou non) ; accusé de réception = DSN du serveur d'envoi
    headers: o.readReceipt ? { 'Disposition-Notification-To': S.free.user } : undefined,
    dsn: o.dsn ? { id: String(o.msgId || Date.now()).replace(/[<>]/g, '').slice(0, 60), return: 'headers', notify: ['success', 'failure', 'delay'], recipient: S.free.user } : undefined,
    attachments: (o.attachments || []).map(a => ({ filename: a.name, content: a.b64, encoding: 'base64', contentType: a.mime })) };
  const transporter = nodemailer.createTransport(Object.assign({}, C.smtp, { auth: { user: S.free.user, pass: dec(S.free.pass) } }));
  const info = await transporter.sendMail(mail);
  const raw = await new MailComposer(Object.assign({}, mail, { messageId: info.messageId, date: new Date() })).compile().build();
  await withImap(async client => { const f = await folders(client); await client.append(f.sent, raw, ['\\Seen']); }).catch(e => log('copie Envoyés impossible', e.message));
  return { ok: true, id: info.messageId };
}

async function senderPurge(email, dry) {
  email = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw Object.assign(new Error('Adresse invalide'), { code: 400 });
  const out = { gmail: 0, free: 0 };
  if (S.gmail) {
    let ids = [], tok = null;
    do { const r = await gapi('messages?' + new URLSearchParams(Object.assign({ q: 'from:' + email + ' -in:trash', maxResults: 500 }, tok ? { pageToken: tok } : {}))); ids = ids.concat(((r && r.messages) || []).map(m => m.id)); tok = r && r.nextPageToken; } while (tok && ids.length < 5000);
    out.gmail = ids.length;
    if (!dry) for (let i = 0; i < ids.length; i += 1000) await gapi('messages/batchModify', { method: 'POST', body: { ids: ids.slice(i, i + 1000), addLabelIds: ['TRASH'], removeLabelIds: ['INBOX', 'UNREAD'] } });
  }
  if (S.free) await withImap(async client => {
    const f = await folders(client), list = await client.list();
    for (const m of list) {
      if (m.flags && m.flags.has('\\Noselect')) continue;
      if ([f.trash, f.sent, f.drafts].includes(m.path)) continue;
      let lock = null;
      try { lock = await client.getMailboxLock(m.path); const uids = (await client.search({ from: email }, { uid: true })) || []; out.free += uids.length; if (!dry && uids.length) await client.messageMove(uids, f.trash, { uid: true }); }
      catch (e) { log('nettoyage ' + m.path, e.message); } finally { if (lock) lock.release(); }
    }
  });
  if (!dry) { log('Nettoyage ' + email + ' : Gmail ' + out.gmail + ', Free ' + out.free); poll().catch(() => {}); }
  return out;
}
/* ---------- Blocage : règles Gmail « Indésirables », appliquées aussi à Free ---------- */
let blockedCache = { at: 0, list: [] };
let resweep = { running: false, moved: 0, done: 0, total: 0 };
/* Liste des expéditeurs bloqués gardée sur le serveur : elle survit aux redémarrages et aux pauses de Gmail */
async function blockedTargets() {
  const local = S.blocked || [];
  const merge = l => [...new Set(local.concat(l || []))];
  if (!S.gmail || gPaused()) return merge(blockedCache.list);
  if (Date.now() - blockedCache.at < 10 * 60000) return merge(blockedCache.list);
  try {
    const labels = ((await gapi('labels')) || {}).labels || [];
    const l = labels.find(x => x.name === BLOCK_LABEL);
    const fs_ = l ? (((await gapi('settings/filters')) || {}).filter || []).filter(f => f.action && (f.action.addLabelIds || []).includes(l.id) && f.criteria && f.criteria.from) : [];
    blockedCache = { at: Date.now(), list: fs_.map(f => { const v = f.criteria.from.trim(); return /^".*"$/.test(v) ? 'name:' + v.slice(1, -1) : v.toLowerCase(); }) };
    S.blocked = [...new Set((S.blocked || []).concat(blockedCache.list))]; save();
  } catch (e) { log('règles Gmail illisibles', e.message); }
  return merge(blockedCache.list);
}
// Cibles : adresse, domaine, ou « name:Nom affiché » (pour les expéditeurs qui changent d'adresse à chaque envoi)
const normName = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/["'«»]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const isBlocked = (email, targets, name) => targets.some(t => t.startsWith('name:') ? !!name && normName(name) === normName(t.slice(5)) : !!email && (email === t || (!t.includes('@') && (email.endsWith('@' + t) || email.endsWith('.' + t)))));

/* ---------- TimeTree (lecture seule, API web non officielle) ----------
   Connexion par mail + mot de passe (gardé chiffré), relecture des calendriers toutes les 15 min.
   Rien n'est jamais écrit dans TimeTree. */
const { rrulestr } = require('rrule');
const TT = process.env.TT_URL || 'https://timetreeapp.com/api/v1';
const TT_HDR = { 'Content-Type': 'application/json', 'X-Timetreea': 'web/2.1.0/fr' };
let ttSess = null, ttLoginAt = 0, ttBusy = null;
async function ttLogin(user, pass) {
  // TimeTree limite les connexions : jamais plus d'une tentative par minute
  if (Date.now() - ttLoginAt < 60000 && !user) throw Object.assign(new Error('TimeTree : nouvelle connexion trop rapprochée'), { code: 429 });
  ttLoginAt = Date.now();
  const r = await fetch(TT + '/auth/email/signin', { method: 'PUT', headers: TT_HDR, signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ uid: user || S.timetree.user, password: pass || dec(S.timetree.pass), uuid: crypto.randomBytes(16).toString('hex') }) });
  if (r.status !== 200) {
    let code = null; try { code = ((await r.json()).error || {}).code; } catch (e) {}
    if (code === -702) throw Object.assign(new Error('TimeTree : mail ou mot de passe incorrect'), { code: 401 });
    if (code === -495) throw Object.assign(new Error('TimeTree limite les connexions, réessaie dans quelques minutes'), { code: 429 });
    throw Object.assign(new Error('TimeTree : connexion refusée (' + r.status + ')'), { code: 502 });
  }
  const sc = (r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie') || '']).join(';');
  const m = sc.match(/_session_id=([^;]+)/);
  if (!m) throw Object.assign(new Error('TimeTree : session introuvable'), { code: 502 });
  return m[1];
}
async function ttGet(p, retried) {
  if (!ttSess) ttSess = await ttLogin();
  const r = await fetch(TT + p, { headers: Object.assign({ Cookie: '_session_id=' + ttSess }, TT_HDR), signal: AbortSignal.timeout(20000) });
  if ((r.status === 401 || r.status === 403) && !retried) { ttSess = null; return ttGet(p, true); }
  if (!r.ok) throw new Error('TimeTree ' + r.status);
  return r.json();
}
// Jeton anti-falsification exigé par TimeTree pour toute écriture (lu dans la page d'accueil, session ouverte)
let ttCsrf = null;
async function ttGetCsrf() {
  if (!ttSess) ttSess = await ttLogin();
  const r = await fetch(TT.replace(/\/api\/v1$/, '') + '/', { headers: { Cookie: '_session_id=' + ttSess, 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
  const m = (await r.text()).match(/<meta\s+name="csrf-token"\s+content="([^"]+)"/i);
  if (!m) throw new Error('TimeTree : jeton d’écriture introuvable');
  return (ttCsrf = m[1]);
}
// TimeTree limite le lieu à 200 caractères : un long lien Google Maps irait dans la note au lieu d'être coupé (lien cassé)
function ttLoc(b) {
  let loc = String(b.location || '').trim(), note = String(b.note || '');
  if (loc.length > 200) { if (/^https?:\/\//i.test(loc)) { if (!note.includes(loc)) note = loc + (note ? '\n' + note : ''); loc = ''; } else loc = loc.slice(0, 200); }
  return { location: loc, note: note.slice(0, 2000) };
}
async function ttCreate(calId, ev, retried) {
  if (!ttSess) ttSess = await ttLogin();
  const csrf = ttCsrf || await ttGetCsrf();
  const r = await fetch(TT + '/calendar/' + encodeURIComponent(calId) + '/event', { method: 'POST', signal: AbortSignal.timeout(20000),
    headers: Object.assign({ Cookie: '_session_id=' + ttSess, 'x-csrf-token': csrf }, TT_HDR), body: JSON.stringify(ev) });
  if ((r.status === 401 || r.status === 403 || r.status === 422) && !retried) { if (r.status === 401) ttSess = null; ttCsrf = null; return ttCreate(calId, ev, true); }
  if (!r.ok) { let t = ''; try { t = (await r.text()).slice(0, 200); } catch (e) {} throw Object.assign(new Error('TimeTree a refusé l’événement (' + r.status + ')'), { code: 502, detail: t }); }
  return r.json().catch(() => ({}));
}
async function ttDelete(calId, uuid, retried) {
  if (!ttSess) ttSess = await ttLogin();
  const csrf = ttCsrf || await ttGetCsrf();
  const url = TT + '/calendar/' + encodeURIComponent(calId) + '/event/' + encodeURIComponent(uuid);
  const hdr = Object.assign({ Cookie: '_session_id=' + ttSess, 'x-csrf-token': csrf }, TT_HDR);
  let r = await fetch(url, { method: 'DELETE', headers: hdr, signal: AbortSignal.timeout(20000) });
  if ([400, 405, 415].includes(r.status)) {
    // ancienne forme attendue par TimeTree : l'événement complet dans le corps
    const cur = await fetch(url, { headers: hdr, signal: AbortSignal.timeout(20000) }).then(x => x.json()).catch(() => null);
    if (cur && cur.event) r = await fetch(url, { method: 'DELETE', headers: hdr, body: JSON.stringify(cur.event), signal: AbortSignal.timeout(20000) });
  }
  if ((r.status === 401 || r.status === 403 || r.status === 422) && !retried) { if (r.status === 401) ttSess = null; ttCsrf = null; return ttDelete(calId, uuid, true); }
  if (r.status === 404) return { ok: true, already: true };
  if (!r.ok) throw Object.assign(new Error('TimeTree a refusé la suppression (' + r.status + ')'), { code: 502 });
  return { ok: true };
}
async function ttUpdate(calId, uuid, body, retried) {
  if (!ttSess) ttSess = await ttLogin();
  const csrf = ttCsrf || await ttGetCsrf();
  const r = await fetch(TT + '/calendar/' + encodeURIComponent(calId) + '/event/' + encodeURIComponent(uuid), { method: 'PUT', signal: AbortSignal.timeout(20000),
    headers: Object.assign({ Cookie: '_session_id=' + ttSess, 'x-csrf-token': csrf }, TT_HDR), body: JSON.stringify(body) });
  if ((r.status === 401 || r.status === 403 || r.status === 422) && !retried) { if (r.status === 401) ttSess = null; ttCsrf = null; return ttUpdate(calId, uuid, body, true); }
  if (r.status === 404) throw Object.assign(new Error('Événement TimeTree introuvable (supprimé ailleurs ?)'), { code: 404 });
  if (!r.ok) { let t = ''; try { t = (await r.text()).slice(0, 200); } catch (e) {} throw Object.assign(new Error('TimeTree a refusé la modification (' + r.status + ')'), { code: 502, detail: t }); }
  return r.json().catch(() => ({}));
}
const ttColor = c => typeof c === 'number' ? '#' + c.toString(16).padStart(6, '0') : (c || '');
async function ttSync() {
  if (!S.timetree) return;
  if (ttBusy) return ttBusy;
  ttBusy = (async () => {
    try {
      const cals = ((await ttGet('/calendars?since=0')).calendars || []).filter(c => !c.deactivated_at);
      const out = [];
      for (const c of cals.slice(0, 10)) {
        let labels = {}, labList = [];
        try { ((await ttGet('/calendar/' + c.id + '/labels')).calendar_labels || []).forEach(l => { labels[l.id] = ttColor(l.color); if (ttColor(l.color)) labList.push({ id: l.id, name: l.name || '', color: ttColor(l.color) }); }); } catch (e) {}
        c._labels = labList;
        let j = await ttGet('/calendar/' + c.id + '/events/sync'), evs = j.events || [], n = 0;
        while (j.chunk === true && n++ < 40) { j = await ttGet('/calendar/' + c.id + '/events/sync?since=' + j.since); evs = evs.concat(j.events || []); }
        evs.filter(e => e && !e.deactivated_at && e.type !== 1 && e.category !== 2 && e.start_at != null).forEach(e => {
          let lid = e.label_id; if (lid == null) { try { const x = e.relationships.label.data.id; lid = +String(x).split(',').pop(); } catch (er) {} }
          out.push({ id: e.uuid || e.id, calId: c.id, cal: c.name || 'TimeTree', title: e.title || '(sans titre)', start: e.start_at, end: e.end_at || e.start_at, allDay: !!e.all_day,
            tz: e.start_timezone || 'UTC', location: e.location || '', note: e.note || '', rec: Array.isArray(e.recurrences) ? e.recurrences : [], labelId: lid == null ? null : lid, color: labels[lid] || ttColor(c.color) || '#4caf8f' });
        });
      }
      S.ttCache = { at: Date.now(), cals: cals.map(c => c.name), calIds: cals.map(c => ({ id: c.id, name: c.name, labels: c._labels || [] })), events: out, error: null }; save();
      log('TimeTree : ' + out.length + ' événement(s) dans ' + cals.length + ' calendrier(s)');
    } catch (e) {
      S.ttCache = Object.assign({}, S.ttCache || { events: [] }, { error: e.message }); save();
      log('TimeTree', e.message);
    } finally { ttBusy = null; }
  })();
  return ttBusy;
}
// Date « murale » d'un instant dans un fuseau (pour les journées entières)
const ttDay = (ms, tz) => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms)); } catch (e) { return new Date(ms).toISOString().slice(0, 10); } };
function ttExpand(from, to) {
  const res = [];
  for (const e of ((S.ttCache || {}).events || [])) {
    const dur = Math.max(0, e.end - e.start);
    let starts = [e.start];
    const rr = e.rec.filter(x => /^(RRULE|EXDATE|RDATE)/i.test(x));
    if (rr.some(x => /^RRULE/i.test(x))) {
      try {
        const dt = new Date(e.start).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
        const set = rrulestr('DTSTART:' + dt + '\n' + rr.join('\n'), { forceset: true });
        starts = set.between(new Date(from - dur - 864e5), new Date(to + 864e5), true).map(d => +d);
      } catch (er) { starts = [e.start]; }
    }
    for (const s of starts.slice(0, 400)) {
      if (s + dur < from - 864e5 || s > to + 864e5) continue;
      res.push(e.allDay
        ? { id: e.id + ':' + s, uuid: e.id, calId: e.calId, recurring: starts.length > 1 || e.rec.some(x => /^RRULE/i.test(x)), cal: e.cal, title: e.title, allDay: true, date: ttDay(s, e.tz), endDate: ttDay(s + dur, e.tz), location: e.location, note: e.note, color: e.color, labelId: e.labelId }
        : { id: e.id + ':' + s, uuid: e.id, calId: e.calId, recurring: e.rec.some(x => /^RRULE/i.test(x)), cal: e.cal, title: e.title, allDay: false, start: s, end: s + dur, location: e.location, note: e.note, color: e.color, labelId: e.labelId });
    }
  }
  return res;
}

/* ---------- Notifications ---------- */
async function push(payload) {
  const dead = [];
  await Promise.all(S.subs.map(s => webpush.sendNotification(s, JSON.stringify(payload), { TTL: 6 * 3600, urgency: 'normal' }).catch(e => { if (e.statusCode === 404 || e.statusCode === 410) dead.push(s.endpoint); else log('push', e.statusCode || e.message); })));
  if (dead.length) { S.subs = S.subs.filter(s => !dead.includes(s.endpoint)); save(); }
}
// pastille de l'icône : mails non lus + rappels d'agenda pas encore vus
const total = () => (S.badge.gmail || 0) + (S.badge.free || 0) + (S.evRemPending || 0);
function localHour(tz) { try { const p = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: tz }).formatToParts(new Date()).find(x => x.type === 'hour'); return parseInt(p.value, 10) % 24; } catch (e) { return new Date().getHours(); } }
function isQuiet() {
  const p = S.prefs || {};
  if (!p.quiet) return false;
  const h = localHour(p.tz || 'Europe/Paris'), a = +p.quietStart, b = +p.quietEnd;
  return a === b ? false : a < b ? (h >= a && h < b) : (h >= a || h < b);
}

/* ---------- Surveillance ---------- */
async function pollGmail() {
  if (!S.gmail || gPaused()) return [];
  const fresh = [];
  const primary = !!(S.prefs && S.prefs.primaryOnly);
  if (primary) {
    const t = (await gapi('threads?' + new URLSearchParams({ q: 'in:inbox category:primary is:unread', maxResults: 100 }))) || {};
    S.badge.gmail = (t.threads || []).length;
  } else {
    const inbox = await gapi('labels/INBOX');
    S.badge.gmail = (inbox && inbox.threadsUnread) || 0;
  }
  const r = (await gapi('messages?' + new URLSearchParams({ q: 'in:inbox is:unread newer_than:2d' + (primary ? ' category:primary' : ''), maxResults: 25 }))) || {};
  const ids = (r.messages || []).map(m => m.id);
  const known = new Set(S.seen.gmail);
  const first = !S.seen.gmailInit;
  for (const id of ids) if (!known.has(id) && !first) fresh.push(id);
  S.seen.gmail = ids.concat(S.seen.gmail.filter(x => !ids.includes(x))).slice(0, 400);
  S.seen.gmailInit = true;
  const out = [];
  for (const id of fresh.slice(0, 5)) {
    try {
      const m = await gapi('messages/' + id + '?format=metadata&metadataHeaders=From&metadataHeaders=Subject');
      const h = n => ((m.payload.headers || []).find(x => x.name.toLowerCase() === n.toLowerCase()) || {}).value || '';
      const fm = h('From').match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/);
      if (S.contacts && S.contacts.list) addContact(h('From'), Date.now());
      out.push({ acc: 'gmail', from: fm ? (fm[1] || fm[2]) : h('From'), subject: h('Subject') || '(sans objet)', url: C.appUrl + '#/thread/' + m.threadId });
    } catch (e) {}
  }
  return out;
}
/* Expéditeurs de confiance côté Free : l'antispam de Free classe parfois à tort leurs mails en indésirables
   (ex. codes de connexion Anthropic). Le relais les remet dans la réception à chaque relève. */
const FREE_ALLOW_DEFAULT = ['anthropic.com'];
const freeAllow = () => S.freeAllow || FREE_ALLOW_DEFAULT;
const allowHit = (email, list) => { email = String(email || '').toLowerCase(); return !!email && list.some(a => { a = a.toLowerCase(); return a.includes('@') ? email === a : email.endsWith('@' + a) || email.endsWith('.' + a); }); };
async function rescueJunk(client, full) {
  const list = freeAllow(); if (!list.length) return 0;
  const fo = await folders(client), all = await client.list();
  const paths = [...new Set([fo.junk].concat(all.filter(m => /^(junk|spam|ind[ée]sirables|courrier ind)/i.test(nfc(m.name))).map(m => m.path)))].filter(Boolean);
  let moved = 0;
  for (const pth of paths) {
    let lock = null;
    try {
      lock = await client.getMailboxLock(pth);
      if (!client.mailbox.exists) continue;
      const uids = (await client.search(full ? { all: true } : { since: new Date(Date.now() - 3 * 864e5) }, { uid: true })) || [];
      if (!uids.length) continue;
      const hit = [];
      for await (const m of client.fetch(uids, { envelope: true }, { uid: true })) if (allowHit(addr(m.envelope.from).email, list)) hit.push(m.uid);
      if (hit.length) { await client.messageFlagsRemove(hit, ['\\Seen'], { uid: true }).catch(() => {}); await client.messageMove(hit, 'INBOX', { uid: true }); moved += hit.length; log('Free : ' + hit.length + ' mail(s) de confiance sortis de « ' + pth + ' »'); }
    } catch (e) { if (!/not exist|nonexistent|NO /i.test(e.message)) log('Free indésirables ' + pth, e.message); }
    finally { if (lock) lock.release(); }
  }
  return moved;
}
async function senderKeep(target, name, days) {
  days = Math.max(0, Math.min(3650, +days || 0));  // 0 = tout l'historique ; sinon seulement les mails récents
  target = target.trim().toLowerCase().replace(/^@/, '');
  if (!target) throw Object.assign(new Error('Expéditeur manquant'), { code: 400 });
  const isDom = !target.includes('@'), dom = isDom ? target : target.split('@')[1];
  // un terme de règle vise-t-il cet expéditeur ?
  const hits = t => { t = t.trim().replace(/^\{|\}$/g, '').trim(); const tl = t.toLowerCase().replace(/^"|"$/g, '');
    if (name && /^".*"$/.test(t)) return normName(tl) === normName(name);
    const e = tl.replace(/^@/, '');
    return isDom ? (e === dom || e.endsWith('@' + dom) || e.endsWith('.' + dom)) : (e === target || e === dom); };
  const out = { rules: 0, gmail: 0, free: 0 };
  // 1. Règles Gmail (Ménage IA et bloqués) : on retire ce terme, on recrée la règle avec le reste
  if (S.gmail) {
    const labels = ((await gTry('labels')) || {}).labels || [];
    const labIds = labels.filter(l => [MENAGE, BLOCK_LABEL].includes(l.name)).map(l => l.id);
    const filters = (((await gTry('settings/filters')) || {}).filter || []).filter(f => f.criteria && f.criteria.from && f.action && (f.action.addLabelIds || []).some(id => labIds.includes(id)));
    for (const f of filters) {
      const terms = f.criteria.from.split(/\s+OR\s+/i), keep = terms.filter(t => !hits(t));
      if (keep.length === terms.length) continue;
      await gTry0(() => gapi('settings/filters/' + f.id, { method: 'DELETE' }));
      if (keep.length) await gTry0(() => gapi('settings/filters', { method: 'POST', body: { criteria: Object.assign({}, f.criteria, { from: keep.join(' OR ') }), action: f.action } }));
      out.rules++;
    }
    // 2. Ses mails déjà rangés reviennent dans la réception
    const q = (days ? 'newer_than:' + days + 'd ' : '') + 'from:' + (isDom ? dom : target) + ' (label:"' + MENAGE + '" OR label:"' + BLOCK_LABEL + '" OR in:spam)';
    const ids = [], tids = new Set(); let pg = null;
    do { const r = (await gTry('messages?' + new URLSearchParams(Object.assign({ q, maxResults: 500, includeSpamTrash: true }, pg ? { pageToken: pg } : {})))) || {}; (r.messages || []).forEach(m => { ids.push(m.id); tids.add(m.threadId); }); pg = r.nextPageToken; } while (pg && ids.length < 5000);
    for (let i = 0; i < ids.length; i += 1000) await gTry0(() => gapi('messages/batchModify', { method: 'POST', body: { ids: ids.slice(i, i + 1000), addLabelIds: ['INBOX'], removeLabelIds: labIds.concat('SPAM') } }));
    // 4.41 : la conversation entière sort du spam (tes réponses y restaient avec elle)
    for (const t of [...tids].slice(0, 200)) await gTry0(() => gapi('threads/' + t + '/modify', { method: 'POST', body: { removeLabelIds: ['SPAM'] } }));
    // et Gmail ne le mettra plus dans le spam (règle « ne jamais envoyer dans le spam »)
    const fl = (((await gTry('settings/filters')) || {}).filter || []);
    const crit = isDom ? '@' + dom : target;
    if (!fl.some(f => f.criteria && String(f.criteria.from || '').toLowerCase() === crit && (f.action && f.action.removeLabelIds || []).includes('SPAM')))
      await gTry0(() => gapi('settings/filters', { method: 'POST', body: { criteria: { from: crit }, action: { removeLabelIds: ['SPAM'] } } }));
    out.gmail = ids.length;
  }
  // 3. Listes du relais : plus rangé ni bloqué, et accepté même si l'antispam de Free le classe en indésirable
  S.mjSenders = (S.mjSenders || []).filter(e => !hits(e));
  S.blocked = (S.blocked || []).filter(t => !(t.startsWith('name:') ? name && normName(t.slice(5)) === normName(name) : hits(t)));
  blockedCache = { at: 0, list: [] };
  const al = freeAllow().slice(); if (!al.includes(target)) al.push(target); S.freeAllow = al;
  save();
  // 4. Free : retour dans la réception depuis Ménage IA, Indésirables et le spam de Free
  if (S.free) {
    out.free = await withImap(async client => {
      const fo = await folders(client), all = await client.list();
      const paths = [...new Set([await menagePath(client), await blockPath(client), fo.junk].concat(all.filter(m => /^(junk|spam|ind[ée]sirables)/i.test(nfc(m.name))).map(m => m.path)))].filter(Boolean);
      let n = 0;
      for (const pth of paths) {
        let lock = null;
        try {
          lock = await client.getMailboxLock(pth); if (!client.mailbox.exists) continue;
          // recherche faite par le serveur Free (rapide), au lieu de relire tous les mails du dossier
          const cand = (await client.search(Object.assign({ from: isDom ? dom : target }, days ? { since: new Date(Date.now() - days * 864e5) } : {}), { uid: true })) || [];
          const hit = [];
          if (cand.length) for await (const m of client.fetch(cand, { uid: true, envelope: true }, { uid: true })) { const f = addr(m.envelope.from); if (hits(f.email || '')) hit.push(m.uid); }
          if (hit.length) { await client.messageMove(hit, 'INBOX', { uid: true }); n += hit.length; }
        } catch (e) { log('garder ' + pth, e.message); } finally { if (lock) lock.release(); }
      }
      return n;
    }).catch(e => { log('garder Free', e.message); return 0; });
  }
  ixRefresh(true).catch(() => {});
  log('Toujours garder ' + target + ' : ' + out.rules + ' règle(s) modifiée(s), ' + out.gmail + ' Gmail + ' + out.free + ' Free remis en réception');
  return out;
}
async function pollFree() {
  if (!S.free) return [];
  const targets = await blockedTargets();
  return withImap(async client => {
    try { await rescueJunk(client, false); } catch (e) { log('Free confiance', e.message); }
    const lock = await client.getMailboxLock('INBOX');
    const out = [];
    try {
      const unseen = (await client.search({ seen: false }, { uid: true })) || [];
      const last = S.seen.freeUid || 0;
      const fresh = S.seen.freeInit ? unseen.filter(u => u > last) : [];
      S.seen.freeUid = Math.max(last, ...unseen, client.mailbox.uidNext ? client.mailbox.uidNext - 1 : 0);
      S.seen.freeInit = true;
      const sig = targets.slice().sort().join(',');
      if (sig && (sig !== S.seen.sweepSig || Date.now() - (S.seen.sweepAt || 0) > 6 * 3600e3)) {
        S.seen.sweepAt = Date.now();
        try {
          const n = await sweepInbox(client, targets);
          S.seen.sweepSig = sig;
          if (n) log('Free : ' + n + ' mail(s) d’expéditeurs bloqués rangés dans ' + BLOCK_LABEL);
        } catch (e) { log('nettoyage Free', e.message); }
      }
      const toBlock = [], toFile = {}, toMenage = [], mjSet = new Set(S.mjSenders || []);
      if (fresh.length) {
        for await (const m of client.fetch(fresh, { envelope: true, bodyStructure: true }, { uid: true })) {
          const f = addr(m.envelope.from);
          if (isBlocked(f.email, targets, f.name)) { toBlock.push(m.uid); continue; }
          if (f.email && mjSet.has(f.email) && !KEEP_RE.test(m.envelope.subject || '') && !/"disposition":"attachment"|"type":"application\/pdf"/i.test(JSON.stringify(m.bodyStructure || {}))) { toMenage.push(m.uid); continue; }
          const rule = (S.rules || []).find(r => f.email && isBlocked(f.email, [r.from]));
          if (rule) { (toFile[rule.folder] = toFile[rule.folder] || []).push(m.uid); }
          out.push({ acc: 'free', from: f.name || f.email, subject: m.envelope.subject || '(sans objet)', url: C.appUrl + '#/free/INBOX/' + m.uid });
        }
      }
      for (const [folder, uids] of Object.entries(toFile)) { try { await ensureFolder(client, folder); await client.messageMove(uids, folder, { uid: true }); } catch (e) { log('règle Free', folder, e.message); } }
      if (toMenage.length) { try { await client.messageFlagsAdd(toMenage, ['\\Seen'], { uid: true }); await client.messageMove(toMenage, await menagePath(client), { uid: true }); } catch (e) { log('Ménage IA Free', e.message); } }
      if (toBlock.length) {
        await client.messageFlagsAdd(toBlock, ['\\Seen'], { uid: true });
        await client.messageMove(toBlock, await blockPath(client), { uid: true });
      }
      const st = await client.status('INBOX', { unseen: true, messages: true, uidNext: true, highestModseq: true });
      S.badge.free = st.unseen || 0;
      freeSig = [st.messages, st.uidNext, st.unseen, st.highestModseq].join(':');
    } finally { lock.release(); }
    try { const n = await sweepJunk(client); if (n) log('Free : ' + n + ' spam(s) regroupé(s) dans ' + BLOCK_LABEL); } catch (e) { log('spam Free', e.message); }
    return out;
  });
}
const RELAY_V = '4.41.0';
/* ---------- Index de la réception : source unique pour l'appli ----------
   Le relais tient la liste à jour (Gmail + Free) et l'appli la lit en un seul appel ; quand quelque chose change
   (nouveau mail, lu, supprimé, ailleurs ou dans l'appli), le numéro de version change et l'appli est prévenue tout de suite. */
const IX = { v: 1, at: 0, g: [], gNext: null, gHist: null, f: [], fMore: false, fBefore: 0, fSig: '', badge: '', err: {} };
let ixWaiters = [], freeSig = '';
const gMeta = new Map();
const trimThread = t => ({ id: t.id, historyId: t.historyId, messages: (t.messages || []).map((m, i, a) => ({ id: m.id, threadId: m.threadId, labelIds: m.labelIds || [], internalDate: m.internalDate, sizeEstimate: m.sizeEstimate,
  snippet: i === a.length - 1 ? m.snippet : '', payload: { mimeType: (m.payload || {}).mimeType, headers: ((m.payload || {}).headers || []).filter(h => /^(from|to|subject|cc|date)$/i.test(h.name)) } })) });
let ixLast = 0, ixLastBadge = -1;
async function ixGmail(force) {
  if (!S.gmail || gPaused()) return false;
  // pendant la lecture complète de l'index, la réception est rafraîchie toutes les 2 min seulement (moins de demandes simultanées)
  // (sauf si le nombre de non-lus a bougé : la liste doit suivre, sinon l'appli recevrait une liste périmée)
  if (sxBusy && !force && Date.now() - ixLast < 120000 && S.badge.gmail === ixLastBadge) return false;
  ixLast = Date.now(); ixLastBadge = S.badge.gmail;
  const prof = await gapi('profile');
  if (!force && prof && prof.historyId === IX.gHist && IX.g.length) return false;
  const primary = !!(S.prefs && S.prefs.primaryOnly);
  const p1 = new URLSearchParams({ maxResults: 30 }); if (primary) p1.set('q', 'in:inbox category:primary'); else p1.set('labelIds', 'INBOX');
  const p2 = new URLSearchParams({ q: 'in:inbox is:unread' + (primary ? ' category:primary' : ''), maxResults: 50 });
  const [a, b] = await Promise.all([gapi('threads?' + p1), gapi('threads?' + p2)]);
  const list = [], seen = new Set();
  for (const t of ((a && a.threads) || []).concat((b && b.threads) || [])) if (!seen.has(t.id)) { seen.add(t.id); list.push(t); }
  const out = [];
  for (let i = 0; i < list.length; i += 6) await Promise.all(list.slice(i, i + 6).map(async t => {
    const c = gMeta.get(t.id);
    if (c && c.h === t.historyId) { out.push(c.t); return; }
    const full = await gapi('threads/' + t.id + '?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Cc&metadataHeaders=Date');
    if (!full) return;
    const tr = trimThread(full); gMeta.set(t.id, { h: t.historyId, t: tr }); out.push(tr);
  }));
  if (gMeta.size > 2000) [...gMeta.keys()].slice(0, 500).forEach(k => gMeta.delete(k));
  IX.g = out; IX.gNext = (a && a.nextPageToken) || null; IX.gHist = prof && prof.historyId;
  return true;
}
async function ixFree(force) {
  if (!S.free) { if (IX.f.length) { IX.f = []; return true; } return false; }
  if (!force && freeSig && freeSig === IX.fSig && IX.f.length) return false;
  const [r, u] = await Promise.all([freeList('INBOX', false, 0, 30), freeList('INBOX', true, 0, 40)]);
  const m = new Map(); r.items.concat(u.items).forEach(x => m.set(x.uid, x));
  IX.f = [...m.values()].sort((x, y) => y.date - x.date);
  IX.fMore = r.more; IX.fBefore = r.items.length ? Math.min(...r.items.map(x => x.uid)) : 0; IX.fSig = freeSig;
  return true;
}
/* Actions faites dans l'appli (lu, non lu, corbeille, archive) : l'appli prévient le relais, qui corrige sa copie
   tout de suite (même si Gmail impose une pause) et la recorrige après chaque relecture pendant 3 min, le temps que Gmail/Free suivent */
const ixPatches = new Map();
function ixApplyPatches() {
  const now = Date.now(); let ch = false;
  for (const [id, p] of ixPatches) {
    if (p.until < now) { ixPatches.delete(id); continue; }
    if (id.startsWith('f:')) {
      const uid = +id.split(':')[1], folder = id.split(':').slice(2).join(':') || 'INBOX', i = IX.f.findIndex(x => x.uid === uid && (x.folder || 'INBOX') === folder);
      if (i < 0) continue;
      if (p.kind === 'trash' || p.kind === 'archive') { IX.f.splice(i, 1); ch = true; }
      else { const seen = p.kind === 'read'; if (IX.f[i].seen !== seen) { IX.f[i] = Object.assign({}, IX.f[i], { seen }); ch = true; } }
    } else if (id.includes('.')) {
      // Un seul mail d'un fil (l'appli affiche séparément les mails d'un fil où Samuel n'a pas répondu)
      const [tid, mid] = id.split('.'), i = IX.g.findIndex(t => t.id === tid);
      if (i < 0) continue;
      const t = IX.g[i], msgs = t.messages || [], k = msgs.findIndex(m => m.id === mid);
      if (k < 0) continue;
      const m = msgs[k], lab = m.labelIds || [];
      if (p.kind === 'trash' || p.kind === 'archive') { const rest = msgs.filter(x => x.id !== mid); if (rest.length && rest.some(x => (x.labelIds || []).includes('INBOX'))) IX.g[i] = Object.assign({}, t, { messages: rest }); else IX.g.splice(i, 1); ch = true; continue; }
      const nl = p.kind === 'read' ? lab.filter(l => l !== 'UNREAD') : lab.includes('UNREAD') ? lab : lab.concat('UNREAD');
      if (nl.length !== lab.length) { IX.g[i] = Object.assign({}, t, { messages: msgs.map((x, j) => j === k ? Object.assign({}, x, { labelIds: nl }) : x) }); ch = true; }
    } else {
      const i = IX.g.findIndex(t => t.id === id);
      if (i < 0) continue;
      if (p.kind === 'trash' || p.kind === 'archive') { IX.g.splice(i, 1); ch = true; continue; }
      const t = IX.g[i], msgs = t.messages || [], unread = msgs.some(m => (m.labelIds || []).includes('UNREAD'));
      if (p.kind === 'read' && unread) { IX.g[i] = Object.assign({}, t, { messages: msgs.map(m => Object.assign({}, m, { labelIds: (m.labelIds || []).filter(l => l !== 'UNREAD') })) }); ch = true; }
      if (p.kind === 'unread' && !unread && msgs.length) { IX.g[i] = Object.assign({}, t, { messages: msgs.map((m, k) => k === msgs.length - 1 ? Object.assign({}, m, { labelIds: (m.labelIds || []).concat('UNREAD') }) : m) }); ch = true; }
    }
  }
  return ch;
}
function ixPatch(ids, kind) {
  if (!['read', 'unread', 'trash', 'archive'].includes(kind)) return false;
  const until = Date.now() + 180000;
  ids.map(String).forEach(id => ixPatches.set(id, { kind, until }));
  if (ixApplyPatches()) { IX.v++; IX.at = Date.now(); const w = ixWaiters; ixWaiters = []; w.forEach(f => f()); }
  return true;
}
async function ixRefresh(force) {
  let ch = false;
  try { if (await ixGmail(force)) ch = true; delete IX.err.gmail; } catch (e) { IX.err.gmail = e.message; }
  try { if (await ixFree(force)) ch = true; delete IX.err.free; } catch (e) { IX.err.free = e.message; }
  if (ixPatches.size) ixApplyPatches();
  const bs = S.badge.gmail + '/' + S.badge.free;
  if (bs !== IX.badge) { IX.badge = bs; ch = true; }
  if (ch) { IX.v++; IX.at = Date.now(); const w = ixWaiters; ixWaiters = []; w.forEach(f => f()); }
  return ch;
}
const ixOut = () => ({ gReady: !S.gmail || !!IX.gHist, fReady: !S.free || !!IX.fSig || IX.f.length > 0, v: IX.v, at: IX.at, g: IX.g, gNext: IX.gNext, f: IX.f, fMore: IX.fMore, fBefore: IX.fBefore, badge: { gmail: S.badge.gmail, free: S.badge.free, total: total() }, err: IX.err, gmail: !!S.gmail, free: !!S.free });
let polling = false;
let pollP = null, badgeTimer = null;
/* Pastille seule : quand des mails sont lus ailleurs (PC, Gmail web…), on remet le chiffre de l'iPhone à jour */
function scheduleBadgeSync() {
  if (!S.subs.length || isQuiet()) return;
  clearTimeout(badgeTimer);
  const wait = Math.max(5000, 120000 - (Date.now() - (S.lastBadgePush || 0)));
  badgeTimer = setTimeout(async () => {
    if (isQuiet() || total() === S.lastBadgeSent) return;
    S.lastBadgePush = Date.now(); S.lastBadgeSent = total(); save();
    await push({ type: 'badge', badge: total() }).catch(() => {});
  }, wait);
}
function poll() { if (!pollP) pollP = pollOnce().finally(() => { pollP = null; }); return pollP; }
/* ---------- Carnet des correspondants (pour « tous les échanges avec … ») ---------- */
const norm = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function addContact(raw, ts, sent, book) {
  const m = String(raw || '').match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/) || [null, '', raw];
  const email = String(m[2] || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return;
  const me = [S.gmail && S.gmail.email, S.free && S.free.user].filter(Boolean).map(x => x.toLowerCase());
  if (me.includes(email) || /no-?reply|ne-?pas-?repondre|mailer-daemon|notification/i.test(email)) return;
  const L = (book || S.contacts).list;
  const c = L[email] || (L[email] = { n: '', c: 0, t: 0 });
  if (m[1] && m[1].trim() && !c.n) c.n = m[1].trim().slice(0, 80);
  c.c++; c.t = Math.max(c.t, ts || 0); if (sent) { c.s = (c.s || 0) + 1; c.ls = Math.max(c.ls || 0, ts || 0); }  // ls : date du dernier mail que TU lui as envoyé
}
let contactsBusy = false;
let contactsRetryAt = 0;
async function buildContacts() {
  // Lecture lourde (jusqu'à 3 000 en-têtes) : jamais pendant une pause Gmail, et pas plus d'un essai par demi-heure après un échec
  if (contactsBusy || gPaused() || Date.now() < contactsRetryAt) return; contactsBusy = true;
  // le nouveau carnet se construit à côté : l'ancien reste utilisable pendant les minutes de lecture (avant, il était vidé)
  const old = S.contacts, start = Date.now();
  const nb = { list: {}, at: 0, v: 3 };
  if (!S.contacts) S.contacts = { list: {}, at: 0, v: 3 };
  try {
    if (S.gmail) {
      for (const [q, hs] of [['in:sent', ['To', 'Cc']], ['-in:sent -category:promotions -category:social', ['From']]]) {
        let ids = [], page = null;
        do { const r = (await gapi('messages?' + new URLSearchParams(Object.assign({ q, maxResults: 500 }, page ? { pageToken: page } : {})))) || {}; ids.push(...(r.messages || []).map(m => m.id)); page = r.nextPageToken; } while (page && ids.length < 1500);
        for (let i = 0; i < ids.length; i += 4) {
          if (gPaused()) throw new Error('Gmail en pause, carnet repoussé');
          await Promise.all(ids.slice(i, i + 4).map(id => gapi('messages/' + id + '?format=metadata' + hs.map(h => '&metadataHeaders=' + h).join('')).then(m => {
            (m.payload.headers || []).forEach(h => String(h.value).split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).forEach(a => addContact(a, +m.internalDate, q === 'in:sent', nb)));
          }).catch(() => {})));
          await pause(150);
        }
      }
    }
    if (S.free) await withImap(async client => {
      const f = await folders(client);
      for (const folder of (f.all || []).filter(x => !(x.flags && x.flags.has('\\Noselect')) && ![f.trash, f.junk, BLOCK_LABEL].includes(x.path)).map(x => x.path).slice(0, 40)) {
        let lock; try { lock = await client.getMailboxLock(folder); } catch (e) { continue; }
        try {
          const n = client.mailbox.exists || 0; if (!n) continue;
          for await (const m of client.fetch(Math.max(1, n - 1500) + ':*', { envelope: true, internalDate: true })) {
            const e = m.envelope || {}, ts = +new Date(m.internalDate || e.date);
            (folder === f.sent ? (e.to || []).concat(e.cc || []) : (e.from || [])).forEach(a => addContact((a.name ? '"' + a.name + '" ' : '') + '<' + a.address + '>', ts, folder === f.sent, nb));
          }
        } finally { lock.release(); }
      }
    });
    // ce qui a été ajouté pendant la lecture (mails envoyés entre-temps) est gardé
    Object.entries((S.contacts && S.contacts.list) || {}).forEach(([e, c]) => { if (!nb.list[e] && (c.t || 0) >= start) nb.list[e] = c; });
    nb.at = Date.now(); S.contacts = nb; save();
    log('carnet des correspondants : ' + Object.keys(S.contacts.list).length + ' adresses');
  } catch (e) {
    log('carnet', e.message);
    // échec : on garde l'ancien carnet plutôt qu'un carnet vide, nouvel essai dans 30 min
    if (old && old.at && !S.contacts.at) S.contacts = old;
    contactsRetryAt = Date.now() + 30 * 60000;
  }
  finally { contactsBusy = false; }
}
function findContacts(q) {
  const STOP = new Set(['les', 'des', 'du', 'de', 'la', 'le', 'un', 'une', 'avec', 'mes', 'nos', 'mon', 'ma', 'tous', 'toutes', 'echanges', 'echange', 'mails', 'mail', 'retrouve', 'retrouver', 'moi', 'et', 'en', 'au', 'aux', 'pour', 'chez', 'entre', 'societe', 'entreprise', 'monsieur', 'madame']);
  const words = norm(q).replace(/[^a-z0-9@.\- ]/g, ' ').split(/\s+/).filter(Boolean);
  const out = [];
  for (const [email, c] of Object.entries((S.contacts && S.contacts.list) || {})) {
    const hay = norm(email + ' ' + c.n).replace(/[^a-z0-9]/g, '');
    const hayS = hay.replace(/s/g, '');
    const toks = norm(email + ' ' + c.n).split(/[^a-z0-9]+/);
    let best = 0;
    // fenêtres de 1 à 4 mots consécutifs collés : « aciers du littoral » → « aciersdulittoral »
    for (let i = 0; i < words.length; i++) for (let k = 1; k <= 4 && i + k <= words.length; k++) {
      const win = words.slice(i, i + k);
      if (k === 1 && STOP.has(win[0])) continue;
      const glued = win.join('').replace(/[^a-z0-9]/g, ''), core = win.filter(w => !STOP.has(w)).join('').replace(/[^a-z0-9]/g, '');
      for (const g of [glued, core]) {
        if (g.length >= 5 && hay.includes(g)) best = Math.max(best, g.length);
        // singulier/pluriel : « acier du littoral » doit trouver « lesaciersdulittoral »
        const gs = g.replace(/s/g, '');
        if (gs.length >= 6 && hayS.includes(gs)) best = Math.max(best, gs.length - 1);
      }
      if (k === 1 && win[0].length >= 3 && toks.includes(win[0])) best = Math.max(best, win[0].length + 3);
    }
    if (best) out.push({ email, name: c.n, count: c.c, last: c.t, score: best });
  }
  return out.sort((a, b) => (b.score - a.score) || (b.count - a.count)).slice(0, 8);
}

/* ---------- Tâches (rappels) et mails mis de côté ---------- */
const SNOOZE = 'Mis de côté';
async function gLabelId(name) {
  const all = ((await gapi('labels')) || {}).labels || [];
  const l = all.find(x => x.name === name);
  return l ? l.id : (await gapi('labels', { method: 'POST', body: { name, labelListVisibility: 'labelShow', messageListVisibility: 'show' } })).id;
}
async function snooze(b) {
  const until = +b.until;
  if (!until || until < Date.now()) throw Object.assign(new Error('Date invalide'), { code: 400 });
  const item = { id: crypto.randomBytes(6).toString('hex'), acc: b.acc, until, subject: String(b.subject || '').slice(0, 200), from: String(b.from || '').slice(0, 120) };
  if (b.acc === 'gmail') {
    const lab = await gLabelId(SNOOZE);
    await gapi('threads/' + encodeURIComponent(b.threadId) + '/modify', { method: 'POST', body: { addLabelIds: [lab], removeLabelIds: ['INBOX', 'UNREAD'] } });
    item.threadId = b.threadId;
  } else {
    const r = await withImap(async client => {
      const folder = await resolveFolder(client, b.folder || 'INBOX');
      await ensureFolder(client, SNOOZE);
      const lock = await client.getMailboxLock(folder);
      try { await client.messageFlagsAdd([+b.uid], ['\\Seen'], { uid: true }); return await client.messageMove([+b.uid], SNOOZE, { uid: true }); } finally { lock.release(); }
    });
    const nu = r && r.uidMap ? r.uidMap.get(+b.uid) : null;
    if (!nu) throw new Error('Déplacement impossible');
    item.uid = nu;
  }
  S.snoozed = (S.snoozed || []).concat(item); save();
  return { ok: true, id: item.id };
}
async function unsnooze(item) {
  if (item.acc === 'gmail') {
    const lab = await gLabelId(SNOOZE);
    await gapi('threads/' + encodeURIComponent(item.threadId) + '/modify', { method: 'POST', body: { addLabelIds: ['INBOX', 'UNREAD'], removeLabelIds: [lab] } });
  } else {
    await withImap(async client => {
      const lock = await client.getMailboxLock(SNOOZE);
      try {
        await client.messageFlagsRemove([item.uid], ['\\Seen'], { uid: true });
        const r = await client.messageMove([item.uid], 'INBOX', { uid: true });
        const nu = r && r.uidMap ? r.uidMap.get(item.uid) : null;
        if (nu) S.seen.freeUid = Math.max(S.seen.freeUid || 0, nu);
      } finally { lock.release(); }
    });
  }
}
/* ---------- Envoi programmé et rappel « pas de réponse » ---------- */
const SCHED_DIR = path.join(C.dataDir, 'sched');
async function gSendRaw(rawB64u, threadId) {
  if (rawB64u.length < 4500000) return gapi('messages/send', { method: 'POST', body: threadId ? { raw: rawB64u, threadId } : { raw: rawB64u } });
  const t = await gmailToken(), bd = 'mb' + crypto.randomBytes(8).toString('hex');
  const mime = Buffer.from(rawB64u.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const body = Buffer.concat([Buffer.from('--' + bd + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(threadId ? { threadId } : {}) + '\r\n--' + bd + '\r\nContent-Type: message/rfc822\r\n\r\n'), mime, Buffer.from('\r\n--' + bd + '--')]);
  const r = await fetch('https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart', { method: 'POST', headers: { Authorization: 'Bearer ' + t.access_token, 'Content-Type': 'multipart/related; boundary=' + bd }, body });
  if (!r.ok) throw new Error('Gmail ' + r.status);
  return r.json();
}
function addFollow(f) {
  const days = Math.min(Math.max(+f.days || 0, 0), 60);
  if (!days) return null;
  const sentAt = +f.sentAt || Date.now(), due = +f.due > Date.now() ? +f.due : sentAt + days * 864e5;
  const it = { id: crypto.randomBytes(6).toString('hex'), acc: f.acc === 'free' ? 'free' : 'gmail', sentAt, due, days,
    to: String(f.to || '').slice(0, 300), toEmail: String(f.toEmail || '').toLowerCase().slice(0, 200), subject: String(f.subject || '').slice(0, 200), threadId: f.threadId || null, messageId: f.messageId || null,
    folder: f.folder ? String(f.folder).slice(0, 200) : null, uid: +f.uid || null, manual: !!f.manual };
  // un seul suivi par mail : le nouveau remplace l'ancien
  const same = x => !x.replied && ((it.threadId && x.threadId === it.threadId) || (it.messageId && x.messageId === it.messageId) || (it.uid && x.uid === it.uid && x.folder === it.folder));
  S.follows = (S.follows || []).filter(x => !same(x)).concat(it); save();
  return it;
}
async function sendScheduled(it) {
  const job = JSON.parse(dec(fs.readFileSync(path.join(SCHED_DIR, it.id), 'utf8')));
  let threadId = null, messageId = null;
  if (it.acc === 'gmail') { const r = await gSendRaw(job.raw, job.threadId); threadId = r && r.threadId; }
  else { const r = await freeSend(job.free); messageId = r.id; }
  try { fs.unlinkSync(path.join(SCHED_DIR, it.id)); } catch (e) {}
  if (it.followDays) addFollow({ acc: it.acc, days: it.followDays, sentAt: Date.now(), to: it.to, toEmail: it.toEmail, subject: it.subject, threadId, messageId });
  log('Envoi programmé parti : ' + it.subject);
}
// A-t-on reçu une réponse depuis l'envoi ?
async function hasReply(f) {
  if (f.acc === 'gmail' && f.threadId) {
    const t = await gapi('threads/' + encodeURIComponent(f.threadId) + '?format=metadata&metadataHeaders=From');
    const me = (S.gmail.email || '').toLowerCase();
    return ((t && t.messages) || []).some(m => +m.internalDate > f.sentAt + 1000 && !(((m.payload.headers || []).find(h => h.name.toLowerCase() === 'from') || {}).value || '').toLowerCase().includes(me));
  }
  if (f.acc === 'free') return withImap(async client => {
    const lock = await client.getMailboxLock('INBOX');
    try {
      const crit = f.messageId ? { or: [{ header: { 'in-reply-to': f.messageId } }, { header: { references: f.messageId } }] } : { from: f.toEmail };
      const uids = (await client.search(Object.assign({ since: new Date(f.sentAt - 864e5) }, crit), { uid: true })) || [];
      return uids.length > 0;
    } finally { lock.release(); }
  });
  return true;
}
/* ---------- Ménage IA ----------
   Lit l'en-tête de tous les mails (pas le contenu), regroupe par expéditeur, demande à l'IA lesquels sont de la pub sans intérêt,
   puis range les mails choisis dans le dossier « Ménage IA » (rien n'est supprimé sans action de l'utilisateur).
   Jamais proposés : pièces jointes, factures / commandes / billets…, conversations où l'utilisateur a répondu, mails suivis, ses correspondants. */
const MENAGE = 'Ménage IA';
const MENAGE_FILE = path.join(C.dataDir, 'menage.json');
// Toujours gardés : documents qui peuvent servir des années
const KEEP_RE = /factur|invoice|contrat|devis|relev[ée]|imp[oô]t|attestation|mot de passe|password|s[ée]curit|ordonnance|r[ée]sultat|bulletin|avis d.?[ée]ch[ée]ance|[ée]ch[ée]ancier|sinistre|remboursement/i;
// Confirmations (commande, livraison, réservation…) sans pièce jointe : gardées 90 jours, jetables ensuite
const TRANS_RE = /re[çc]u\b|re[çc]us\b|commande|billet|receipt|order|r[ée]servation|booking|livraison|exp[ée]di|confirm|rendez-vous|\bcode\b/i;
const TRANS_DAYS = 90;
/* Tri par nature du mail (même chez les expéditeurs gardés) : chaque type devient jetable après un certain âge.
   Lu sur l'objet et l'expéditeur seulement ; jamais les pièces jointes, réponses, suivis ni correspondants. */
const ADMIN_RE = /\.gouv\.fr$|impots|dgfip|caf\.fr|ameli|urssaf|ants\.|service-public|francetravail|pole-emploi|msa\.fr|cnav|lassuranceretraite|agirc|justice\.fr|interieur/i;
const MJ_TYPES = [
  { k: 'codes', name: '🔑 Codes et liens de connexion', days: 7, why: 'plus de 7 jours, déjà utilisés',
    re: /\b(code|otp|pin)\b.{0,30}(v[ée]rif|connexion|s[ée]curit|confirm|unique|usage|acc[eè]s|validation|login|sign)|(v[ée]rification|verification|security|login|sign-?in|one[- ]time|confirmation|validation|acc[eè]s|connexion|s[ée]curit[ée]) code|votre code|your code|lien (de connexion|s[ée]curis)|secure link|magic link|sign[- ]?in link|login link|nouvelle connexion|new (sign-?in|login|device)|connexion depuis un nouvel|r[ée]initialis\w*.{0,20}mot de passe|password reset|reset (your )?password|mot de passe oubli|mot de passe (a [ée]t[ée] )?(modifi|chang)|password (was )?changed|\b2fa\b|double authentification|authentification|confirm(ez|er|e)? (votre|ton) (adresse|e-?mail|inscription|compte)|verify (your )?(email|account|identity)|v[ée]rifi(ez|e|er) (votre|ton) (adresse|e-?mail|compte|identit)|activ(ez|er|ation de) (votre |ton )?compte|activate your account/i },
  { k: 'paniers', name: '🛒 Paniers abandonnés', days: 3, why: 'plus de 3 jours',
    re: /panier|\bcart\b|vous avez oubli[ée]|tu as oubli[ée]|still thinking|toujours int[ée]ress[ée]|(vos|tes) articles? (vous|t.?) attend|left something behind|items? (are )?waiting/i },
  { k: 'avis', name: '⭐ Demandes d’avis et enquêtes', days: 7, why: 'plus de 7 jours',
    re: /donnez(-nous)? votre avis|votre avis (compte|nous int[ée]resse|sur)|ton avis|notez (votre|ta|nous|notre)|[ée]valuez|comment s.?est pass[ée]|how was your|rate (your|us)|leave a review|laissez(-nous)? un avis|enqu[êe]te de satisfaction|questionnaire|satisfaction survey|recommanderiez|êtes-vous satisfait|partagez votre exp[ée]rience/i },
  { k: 'bienvenue', name: '👋 Bienvenue et inscriptions', days: 30, why: 'plus de 30 jours',
    re: /^\s*bienvenue|bienvenue (chez|sur|dans|à)|welcome to|merci (pour|de) (votre|ton) inscription|thanks? (you )?for signing up|(votre|ton) compte (a [ée]t[ée]|est) cr[ée]{2}|inscription (confirm|valid|r[ée]ussie)|account (created|confirmed)/i },
  { k: 'resumes', name: '🗞 Résumés et récaps automatiques', days: 14, why: 'plus de 14 jours',
    from: /googlealerts|alerts-noreply|digest|recap/i,
    re: /r[ée]cap(itulatif)? (de la |de ta |de votre |hebdo|mensuel|du mois|de l.?ann)|r[ée]sum[ée] (hebdo|de la semaine|quotidien|du jour|de votre)|weekly (digest|summary|recap|report)|daily digest|monthly (recap|summary)|(votre|ta) semaine (en|sur)|your week|alerte google|google alert|souvenirs? (du jour|de cette)|memories|il y a [0-9]+ ans? (aujourd|ce jour)|on this day/i },
  { k: 'promos', name: '🏷 Promos des marques que tu gardes', days: 30, why: 'plus de 30 jours, promo terminée',
    re: /black friday|cyber monday|french days|prime day|soldes|code promo|promo|-\s?[0-9]{1,2}\s?%|jusqu.?à [0-9]{1,2}\s?%|r[ée]duction|offre (sp[ée]ciale|exclusive|limit[ée]e|flash)|vente (priv[ée]e|flash)|derniers? jours?|derni[èe]re chance|last chance|livraison offerte|frais de port offerts|bon plan|[0-9]+ ?€ offerts|sale\b|% off/i },
  { k: 'voyages', name: '✈️ Voyages passés (sans pièce jointe)', days: 90, off: true, why: 'plus de 3 mois ; décoché par défaut, à vérifier',
    re: /(votre|ton) (s[ée]jour|voyage|vol|trajet|r[ée]servation|location) (approche|commence|est demain|dans [0-9]|arrive)|enregistrement en ligne|check-?in (is )?(open|ouvert)|carte d.?embarquement|pr[ée]parez (votre|ton) (s[ée]jour|voyage|d[ée]part)|bon voyage|votre voyage avec|your (trip|stay|flight) (is|starts)|it.?s almost time/i },
  { k: 'social', name: '💬 Notifications d’applis et réseaux', days: 14, why: 'plus de 14 jours',
    from: /linkedin|facebook|facebookmail|instagram|twitter|x\.com|strava|pinterest|tiktok|youtube|reddit|quora|meetup|nextdoor|snapchat|threads\.net|tripadvisor|garmin|polar|discord|slack|duolingo/i,
    re: /a comment[ée]|commented|a aim[ée]|liked your|vous a mentionn|mentioned you|new follower|nouvel? abonn[ée]|a consult[ée] votre profil|viewed your profile|apparu dans .* recherches|appeared in .* searches|invitation à (se connecter|rejoindre)|wants to connect|anniversaire de travail|work anniversary|souhaitez.? .* anniversaire|a publi[ée]|posted|nouveaux? messages? non lus|unread messages?|a partag[ée]|shared a/i },
  { k: 'colis', name: '📦 Suivi de colis et livraisons', days: 30, why: 'plus de 30 jours, colis reçu',
    from: /colissimo|chronopost|mondialrelay|mondial-relay|relais-colis|dpd|\bups\b|ups\.com|dhl|gls|laposte.*suivi|cainiao|17track|aftership|parcel|colisprive|colis-prive|vinted.*(livr|colis)/i,
    re: /colis|livraison (pr[ée]vue|en cours|effectu|r[ée]ussie)|(a [ée]t[ée]|est|sera) livr[ée]|en cours de livraison|en cours d.?acheminement|(a [ée]t[ée]|est) exp[ée]di[ée]|vient d.?[êe]tre exp[ée]di|shipped|has shipped|delivered|out for delivery|in transit|tracking|suivi de (votre |ton )?(commande|envoi|colis)|avis de passage|point relais|disponible en (point|relais)|retrait (de votre|du) colis/i },
  { k: 'ar', name: '📨 Accusés de réception', days: 30, adminDays: 365, why: 'plus de 30 jours (1 an pour l’administration)',
    re: /accus[ée] de r[ée]ception|bien re[çc]u|avons (bien )?re[çc]u|r[ée]ception de (votre|ton) (demande|message|dossier|candidature|courrier)|(demande|message|dossier|r[ée]clamation|candidature) (a bien [ée]t[ée] |est )?(enregistr|prise? en compte|re[çc]ue|transmise)|ticket (n°|#|cr[ée]{2}|ouvert)|we('ve| have) received|request (has been )?received|merci pour (votre|ton) (message|demande|retour|candidature)|prise en compte de (votre|ton)|confirmation de (r[ée]ception|d[ée]p[ôo]t|votre demande)/i },
  { k: 'dispo', name: '📄 « Document disponible sur votre espace »', days: 180, why: 'plus de 6 mois, le document reste sur le site',
    re: /(facture|relev[ée]|document|avis|bulletin|attestation|e-?relev[ée]|courrier|message|[ée]ch[ée]ancier|contrat|d[ée]compte|r[ée]capitulatif)s? .{0,45}(disponible|en ligne|consultable|vous attend|est arriv)|nouveaux? (document|message|courrier)s? .{0,25}(dans|sur) (votre|ton|l.?)(espace|messagerie|compte)|(is|are) (now )?available|est disponible|sont disponibles|vient d.?[êe]tre (d[ée]pos|mis[e]? en ligne)/i },
  { k: 'rappels', name: '⏰ Rappels, invitations et alertes passés', days: 30, why: 'plus de 30 jours, date passée',
    re: /^\s*(rappel|reminder)\b|\brappel\s*:|votre rendez-vous|ton rendez-vous|\brdv\b|n.?oubliez pas|^\s*(invitation|invitation mise à jour|updated invitation|accept[ée]e?|refus[ée]e?|accepted|declined|tentative|provisoire|annul[ée]e?|canceled|cancelled)\s*:|alerte|\balert\b|notification de|seuil|solde (de|du) (votre|ton) compte|d[ée]tection|m[ée]t[ée]o|vigilance|eedomus|batterie faible|low battery|panne|coupure (pr[ée]vue|programm)/i },
];
// Doublons : seulement les envois automatiques (une personne ou une entreprise qui t'écrit réutilise souvent le même objet)
const AUTO_RE = /no-?reply|ne-?pas-?r[ée]pondre|nepasrepondre|donotreply|do-not-reply|notification|notify|alert|mailer|automat|robot|bounce/i;
// Non lus depuis plus de 6 mois, venant d'un envoi automatique : jamais ouvert, ne le sera plus
const MJ_UNREAD = { k: 'nonlus', name: '📭 Jamais ouverts depuis plus de 6 mois', days: 180, why: 'envois automatiques non lus depuis 6 mois' };
const MJ_SAFE = ['t:codes', 't:paniers', 't:avis', 't:colis'];
const MJ_DUP = { k: 'doublons', name: '♻️ Mails en double', why: 'envois automatiques identiques : le plus récent est gardé' };
const MJ_NEWS = { k: 'vieux', name: '📰 Lettres d’info de plus de 6 mois', days: 180, why: 'expéditeurs gardés, mais lettres d’info anciennes' };
// Type d'un mail jetable par son âge (null : pas concerné, ou trop récent)
function mjType(subject, email, date, unsub, unread) {
  subject = String(subject || ''); email = String(email || '').toLowerCase();
  const age = date ? (Date.now() - date) / 864e5 : 0;
  for (const t of MJ_TYPES) {
    if (!(t.re.test(subject) || (t.from && t.from.test(email) && (t.k !== 'colis' || !KEEP_RE.test(subject))))) continue;
    // une vraie facture, un contrat, un sinistre… ne sont jamais rangés comme simple notification (sauf avis « disponible »)
    if (t.k !== 'codes' && t.k !== 'dispo' && KEEP_RE.test(subject)) return null;
    if (t.k === 'dispo' && /sinistre|litige|contentieux|mise en demeure|r[ée]siliation|recommand[ée]|huissier|tribunal|amende|contravention/i.test(subject)) return null;
    const days = t.adminDays && ADMIN_RE.test(email) ? t.adminDays : t.days;
    return age >= days ? t.k : null;
  }
  if (unread && age >= MJ_UNREAD.days && (unsub || AUTO_RE.test(email)) && !KEEP_RE.test(subject) && !TRANS_RE.test(subject) && !ADMIN_RE.test(email)) return 'nonlus';
  return null;
}
const normSubj = s => String(s || '').toLowerCase().replace(/^((re|tr|fw|fwd)\s*:\s*)+/i, '').replace(/\s+/g, ' ').trim();
// Adresse d'un en-tête Gmail en texte (« Nom <a@b.fr> » ou « a@b.fr »)
const hAddr = v => { v = String(v || '').trim(); const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>/.exec(v); if (m) return { name: m[1].trim() || m[2].trim(), email: m[2].trim().toLowerCase() }; const e = (/[^\s<>"]+@[^\s<>"]+/.exec(v) || [''])[0].toLowerCase(); return { name: e, email: e }; };
let MJ = { status: 'idle' };
try { MJ = JSON.parse(dec(fs.readFileSync(MENAGE_FILE, 'utf8'))); if (MJ.status === 'running') MJ.status = 'idle'; } catch (e) {}
const mjSave = () => { try { fs.writeFileSync(MENAGE_FILE, enc(JSON.stringify(MJ))); } catch (e) { log('ménage IA : sauvegarde', e.message); } };
const mjPublic = () => { const o = Object.assign({}, MJ); delete o.refs; if (o.status === 'running' && gPaused()) o.waitUntil = gBackoff.until; o.autoOn = !!S.mjAuto; o.purgeOn = S.mjPurge !== false; o.safeOn = S.mjAutoSafe !== false; o.purgeLast = S.purgeLast || null; o.indexAt = (sxLoad(), SX.at) || 0; o.rulesN = (S.mjSenders || []).length; if (mjApply) o.applying = mjApply; return o; };
async function gWait() { while (gPaused()) await pause(5000); }
// Appel Gmail qui patiente pendant les pauses imposées par Google au lieu d'abandonner (jusqu'à 6 essais)
async function gTry(p) {
  for (let t = 0; t < 6; t++) {
    await gWait();
    try { return await gapi(p); } catch (e) { if (!/ 429| 403|rate|quota| 5\d\d/i.test(e.message)) throw e; if (!gPaused()) await pause(2000 * (t + 1)); }
  }
  throw new Error('Gmail indisponible');
}
/* ---------- Index des expéditeurs Gmail ----------
   Lu une seule fois en entier (requêtes groupées par 50, débit régulé), puis complété à chaque analyse :
   seuls les mails nouveaux sont lus. Gardé chiffré sur le serveur (expéditeur, objet, date, désabonnement). */
const SX_FILE = path.join(C.dataDir, 'senders.json');
let SX = { m: {}, s: {}, at: 0 }, sxBusy = false, sxLoaded = false;
function sxLoad() { if (sxLoaded) return; sxLoaded = true; try { SX = Object.assign(SX, JSON.parse(dec(fs.readFileSync(SX_FILE, 'utf8')))); } catch (e) {} }
function sxSave() { try { fs.writeFileSync(SX_FILE + '.tmp', enc(JSON.stringify(SX))); fs.renameSync(SX_FILE + '.tmp', SX_FILE); } catch (e) { log('index expéditeurs', e.message); } }
// Jusqu'à 100 lectures Gmail dans une seule requête HTTP (API « batch »)
async function gBatch(paths) {
  const t = await gmailToken(), b = 'mbx' + crypto.randomBytes(8).toString('hex');
  const body = paths.map((p, i) => '--' + b + '\r\nContent-Type: application/http\r\nContent-ID: <i' + i + '>\r\n\r\nGET /gmail/v1/users/me/' + p + '\r\n\r\n').join('') + '--' + b + '--\r\n';
  const r = await fetch(C.gBase + '/batch/gmail/v1', { method: 'POST', headers: { Authorization: 'Bearer ' + t.access_token, 'Content-Type': 'multipart/mixed; boundary=' + b }, body });
  const txt = await r.text();
  if (!r.ok) { if (r.status === 429 || /rate|quota/i.test(txt)) { if (!gPaused()) gRateHit(txt); } throw new Error('Gmail ' + r.status + ' ' + txt.slice(0, 80)); }
  const rb = ((/boundary=("?)([^";]+)\1/.exec(r.headers.get('content-type') || '') || [])[2]) || '';
  const out = new Array(paths.length).fill(undefined);
  let limited = 0, lastMsg = '';
  for (const part of txt.split('--' + rb)) {
    const id = /Content-ID:\s*<response-i(\d+)>/i.exec(part); if (!id) continue;
    const code = +((/HTTP\/1\.[01] (\d{3})/.exec(part) || [])[1] || 0);
    const a = part.indexOf('{'), z = part.lastIndexOf('}');
    if (code === 200 && a >= 0) { try { out[+id[1]] = JSON.parse(part.slice(a, z + 1)); } catch (e) {} }
    else if (code === 404) out[+id[1]] = null;               // mail supprimé entre-temps
    else if (code === 429 || code === 403) { limited++; lastMsg = part.slice(a, z + 1); }
  }
  return { out, limited, lastMsg };
}
// Lit les ids manquants par lots de 50 en visant ~20 mails/s ; ralentit tout seul si Google proteste
async function sxFetch(ids, pathOf, onItem, onProgress) {
  let delay = 2500, i = 0, queue = ids.slice(), done = 0;
  while (queue.length) {
    await gWait();
    const part = queue.splice(0, 50), t0 = Date.now();
    let res;
    try { res = await gBatch(part.map(pathOf)); }
    catch (e) { queue.unshift(...part); delay = Math.min(30000, delay * 2); if (!/ 429| 403|rate|quota| 5\d\d/i.test(e.message) && ++i > 8) throw e; await pause(delay); continue; }
    const retry = [];
    res.out.forEach((m, k) => { if (m === undefined) retry.push(part[k]); else { if (m) onItem(part[k], m); done++; } });
    // Quelques refus isolés sont normaux : on ne ralentit franchement que si Google refuse une bonne partie du lot
    const ratio = res.limited / part.length;
    if (ratio > 0.5) { delay = Math.min(30000, delay * 2); if (ratio === 1 && !gPaused()) gRateHit(res.lastMsg); }
    else if (ratio > 0.2) delay = Math.min(30000, delay * 1.3);
    else delay = Math.max(2500, delay * 0.9);
    queue.push(...retry);
    if (onProgress) onProgress(done);
    if (done && done % 2000 < 50) sxSave();
    await pause(Math.max(0, delay - (Date.now() - t0)));
  }
}
async function gListAll(q, max) {
  const ids = []; let page = null;
  do { const r = (await gTry('messages?' + new URLSearchParams(Object.assign({ q, maxResults: 500 }, page ? { pageToken: page } : {})))) || {}; (r.messages || []).forEach(m => ids.push(m)); page = r.nextPageToken; } while (page && ids.length < (max || 200000));
  return ids;
}
// Met l'index à jour : liste tous les mails reçus et envoyés, lit seulement ceux qu'on ne connaît pas encore
async function sxSync(progress) {
  sxLoad();
  if (sxBusy) throw Object.assign(new Error('Index Gmail déjà en cours de mise à jour'), { code: 409 });
  sxBusy = true;
  try {
    const all = await gListAll('-in:sent -in:drafts -in:trash -in:spam -in:chats');
    const sent = await gListAll('in:sent');
    const keepM = new Set(all.map(m => m.id)), keepS = new Set(sent.map(m => m.id));
    Object.keys(SX.m).forEach(id => { if (!keepM.has(id)) delete SX.m[id]; });
    Object.keys(SX.s).forEach(id => { if (!keepS.has(id)) delete SX.s[id]; });
    const missM = all.filter(m => !SX.m[m.id]).map(m => m.id), missS = sent.filter(m => !SX.s[m.id]).map(m => m.id);
    const total = missM.length + missS.length, known = all.length - missM.length;
    if (progress) progress(0, total, known);
    const H = (m, n) => (((m.payload || {}).headers || []).find(x => x.name.toLowerCase() === n) || {}).value || '';
    await sxFetch(missS, id => 'messages/' + id + '?format=metadata&metadataHeaders=To&metadataHeaders=Cc&fields=id,payload/headers',
      (id, m) => { SX.s[id] = (H(m, 'to') + ',' + H(m, 'cc')).split(',').map(a => hAddr(a).email).filter(Boolean).join(','); },
      n => progress && progress(n, total, known));
    await sxFetch(missM, id => 'messages/' + id + '?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=List-Unsubscribe&fields=id,threadId,internalDate,payload/headers',
      (id, m) => { const f = hAddr(H(m, 'from')); SX.m[id] = [f.name, f.email, H(m, 'subject').slice(0, 120), Number(m.internalDate) || 0, H(m, 'list-unsubscribe') ? 1 : 0, m.threadId]; },
      n => progress && progress(missS.length + n, total, known));
    SX.at = Date.now(); sxSave();
    log('Index Gmail : ' + Object.keys(SX.m).length + ' mails reçus, ' + Object.keys(SX.s).length + ' envoyés (' + total + ' lus cette fois)');
    return { read: total, size: Object.keys(SX.m).length };
  } finally { sxBusy = false; }
}

async function menageScan(acc, opts) {
  opts = opts || {};
  acc = ['gmail', 'free'].includes(acc) ? acc : 'both';
  const useG = !!S.gmail && acc !== 'free', useF = !!S.free && acc !== 'gmail';
  MJ = { status: 'running', phase: 'Préparation', at: Date.now(), g: { done: 0, total: 0 }, f: { done: 0, total: 0 }, scanned: 0, excluded: 0, acc, auto: !!opts.auto, applied: MJ.applied || 0 };
  const groups = new Map();
  const tgroups = new Map(), dupSeen = new Map();
  // un mail classé par type ; renvoie true s'il a été pris
  // promos et jamais-ouverts : seulement chez les expéditeurs que l'IA garde (les pubs partent déjà avec leur expéditeur,
  // et doivent rester groupées par expéditeur pour créer la règle Gmail) ; décidé après l'avis de l'IA
  let lastLate = null;
  const LATE = ['promos', 'nonlus'];
  const typed = (name, email, subject, unsub, ref, date, unread) => {
    const k = mjType(subject, email, date, unsub, unread);
    lastLate = LATE.includes(k) ? k : null;
    if (!k || lastLate) return false;
    const T = MJ_TYPES.find(x => x.k === k) || (k === 'vieux' ? MJ_NEWS : k === 'nonlus' ? MJ_UNREAD : MJ_DUP);
    let g = tgroups.get(k); if (!g) { g = { key: 't:' + k, type: true, off: !!T.off, name: T.name, why: T.why, emails: new Set(), count: 0, kept: 0, subjects: [], unsub: false, g: [], f: {} }; tgroups.set(k, g); }
    g.count++;
    if (g.subjects.length < 5 && subject && !g.subjects.some(x => x.startsWith(String(subject).slice(0, 40)))) g.subjects.push(String(subject).slice(0, 70) + ' · ' + (name || email).slice(0, 24));
    if (ref.g) g.g.push(ref.g); else (g.f[ref.folder] = g.f[ref.folder] || []).push(ref.uid);
    return true;
  };
  // doublons et vieilles lettres d'info : décidés après coup, une fois tous les mails vus
  const later = [];
  const BASEQ_G = '-in:sent -in:drafts -in:trash -in:spam -in:chats -is:starred -has:attachment -label:"' + MENAGE + '" -label:"' + BLOCK_LABEL + '" -subject:(facture OR invoice OR contrat OR devis OR relevé OR impôts OR attestation OR remboursement OR sinistre OR ordonnance OR échéancier)';
  const keyOf = (name, email) => { const n = normName(name); return n && n.length >= 3 && !n.includes('@') ? 'n:' + n : 'e:' + email; };
  const add = (name, email, subject, unsub, ref, date, unread, late) => {
    email = String(email || '').toLowerCase(); if (!email) return;
    const k = keyOf(name, email);
    let g = groups.get(k); if (!g) { g = { key: k, name: name || email, emails: new Set(), count: 0, kept: 0, subjects: [], unsub: false, g: [], f: {} }; groups.set(k, g); }
    g.emails.add(email);
    if (KEEP_RE.test(subject || '') || (TRANS_RE.test(subject || '') && (!date || Date.now() - date < TRANS_DAYS * 864e5))) { g.kept++; MJ.excluded++; return; }
    g.count++; if (unsub) g.unsub = true; if (unread) g.unread = (g.unread || 0) + 1;
    if (late) { g.late = g.late || {}; (g.late[late] = g.late[late] || []).push({ ref, subject }); }
    if (unsub && date && Date.now() - date > MJ_NEWS.days * 864e5) (g.old = g.old || []).push(ref);
    if (g.subjects.length < 6 && subject && !g.subjects.includes(subject)) g.subjects.push(String(subject).slice(0, 90));
    if (ref.g) g.g.push(ref.g); else (g.f[ref.folder] = g.f[ref.folder] || []).push(ref.uid);
  };
  try {
    // Tes correspondants : toutes les adresses à qui tu as écrit (index des envois, Gmail)
    sxLoad();
    const sentTo = new Set();
    const fillSent = () => Object.values(SX.s).forEach(l => l && l.split(',').forEach(e => sentTo.add(e)));
    if (useG) {
      MJ.phase = 'Gmail : liste des mails';
      await sxSync((n, total, known) => {
        MJ.g.total = total; MJ.g.done = n; MJ.known = known; MJ.scanned = known + n + MJ.f.done;
        MJ.phase = total > 200 ? 'Gmail : lecture des expéditeurs, une seule fois (' + n.toLocaleString('fr-FR') + ' / ' + total.toLocaleString('fr-FR') + ')' : 'Gmail : mise à jour de l’index';
      });
      fillSent();
      MJ.phase = 'Gmail : garde-fous';
      const sentThreads = new Set((await gListAll('in:sent')).map(m => m.threadId));
      // plus large que la liste « pub » : les avis « facture disponible », codes… sont triés par type ci-dessous
      const elig = await gListAll('-in:sent -in:drafts -in:trash -in:spam -in:chats -is:starred -has:attachment -label:"' + MENAGE + '" -label:"' + BLOCK_LABEL + '"');
      const pubOk = new Set((await gListAll(BASEQ_G)).map(m => m.id));
      MJ.phase = 'Gmail : mails jamais ouverts';
      const unreadG = new Set((await gListAll('is:unread -in:sent -in:trash -in:spam -in:drafts')).map(m => m.id));
      MJ.gAll = Object.keys(SX.m).length; MJ.scanned = MJ.gAll + MJ.f.done; MJ.excluded += Math.max(0, MJ.gAll - elig.length);
      for (const { id, threadId } of elig) {
        const x = SX.m[id]; if (!x) continue;
        if (sentThreads.has(threadId) || sentTo.has(x[1])) { MJ.excluded++; continue; }
        const un = unreadG.has(id);
        if (typed(x[0], x[1], x[2], !!x[4], { g: id }, x[3], un)) continue;
        if (!pubOk.has(id)) { MJ.excluded++; continue; }
        later.push([x[0], x[1], x[2], !!x[4], { g: id }, x[3], un, lastLate]);
      }
    } else if (S.gmail) fillSent();
    if (useF) {
      MJ.phase = 'Free : lecture des dossiers';
      await withImap(async client => {
        const fo = await folders(client), dest = await blockPath(client);
        const boxes = (await client.list()).filter(m => !(m.flags && m.flags.has('\\Noselect')) && ![fo.sent, fo.trash, fo.drafts, fo.junk, dest, MENAGE].includes(m.path) && m.name !== MENAGE);
        for (const b of boxes) {
          let lock = null;
          try {
            lock = await client.getMailboxLock(b.path);
            if (!client.mailbox.exists) continue;
            MJ.f.total += client.mailbox.exists;
            for await (const m of client.fetch('1:*', { uid: true, envelope: true, flags: true, bodyStructure: true, headers: ['list-unsubscribe'] }, { uid: true })) {
              MJ.f.done++; MJ.scanned = (MJ.gAll || 0) + MJ.f.done;
              const f = addr(m.envelope.from), fl = m.flags || new Set();
              const att = JSON.stringify(m.bodyStructure || {}).match(/"disposition":"attachment"|"type":"application\/pdf"|"type":"image\//i);
              if (fl.has('\\Flagged') || fl.has('\\Answered') || att || sentTo.has(String(f.email).toLowerCase())) { MJ.excluded++; continue; }
              const a = [f.name, f.email, m.envelope.subject, /list-unsubscribe/i.test(String(m.headers || '')), { folder: b.path, uid: m.uid }, m.envelope.date ? new Date(m.envelope.date).getTime() : 0, !fl.has('\\Seen')];
              if (!typed(...a)) later.push(a.concat(lastLate));
            }
          } catch (e) { log('ménage IA ' + b.path, e.message); } finally { if (lock) lock.release(); }
        }
      });
    }
    // Doublons : même expéditeur et même objet, plus de 7 jours ; seul le plus récent reste (jamais une facture, un contrat…)
    const dk = a => String(a[1] || '').toLowerCase() + '|' + normSubj(a[2]);
    const newest = new Map(); later.forEach(a => { const k = dk(a); if (normSubj(a[2]).length >= 8 && (!newest.has(k) || a[5] > newest.get(k)[5])) newest.set(k, a); });
    const cnt = new Map(); later.forEach(a => cnt.set(dk(a), (cnt.get(dk(a)) || 0) + 1));
    for (const a of later) {
      const k = dk(a), age = a[5] ? (Date.now() - a[5]) / 864e5 : 0;
      const T = cnt.get(k) > 1 && newest.get(k) !== a && age >= 7 && AUTO_RE.test(a[1] || '') && !ADMIN_RE.test(a[1] || '') && !KEEP_RE.test(a[2] || '') && !TRANS_RE.test(a[2] || '') && !MJ_TYPES.some(t => t.re.test(a[2] || '')) ? MJ_DUP : null;
      if (T) { let g = tgroups.get(T.k); if (!g) { g = { key: 't:' + T.k, type: true, name: T.name, why: T.why, emails: new Set(), count: 0, kept: 0, subjects: [], unsub: false, g: [], f: {} }; tgroups.set(T.k, g); }
        g.count++; if (g.subjects.length < 5 && !g.subjects.some(x => x.startsWith(String(a[2]).slice(0, 40)))) g.subjects.push(String(a[2]).slice(0, 70) + ' · ' + String(a[0] || a[1]).slice(0, 24) + ' (×' + cnt.get(k) + ')');
        if (a[4].g) g.g.push(a[4].g); else (g.f[a[4].folder] = g.f[a[4].folder] || []).push(a[4].uid); continue; }
      add(...a);
    }
    // Les expéditeurs rares (moins de 3 mails) sont souvent des personnes : on ne les propose pas, sauf lien de désabonnement
    const cands = [...groups.values()].filter(g => g.count >= 3 || (g.count >= 2 && g.unsub)).sort((a, b) => b.count - a.count).slice(0, 800);
    MJ.phase = 'L’IA examine ' + cands.length + ' expéditeurs';
    const verdict = new Map();
    for (let i = 0; i < cands.length; i += 25) {
      const part = cands.slice(i, i + 25);
      for (let t = 0; t < 3; t++) {
        try {
          const r = await aiCall('Tu fais le ménage dans la messagerie personnelle de Samuel. Pour chaque expéditeur (nom, adresse, nombre de mails, lien de désabonnement, objets récents), réponds "virer" si ce sont des publicités, promotions, newsletters commerciales ou notifications sans valeur durable ; "garder" si cela peut avoir une utilité : banque, assurance, administration, impôts, santé, travail, école, association, personnes, voyages, services dont il est client et qui envoient des informations utiles. Les confirmations de commande, d’expédition, de livraison ou de réservation (Amazon, sites marchands, transporteurs) sont jetables : les récentes et celles avec pièce jointe sont déjà protégées à part. En cas de doute : garder. Réponds UNIQUEMENT en JSON {"items":[{"i":numéro,"v":"virer"|"garder","why":"6 mots max"}]}.',
            part.map((g, j) => j + '. ' + g.name + ' <' + [...g.emails].slice(0, 2).join(', ') + '> · ' + g.count + ' mails' + (g.unsub ? ' · désabonnement' : '') + ' · objets : ' + g.subjects.slice(0, 5).join(' | ')).join('\n'), 1800);
          (r.items || []).forEach(x => { const g = part[x.i]; if (g) verdict.set(g.key, { v: x.v === 'virer' ? 'virer' : 'garder', why: String(x.why || '').slice(0, 60) }); });
          break;
        } catch (e) { log('ménage IA : avis', e.message); await pause(4000 * (t + 1)); }
      }
      MJ.phase = 'L’IA examine ' + cands.length + ' expéditeurs (' + Math.min(i + 25, cands.length) + ')';
    }
    // Expéditeurs automatiques que tu n'ouvres presque jamais (90 % de non lus) : proposés même si l'IA les gardait
    for (const g of cands) {
      const v = verdict.get(g.key); if (v && v.v === 'virer') continue;
      const auto = g.unsub || [...g.emails].some(e => AUTO_RE.test(e));
      if (auto && g.count >= 5 && (g.unread || 0) / g.count >= 0.9 && ![...g.emails].some(e => ADMIN_RE.test(e))) verdict.set(g.key, { v: 'virer', why: 'jamais ouverts (' + Math.round(100 * g.unread / g.count) + ' % non lus)' });
    }
    for (const g of cands) {
      const v = verdict.get(g.key); if ((v && v.v === 'virer') || !g.late) continue;
      for (const k of LATE) for (const o of (g.late[k] || [])) {
        const T = k === 'nonlus' ? MJ_UNREAD : MJ_TYPES.find(x => x.k === k);
        let t = tgroups.get(k); if (!t) { t = { key: 't:' + k, type: true, name: T.name, why: T.why, emails: new Set(), count: 0, kept: 0, subjects: [], unsub: false, g: [], f: {} }; tgroups.set(k, t); }
        t.count++; if (t.subjects.length < 5 && !t.subjects.some(x => x.startsWith(String(o.subject).slice(0, 40)))) t.subjects.push(String(o.subject).slice(0, 70) + ' · ' + g.name.slice(0, 24));
        if (o.ref.g) t.g.push(o.ref.g); else (t.f[o.ref.folder] = t.f[o.ref.folder] || []).push(o.ref.uid);
        if (g.old) g.old = g.old.filter(x => x !== o.ref);
      }
    }
    // Lettres d'info de plus de 6 mois chez les expéditeurs que l'IA garde (banque, assurance…)
    const news = { key: 't:' + MJ_NEWS.k, type: true, name: MJ_NEWS.name, why: MJ_NEWS.why, emails: new Set(), count: 0, kept: 0, subjects: [], unsub: false, g: [], f: {} };
    for (const g of cands) {
      const v = verdict.get(g.key); if (!v || v.v === 'virer' || !g.unsub) continue;
      const rf = g.old || [];
      rf.forEach(o => { news.count++; if (o.g) news.g.push(o.g); else (news.f[o.folder] = news.f[o.folder] || []).push(o.uid); });
      if (rf.length && news.subjects.length < 5) news.subjects.push(g.subjects[0] + ' · ' + g.name);
    }
    if (news.count) tgroups.set(MJ_NEWS.k, news);
    MJ.refs = {};
    const order = ['codes', 'paniers', 'avis', 'doublons', 'colis', 'nonlus', 'promos', 'resumes', 'bienvenue', 'ar', 'social', 'rappels', 'dispo', 'vieux', 'voyages'];
    const tg = [...tgroups.values()].sort((a, b) => order.indexOf(a.key.slice(2)) - order.indexOf(b.key.slice(2))).map(g => { MJ.refs[g.key] = { g: g.g, f: g.f };
      return { key: g.key, type: true, off: !!g.off, name: g.name, emails: [], count: g.count, kept: 0, unsub: false, subjects: g.subjects, v: 'virer', why: g.why, gCount: g.g.length, fCount: Object.values(g.f).reduce((a, x) => a + x.length, 0) }; });
    MJ.groups = tg.concat(cands.map(g => { const v = verdict.get(g.key) || { v: 'garder', why: 'non examiné' }; MJ.refs[g.key] = { g: g.g, f: g.f };
      return { key: g.key, name: g.name, emails: [...g.emails].slice(0, 8), count: g.count, kept: g.kept, unsub: g.unsub, subjects: g.subjects.slice(0, 3), v: v.v, why: v.why, gCount: g.g.length, fCount: Object.values(g.f).reduce((a, x) => a + x.length, 0) }; }));
    MJ.status = 'done'; MJ.end = Date.now(); MJ.phase = 'Terminé';
    // Analyse du mois : les types sans risque (codes, paniers, avis, colis) sont rangés tout de suite, sans attendre la validation
    let autoN = 0;
    if (opts.auto && S.mjAutoSafe !== false) {
      const keys = MJ.groups.filter(g => MJ_SAFE.includes(g.key) && g.count).map(g => g.key);
      if (keys.length) { try { const o = await menageApply(keys); autoN = o.gmail + o.free; } catch (e) { log('Ménage IA : rangement automatique', e.message); } }
    }
    const vir = MJ.groups.filter(g => g.v === 'virer' && !g.applied), n = vir.reduce((a, g) => a + g.count, 0), nt = tg.filter(g => !g.applied).reduce((a, g) => a + g.count, 0);
    log('Ménage IA : ' + MJ.scanned + ' mails lus, ' + n + ' proposés au ménage');
    if (S.subs.length && (!opts.auto || n || autoN)) push({ title: '✦ Ménage IA ' + (opts.auto ? 'du mois' : 'terminé'), body: (autoN ? autoN.toLocaleString('fr-FR') + ' mails sans risque rangés tout seuls (codes, paniers, avis, colis). ' : '') + n.toLocaleString('fr-FR') + ' mails proposés au ménage (' + nt.toLocaleString('fr-FR') + ' par type : codes, doublons, colis…). Ouvre l’appli pour valider.', url: C.appUrl + '#/menage', tag: 'mailbox-menage', badge: total() }).catch(() => {});
  } catch (e) { MJ.status = 'error'; MJ.error = e.message; log('Ménage IA', e.message); }
  mjSave();
}
/* Règles automatiques après « Ranger » : Gmail (règles natives, groupées) et Free (le relais range les nouveaux mails) */
async function menageRules(emails) {
  emails = [...new Set(emails.map(e => String(e).toLowerCase()).filter(e => e.includes('@')))];
  if (!emails.length) return 0;
  S.mjSenders = [...new Set((S.mjSenders || []).concat(emails))]; save();
  if (!S.gmail) return 0;
  const labels = ((await gTry('labels')) || {}).labels || [];
  const lab = labels.find(l => l.name === MENAGE); if (!lab) return 0;
  const existing = (((await gTry('settings/filters')) || {}).filter || []).filter(f => f.action && (f.action.addLabelIds || []).includes(lab.id) && f.criteria && f.criteria.from);
  const covered = new Set([].concat(...existing.map(f => f.criteria.from.toLowerCase().split(/\s+or\s+/).map(x => x.trim()))));
  const todo = emails.filter(e => !covered.has(e));
  let made = 0, cur = [];
  const flush = async () => { if (!cur.length) return; await gTry0(() => gapi('settings/filters', { method: 'POST', body: { criteria: { from: cur.join(' OR '), negatedQuery: 'has:attachment OR facture OR invoice OR contrat OR devis OR relevé OR impôts OR attestation OR remboursement OR sinistre' }, action: { addLabelIds: [lab.id], removeLabelIds: ['INBOX', 'UNREAD'] } } })); made++; cur = []; };
  for (const e of todo) { if ((cur.join(' OR ') + ' OR ' + e).length > 900) await flush(); cur.push(e); }
  await flush();
  return made;
}
async function gTry0(fn) { for (let t = 0; t < 5; t++) { await gWait(); try { return await fn(); } catch (e) { if (!/ 429| 403|rate|quota| 5\d\d/i.test(e.message) || /insufficient|scope|PERMISSION/i.test(e.message)) throw e; await pause(3000 * (t + 1)); } } throw new Error('Gmail indisponible'); }
/* Analyse automatique chaque mois, la nuit (3 h – 5 h, heure de Paris) ; l'index Gmail est aussi rafraîchi chaque nuit */
function menageNightly() {
  const h = +new Date().toLocaleString('fr-FR', { timeZone: (S.prefs && S.prefs.tz) || 'Europe/Paris', hour: '2-digit', hour12: false }).slice(0, 2);
  if (h < 3 || h >= 5 || MJ.status === 'running' || sxBusy) return;
  if (S.mjAuto && S.ai && Date.now() - (S.mjAutoAt || 0) > 28 * 864e5) { S.mjAutoAt = Date.now(); save(); log('Ménage IA : analyse mensuelle automatique'); menageScan(S.mjAutoAcc || 'both', { auto: true }); return; }
  menagePurge().catch(e => log('Nettoyage de nuit', e.message));
  sxLoad();
  if (S.gmail && SX.at && Date.now() - SX.at > 20 * 3600e3) sxSync().catch(e => log('index Gmail (nuit)', e.message));
}
let mjApply = null;
async function menageApply(keys) {
  const out = { gmail: 0, free: 0 };
  mjApply = { running: true, done: 0, total: 0, at: Date.now() };
  const sel = (MJ.groups || []).filter(g => keys.includes(g.key));
  const gIds = [].concat(...sel.map(g => (MJ.refs[g.key] || {}).g || []));
  mjApply.total = gIds.length + sel.reduce((a, g) => a + Object.values((MJ.refs[g.key] || {}).f || {}).reduce((x, u) => x + u.length, 0), 0);
  if (S.gmail && gIds.length) {
    const labels = ((await gTry('labels')) || {}).labels || [];
    let lab = labels.find(l => l.name === MENAGE);
    if (!lab) lab = await gTry0(() => gapi('labels', { method: 'POST', body: { name: MENAGE, labelListVisibility: 'labelShow', messageListVisibility: 'show' } }));
    const userLabs = labels.filter(l => l.type === 'user' && l.id !== lab.id).map(l => l.id);
    for (let i = 0; i < gIds.length; i += 1000) {
      const ids = gIds.slice(i, i + 1000);
      await gTry0(() => gapi('messages/batchModify', { method: 'POST', body: { ids, addLabelIds: [lab.id], removeLabelIds: ['INBOX', 'UNREAD'] } }));
      for (let j = 0; j < userLabs.length; j += 40) await gTry0(() => gapi('messages/batchModify', { method: 'POST', body: { ids, removeLabelIds: userLabs.slice(j, j + 40) } }));
      out.gmail += ids.length; mjApply.done = out.gmail;
    }
  }
  if (S.free) await withImap(async client => {
    const mPath = await menagePath(client);
    const byFolder = {};
    sel.forEach(g => Object.entries((MJ.refs[g.key] || {}).f || {}).forEach(([fd, uids]) => { byFolder[fd] = (byFolder[fd] || []).concat(uids); }));
    for (const [fd, uids] of Object.entries(byFolder)) {
      let lock = null;
      try { lock = await client.getMailboxLock(fd); for (let i = 0; i < uids.length; i += 500) { await client.messageFlagsAdd(uids.slice(i, i + 500), ['\\Seen'], { uid: true }); await client.messageMove(uids.slice(i, i + 500), mPath, { uid: true }); } out.free += uids.length; mjApply.done = out.gmail + out.free; }
      catch (e) { log('Ménage IA : déplacement ' + fd, e.message); } finally { if (lock) lock.release(); }
    }
  });
  try { out.rules = await menageRules([].concat(...sel.map(g => g.emails || []))); } catch (e) { out.rulesErr = e.message; log('Ménage IA : règles', e.message); }
  sel.forEach(g => { g.applied = true; delete MJ.refs[g.key]; });
  MJ.applied = (MJ.applied || 0) + out.gmail + out.free; mjSave();
  log('Ménage IA : ' + (out.gmail + out.free) + ' mails rangés dans « ' + MENAGE + ' »');
  poll().catch(() => {});
  return out;
}
/* Nettoyage de nuit des dossiers déjà triés (une fois par jour) :
   Ménage IA → corbeille après 60 jours ; corbeille et indésirables Free → suppression définitive après 30 jours.
   L'âge compte à partir du jour où le relais voit le mail dans le dossier (pas la date du mail), mémorisé dans purge.json. */
const PURGE_FILE = path.join(C.dataDir, 'purge.json');
let purgeBusy = false;
async function menagePurge(force) {
  if (purgeBusy || S.mjPurge === false) return null;
  if (!force && Date.now() - (S.purgeAt || 0) < 20 * 3600e3) return null;
  purgeBusy = true; S.purgeAt = Date.now(); save();
  let P = {}; try { P = JSON.parse(fs.readFileSync(PURGE_FILE, 'utf8')); } catch (e) {}
  const now = Date.now(), out = { menage: 0, trash: 0, junk: 0 };
  // met à jour « vu pour la première fois » et renvoie ce qui dépasse le délai
  const age = (bucket, keys, days) => { const old = P[bucket] || {}, cur = {}; const due = [];
    keys.forEach(k => { cur[k] = old[k] || now; if (now - cur[k] > days * 864e5) due.push(k); }); P[bucket] = cur; return due; };
  try {
    if (S.gmail) {
      const lab = (((await gTry('labels')) || {}).labels || []).find(l => l.name === MENAGE);
      if (lab) {
        const ids = []; let page = null;
        do { const r = (await gTry('messages?' + new URLSearchParams(Object.assign({ labelIds: lab.id, maxResults: 500 }, page ? { pageToken: page } : {})))) || {}; (r.messages || []).forEach(m => ids.push(m.id)); page = r.nextPageToken; } while (page);
        const due = age('gm', ids, 60);
        for (let i = 0; i < due.length; i += 1000) { await gTry0(() => gapi('messages/batchModify', { method: 'POST', body: { ids: due.slice(i, i + 1000), addLabelIds: ['TRASH'], removeLabelIds: [lab.id] } })); out.menage += Math.min(1000, due.length - i); }
      }
    }
    if (S.free) await withImap(async client => {
      const fo = await folders(client);
      const run = async (box, bucket, days, act) => {
        if (!box) return 0; let lock = null;
        try {
          lock = await client.getMailboxLock(box);
          if (!client.mailbox.exists) { P[bucket] = {}; return 0; }
          const uv = String(client.mailbox.uidValidity || '');
          const uids = (await client.search({ all: true }, { uid: true })) || [];
          const due = age(bucket, uids.map(u => uv + ':' + u), days).map(k => +k.split(':')[1]);
          for (let i = 0; i < due.length; i += 500) { const part = due.slice(i, i + 500); if (act === 'trash') await client.messageMove(part, fo.trash, { uid: true }); else await client.messageDelete(part, { uid: true }); }
          return due.length;
        } catch (e) { log('Nettoyage ' + box, e.message); return 0; } finally { if (lock) lock.release(); }
      };
      out.menage += await run(await menagePath(client), 'fm', 60, 'trash');
      out.trash += await run(fo.trash, 'ft', 30, 'delete');
      out.junk += await run(fo.junk, 'fj', 30, 'delete');
    });
    fs.writeFileSync(PURGE_FILE, JSON.stringify(P));
    if (out.menage + out.trash + out.junk) log('Nettoyage de nuit : ' + out.menage + ' Ménage IA → corbeille, ' + out.trash + ' corbeille Free et ' + out.junk + ' indésirables Free supprimés');
  } catch (e) { log('Nettoyage de nuit', e.message); } finally { purgeBusy = false; }
  S.purgeLast = Object.assign({ at: now }, out); save();
  return out;
}
async function menageEmpty() {
  const out = { gmail: 0, free: 0 };
  if (S.gmail) {
    const lab = ((((await gapi('labels')) || {}).labels) || []).find(l => l.name === MENAGE);
    if (lab) { let page = null; do { const r = (await gapi('messages?' + new URLSearchParams(Object.assign({ labelIds: lab.id, maxResults: 500 }, page ? { pageToken: page } : {})))) || {}; const ids = (r.messages || []).map(m => m.id); if (ids.length) { await gapi('messages/batchModify', { method: 'POST', body: { ids, addLabelIds: ['TRASH'], removeLabelIds: [lab.id] } }); out.gmail += ids.length; } page = r.nextPageToken; } while (page); }
  }
  if (S.free) await withImap(async client => {
    const fo = await folders(client); let lock = null;
    try { lock = await client.getMailboxLock(await menagePath(client)); if (client.mailbox.exists) { out.free = client.mailbox.exists; await client.messageMove('1:*', fo.trash); } } catch (e) {} finally { if (lock) lock.release(); }
  });
  log('Ménage IA : dossier vidé (' + (out.gmail + out.free) + ' mails à la corbeille)');
  return out;
}
/* ---------- Anniversaires ----------
   Liste chiffrée sur le serveur ; rappel le jour J à 07:30 (heure de Paris), et en option 1 ou 7 jours avant */
const bdGet = () => { try { return S.bdEnc ? JSON.parse(dec(S.bdEnc)) : []; } catch (e) { return []; } };
const bdSet = l => { S.bdEnc = enc(JSON.stringify(l)); save(); };
const BD_TYPES = ['anniv', 'mariage', 'autre'];
function bdClean(b, old) {
  const name = String(b.name || '').trim().slice(0, 80); if (!name) throw Object.assign(new Error('Nom manquant'), { code: 400 });
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(String(b.date || '')); if (!m || +m[1] < 1 || +m[1] > 12 || +m[2] < 1 || +m[2] > 31) throw Object.assign(new Error('Date invalide'), { code: 400 });
  const y = +b.year || 0;
  return Object.assign({}, old || {}, { id: (old && old.id) || crypto.randomBytes(6).toString('hex'), name, date: String(m[1]).padStart(2, '0') + '-' + String(m[2]).padStart(2, '0'),
    year: y > 1900 && y <= new Date().getFullYear() ? y : 0, type: BD_TYPES.includes(b.type) ? b.type : 'anniv', extra: [0, 1, 7].includes(+b.extra) ? +b.extra : 0,
    email: String(b.email || '').trim().slice(0, 120), off: b.off === undefined ? !!(old && old.off) : !!b.off, time: b.time === undefined ? ((old && old.time) || '') : /^([01]?[0-9]|2[0-3]):[0-5][0-9]$/.test(String(b.time || '')) ? String(b.time).padStart(5, '0') : '' });
}
// Import d'une liste collée : « 24/11 Olivier Henot », « 17/02/1961 Laurence Morieux », « 28/09/1971 Laurent Van Holderbeke mariage »
function bdParse(text) {
  const out = [];
  String(text || '').split(/\r?\n/).forEach(l => {
    const m = /^\s*(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{4}))?\s+(.+?)\s*$/.exec(l); if (!m) return;
    let name = m[4], type = 'anniv';
    if (/\s(\(?mariage\)?)$/i.test(name)) { type = 'mariage'; name = name.replace(/\s\(?mariage\)?$/i, ''); }
    try { out.push(bdClean({ name, date: m[2] + '-' + m[1], year: m[3], type })); } catch (e) {}
  });
  return out;
}
function parisNow() { const p = Object.fromEntries(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date()).map(x => [x.type, x.value])); return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, key: p.year + '-' + p.month + '-' + p.day }; }
const bdLabel = (b, y) => (b.type === 'mariage' ? 'Anniversaire de mariage' : b.type === 'autre' ? 'Date à fêter' : 'Anniversaire') + (/^[aeiouyhàâéèêëîïôöûü]/i.test(b.name) ? ' d’' : ' de ') + b.name + (b.year ? ' (' + (y - b.year) + (b.type === 'mariage' ? ' ans de mariage)' : ' ans)') : '');
// Rappels d'anniversaires à l'heure choisie (par anniversaire, sinon l'heure par défaut, 07:30 au départ).
// Vérifié chaque minute ; un rappel manqué (relais arrêté) part dès que possible le même jour.
const bdMin = b => { const t = /^(\d{1,2}):(\d{2})$/.exec((b && b.time) || S.bdTime || '07:30'); return t ? +t[1] * 60 + +t[2] : 450; };
async function bdTick() {
  const n = parisNow(); if (!S.subs.length) return;
  const md = (dd) => { const x = new Date(Date.UTC(n.y, n.m - 1, n.d + dd)); return [x.getUTCFullYear(), String(x.getUTCMonth() + 1).padStart(2, '0') + '-' + String(x.getUTCDate()).padStart(2, '0')]; };
  const leap = (n.y % 4 === 0 && n.y % 100 !== 0) || n.y % 400 === 0;
  const isOn = (b, key) => b.date === key || (!leap && b.date === '02-29' && key === '02-28');
  const list = bdGet().filter(b => !b.off), today = md(0)[1], msgs = []; // « pas de rappel » : rien n'est envoyé
  list.filter(b => isOn(b, today)).forEach(b => msgs.push({ b, title: '🎂 ' + b.name, body: bdLabel(b, n.y) + ', aujourd’hui', tag: 'mailbox-bd-' + b.id }));
  [1, 7].forEach(k => { const [yy, key] = md(k); list.filter(b => b.extra === k && isOn(b, key)).forEach(b => msgs.push({ b, title: '🎂 ' + b.name + (k === 1 ? ' demain' : ' dans 7 jours'), body: bdLabel(b, yy), tag: 'mailbox-bd-' + b.id + '-' + k })); });
  if (S.bdDay !== n.key) {
    // ancien fonctionnement (07:30 pour tous) : ce qui est déjà parti aujourd'hui n'est pas renvoyé
    const was = S.bdSent === undefined && S.bdDone === n.key;
    S.bdDay = n.key; S.bdSent = {}; if (was) msgs.filter(m => bdMin(m.b) <= 450).forEach(m => { S.bdSent[m.tag] = 1; }); save();
  }
  const cur = n.h * 60 + n.mi, due = msgs.filter(m => cur >= bdMin(m.b) && !S.bdSent[m.tag]);
  if (!due.length) return;
  due.forEach(m => { S.bdSent[m.tag] = 1; }); save();
  for (const m of due) await push({ url: C.appUrl + '#/bdays', badge: total(), silent: false, title: m.title, body: m.body, tag: m.tag }).catch(e => log('anniversaire', e.message));
  log('Anniversaires : ' + due.length + ' rappel(s) envoyé(s)');
}
async function checkTimers() {
  try { await bdTick(); } catch (e) { log('anniversaires', e.message); }
  const now = Date.now();
  // Rappels d'événements de l'agenda : notification + pastille sur l'icône, à l'heure choisie (même en heures calmes)
  let rch = false;
  for (const x of (S.evRem || []).filter(x => !x.done && x.at <= now)) {
    x.done = true; rch = true;
    if (now - x.at > 3 * 3600e3 || !S.subs.length) continue;
    S.evRemPending = (S.evRemPending || 0) + 1;
    const hh = new Date(x.start).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: (S.prefs || {}).tz || 'Europe/Paris' });
    const wait = x.start - now, lbl = x.allDay ? 'aujourd’hui' : wait > 20 * 3600e3 ? new Date(x.start).toLocaleDateString('fr-FR', { weekday: 'long', timeZone: (S.prefs || {}).tz || 'Europe/Paris' }) + ' à ' + hh : wait > 0 ? 'à ' + hh + ' (dans ' + (wait >= 3600e3 ? Math.round(wait / 3600e3) + ' h' : Math.max(1, Math.round(wait / 60000)) + ' min') + ')' : 'maintenant (' + hh + ')';
    try { await push({ title: '📅 ' + x.title, body: lbl.charAt(0).toUpperCase() + lbl.slice(1) + (x.loc && !/^https?:/i.test(x.loc) ? ' · ' + x.loc : ''), tag: 'mailbox-ev-' + x.key, url: C.appUrl + '#/agenda', badge: total() }); }
    catch (e) { log('rappel agenda', e.message); }
  }
  if ((S.evRem || []).some(x => x.done && now - x.start > 864e5)) { S.evRem = S.evRem.filter(x => !(x.done && now - x.start > 864e5)); rch = true; }
  if (rch) save();
  for (const it of (S.scheduled || []).filter(x => x.at <= now && !x.failed)) {
    try { await sendScheduled(it); S.scheduled = S.scheduled.filter(x => x.id !== it.id); save(); }
    catch (e) { it.tries = (it.tries || 0) + 1; log('envoi programmé', e.message); if (it.tries >= 5) { it.failed = e.message; if (S.subs.length) await push({ title: '⚠️ Envoi programmé échoué', body: it.subject + ' : ' + e.message, url: C.appUrl + '#/scheduled', tag: 'mailbox-sched-' + it.id, badge: total() }).catch(() => {}); } save(); }
  }
  // « J'attends une réponse » : dès que la réponse arrive, le mail sort de la liste (vérifié toutes les 30 min)
  for (const f of (S.follows || []).filter(x => !x.replied && now - (x.chk || 0) > 30 * 60000)) {
    f.chk = now;
    try { if (await hasReply(f)) { f.done = true; f.replied = true; f.checkedAt = now; log('Réponse reçue : ' + f.subject); } } catch (e) { /* on réessaiera */ }
    save();
  }
  for (const f of (S.follows || []).filter(x => x.due <= now && !x.done)) {
    let replied = false;
    try { replied = await hasReply(f); } catch (e) { log('rappel sans réponse', e.message); continue; }
    f.done = true; f.replied = replied; f.checkedAt = now; save();
    if (!replied && S.subs.length) await push({ title: '⏳ Pas de réponse de ' + (f.to || f.toEmail || 'ton destinataire'), body: f.subject + ' · envoyé il y a ' + f.days + ' j', url: C.appUrl + (f.acc === 'gmail' && f.threadId ? '#/thread/' + f.threadId : '#/waiting'), tag: 'mailbox-follow-' + f.id, badge: total() }).catch(() => {});
  }
  S.follows = (S.follows || []).filter(x => !x.done || now - x.checkedAt < 14 * 864e5);
  for (const it of (S.snoozed || []).filter(x => x.until <= now)) {
    try { await unsnooze(it); } catch (e) { log('remise en réception', e.message); }
    S.snoozed = S.snoozed.filter(x => x.id !== it.id); save();
    if (S.subs.length && !isQuiet()) await push({ title: '↩︎ ' + (it.from || 'Mail') + ' revient', body: it.subject, url: C.appUrl + (it.acc === 'gmail' ? '#/thread/' + it.threadId : '#/list/INBOX'), tag: 'mailbox-snooze-' + it.id, badge: total(), silent: !!(S.prefs && S.prefs.silent) });
  }
  for (const t of (S.tasks || []).filter(x => !x.done && x.due && !x.notified && x.due <= now)) {
    t.notified = true; save();
    if (S.subs.length) await push({ title: '⏰ ' + t.title, body: t.ref && t.ref.subject ? (t.ref.from ? t.ref.from + ' · ' : '') + t.ref.subject : 'Tâche à faire', url: C.appUrl + '#/tasks', tag: 'mailbox-task-' + t.id, badge: total(), silent: false });
  }
}
async function pollOnce() {
  if (polling) return; polling = true;
  try { await checkTimers(); } catch (e) { log('rappels', e.message); }
  try {
    const before = total();
    const news = [];
    try { news.push(...await pollGmail()); } catch (e) { log('poll Gmail', e.message); }
    try { news.push(...await pollFree()); } catch (e) { log('poll Free', e.message || '', e.code || '', e.responseText || e.response || '', e.authenticationFailed ? 'identifiants refusés' : ''); }
    await ixRefresh().catch(e => log('index réception', e.message));
    save();
    if (news.length) log('nouveaux mails', news.length, 'pastille', total());
    if (news.length && isQuiet()) {
      // Heures calmes : on garde en attente, résumé au réveil
      S.pending = (S.pending || []).concat(news).slice(-50); save();
    } else if ((news.length || (S.pending || []).length) && S.subs.length) {
      const night = S.pending || [];
      const all = night.concat(news);
      S.pending = []; save();
      const one = all.length === 1;
      await push({ title: night.length ? all.length + (all.length > 1 ? ' mails reçus' : ' mail reçu') + ' cette nuit' : one ? all[0].from + (S.free && S.gmail ? ' · ' + (all[0].acc === 'free' ? 'Free' : 'Gmail') : '') : all.length + ' nouveaux mails',
        body: one ? all[0].subject : all.slice(-4).reverse().map(n => n.from + ' : ' + n.subject).join('\n'),
        badge: total(), url: one ? all[0].url : C.appUrl + '#/list/INBOX', tag: 'mailbox-new', silent: !!(S.prefs && S.prefs.silent) });
    } else if (before !== total()) { log('pastille', total()); if (total() < before) scheduleBadgeSync(); }
    if (news.length) S.lastBadgeSent = total();
  } finally { polling = false; }
}

/* ---------- Routes ---------- */
/* ---------- Dropbox : enregistrer une pièce jointe ----------
   Connexion PKCE (aucun secret d'appli) : le relais garde seulement le jeton de renouvellement, chiffré.
   Le relais va chercher lui-même la pièce jointe dans Gmail ou Free et l'envoie à Dropbox : rien ne passe par l'iPhone. */
let dbxTok = null;
const dbxStates = new Map();
async function dbxToken() {
  if (!S.dropbox) throw Object.assign(new Error('Dropbox n’est pas connecté (Réglages › Dropbox)'), { code: 409 });
  if (dbxTok && dbxTok.exp > Date.now() + 60000) return dbxTok.t;
  const r = await fetch(C.dbxApi + '/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: dec(S.dropbox.refresh), client_id: S.dropbox.appKey }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { if (j.error === 'invalid_grant') { S.dropbox = null; save(); } throw Object.assign(new Error('Dropbox : ' + (j.error_description || j.error || r.status)), { code: 401 }); }
  dbxTok = { t: j.access_token, exp: Date.now() + (j.expires_in || 14400) * 1000 };
  return dbxTok.t;
}
// l'en-tête Dropbox-API-Arg n'accepte que de l'ASCII : « Santé » s'écrit Santé
const dbxArg = o => JSON.stringify(o).replace(/[\u007f-￿]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
async function dbx(ep, body) {
  const t = await dbxToken();
  const r = await fetch(C.dbxApi + '/2/' + ep, { method: 'POST', headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: JSON.stringify(body === undefined ? null : body), signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error('Dropbox : ' + ((j && j.error_summary) || r.status)), { code: r.status === 401 ? 401 : r.status === 409 ? 404 : 502 });
  return j;
}
const dbxClean = s => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
const dbxPath = p => { const x = '/' + String(p || '').split('/').map(dbxClean).filter(Boolean).join('/'); return x === '/' ? '' : x; };

const routes = {
  'POST /timetree/account': async (q, b) => {
    const user = String(b.email || '').trim().toLowerCase();
    if (!user || !b.password) throw Object.assign(new Error('Mail et mot de passe TimeTree requis'), { code: 400 });
    ttSess = await ttLogin(user, b.password);
    S.timetree = { user, pass: enc(b.password) }; S.ttCache = null; save();
    await ttSync();
    return { ok: true, email: user, events: ((S.ttCache || {}).events || []).length, cals: (S.ttCache || {}).cals || [], error: (S.ttCache || {}).error || null };
  },
  'DELETE /timetree/account': async () => { S.timetree = null; S.ttCache = null; ttSess = null; save(); return { ok: true }; },
  // Création d'un événement dans un calendrier TimeTree (uniquement sur demande explicite depuis l'app)
  'POST /timetree/event': async (q, b) => {
    if (!S.timetree) throw Object.assign(new Error('TimeTree non connecté'), { code: 400 });
    if (!(S.ttCache || {}).calIds) await ttSync();
    const cal = ((S.ttCache || {}).calIds || []).find(c => String(c.id) === String(b.cal));
    if (!cal) throw Object.assign(new Error('Calendrier TimeTree inconnu'), { code: 400 });
    const title = String(b.title || '').trim().slice(0, 200);
    if (!title) throw Object.assign(new Error('Titre manquant'), { code: 400 });
    let start_at, end_at, tz = String(b.tz || 'UTC');
    if (b.allDay) {
      const [y1, m1, d1] = String(b.date).split('-').map(Number), [y2, m2, d2] = String(b.endDate || b.date).split('-').map(Number);
      start_at = Date.UTC(y1, m1 - 1, d1); end_at = Date.UTC(y2, m2 - 1, d2); tz = 'UTC';
    } else { start_at = +b.start; end_at = Math.max(+b.end || 0, start_at); }
    if (!start_at || isNaN(start_at)) throw Object.assign(new Error('Date invalide'), { code: 400 });
    const r = await ttCreate(cal.id, { title, all_day: !!b.allDay, start_at, start_timezone: tz, end_at, end_timezone: tz, category: 1, note: ttLoc(b).note, location: ttLoc(b).location, attendees: [], recurrences: [], alerts: [], file_uuids: [], ...(+b.labelId ? { label_id: +b.labelId } : {}) });
    log('TimeTree : événement « ' + title + ' » créé dans ' + cal.name);
    setTimeout(() => ttSync().catch(() => {}), 1500);
    return { ok: true, cal: cal.name, uuid: (r.event || {}).uuid || null };
  },
  'POST /timetree/delete': async (q, b) => {
    if (!S.timetree) throw Object.assign(new Error('TimeTree non connecté'), { code: 400 });
    const ev = ((S.ttCache || {}).events || []).find(e => e.id === b.uuid && String(e.calId) === String(b.cal));
    if (!ev) throw Object.assign(new Error('Événement TimeTree introuvable, actualise l’agenda'), { code: 404 });
    await ttDelete(ev.calId, ev.id);
    S.evRem = (S.evRem || []).filter(x => x.key !== 'tt:' + ev.id);
    S.ttCache.events = S.ttCache.events.filter(e => e !== ev); save();
    log('TimeTree : événement « ' + ev.title + ' » supprimé de ' + ev.cal);
    setTimeout(() => ttSync().catch(() => {}), 1500);
    return { ok: true };
  },
  // Modification d'un événement TimeTree existant (envoi partiel : seuls les champs modifiables)
  'POST /timetree/update': async (q, b) => {
    if (!S.timetree) throw Object.assign(new Error('TimeTree non connecté'), { code: 400 });
    const ev = ((S.ttCache || {}).events || []).find(e => e.id === b.uuid && String(e.calId) === String(b.cal));
    if (!ev) throw Object.assign(new Error('Événement TimeTree introuvable, actualise l’agenda'), { code: 404 });
    const title = String(b.title || '').trim().slice(0, 200);
    if (!title) throw Object.assign(new Error('Titre manquant'), { code: 400 });
    const body = Object.assign({ title, note: ttLoc(b).note, location: ttLoc(b).location }, +b.labelId ? { label_id: +b.labelId } : {});
    // Pour une série récurrente, on ne touche pas aux dates (elles déplaceraient toute la série)
    const isRec = (ev.rec || []).some(x => /^RRULE/i.test(x));
    if (!isRec) {
      let start_at, end_at, tz = String(ev.tz || b.tz || 'UTC');
      if (b.allDay) {
        const [y1, m1, d1] = String(b.date).split('-').map(Number), [y2, m2, d2] = String(b.endDate || b.date).split('-').map(Number);
        start_at = Date.UTC(y1, m1 - 1, d1); end_at = Date.UTC(y2, m2 - 1, d2); tz = 'UTC';
      } else { start_at = +b.start; end_at = Math.max(+b.end || 0, start_at); if (tz === 'UTC' && b.tz) tz = String(b.tz); }
      if (!start_at || isNaN(start_at)) throw Object.assign(new Error('Date invalide'), { code: 400 });
      Object.assign(body, { all_day: !!b.allDay, start_at, start_timezone: tz, end_at, end_timezone: tz });
    }
    await ttUpdate(ev.calId, ev.id, body);
    Object.assign(ev, { title: body.title, note: body.note, location: body.location });
    if (body.label_id) { const l = ((((S.ttCache || {}).calIds || []).find(c => String(c.id) === String(ev.calId)) || {}).labels || []).find(x => x.id === body.label_id); if (l) Object.assign(ev, { labelId: l.id, color: l.color }); }
    if (body.start_at) Object.assign(ev, { allDay: body.all_day, start: body.start_at, end: body.end_at, tz: body.start_timezone });
    save();
    log('TimeTree : événement « ' + title + ' » modifié dans ' + ev.cal);
    setTimeout(() => ttSync().catch(() => {}), 1500);
    return { ok: true, recurring: isRec };
  },
  'GET /timetree/events': async q => {
    if (!S.timetree) return { enabled: false, items: [] };
    const c = S.ttCache;
    // copie de plus de 15 s et demande explicite (bouton Actualiser), ou copie de plus de 3 min : on relit TimeTree
    // avant de répondre (8 s au plus), pour qu'un rendez-vous ajouté à l'instant apparaisse tout de suite
    const age = c && c.at ? Date.now() - c.at : Infinity;
    if (!c || !c.at || !c.calIds) await ttSync();
    else if ((q.get('fresh') && age > 15000) || age > 3 * 60000) await Promise.race([ttSync(), new Promise(r => setTimeout(r, 8000))]);
    const from = +q.get('from') || Date.now(), to = +q.get('to') || from + 31 * 864e5;
    return { enabled: true, email: S.timetree.user, at: (S.ttCache || {}).at || 0, error: (S.ttCache || {}).error || null, cals: (S.ttCache || {}).cals || [], calIds: (S.ttCache || {}).calIds || [], items: ttExpand(from, to) };
  },
  'GET /health': async () => ({ ok: true, gmail: !!S.gmail, free: !!S.free, subs: S.subs.length }),
  'GET /status': async () => ({ relayVersion: RELAY_V, gmail: S.gmail ? { email: S.gmail.email } : null, free: S.free ? { email: S.free.user, name: S.free.name || '' } : null, subs: S.subs.length, badge: { gmail: S.badge.gmail, free: S.badge.free, total: total() }, vapid: C.vapidPub, ai: !!S.ai, timetree: S.timetree ? { email: S.timetree.user } : null }),
  'GET /gmail/token': async () => { const t = await gmailToken(); return { access_token: t.access_token, expires_in: Math.floor((t.exp - Date.now()) / 1000), scope: t.scope, email: S.gmail.email }; },
  'DELETE /gmail': async () => { S.gmail = null; gTok = null; save(); return { ok: true }; },
  'POST /push/subscribe': async (q, b) => { if (!b.subscription || !b.subscription.endpoint) throw Object.assign(new Error('abonnement invalide'), { code: 400 }); S.subs = S.subs.filter(s => s.endpoint !== b.subscription.endpoint).concat([b.subscription]); save(); return { ok: true, count: S.subs.length }; },
  'POST /push/test': async () => { await push({ title: 'MailBox', body: 'Les notifications fonctionnent.', badge: total(), url: C.appUrl, tag: 'mailbox-test' }); return { ok: true, count: S.subs.length }; },
  'GET /prefs': async () => S.prefs,
  'POST /prefs': async (q, b) => {
    const p = Object.assign({}, S.prefs);
    if (typeof b.silent === 'boolean') p.silent = b.silent;
    if (typeof b.quiet === 'boolean') p.quiet = b.quiet;
    if (typeof b.primaryOnly === 'boolean') { p.primaryOnly = b.primaryOnly; S.seen.gmailInit = false; }
    if (Number.isInteger(b.quietStart) && b.quietStart >= 0 && b.quietStart < 24) p.quietStart = b.quietStart;
    if (Number.isInteger(b.quietEnd) && b.quietEnd >= 0 && b.quietEnd < 24) p.quietEnd = b.quietEnd;
    if (typeof b.tz === 'string' && b.tz.length < 60) { try { new Intl.DateTimeFormat('fr', { timeZone: b.tz }); p.tz = b.tz; } catch (e) {} }
    S.prefs = p; save(); return p;
  },
  // Réception complète (Gmail + Free) ; avec v=… et wait=1, on attend (25 s max) qu'elle change avant de répondre
  'GET /inbox': async q => {
    if (q.get('fresh')) { await Promise.race([poll().catch(() => {}), new Promise(r => setTimeout(r, 6000))]); }
    else if (!IX.at) { await Promise.race([ixRefresh(true).catch(() => {}), new Promise(r => setTimeout(r, 15000))]); }
    if (q.get('wait') && +q.get('v') === IX.v) await new Promise(r => { ixWaiters.push(r); setTimeout(() => { ixWaiters = ixWaiters.filter(f => f !== r); r(); }, 25000); });
    if (+q.get('v') === IX.v) return { v: IX.v, same: true, badge: { gmail: S.badge.gmail, free: S.badge.free, total: total() } };
    return ixOut();
  },
  'POST /inbox/patch': async (q, b) => ({ ok: ixPatch(Array.isArray(b.ids) ? b.ids.slice(0, 500) : [], String(b.kind || '')), v: IX.v }),
  'GET /badge': async q => {
    // fresh=1 : l'appli vient de lire/supprimer, on attend un relevé à jour (5 s max)
    if (q.get('fresh')) await Promise.race([poll().catch(() => {}), new Promise(r => setTimeout(r, 5000))]); else poll().catch(() => {});
    S.lastBadgeSent = total();
    return { gmail: S.badge.gmail, free: S.badge.free, total: total() };
  },
  'POST /free/account': async (q, b) => {
    if (!b.email || !b.password) throw Object.assign(new Error('Adresse et mot de passe requis'), { code: 400 });
    const user = b.email.trim().toLowerCase();
    const client = new ImapFlow(Object.assign({}, C.imap, { auth: { user, pass: b.password }, logger: false }));
    try { await client.connect(); await client.logout(); } catch (e) {
      if (e.authenticationFailed || /auth/i.test(e.responseText || '')) throw Object.assign(new Error('Connexion Free refusée : vérifie l’adresse et le mot de passe'), { code: 401 });
      throw Object.assign(new Error('Serveur Free injoignable : ' + (e.code || e.message)), { code: 502 });
    }
    S.free = { user, pass: enc(b.password), name: (b.name || '').trim() }; S.seen.freeInit = false; S.seen.sweepSig = ''; save(); setTimeout(buildContacts, 3000);
    poll().catch(() => {}); startIdle().catch(() => {});
    return { ok: true, email: user };
  },
  'DELETE /free/account': async () => { S.free = null; S.badge.free = 0; save(); startIdle().catch(() => {}); return { ok: true }; },
  'GET /free/folders': async q => withImap(async c => {
    const f = await folders(c);
    if (q.get('tree') === '1') {
      const list = await c.list();
      const skip = new Set(['INBOX', f.sent, f.trash, f.junk, f.drafts].concat(junkPaths(list)));
      const user = list.filter(m => !skip.has(m.path) && !(m.flags && m.flags.has('\\Noselect')) && !m.specialUse);
      const out = [];
      for (const m of user) {
        let unseen = 0, messages = 0; try { const st = await c.status(m.path, { unseen: true, messages: true }); unseen = st.unseen || 0; messages = st.messages || 0; } catch (e) {}
        out.push({ path: m.path, name: m.name, delim: m.delimiter || '/', unseen, messages });
      }
      return { folders: out };
    }
    return f;
  }),
  'GET /free/list': async q => freeList(q.get('folder') || 'INBOX', q.get('unread') === '1', +q.get('before') || 0, Math.min(+q.get('limit') || 25, 50)),
  'GET /free/search': async q => freeSearch((q.get('q') || '').slice(0, 300), Math.min(+q.get('limit') || 30, 300), q.get('deep') === '1'),
  'GET /free/message': async q => freeMessage(q.get('folder') || 'INBOX', +q.get('uid')),
  'GET /free/attachment': async q => freeAttachment(q.get('folder') || 'INBOX', +q.get('uid'), +q.get('idx')),
  'POST /free/flags': async (q, b) => freeFlags(b.folder || 'INBOX', b.uids || [], b.seen, b.flagged),
  // Classer un mail Free dans un dossier Gmail : copié dans Gmail avec ce libellé, puis retiré de Free (corbeille Free)
  'POST /free/togmail': async (q, b) => {
    if (!S.gmail) throw Object.assign(new Error('Gmail non relié au relais'), { code: 400 });
    const uid = +b.uid, folder = String(b.folder || 'INBOX'), labelId = String(b.labelId || '');
    if (!uid || !labelId) throw Object.assign(new Error('Mail ou dossier manquant'), { code: 400 });
    return withImap(async client => {
      const fo = await folders(client); const lock = await client.getMailboxLock(folder);
      try {
        let src = null, seen = true;
        for await (const m of client.fetch([uid], { source: true, flags: true }, { uid: true })) { src = m.source; seen = m.flags.has('\\Seen'); }
        if (!src) throw Object.assign(new Error('Mail introuvable dans Free'), { code: 404 });
        const r = await gImport(src);
        await gapi('messages/' + r.id + '/modify', { method: 'POST', body: { addLabelIds: [labelId].concat(seen ? [] : ['UNREAD']), removeLabelIds: labelId === 'INBOX' ? [] : ['INBOX'] } });
        if (fo.trash && folder !== fo.trash) await client.messageMove([uid], fo.trash, { uid: true });
        return { ok: true, id: r.id, threadId: r.threadId };
      } finally { lock.release(); }
    });
  },
  'POST /free/move': async (q, b) => {
    const r = await freeMove(b.folder || 'INBOX', b.uids || [], b.to);
    // un mail remis en réception (annulation) n'est pas un nouveau mail : pas de notification
    if (r.dest === 'INBOX' && r.uids.length) { S.seen.freeUid = Math.max(S.seen.freeUid || 0, ...r.uids); save(); }
    return r;
  },
  'POST /free/send': async (q, b) => { const r = await freeSend(b); try { if (S.contacts && S.contacts.list) { [b.to, b.cc, b.bcc].filter(Boolean).join(',').split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).forEach(a => addContact(a.trim(), Date.now(), true)); save(); } } catch (e) {} return r; },
  'POST /free/readall': async (q, b) => withImap(async client => {
    const folder = await resolveFolder(client, (b && b.folder) || 'INBOX');
    const lock = await client.getMailboxLock(folder);
    try {
      const uids = (await client.search({ seen: false }, { uid: true })) || [];
      if (uids.length) await client.messageFlagsAdd(uids, ['\\Seen'], { uid: true });
      if (folder === 'INBOX') { S.badge.free = 0; save(); }
      return { ok: true, count: uids.length, uids, folder };
    } finally { lock.release(); }
  }),
  'POST /unsubscribe': async (q, b) => {
    const url = String(b.url || '');
    if (!/^https:\/\//i.test(url)) throw Object.assign(new Error('Lien de désabonnement invalide'), { code: 400 });
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click', redirect: 'follow', signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw Object.assign(new Error('L’expéditeur a refusé la demande (' + r.status + ')'), { code: 502 });
    return { ok: true };
  },
  'POST /free/folder-create': async (q, b) => withImap(async client => {
    const path = String(b.path || '').trim();
    if (!path || path.length > 200) throw Object.assign(new Error('Nom de dossier invalide'), { code: 400 });
    const list = await client.list();
    if (list.some(m => m.path.toLowerCase() === path.toLowerCase())) throw Object.assign(new Error('Ce dossier existe déjà'), { code: 409 });
    await client.mailboxCreate(path);
    try { await client.mailboxSubscribe(path); } catch (e) {}
    return { ok: true, path };
  }),
  'POST /free/folder-delete': async (q, b) => withImap(async client => {
    const path = String(b.path || '');
    const f = await folders(client);
    if (!path || ['INBOX', f.sent, f.trash, f.junk, f.drafts, BLOCK_LABEL].includes(path)) throw Object.assign(new Error('Dossier protégé'), { code: 400 });
    const st = await client.status(path, { messages: true });
    if (st.messages) throw Object.assign(new Error('Le dossier n’est pas vide'), { code: 409 });
    await client.mailboxDelete(path);
    return { ok: true };
  }),
  'GET /free/waiting': async () => freeWaiting(),
  'POST /ai/key': async (q, b) => {
    const k = String(b.key || '').trim();
    if (!k) { S.ai = null; save(); return { ok: true, ai: false }; }
    const r = await fetch(C.aiUrl.replace(/chat\/completions$/, 'models'), { headers: { Authorization: 'Bearer ' + k } }).catch(() => null);
    if (!r || r.status === 401) throw Object.assign(new Error('Clé refusée par Groq'), { code: 400 });
    S.ai = { key: enc(k) }; save(); return { ok: true, ai: true };
  },
  'POST /transfer/free-to-gmail': async (q, b) => {
    if (!S.free || !S.gmail) throw Object.assign(new Error('Gmail et Free doivent être reliés au relais'), { code: 409 });
    if (S.transfer && S.transfer.state === 'running') throw Object.assign(new Error('Un transfert est déjà en cours'), { code: 409 });
    const path = String(b.path || ''), label = String(b.label || '').trim().replace(/^\/|\/$/g, '');
    if (!path || !label || path === 'INBOX' || path === BLOCK_LABEL) throw Object.assign(new Error('Dossier invalide'), { code: 400 });
    S.transfer = { path, label, deleteSource: !!b.deleteSource, total: 0, done: 0, failed: 0, state: 'running', startedAt: Date.now(), doneUids: {} };
    save();
    runTransfer(S.transfer);
    return { ok: true };
  },
  'GET /transfer/status': async () => { const t = S.transfer; return t ? { path: t.path, label: t.label, total: t.total, done: t.done, failed: t.failed, state: t.state, error: t.error || '', deleteSource: t.deleteSource } : { state: 'none' }; },
  'GET /contacts': async q => {
    if (!S.contacts || !S.contacts.at) { buildContacts(); return { building: true, items: [] }; }
    if (Date.now() - S.contacts.at > 864e5) buildContacts();
    return { items: findContacts(String(q.get('q') || '').slice(0, 200)) };
  },
  // Destinataires proposés en écrivant un mail : tout le carnet (Gmail + Free), début du nom ou de l'adresse, les gens à qui tu écris d'abord
  'GET /contacts/suggest': async q => {
    if (!S.contacts || !S.contacts.at) { buildContacts(); }
    else if (Date.now() - S.contacts.at > 864e5) buildContacts();
    const cur = norm(String(q.get('q') || '')).trim().slice(0, 80); if (cur.length < 1) return { items: [] };
    const now = Date.now(), out = [];
    for (const [email, c] of Object.entries((S.contacts && S.contacts.list) || {})) {
      const n = norm(c.n || ''), e = email;
      const sc = n.startsWith(cur) || e.startsWith(cur) ? 3 : n.split(/[^a-z0-9]+/).some(w => w.startsWith(cur)) || e.split(/[^a-z0-9]+/).some(w => w.startsWith(cur)) ? 2 : cur.length >= 3 && (n.includes(cur) || e.includes(cur)) ? 1 : 0;
      if (sc) out.push({ email, name: c.n || '', sent: c.s || 0, count: c.c, last: c.t, sc: sc * 1000 + (c.s || 0) * 8 + Math.min(c.c, 50) + (c.t > now - 30 * 864e5 ? 60 : c.t > now - 180 * 864e5 ? 20 : 0) });
    }
    return { items: out.sort((a, b) => b.sc - a.sc).slice(0, 8) };
  },
  // Adresses d'un mail envoyé depuis l'appli (Gmail) : dans le carnet tout de suite
  'POST /trust/check': async (q, b) => {
    if (!phish.at && C.phishFeeds.length) await phishLoad().catch(() => {});
    const hosts = [...new Set([].concat(b.hosts || []).map(h => String(h).toLowerCase().slice(0, 253)))].slice(0, 80);
    return { listed: hosts.map(h => ({ h, hit: phishHit(h) })).filter(x => x.hit).map(x => x.h), n: phish.n, at: phish.at, err: phish.err };
  },
  'POST /contacts/seen': async (q, b) => {
    if (!S.contacts || !S.contacts.list) return { ok: false };
    String(b.addrs || '').split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).slice(0, 50).forEach(a => addContact(a.trim(), Date.now(), !!b.sent));
    save(); return { ok: true };
  },
  // Correspondants les plus fréquents (carnet bâti à partir des mails), pour l'onglet Contacts
  'GET /contacts/top': async q => {
    if (!S.contacts || !S.contacts.at) { buildContacts(); return { building: true, items: [] }; }
    const n = Math.min(+q.get('n') || 400, 1000);
    if (S.contacts.v !== 3) buildContacts();  // carnet d'avant 4.37.7 : sans la date de ton dernier envoi, refait une fois
    const all = Object.entries(S.contacts.list).map(([email, c]) => ({ email, name: c.n || '', count: c.c, sent: c.s || 0, last: c.t, lastSent: c.ls || 0 }));
    // les plus fréquents + les 40 à qui tu as écrit le plus récemment (pour « Récents » dans Écrire)
    const top = all.slice().sort((a, b) => b.count - a.count).slice(0, n), seen = new Set(top.map(x => x.email));
    all.filter(x => x.lastSent && !seen.has(x.email)).sort((a, b) => b.lastSent - a.lastSent).slice(0, 40).forEach(x => top.push(x));
    return { items: top };
  },
  'POST /ai/event': async (q, b) => aiCall('Tu repères un rendez-vous, une réunion, un appel ou un événement daté proposé ou confirmé dans un mail adressé à Samuel. Date du jour : ' + (b.today || '') + '. Réponds UNIQUEMENT en JSON {"found":true|false,"title":"titre court, 6 mots max","start":"AAAA-MM-JJTHH:MM","end":"AAAA-MM-JJTHH:MM ou null","allDay":true|false,"location":"lieu ou visio ou vide","note":"une phrase de contexte"}. Si aucune date ou heure précise n’est proposée, found=false. Si seule la date est connue, allDay=true. Durée par défaut 1 h.', 'Objet : ' + (b.subject || '') + '\nDe : ' + (b.from || '') + '\n\n' + String(b.text || '').slice(0, 6000), 400),
  'GET /tasks': async () => ({ tasks: S.tasks || [] }),
  'POST /tasks': async (q, b) => {
    S.tasks = S.tasks || [];
    let t = b.id ? S.tasks.find(x => x.id === b.id) : null;
    if (!t) { t = { id: crypto.randomBytes(6).toString('hex'), created: Date.now(), done: false }; S.tasks.push(t); }
    if (b.title !== undefined) t.title = String(b.title).slice(0, 200);
    if (b.note !== undefined) t.note = String(b.note).slice(0, 1000);
    if (b.due !== undefined) { const d = +b.due || 0; if (d !== t.due) t.notified = false; t.due = d; }
    if (b.done !== undefined) t.done = !!b.done;
    if (b.ref) t.ref = { acc: b.ref.acc, url: String(b.ref.url || ''), subject: String(b.ref.subject || '').slice(0, 200), from: String(b.ref.from || '').slice(0, 120) };
    if (!t.title) t.title = 'Tâche';
    S.tasks = S.tasks.filter(x => !x.done || x.id === t.id || Date.now() - (x.doneAt || x.created) < 30 * 864e5);
    if (b.done === true) t.doneAt = Date.now();
    save(); return { ok: true, task: t };
  },
  'POST /tasks/delete': async (q, b) => { S.tasks = (S.tasks || []).filter(x => x.id !== b.id); save(); return { ok: true }; },
  'GET /snoozed': async () => ({ items: S.snoozed || [] }),
  // Envoi programmé : le mail (chiffré) attend sur le serveur et part à l'heure dite, même iPhone éteint
  'POST /schedule': async (q, b) => {
    const at = +b.at;
    if (!at || at < Date.now() + 30000) throw Object.assign(new Error('Choisis un moment dans le futur'), { code: 400 });
    const acc = b.acc === 'free' ? 'free' : 'gmail';
    if (acc === 'gmail' && !b.raw) throw Object.assign(new Error('Mail vide'), { code: 400 });
    if (acc === 'free' && !b.free) throw Object.assign(new Error('Mail vide'), { code: 400 });
    const it = { id: crypto.randomBytes(8).toString('hex'), acc, at, to: String(b.to || '').slice(0, 300), toEmail: String(b.toEmail || '').toLowerCase(), subject: String(b.subject || '(sans objet)').slice(0, 200), followDays: Math.min(Math.max(+b.followDays || 0, 0), 60) };
    fs.mkdirSync(SCHED_DIR, { recursive: true });
    fs.writeFileSync(path.join(SCHED_DIR, it.id), enc(JSON.stringify(acc === 'gmail' ? { raw: b.raw, threadId: b.threadId || null } : { free: b.free })));
    S.scheduled = (S.scheduled || []).concat(it); save();
    log('Envoi programmé le ' + new Date(at).toISOString() + ' : ' + it.subject);
    return { ok: true, id: it.id };
  },
  'GET /scheduled': async () => ({ items: (S.scheduled || []).slice().sort((a, b) => a.at - b.at), follows: (S.follows || []).filter(f => !f.done || !f.replied).slice().sort((a, b) => a.due - b.due) }),
  'POST /schedule/cancel': async (q, b) => { S.scheduled = (S.scheduled || []).filter(x => x.id !== b.id); try { fs.unlinkSync(path.join(SCHED_DIR, String(b.id).replace(/[^a-f0-9]/g, ''))); } catch (e) {} save(); return { ok: true }; },
  'POST /schedule/now': async (q, b) => { const it = (S.scheduled || []).find(x => x.id === b.id); if (!it) throw Object.assign(new Error('Introuvable'), { code: 404 }); await sendScheduled(it); S.scheduled = S.scheduled.filter(x => x.id !== it.id); save(); return { ok: true }; },
  'POST /follow': async (q, b) => { const it = addFollow(b); return { ok: true, id: it && it.id }; },
  // Rappels des événements de l'agenda (choisis dans l'appli) : un par événement, remplacé s'il est modifié
  'GET /evrem': async () => ({ items: (S.evRem || []).filter(x => !x.done).map(x => ({ key: x.key, mins: x.mins, at: x.at })), pending: S.evRemPending || 0 }),
  'POST /evrem': async (q, b) => {
    const key = String(b.key || '').slice(0, 300); if (!key) throw Object.assign(new Error('Événement manquant'), { code: 400 });
    S.evRem = (S.evRem || []).filter(x => x.key !== key);
    const mins = +b.mins || 0, start = +b.start || 0;
    if (mins > 0 && start) {
      const base = b.allDay ? start + 9 * 3600e3 : start; // journée entière : repère 9 h le jour même
      const at = base - mins * 60000;
      if (at > Date.now() - 60000) S.evRem.push({ key, mins, start: base, at, allDay: !!b.allDay, title: String(b.title || 'Événement').slice(0, 150), loc: String(b.loc || '').slice(0, 150) });
    }
    save(); return { ok: true };
  },
  'POST /evrem/seen': async () => { if (S.evRemPending) { S.evRemPending = 0; save(); push({ type: 'badge', badge: total() }).catch(() => {}); } return { ok: true }; },
  'GET /follows': async () => ({ items: (S.follows || []).filter(f => !f.replied).slice().sort((a, b) => a.sentAt - b.sentAt) }),
  'POST /follow/cancel': async (q, b) => { S.follows = (S.follows || []).filter(x => x.id !== b.id); save(); return { ok: true }; },
  // Nettoyage par expéditeur : combien de mails, puis tout à la corbeille (Gmail + Free, récupérable 30 jours)
  'GET /sender/count': async q => senderPurge(String(q.get('email') || ''), true),
  'POST /sender/purge': async (q, b) => senderPurge(String(b.email || ''), false),
  'POST /snooze': async (q, b) => snooze(b),
  'POST /snooze/cancel': async (q, b) => { const it = (S.snoozed || []).find(x => x.id === b.id); if (!it) return { ok: true }; await unsnooze(it); S.snoozed = S.snoozed.filter(x => x.id !== it.id); save(); return { ok: true }; },
  'GET /free/rules': async () => ({ items: (S.rules || []).map(r => ({ from: r.from, folder: r.folder })) }),
  'POST /free/rule/del': async (q, b) => { const from = String(b.from || '').toLowerCase().trim(); S.rules = (S.rules || []).filter(r => r.from !== from); save(); return { ok: true }; },
  'POST /free/rule': async (q, b) => { const from = String(b.from || '').toLowerCase().trim(), folder = String(b.folder || '').trim(); if (!from || !folder) throw Object.assign(new Error('Règle incomplète'), { code: 400 }); S.rules = (S.rules || []).filter(r => r.from !== from).concat({ from, folder }); save(); return { ok: true }; },
  'POST /ai/task': async (q, b) => aiCall('Tu transformes un mail en tâche à faire pour son destinataire (Samuel). Date du jour : ' + (b.today || new Date().toISOString().slice(0, 16)) + '. Réponds UNIQUEMENT en JSON {"title":"verbe à l’infinitif + objet, 8 mots max","due":"AAAA-MM-JJTHH:MM ou null"}. Si le mail fixe une échéance, mets la veille ou le jour même à 9:00 ; sinon null.', 'Objet : ' + (b.subject || '') + '\nDe : ' + (b.from || '') + '\n\n' + String(b.text || '').slice(0, 6000), 400),
  'POST /ai/agenda': async (q, b) => aiCall('Tu es l’assistant de Samuel. Tu fais la synthèse de son agenda pour ' + (b.scope === 'week' ? 'la semaine' : b.scope === 'weekend' ? 'le week-end (samedi et dimanche)' : 'la journée') + ' indiquée, en français, ton direct et utile, phrases courtes, sans tirets cadratins, sans rien inventer (n’utilise que les événements fournis). Chaque ligne numérotée est un événement réel à prendre en compte, y compris les événements sur plusieurs jours (voyage, vacances, déplacement) qui couvrent toute la période et les événements [TimeTree] (agenda familial) : ne dis jamais qu’il n’y a aucun événement si la liste en contient. Repère : les moments chargés, les enchaînements serrés ou chevauchements, les déplacements (lieux différents proches dans le temps), les créneaux libres utiles, ce qu’il faut préparer, et les événements familiaux (calendrier TimeTree). Date et heure actuelles : ' + (b.now || '') + '. Réponds UNIQUEMENT en JSON {"titre":"une phrase d’accroche","resume":"2 à 3 phrases","jours":[{"jour":"lundi 23","points":["…"]}],"attention":["conflits, enchaînements serrés, oublis possibles"],"libre":["créneaux libres notables"],"preparer":["choses à préparer"]}. Pour une journée, jours contient un seul élément. Listes vides si rien.', String(b.text || '').slice(0, 9000), 1400),
  // Accueil « Aujourd'hui » : tri des mails non lus qui demandent une action + résumé de la journée
  'POST /ai/today': async (q, b) => aiCall('Tu prépares l’écran d’accueil du matin de Samuel. Date et heure : ' + String(b.now || '') + '. Parmi les mails non lus fournis, garde UNIQUEMENT ceux qui attendent vraiment une action ou une réponse de Samuel (question, devis, rendez-vous, document à fournir, message personnel d’un proche ou d’un professionnel) ; écarte publicités, newsletters, notifications automatiques, reçus et alertes. 6 au maximum, du plus important au moins important, avec une étiquette courte (1 à 2 mots : Devis, Famille, Rendez-vous, Facture, Travail, Question…). Puis écris « En bref » : 1 à 4 points, les plus importants d’abord (mails retenus, agenda, relances). Chaque point fait 12 mots maximum, commence par un verbe à l’impératif en tutoyant Samuel (« Réponds à… », « Relance… », « Prépare… ») et ne parle jamais de Samuel à la troisième personne. Désigne les gens par leur prénom et nom, jamais par leur adresse mail (remi.lefebvre@gpauto.fr devient Rémi Lefebvre, GP Auto) ; pas de numéro de dossier sauf s’il est indispensable. Regroupe ce qui concerne la même personne : chaque point parle d’un sujet différent, jamais deux points identiques ou presque ; s’il n’y a qu’un sujet, un seul point suffit. Pas de formule creuse ni de tiret cadratin. Si rien d’important, un seul point : « Rien d’urgent aujourd’hui. ». Réponds UNIQUEMENT en JSON {"points":["…"],"mails":[{"i":numéro,"tag":"…"}]}.',
    'MAILS NON LUS :\n' + (b.mails || []).slice(0, 40).map(x => x.i + '. ' + x.from + (x.email ? ' <' + x.email + '>' : '') + ' · ' + x.subject + ' · ' + String(x.snippet || '').slice(0, 160)).join('\n') + '\n\nAGENDA DU JOUR :\n' + ((b.agenda || []).join('\n') || 'rien') + '\n\nSANS RÉPONSE :\n' + ((b.waiting || []).join('\n') || 'rien'), 900),
  'POST /ai/translate': async (q, b) => aiCall('Tu traduis un mail en français naturel et fidèle, sans rien ajouter ni résumer. Garde les numéros, dates, noms et références tels quels. Réponds UNIQUEMENT en JSON {"langue":"langue d’origine en français, ex. anglais","texte":"traduction, paragraphes séparés par \\n\\n"}.', String(b.text || '').slice(0, 9000), 3000),
  // Anti-arnaque : avis de l'IA, seulement quand Samuel appuie sur le bouton
  'POST /ai/trust': async (q, b) => aiCall('Tu es un expert en sécurité qui aide Samuel à savoir si un mail est une arnaque (hameçonnage, faux organisme, fausse facture, faux colis, arnaque au virement) ou un mail légitime. Tu reçois l’expéditeur, son adresse, l’adresse de réponse, le résultat du contrôle d’authenticité (SPF, DKIM, DMARC), les sites vers lesquels pointent les liens, les indices déjà relevés par l’appli, et le texte. Sois concret et prudent, n’invente rien. Un correspondant habituel qui écrit « urgent » n’est pas suspect en soi. Réponds UNIQUEMENT en JSON {"verdict":"sur|douteux|arnaque","titre":"une phrase courte","raisons":["2 à 4 raisons simples, en français courant, sans jargon"],"conseil":"ce que Samuel doit faire, une phrase"}.', String(b.text || '').slice(0, 9000), 700),
  'POST /ai/summary': async (q, b) => aiCall('Tu résumes un mail ou un échange de mails pour Samuel, en français, de façon factuelle (n’invente rien). Date du jour : ' + (b.today || '') + '. Réponds UNIQUEMENT en JSON {"resume":"2 à 3 phrases","points":["…"],"chronologie":[{"date":"JJ/MM","qui":"…","fait":"…"}],"engagements":[{"qui":"…","quoi":"…","quand":"… ou vide"}],"echeances":[{"quoi":"…","date":"AAAA-MM-JJ"}]}. Listes vides si rien. Chronologie seulement s’il y a plusieurs messages.', String(b.text || '').slice(0, 14000), 1800),
  // Écran Écrire : rédige, met au propre ou ajuste un mail (réponse, transfert ou nouveau mail), avec ou sans consigne
  'GET /dropbox/status': async () => ({ on: !!S.dropbox, name: (S.dropbox && S.dropbox.name) || '', email: (S.dropbox && S.dropbox.email) || '' }),
  'DELETE /dropbox': async () => { S.dropbox = null; dbxTok = null; save(); return { ok: true }; },
  // sous-dossiers d'un dossier Dropbox ('' = racine)
  'POST /dropbox/list': async (q, b) => {
    const out = []; let r = await dbx('files/list_folder', { path: dbxPath(b.path), limit: 2000 });
    for (let n = 0; ; n++) { (r.entries || []).forEach(e => { if (e['.tag'] === 'folder') out.push({ name: e.name, path: e.path_display }); }); if (!r.has_more || n > 4) break; r = await dbx('files/list_folder/continue', { cursor: r.cursor }); }
    return { items: out.sort((x, y) => x.name.localeCompare(y.name, 'fr')) };
  },
  // dossiers dont le nom ressemble au dossier du mail (Santé → /Documents/Santé)
  'POST /dropbox/find': async (q, b) => {
    const qq = dbxClean(b.q); if (!qq) return { items: [] };
    const r = await dbx('files/search_v2', { query: qq, options: { filename_only: true, file_categories: [{ '.tag': 'folder' }], max_results: 6 } });
    return { items: (r.matches || []).map(m => m.metadata && m.metadata.metadata).filter(m => m && m['.tag'] === 'folder').map(m => ({ name: m.name, path: m.path_display })) };
  },
  'POST /dropbox/save': async (q, b) => {
    const name = dbxClean(b.name); if (!name) throw Object.assign(new Error('nom de fichier vide'), { code: 400 });
    let data;
    if (b.src && b.src.acc === 'free') data = Buffer.from((await freeAttachment(b.src.folder || 'INBOX', +b.src.uid, +b.src.idx)).data, 'base64');
    else if (b.src && b.src.acc === 'gmail' && S.gmail) { const r = await gapi('messages/' + encodeURIComponent(b.src.mid) + '/attachments/' + encodeURIComponent(b.src.att)); data = Buffer.from(String(r.data || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64'); }
    else if (b.data) data = Buffer.from(String(b.data), 'base64');  // Gmail pas relié au relais : l'appli envoie le fichier
    else throw Object.assign(new Error('pièce jointe introuvable'), { code: 400 });
    const t = await dbxToken();
    const r = await fetch(C.dbxContent + '/2/files/upload', { method: 'POST', signal: AbortSignal.timeout(120000),
      headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': dbxArg({ path: dbxPath(b.path) + '/' + name, mode: 'add', autorename: true, mute: false }) }, body: data });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error('Dropbox : ' + ((j && j.error_summary) || r.status)), { code: r.status === 401 ? 401 : 502 });
    log('Dropbox : ' + data.length + ' o enregistrés');
    return { ok: true, path: j.path_display, name: j.name };
  },
  // Raccourci iOS « Lieu → MailBox » : Google Maps › Partager envoie le lien ici ; l'appli le reprend en revenant (une seule fois, 30 min)
  'POST /share/loc': async (q, b) => {
    const raw = String(b.url || b.text || b.input || '').slice(0, 2000);
    const url = (raw.match(/https?:\/\/[^\s"'<>]+/) || [])[0] || '';
    const title = raw.replace(url, '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!url && !title) throw Object.assign(new Error('rien à enregistrer : partage un lieu depuis Google Maps'), { code: 400 });
    S.shareLoc = { at: Date.now(), url, title }; save(); log('Lieu partagé reçu');
    return { ok: true, message: 'Lieu envoyé à MailBox' };
  },
  'GET /share/files': async () => { shareClean(); return { items: (S.shareFiles || []).map(f => ({ id: f.id, name: f.name, mime: f.mime, size: f.size, at: f.at })) }; },
  'GET /share/file': async q => {
    const f = (S.shareFiles || []).find(x => x.id === q.get('id')); if (!f) throw Object.assign(new Error('fichier expiré'), { code: 404 });
    return { name: f.name, mime: f.mime, size: f.size, data: dec(fs.readFileSync(path.join(SHARE_DIR, f.id), 'utf8')) };
  },
  'POST /share/drop': async (q, b) => {
    const ids = new Set([].concat(b.ids || b.id || []));
    S.shareFiles = (S.shareFiles || []).filter(f => { if (!ids.has(f.id)) return true; try { fs.unlinkSync(path.join(SHARE_DIR, f.id)); } catch (e) {} return false; });
    save(); return { ok: true };
  },
  'GET /share/loc': async () => {
    const x = S.shareLoc; if (!x) return { item: null };
    S.shareLoc = null; save();
    return { item: Date.now() - x.at < 30 * 60000 ? x : null };
  },
  'POST /ai/write': async (q, b) => {
    const mode = ['reply', 'all', 'fwd', 'new'].includes(b.mode) ? b.mode : 'new', adj = { autre: 'Propose une autre version, différente de la précédente, même idée.', court: 'Raccourcis nettement le texte, garde l’essentiel.', formel: 'Rends le texte plus formel et soutenu.' }[b.adjust] || '';
    const sys = 'Tu rédiges un mail pour Samuel, en français, comme lui l’écrirait : naturel, clair, phrases courtes, sans formules creuses, sans tirets cadratins ni listes à puces sauf si nécessaire. N’invente aucun fait, date, montant ou engagement qui ne figure ni dans la consigne ni dans le mail d’origine ; si une info manque, écris [à compléter]. Date du jour : ' + String(b.today || '').slice(0, 40) + '. '
      + (mode === 'fwd' ? 'C’est un petit mot d’accompagnement pour transférer le mail ci-dessous. ' : mode === 'new' ? 'C’est un nouveau mail. ' : 'C’est une réponse au mail ci-dessous, adressée à son expéditeur. ')
      + 'Ton : ' + String(b.tone || 'Cordial').slice(0, 20) + '. Longueur : ' + String(b.length || 'Courte').slice(0, 20) + '. '
      + (b.signed ? 'Ne signe pas (la signature est ajoutée automatiquement). ' : 'Termine par une formule de politesse puis « Samuel ». ')
      + (adj ? adj + ' ' : b.draft ? 'Samuel a écrit un brouillon : mets-le au propre (orthographe, clarté, ton) en gardant ses idées et son intention. ' : '')
      + 'Réponds UNIQUEMENT en JSON {"subject":"objet court, seulement pour un nouveau mail sans objet, sinon vide","body":"texte complet du mail, avec salutation"}.';
    const user = 'Destinataire : ' + String(b.to || '').slice(0, 300) + '\nObjet : ' + String(b.subject || '').slice(0, 200)
      + (b.intent ? '\nConsigne de Samuel : ' + String(b.intent).slice(0, 500) : '')
      + (b.draft ? '\n\n' + (adj ? 'Texte à ajuster' : 'Brouillon de Samuel') + ' :\n' + String(b.draft).slice(0, 4000) : '')
      + (b.original ? '\n\nMail d’origine :\n' + String(b.original).slice(0, 8000) : '');
    return aiCall(sys, user, 1500);
  },
  'POST /ai/reply': async (q, b) => aiCall('Tu rédiges des propositions de réponse pour Samuel à ce mail, en français, ton naturel et courtois, phrases courtes, sans formules creuses ni tirets cadratins. Signe « Samuel ». ' + (b.intent ? 'Consigne de Samuel : ' + String(b.intent).slice(0, 300) + '. Donne 2 variantes de longueur différente. ' : 'Donne 3 variantes : une qui accepte ou confirme, une qui décline ou reporte poliment, une qui demande une précision. ') + 'Réponds UNIQUEMENT en JSON {"variants":[{"label":"2 à 3 mots","body":"texte complet"}]}.', 'Objet : ' + (b.subject || '') + '\n\n' + String(b.text || '').slice(0, 8000), 1800),
  'POST /ai/classify': async (q, b) => aiCall('Tu choisis le dossier le plus adapté pour ranger un mail parmi une liste fournie. Réponds UNIQUEMENT en JSON {"folder":"chemin exact recopié depuis la liste, ou vide si aucun ne convient","why":"8 mots max"}.', 'Dossiers :\n' + (b.folders || []).slice(0, 300).join('\n') + '\n\nMail — De : ' + (b.from || '') + '\nObjet : ' + (b.subject || '') + '\n' + String(b.text || '').slice(0, 2500), 300),
  'POST /ai/smart': async (q, b) => aiCall('Tu aides Samuel à retrouver des mails à partir d’une description vague, en raisonnant sur le sens et non sur les mots exacts. Date du jour : ' + (b.today || '') + '. Déduis : le type de mail et le contexte (ex. un artisan venu réparer quelque chose → devis, facture, intervention, rendez-vous, SAV, nom du métier comme serrurier, motorisation, menuiserie), les mots que les mails contiendraient vraiment (synonymes, termes techniques, marques), les expéditeurs probables, et la période (« il y a quelque temps » = derniers 6 à 18 mois). Si Samuel parle de « nos échanges », cherche aussi dans ses envois (in:sent). Propose 5 à 7 requêtes Gmail courtes et complémentaires, avec OR entre synonymes, sans guillemets. Réponds UNIQUEMENT en JSON {"queries":["…"],"resume":"ce que tu cherches, une phrase","indices":"ce qui distinguera les bons mails, une phrase"}.', String(b.q || '').slice(0, 300), 900),
  'POST /ai/rank': async (q, b) => aiCall('Tu évalues des mails candidats pour la demande de Samuel. Pour chacun, juge s’il correspond VRAIMENT au sens de la demande (sujet, interlocuteur, période, nature du mail), pas seulement à un mot commun ; un échange où Samuel a répondu compte plus quand il parle de « nos échanges ». Les publicités et newsletters (marquées « pub ») ne correspondent presque jamais à ce que cherche Samuel : note-les bas sauf si la demande les vise. Note de 0 à 10, garde ceux notés 5 ou plus, 15 au maximum, du plus au moins pertinent. Si les meilleurs résultats viennent d’une même personne ou entreprise, indique-la dans "contact". Réponds UNIQUEMENT en JSON {"results":[{"i":numéro,"score":0-10,"why":"pourquoi, 12 mots max"}],"contact":{"name":"…","email":"adresse exacte vue dans les candidats ou vide"}}.', 'Demande : ' + String(b.q || '').slice(0, 300) + (b.indices ? '\\nIndices : ' + String(b.indices).slice(0, 300) : '') + '\\n\\nCandidats :\\n' + (b.items || []).slice(0, 50).map(x => x.i + '. ' + x.date + ' · ' + x.from + (x.email ? ' <' + x.email + '>' : '') + (x.n > 1 ? ' · échange de ' + x.n + ' messages' : '') + (x.mine ? ' · Samuel a écrit' : '') + (x.promo ? ' · pub' : '') + ' · ' + x.subject + ' · ' + String(x.snippet || '').slice(0, 230)).join('\\n'), 1600),
  'POST /ai/folders': async (q, b) => aiFolders(Array.isArray(b.folders) ? b.folders : [], b.focus),
  'POST /free/folder-rename': async (q, b) => withImap(async client => {
    const from = String(b.from || ''), to = String(b.to || '');
    if (!from || !to || from === 'INBOX' || from === BLOCK_LABEL) throw Object.assign(new Error('Dossier protégé'), { code: 400 });
    const list = await client.list();
    if (list.some(m => m.path === to)) {
      // le dossier cible existe : on y verse les mails puis on supprime l'ancien
      const lock = await client.getMailboxLock(from);
      try { const uids = (await client.search({ all: true }, { uid: true })) || []; if (uids.length) await client.messageMove(uids, to, { uid: true }); } finally { lock.release(); }
      if (!list.some(m => m.path.startsWith(from + (m.delimiter || '/')))) await client.mailboxDelete(from);
      return { ok: true, merged: true };
    }
    const dl = b.delim || '/';
    const parent = to.includes(dl) ? to.slice(0, to.lastIndexOf(dl)) : '';
    if (parent && !list.some(m => m.path === parent)) { try { await client.mailboxCreate(parent); } catch (e) {} }
    await client.mailboxRename(from, to);
    return { ok: true };
  }),
  'POST /ai/search': async (q, b) => aiSearch(String(b.q || '').slice(0, 300), String(b.today || '')),
  'GET /free/size': async q => freeFolderSize(q.get('folder') || 'BLOCKED'),
  'POST /free/empty': async (q, b) => freeEmpty(b.folder || 'BLOCKED'),
  'POST /free/purge': async (q, b) => freePurge(b.folder),
  'POST /trash/empty': async () => {
    if (!trashJob || !trashJob.running) { trashJob = { running: true, gmail: 0, free: 0, error: null, start: Date.now() }; runEmptyTrash(trashJob).catch(e => { trashJob.running = false; trashJob.error = e.message; }); }
    return trashJob;
  },
  'GET /trash/empty': async () => trashJob || { running: false, gmail: 0, free: 0, error: null },
  // Ménage complet Free : tous les dossiers, tous les bloqués (adresse, domaine, nom), en arrière-plan
  'POST /free/resweep': async () => {
    if (!S.free) throw Object.assign(new Error('Free non connecté'), { code: 400 });
    if (resweep.running) return resweep;
    resweep = { running: true, moved: 0, done: 0, total: 0, at: Date.now() };
    blockedCache.at = 0;
    (async () => {
      try {
        const targets = await blockedTargets();
        await withImap(async client => {
          const dest = await blockPath(client), f = await folders(client);
          const boxes = (await client.list()).filter(m => !(m.flags && m.flags.has('\\Noselect')) && ![dest, f.trash, f.sent, f.drafts].includes(m.path));
          resweep.total = boxes.length;
          for (const m of boxes) {
            let lock = null;
            try { lock = await client.getMailboxLock(m.path); const n = await sweepInbox(client, targets); resweep.moved += n; }
            catch (e) { log('ménage Free ' + m.path, e.message); } finally { if (lock) lock.release(); }
            resweep.done++;
          }
        });
        log('Free : ménage complet, ' + resweep.moved + ' mail(s) rangé(s) dans Indésirables');
      } catch (e) { resweep.error = e.message; log('ménage Free', e.message); }
      resweep.running = false; resweep.end = Date.now();
    })();
    return resweep;
  },
  'GET /free/resweep': async () => resweep,
  'GET /menage': async () => mjPublic(),
  'GET /bdays': async () => ({ list: bdGet(), time: S.bdTime || '07:30' }),
  'POST /bdays/time': async (q, b) => { if (!/^([01]?[0-9]|2[0-3]):[0-5][0-9]$/.test(String(b.time || ''))) throw Object.assign(new Error('Heure invalide'), { code: 400 }); S.bdTime = String(b.time).padStart(5, '0'); save(); return { time: S.bdTime }; },
  'POST /bdays': async (q, b) => { const l = bdGet(), i = l.findIndex(x => x.id === b.id); const it = bdClean(b, i >= 0 ? l[i] : null); if (i >= 0) l[i] = it; else l.push(it); bdSet(l); return { ok: true, item: it }; },
  'POST /bdays/delete': async (q, b) => { bdSet(bdGet().filter(x => x.id !== String(b.id))); return { ok: true }; },
  'POST /bdays/import': async (q, b) => {
    const l = bdGet(), add = bdParse(b.text); let n = 0;
    add.forEach(a => { if (!l.some(x => x.name.toLowerCase() === a.name.toLowerCase() && x.date === a.date)) { l.push(a); n++; } });
    bdSet(l); return { ok: true, added: n, read: add.length };
  },
  // Tu corriges l'IA : un expéditeur gardé passe « à virer » (ou l'inverse). Les garde-fous restent appliqués au rangement.
  'POST /menage/verdict': async (q, b) => {
    const g = (MJ.groups || []).find(x => x.key === String(b.key || ''));
    if (!g) throw Object.assign(new Error('Expéditeur introuvable, relance une analyse'), { code: 404 });
    g.v = b.v === 'virer' ? 'virer' : 'garder'; g.why = g.v === 'virer' ? 'à virer (ton choix)' : 'gardé (ton choix)'; mjSave();
    return { ok: true, key: g.key, v: g.v };
  },
  'POST /menage/opts': async (q, b) => { if ('purge' in b) S.mjPurge = !!b.purge; if ('safe' in b) S.mjAutoSafe = !!b.safe; save(); return { purge: S.mjPurge !== false, safe: S.mjAutoSafe !== false }; },
  'POST /menage/purge': async () => menagePurge(true),
  'POST /menage/auto': async (q, b) => { S.mjAuto = !!b.on; if (b.acc) S.mjAutoAcc = String(b.acc); if (S.mjAuto && !S.mjAutoAt) S.mjAutoAt = Date.now(); save(); return { auto: S.mjAuto }; },
  'POST /menage/start': async (q, b) => { if (!S.ai) throw Object.assign(new Error('Assistant IA non configuré (Réglages)'), { code: 400 }); if (MJ.status !== 'running') menageScan(b && b.acc); await pause(300); return mjPublic(); },
  // Rangement en tâche de fond : l'appli suit l'avancement, rien n'est perdu si le téléphone se met en veille
  'POST /menage/apply': async (q, b) => {
    if (MJ.status !== 'done') throw Object.assign(new Error('Aucune analyse terminée'), { code: 400 });
    if (mjApply && mjApply.running) return { started: false, applying: mjApply };
    menageApply((b.keys || []).map(String)).then(o => { mjApply = Object.assign(mjApply || {}, { running: false, result: o, end: Date.now() }); })
      .catch(e => { mjApply = Object.assign(mjApply || {}, { running: false, error: e.message }); log('Ménage IA : rangement', e.message); });
    await pause(300); return { started: true, applying: mjApply };
  },
  'POST /menage/empty': async () => menageEmpty(),
  // Nombre de mails par dossier Free (et total)
  'GET /free/stats': async () => {
    if (!S.free) throw Object.assign(new Error('Free non connecté'), { code: 400 });
    return withImap(async client => {
      const out = [];
      for (const m of await client.list()) {
        if (m.flags && m.flags.has('\\Noselect')) continue;
        try { const st = await client.status(m.path, { messages: true }); out.push({ name: m.name, path: m.path, messages: st.messages || 0 }); } catch (e) {}
      }
      return { total: out.reduce((a, x) => a + x.messages, 0), folders: out };
    });
  },
  // « Toujours garder cet expéditeur » : retire ses règles (Ménage IA, bloqués), le met en confiance côté Free
  // et remet ses mails déjà rangés (Ménage IA, Indésirables, spam) dans la réception
  // réponse sous 8 s au plus ; si c'est plus long (beaucoup de mails, pause Gmail), ça continue sur le serveur
  'POST /sender/keep': async (q, b) => {
    const job = senderKeep(String(b.target || ''), String(b.name || ''), b.days);
    job.catch(e => log('Toujours garder', e.message));
    return Promise.race([job, pause(8000).then(() => ({ pending: true }))]);
  },
  'GET /free/allow': async () => ({ list: freeAllow() }),
  // Ajouter / retirer un expéditeur de confiance, puis récupérer tout de suite ses mails classés en indésirables
  'POST /free/allow': async (q, b) => {
    let l = freeAllow().slice();
    const norm = v => String(v || '').trim().toLowerCase().replace(/^.*<([^>]+)>.*$/, '$1');
    if (b.add) { const a = norm(b.add); if (a && !l.includes(a)) l.push(a); }
    if (b.remove) l = l.filter(x => x !== norm(b.remove));
    S.freeAllow = l; save();
    const moved = S.free ? await withImap(c => rescueJunk(c, true)).catch(e => { log('Free confiance', e.message); return 0; }) : 0;
    if (moved) ixRefresh(true).catch(() => {});
    return { list: l, moved };
  },
  'POST /free/block': async (q, b) => {
    const t = (b.target || '').toLowerCase(); if (!t) throw Object.assign(new Error('cible manquante'), { code: 400 });
    const nm = b.name && String(b.name).trim().length >= 3 && !String(b.name).includes('@') ? 'name:' + String(b.name).trim() : null;
    blockedCache.at = 0;
    const add = [t].concat(nm ? [nm] : []).filter(x => !(S.blocked || []).includes(x));
    if (add.length) { S.blocked = (S.blocked || []).concat(add); save(); }
    // Tous ses anciens mails (réception et autres dossiers) rejoignent Indésirables ; corbeille, envoyés, brouillons exclus
    return withImap(async client => {
      const dest = await blockPath(client), f = await folders(client);
      let moved = 0;
      for (const m of await client.list()) {
        if ((m.flags && m.flags.has('\\Noselect')) || [dest, f.trash, f.sent, f.drafts].includes(m.path)) continue;
        let lock = null;
        try {
          lock = await client.getMailboxLock(m.path);
          // par adresse/domaine, puis par nom affiché (vérifié sur l'enveloppe pour ne pas ratisser large)
          const set = new Set((await client.search({ from: t }, { uid: true })) || []);
          if (nm) { const cand = (await client.search({ from: nm.slice(5) }, { uid: true })) || []; if (cand.length) for await (const m of client.fetch(cand, { envelope: true }, { uid: true })) { if (isBlocked('', [nm], addr(m.envelope.from).name)) set.add(m.uid); } }
          const uids = [...set];
          if (uids.length) { await client.messageFlagsAdd(uids, ['\\Seen'], { uid: true }); await client.messageMove(uids, dest, { uid: true }); moved += uids.length; }
        } catch (e) { log('Free : blocage dans ' + m.path, e.message); } finally { if (lock) lock.release(); }
      }
      log('Free : blocage de ' + t + ', ' + moved + ' mail(s) rangé(s) dans Indésirables');
      return { ok: true, moved };
    });
  }
};

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const q = u.searchParams;
  cors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  try {
    // Connexion Google (navigation, pas d'en-tête Authorization possible)
    if (req.method === 'GET' && u.pathname === '/auth/google/start') {
      if (!authed(req, q)) return send(res, 401, { error: 'code d’accès invalide' });
      const st = crypto.randomBytes(16).toString('hex');
      oauthStates.set(st, Date.now() + 10 * 60000);
      return redirect(res, 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: C.gClientId, redirect_uri: C.publicUrl + '/auth/google/callback', response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state: st, login_hint: q.get('hint') || '' }));
    }
    if (req.method === 'GET' && u.pathname === '/auth/google/callback') {
      const st = q.get('state'); const exp = oauthStates.get(st); oauthStates.delete(st);
      if (!exp || exp < Date.now()) return redirect(res, C.appUrl + '#/settings?relay=erreur-session');
      if (q.get('error')) return redirect(res, C.appUrl + '#/settings?relay=refus');
      const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code: q.get('code'), client_id: C.gClientId, client_secret: C.gClientSecret, redirect_uri: C.publicUrl + '/auth/google/callback', grant_type: 'authorization_code' }) });
      const j = await r.json();
      if (!r.ok || !j.refresh_token) { log('échange OAuth', j.error || 'pas de refresh_token'); return redirect(res, C.appUrl + '#/settings?relay=erreur-google'); }
      S.gmail = { refresh: enc(j.refresh_token), email: '' }; S.seen.gmailInit = false;
      gTok = { access_token: j.access_token, exp: Date.now() + j.expires_in * 1000, scope: j.scope };
      try { S.gmail.email = (await gapi('profile')).emailAddress; } catch (e) {}
      save(); poll().catch(() => {});
      return redirect(res, C.appUrl + '#/settings?relay=gmail-ok');
    }
    // Connexion Dropbox (navigation) : clé d'appli seulement, sécurité PKCE
    if (req.method === 'GET' && u.pathname === '/auth/dropbox/start') {
      if (!authed(req, q)) return send(res, 401, { error: 'code d’accès invalide' });
      const key = String(q.get('key') || '').trim(); if (!/^[a-z0-9]{8,40}$/i.test(key)) return redirect(res, C.appUrl + '#/settings?dbx=cle');
      const st = crypto.randomBytes(16).toString('hex'), ver = crypto.randomBytes(48).toString('base64url');
      dbxStates.set(st, { exp: Date.now() + 10 * 60000, ver, key });
      return redirect(res, C.dbxWeb + '/oauth2/authorize?' + new URLSearchParams({ client_id: key, response_type: 'code', token_access_type: 'offline', redirect_uri: C.publicUrl + '/auth/dropbox/callback', state: st,
        code_challenge: crypto.createHash('sha256').update(ver).digest('base64url'), code_challenge_method: 'S256' }));
    }
    if (req.method === 'GET' && u.pathname === '/auth/dropbox/callback') {
      const st = dbxStates.get(q.get('state')); dbxStates.delete(q.get('state'));
      if (!st || st.exp < Date.now()) return redirect(res, C.appUrl + '#/settings?dbx=session');
      if (q.get('error') || !q.get('code')) return redirect(res, C.appUrl + '#/settings?dbx=refus');
      const r = await fetch(C.dbxApi + '/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code: q.get('code'), grant_type: 'authorization_code', client_id: st.key, code_verifier: st.ver, redirect_uri: C.publicUrl + '/auth/dropbox/callback' }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.refresh_token) { log('Dropbox échange', j.error || r.status); return redirect(res, C.appUrl + '#/settings?dbx=erreur'); }
      S.dropbox = { appKey: st.key, refresh: enc(j.refresh_token), name: '', email: '' };
      dbxTok = { t: j.access_token, exp: Date.now() + (j.expires_in || 14400) * 1000 };
      try { const a = await dbx('users/get_current_account'); S.dropbox.name = (a.name && a.name.display_name) || ''; S.dropbox.email = a.email || ''; } catch (e) {}
      save(); log('Dropbox relié');
      return redirect(res, C.appUrl + '#/settings?dbx=ok');
    }
    // Raccourci iOS « Envoyer avec MailBox » : un fichier partagé depuis l'iPhone est gardé 2 h, l'appli le reprend en pièce jointe
    if (req.method === 'POST' && u.pathname === '/share/file') {
      if (!authed(req, q)) return send(res, 401, { error: 'code d’accès invalide' });
      return send(res, 200, shareFileIn(await rawBody(req), req.headers['content-type'] || '', q));
    }
    const h = routes[req.method + ' ' + u.pathname];
    if (!h) return send(res, 404, { error: 'introuvable' });
    if (u.pathname !== '/health' && !authed(req)) return send(res, 401, { error: 'code d’accès invalide' });
    const b = req.method === 'POST' ? await body(req) : {};
    send(res, 200, await h(q, b));
  } catch (e) {
    log(req.method, u.pathname, e.message);
    send(res, e.code && e.code >= 400 && e.code < 600 ? e.code : 500, { error: e.message });
  }
});
/* ---------- Free en temps réel (IMAP IDLE) ---------- */
let idle = null, idleUser = null, idleTimer = null, idleDebounce = null;
async function startIdle() {
  clearTimeout(idleTimer);
  if (idle && (!S.free || S.free.user !== idleUser)) { const c = idle; idle = null; await c.logout().catch(() => {}); }
  if (!S.free || idle) return;
  const client = new ImapFlow(Object.assign({}, C.imap, { auth: { user: S.free.user, pass: dec(S.free.pass) }, logger: false, maxIdleTime: 9 * 60000 }));
  idle = client; idleUser = S.free.user;
  const again = () => { if (idle === client) { idle = null; idleTimer = setTimeout(() => startIdle().catch(() => {}), 30000); } };
  client.on('close', again); client.on('error', e => log('IDLE Free', e.message));
  client.on('exists', () => { clearTimeout(idleDebounce); idleDebounce = setTimeout(() => poll().catch(() => {}), 1500); });
  try { await client.connect(); await client.mailboxOpen('INBOX'); log('Free en temps réel (IDLE) actif'); client.list().then(l => log('Free dossiers : ' + l.map(m => m.path + (m.specialUse ? ' [' + m.specialUse + ']' : '') + (m.flags && m.flags.has('\\Noselect') ? ' [noselect]' : '')).join(' | ') + ' ; spam regroupé depuis : ' + (junkPaths(l).join(', ') || 'aucun'))).catch(() => {}); } catch (e) { log('IDLE Free impossible', e.message); again(); }
}
server.listen(C.port, () => {
  log('Relais MailBox prêt sur le port ' + C.port);
  setTimeout(() => poll().catch(() => {}), 3000);
  setInterval(() => poll().catch(() => {}), C.pollMs);
  setInterval(() => { if (S.timetree) ttSync().catch(() => {}); }, 5 * 60000);
  setInterval(() => { try { menageNightly(); } catch (e) { log('ménage nuit', e.message); } }, 20 * 60000);
  setTimeout(() => startIdle().catch(() => {}), 5000);
  setTimeout(() => { if (!S.contacts || !S.contacts.at || Date.now() - S.contacts.at > 864e5) buildContacts(); }, 20000);
  setInterval(() => { if (S.contacts && S.contacts.at && Date.now() - S.contacts.at > 864e5) buildContacts(); }, 3 * 3600e3);
  // reprise d'un transfert interrompu par un redémarrage
  if (S.transfer && S.transfer.state === 'running') { S.transfer.total = S.transfer.deleteSource ? S.transfer.done : 0; setTimeout(() => runTransfer(S.transfer), 8000); }
});
process.on('SIGTERM', () => { save(); process.exit(0); });
