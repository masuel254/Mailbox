'use strict';
/* ---------- Conversation ---------- */
function walkParts(p, acc) {
  if (!p) return;
  const mt = (p.mimeType || '').toLowerCase();
  const ct = partHdr(p, 'Content-Type');
  const cs = (ct.match(/charset="?([^";]+)/i) || [])[1];
  // image collée dans le mail sans nom de fichier (logos des grandes marques) : gardée grâce à son Content-ID
  const cid = (partHdr(p, 'Content-ID') || partHdr(p, 'X-Attachment-Id') || '').replace(/[<>\s]/g, '');
  if ((p.filename || (cid && /^image\//.test(mt))) && p.body && (p.body.attachmentId || p.body.data)) {
    acc.att.push({ name: p.filename || ('image.' + (mt.split('/')[1] || 'png')), mime: mt, id: p.body.attachmentId, data: p.body.data, size: p.body.size || 0, cid, inline: !p.filename });
  } else if (mt === 'text/html' && p.body && p.body.data && acc.html == null) acc.html = decodeText(p.body.data, cs);
  else if (mt === 'text/plain' && p.body && p.body.data && acc.text == null) acc.text = decodeText(p.body.data, cs);
  (p.parts || []).forEach(c => walkParts(c, acc));
}

/* Mail rangé par Ménage IA, bloqué ou classé en spam : bandeau pour le remettre dans la réception */
function keepBar(places) {
  const p = places.map(x => String(x || '')), why = p.includes('Ménage IA') ? 'Rangé par Ménage IA' : p.some(x => /^ind[ée]sirables$/i.test(x)) ? 'Expéditeur bloqué' : p.some(x => /^(spam|junk|courrier ind)/i.test(x)) ? 'Classé en indésirable' : '';
  return why ? `<div class="unsub-bar keep-bar"><span>${why}</span><button class="btn primary" id="t-keep2">Remettre dans la réception</button></div>` : '';
}
// Mail dans la corbeille : un bouton pour le remettre dans la réception (d'un seul coup, sans règle)
const isTrashFolder = f => state.current === 'TRASH' || /^(trash|corbeille|deleted|supprim|[ée]l[ée]ments supprim)/i.test(String(f || '').normalize('NFC').split(/[/.]/).pop());
const trashBar = on => on ? `<div class="unsub-bar keep-bar"><span>🗑️ Ce mail est dans la corbeille</span><button class="btn primary" id="t-untrash">Remettre dans la réception</button></div>` : '';
// Toujours garder : plus de règle Ménage IA ni de blocage, accepté côté Free, ses mails rangés reviennent
function keepSheet(email, name) {
  email = String(email || '').toLowerCase(); const dom = (email.split('@')[1] || '').split('.').slice(-2).join('.');
  openSheet(`<span class="grip"></span><h2>Toujours garder</h2><p style="margin:0;color:var(--muted);font-size:.85rem;line-height:1.5">Ses prochains mails arriveront dans ta réception : plus rangés par Ménage IA, ni bloqués, ni laissés dans les indésirables de Free. Ceux de la dernière semaine reviennent aussi ; les plus anciens restent où ils sont.</p>
    ${dom ? `<button class="btn primary" data-keep="${esc(dom)}">Tout @${esc(dom)}</button>` : ''}
    <button class="btn" data-keep="${esc(email)}">Seulement ${esc(email)}</button>
    <button class="btn" data-close>Annuler</button>`);
  $$('[data-keep]', $('#sheet')).forEach(b => b.onclick = async () => {
    $$('[data-keep]', $('#sheet')).forEach(x => x.disabled = true); b.textContent = 'En cours…';
    try {
      // la conversation ouverte revient entière (y compris tes propres réponses, restées dans le spam avec elle)
      const th = state.thread && /^#\/thread\//.test(location.hash) ? state.thread.id : null;
      if (th) await api('threads/' + th + '/modify', { method: 'POST', body: { addLabelIds: ['INBOX'], removeLabelIds: ['SPAM'] } }).catch(() => {});
      const o = await rapi('/sender/keep', { method: 'POST', body: { target: b.dataset.keep, name, days: 7 } });
      closeSheet(); Object.keys(state.lists).forEach(k => delete state.lists[k]); blockedCacheReset();
      toast(o.pending ? 'C’est noté : Ménage IA ne le range plus. Ses anciens mails reviennent dans ta réception d’ici quelques minutes.' : (o.gmail + o.free) + ' mail(s) remis dans ta réception' + (o.rules ? ', ' + o.rules + ' règle(s) retirée(s)' : '')); goBack();
    } catch (e) { closeSheet(); toast(e.message); }
  });
}
const blockedCacheReset = () => { try { LS.del('blockedTargets'); } catch (e) {} };
/* 4.42 (choix A) : lecture compacte, le corps du mail remonte.
   En-tête sur 2 lignes, « Vérifié » et « Se désabonner » en pastilles, une seule ligne d'icônes,
   « ✦ IA » regroupe Résumer / Réponse IA / Traduire, « Tous les échanges » passe dans ⋯ Plus. */
function compactThread(v) {
  if (!v) return;
  v.classList.add('th-compact');
  // nom et date sur la même ligne ; « à moi » seul n'apporte rien
  const st = $('.sender-top', v);
  if (st) {
    const meta = $('.meta', st), from = $('.from', st), date = $('.date', st);
    if (meta && from && date) { const row = document.createElement('span'); row.className = 'from-row'; meta.insertBefore(row, from); row.append(from, date); }
    const to = $('.to', st); if (to && /^à\s*moi$/i.test(to.textContent.trim())) to.hidden = true;
  }
  const chips = $('.thread-chips', v);
  // Se désabonner : pastille dans la ligne des étiquettes
  const ub = $('.unsub-bar:not(.keep-bar)', v), un = ub && $('#t-unsub', ub);
  if (chips && un) { un.className = 'chip chip-btn'; un.textContent = 'Se désabonner'; chips.append(un); ub.remove(); }
  // Tous les échanges : dans ⋯ Plus
  const cb = $('.contact-bar', v), more = $('#tb-more', v);
  if (cb && more) { const b = document.createElement('button'); b.id = 't-conv'; b.className = 'am-wide'; b.innerHTML = ICON.search + 'Tous les échanges avec ' + esc(($('b', cb) || {}).textContent || ''); const href = cb.getAttribute('href'); b.onclick = () => { location.hash = href; }; more.prepend(b); cb.remove(); }
  // actions : icônes seules, et un bouton IA qui ouvre Résumer / Réponse IA / Traduire
  const tb = $('.toolbar:not(.tb-more)', v), ai = $('.ai-tools', v);
  if (tb) {
    $$('button', tb).forEach(b => { if (!b.getAttribute('aria-label')) b.setAttribute('aria-label', b.textContent.trim()); b.title = b.getAttribute('aria-label'); });
    tb.classList.add('icons');
    if (ai) {
      ai.hidden = true;
      const b = document.createElement('button'); b.id = 't-ai'; b.className = 'tb-ai'; b.setAttribute('aria-label', 'Outils IA : résumer, répondre, traduire'); b.innerHTML = '<span aria-hidden="true">✦</span> IA';
      b.onclick = () => {
        const btns = $$('button', ai).filter(x => !x.hidden);
        openSheet(`<span class="grip"></span><h2 class="am-t">✦ IA</h2><div class="amenu">${btns.map(x => `<button class="btn" data-ai="${x.id}">${x.innerHTML}</button>`).join('')}</div>`);
        $$('#sheet [data-ai]').forEach(x => x.onclick = () => { const id = x.dataset.ai; closeSheet(); setTimeout(() => { const t = document.getElementById(id); if (t) t.click(); const o = $('#ai-out'); if (o) o.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, 0); });
      };
      tb.insertBefore(b, $('#t-more', tb));
    }
  }
  syncTrustPill();
}
async function renderThread(id) {
  const v = $('#view');
  v.innerHTML = `<div class="top"><a class="back" href="#" id="back">${ICON.back}Retour</a></div><div class="loading">Ouverture…</div>`;
  $('#back').onclick = e => { e.preventDefault(); goBack(); };
  let t;
  try { [t] = await Promise.all([fastFetch('th:' + id, () => api('threads/' + encodeURIComponent(id) + '?format=full'), (a, b) => (a.messages || []).length !== (b.messages || []).length), getLabels().catch(() => [])]); }
  catch (e) { if (e.message !== 'auth') v.querySelector('.loading').outerHTML = `<div class="empty">Impossible d'ouvrir : ${esc(e.message)}</div>`; return; }
  const msgs = (t.messages || []).filter(m => !(m.labelIds || []).includes('TRASH') || (t.messages || []).every(x => (x.labelIds || []).includes('TRASH')));
  const labels = new Set(msgs.flatMap(m => m.labelIds || []));
  const subject = hdr(msgs[0] || {}, 'Subject') || '(sans objet)';
  const starred = labels.has('STARRED');
  state.thread = { id, msgs, labels, subject };
  if (labels.has('UNREAD') || localPatch.has(id)) setLocal([id], { unread: false });
  if (labels.has('UNREAD')) {
    api('threads/' + id + '/modify', { method: 'POST', body: { removeLabelIds: ['UNREAD'] } }).then(() => { ixTell([id], 'read'); badgeNow(1); }).catch(e => { if (isNetErr(e)) queueAction({ t: 'gmodify', id, body: { removeLabelIds: ['UNREAD'] } }); });
    patchCached(id, i => Object.assign({}, i, { unread: false }));
  }
  const lastM = msgs[msgs.length - 1] || {};
  const mineLast = (lastM.labelIds || []).includes('SENT') || isMe(parseAddr(hdr(lastM, 'From')).email);
  const unsubH = hdr(lastM, 'List-Unsubscribe'), unsubP = hdr(lastM, 'List-Unsubscribe-Post');
  const trM = msgs.slice().reverse().find(m => !(m.labelIds || []).includes('SENT') && !isMe(parseAddr(hdr(m, 'From')).email));
  let trust = null;
  if (trM) { const fa = parseAddr(hdr(trM, 'From')), pa = { html: null, text: null, att: [] }; walkParts(trM.payload, pa);
    const known = knownAddr(fa.email) || msgs.some(m => (m.labelIds || []).includes('SENT'));
    trust = { r: trustCheck({ name: fa.name, email: fa.email, subject, to: hdr(trM, 'To') + ',' + hdr(trM, 'Cc') + ',' + hdr(trM, 'Delivered-To'), list: !!hdr(trM, 'List-Unsubscribe') || !!hdr(trM, 'List-Id'), auth: hdr(trM, 'Authentication-Results') || hdr(trM, 'ARC-Authentication-Results'), replyTo: hdr(trM, 'Reply-To'), html: pa.html, text: pa.text, known }), known, html: pa.html, text: pa.text }; }
  const chips = [...labels].map(l => l === 'INBOX' ? '<span class="chip">Réception</span>' : (labelById(l) ? `<span class="chip lab" style="--c:${esc(labelColor(labelById(l)))}">${esc(labelById(l).name)}</span>` : '')).join('');
  v.innerHTML = `
    <div class="top th-top"><a class="back" href="#" id="back">${ICON.back}Retour</a><button class="icon-btn flag-btn ${starred ? 'on' : ''}" id="t-flag" aria-pressed="${starred}" aria-label="${starred ? 'Ne plus suivre' : 'Suivre ce mail'}">${starred ? ICON.flagOn : ICON.flag}</button>${FS_CTL}</div>
    ${(() => { const lm = msgs[msgs.length - 1] || {}, fa = parseAddr(hdr(lm, 'From')); const tos = splitAddrs(hdr(lm, 'To')).concat(splitAddrs(hdr(lm, 'Cc'))).map(parseAddr).map(shortName);
      return senderTop(fa.name || fa.email, fa.email, tos.join(', '), +lm.internalDate, msgs.length, trust && lm === trM ? fromAddrHTML(fa.email, trust.r, trust.known) : ''); })()}
    <h1 class="thread-title">${esc(subject)}</h1>
    <div class="thread-chips">${chips}</div>
    ${trust ? trustBanner(trust.r) : ''}
    ${(() => { const other = msgs.map(m => parseAddr(hdr(m, 'From'))).filter(a => a.email && !isMe(a.email)).pop() || splitAddrs(hdr(lastM, 'To')).map(parseAddr).find(a => a.email && !isMe(a.email)); return other ? contactLink(other.name, other.email.toLowerCase()) : ''; })()}
    ${labels.has('TRASH') ? trashBar(1) : keepBar([...labels].map(l => l === 'SPAM' ? 'SPAM' : (labelById(l) || {}).name || ''))}
    ${unsubH ? '<div class="unsub-bar"><span>Mail de liste de diffusion</span><button class="btn" id="t-unsub">Se désabonner</button></div>' : ''}
    <div class="toolbar">
      <button id="t-archive">${ICON.archive}Archiver</button>
      <button id="t-trash">${ICON.trash}Supprimer</button>
      ${mineLast ? `<button id="t-wait" class="${waitOf({ threadId: id.split('.')[0] }) ? 'on' : ''}">${ICON.clock}${waitOf({ threadId: id.split('.')[0] }) ? 'Attendue' : 'J’attends'}</button>` : `<button id="t-snooze">${ICON.clock}Plus tard</button>`}
      <button id="t-label">${ICON.tag}Classer</button>
      <button id="t-more" aria-haspopup="dialog" aria-label="Autres actions">${ICON.dots}Plus</button>
    </div>
    <div class="tb-more" id="tb-more" hidden>
      <button id="t-unread">${ICON.unread}Non lu</button>
      ${mineLast ? `<button id="t-snooze">${ICON.clock}Plus tard</button>` : ''}
      <button id="t-star" aria-pressed="${starred}">${starred ? ICON.starOn : ICON.star}${starred ? 'Suivi' : 'Suivre'}</button>
      <button id="t-todo">${ICON.todo}À faire</button>
      <button id="t-cal">${ICON.cal}Agenda</button>
      <button id="t-print">${ICON.pen}PDF / Imprimer</button>
      <button id="t-rule">${ICON.tag}Toujours classer</button>
      <button id="t-keep" class="am-wide">${ICON.archive}Toujours garder</button>
      <button id="t-clean" class="am-wide">${ICON.trash}Tous ses mails</button>
      ${mineLast ? '' : `<button id="t-block" class="am-wide danger">${ICON.block}Bloquer l’expéditeur</button>`}
    </div>
    ${aiBar()}
    <div id="msgs" class="${msgs.length === 1 ? 'solo' : ''}"></div>
    <div class="reply-bar">
      <button class="btn primary" id="r-reply">${mineLast ? 'Relancer' : 'Répondre'}</button>
      <button class="btn" id="r-all">À tous</button>
      <button class="btn" id="r-fwd">Transférer</button>
    </div>`;
  $('#back').onclick = e => { e.preventDefault(); goBack(); };
  afterTrust(trust); compactThread(v);
  const box = $('#msgs');
  // le plus récent en haut (ouvert), les plus anciens en dessous
  msgs.slice().reverse().forEach((m, i) => box.appendChild(messageEl(m, i === 0 || (m.labelIds || []).includes('UNREAD'))));
  const last = msgs[msgs.length - 1];
  // dernier message envoyé par moi : « Relancer » reprend le même destinataire, le même objet et la même adresse d'envoi
  $('#r-reply').onclick = () => openCompose(mineLast ? 'relance' : 'reply', last);
  $('#r-all').onclick = () => openCompose('all', last);
  $('#r-fwd').onclick = () => openCompose('fwd', last);
  if (state.resumeDraft) { const md = state.resumeDraft; state.resumeDraft = null; setTimeout(() => openCompose(md, last), 0); }
  $('#t-archive').onclick = () => threadAction(id, { removeLabelIds: ['INBOX'] }, 'Archivé', true);
 { const ut = $('#t-untrash'); if (ut) ut.onclick = async () => {
    ut.disabled = true;
    try { await api('threads/' + id + '/untrash', { method: 'POST' }); await api('threads/' + id + '/modify', { method: 'POST', body: { addLabelIds: ['INBOX'] } });
      hideGone([id]); patchCached(id, () => null); Object.keys(state.lists).filter(k => k === 'INBOX' || k === 'TRASH').forEach(k => delete state.lists[k]); badgeNow(0); toast('Remis dans la réception'); goBack(); }
    catch (e) { ut.disabled = false; if (e.message !== 'auth') toast(e.message); }
  }; }
  $('#t-trash').onclick = async () => {
    hideGone([id]); patchCached(id, () => null); goBack();
    try { await api('threads/' + id + '/trash', { method: 'POST' }); ixTell([id], 'trash'); undoToast('Mail supprimé', () => api('threads/' + id + '/untrash', { method: 'POST' })); badgeNow(0); }
    catch (e) { if (isNetErr(e)) { queueAction({ t: 'act', ids: [id], kind: 'trash' }); toast('Hors connexion : supprimé au retour du réseau'); } else { gone.delete(id); if (e.message !== 'auth') toast(e.message); refreshVisibleList(); } }
  };
  $('#t-unread').onclick = () => { setLocal([id], { unread: true }); patchCached(id, i => Object.assign({}, i, { unread: true })); threadAction(id, { addLabelIds: ['UNREAD'] }, 'Marqué non lu', true); };
  $('#t-flag').onclick = () => $('#t-star').click();
  $('#t-star').onclick = async () => {
    try {
      if (starred) await api('threads/' + id + '/modify', { method: 'POST', body: { removeLabelIds: ['STARRED'] } });
      else await api('messages/' + last.id + '/modify', { method: 'POST', body: { addLabelIds: ['STARRED'] } });
      patchCached(id, i => Object.assign({}, i, { starred: !starred })); setLocal([id], { starred: !starred });
      toast(starred ? 'Plus suivi' : 'Suivi : il est dans Dossiers › Suivis'); renderThread(id);
    } catch (e) { if (e.message !== 'auth') toast(e.message); }
  };
  $('#t-label').onclick = () => labelSheet(id, labels);
  bindReadTools();
  const gb = $('#t-block'); if (gb) gb.onclick = () => { const it = Object.assign({ id }, summarize(t)); goBack(); quickBlock(it); };
  const gw = $('#t-wait'); if (gw) gw.onclick = () => { const to = splitAddrs(hdr(lastM, 'To')).map(parseAddr).find(a => a.email && !isMe(a.email)) || {}; waitSheet({ acc: 'gmail', threadId: id.split('.')[0], to: to.name || to.email, toEmail: to.email, subject, sentAt: +lastM.internalDate }, gw); };
  state.unsub = unsubH ? { h: unsubH, post: unsubP, acc: 'gmail' } : null;
  const un = $('#t-unsub'); if (un) un.onclick = () => unsubscribe(unsubH, unsubP, 'gmail', (hdr(lastM, 'From').match(/^\s*"?([^"<]*?)"?\s*</) || [])[1] || hdr(lastM, 'From'));
}
async function renderFree(folder, uid) {
  const v = $('#view');
  v.innerHTML = `<div class="top"><a class="back" href="#" id="back">${ICON.back}Retour</a></div><div class="loading">Ouverture…</div>`;
  $('#back').onclick = e => { e.preventDefault(); goBack(); };
  let m;
  try { m = await fastFetch('fm:' + folder + ':' + uid, () => rapi('/free/message?' + new URLSearchParams({ folder, uid })), () => false); }
  catch (e) { v.querySelector('.loading').outerHTML = `<div class="empty">Impossible d'ouvrir : ${esc(e.message)}</div>`; return; }
  const id = 'f:' + uid + ':' + folder;
  { const lp = localPatch.get(id); if (lp && lp.p && 'starred' in lp.p) m.flagged = lp.p.starred; }  // copie en cache parfois en retard
  setLocal([id], { unread: false });
  if (!m.seen) { rapi('/free/flags', { method: 'POST', body: { folder, uids: [uid], seen: true } }).then(() => { ixTell([id], 'read'); badgeNow(1); }).catch(e => { if (isNetErr(e)) queueAction({ t: 'fflags', body: { folder, uids: [uid], seen: true } }); }); patchCached(id, i => Object.assign({}, i, { unread: false })); }
  state.freeMsg = m;
  const fMine = isMe(m.from.email) || /^(sent|envoy|[ée]l[ée]ments envoy)/i.test(folder.split(/[/.]/).pop());
  let trust = null;
  if (!fMine && m.from.email) { const known = knownAddr(m.from.email), html = fixMojibake(m.html), text = fixMojibake(m.text);
    trust = { r: trustCheck({ acc: 'free', to: (m.to || '') + ',' + (m.cc || ''), list: !!m.unsub, name: m.from.name, email: m.from.email, subject: m.subject, auth: m.auth, replyTo: m.replyTo, html, text, known }), known, html, text }; }
  v.innerHTML = `
    <div class="top th-top"><a class="back" href="#" id="back">${ICON.back}Retour</a><button class="icon-btn flag-btn ${m.flagged ? 'on' : ''}" id="t-flag" aria-pressed="${!!m.flagged}" aria-label="${m.flagged ? 'Ne plus suivre' : 'Suivre ce mail'}">${m.flagged ? ICON.flagOn : ICON.flag}</button>${FS_CTL}</div>
    ${senderTop(m.from.name || m.from.email, m.from.email, (m.to || '') + (m.cc ? ', ' + m.cc : ''), m.date, 1, trust ? fromAddrHTML(m.from.email, trust.r, trust.known) : '')}
    <h1 class="thread-title">${esc(m.subject)}</h1>
    <div class="thread-chips"><span class="chip acc-free">Free</span><span class="chip">${esc(folder === 'INBOX' ? 'Réception' : isTrashFolder(folder) ? 'Corbeille' : folder)}</span></div>
    ${trust ? trustBanner(trust.r) : ''}
    ${(() => { if (m.from.email && !isMe(m.from.email)) return contactLink(m.from.name, m.from.email.toLowerCase()); const t = splitAddrs(m.to || '').map(parseAddr).find(a => a.email && !isMe(a.email)); return t ? contactLink(t.name, t.email.toLowerCase()) : ''; })()}
    ${isTrashFolder(folder) ? trashBar(1) : keepBar([folder.normalize('NFC').split(/[/.]/).pop()])}
    ${m.unsub ? '<div class="unsub-bar"><span>Mail de liste de diffusion</span><button class="btn" id="t-unsub">Se désabonner</button></div>' : ''}
    <div class="toolbar">
      <button id="t-archive">${ICON.archive}Archiver</button>
      <button id="t-trash">${ICON.trash}Supprimer</button>
      ${fMine ? `<button id="t-wait" class="${waitOf({ uid, folder, messageId: m.messageId }) ? 'on' : ''}">${ICON.clock}${waitOf({ uid, folder, messageId: m.messageId }) ? 'Attendue' : 'J’attends'}</button>` : `<button id="t-snooze">${ICON.clock}Plus tard</button>`}
      <button id="t-fmove">${ICON.tag}Classer</button>
      <button id="t-more" aria-haspopup="dialog" aria-label="Autres actions">${ICON.dots}Plus</button>
    </div>
    <div class="tb-more" id="tb-more" hidden>
      <button id="t-unread" class="${fMine ? '' : 'am-wide'}">${ICON.unread}Non lu</button>
      ${fMine ? `<button id="t-snooze">${ICON.clock}Plus tard</button>` : ''}
      <button id="t-todo">${ICON.todo}À faire</button>
      <button id="t-cal">${ICON.cal}Agenda</button>
      <button id="t-print">${ICON.pen}PDF / Imprimer</button>
      <button id="t-rule">${ICON.tag}Toujours classer</button>
      <button id="t-keep" class="am-wide">${ICON.archive}Toujours garder</button>
      <button id="t-clean" class="am-wide">${ICON.trash}Tous ses mails</button>
      ${fMine ? '' : `<button id="t-block" class="am-wide danger">${ICON.block}Bloquer l’expéditeur</button>`}
    </div>
    ${aiBar()}
    <div id="msgs" class="solo"><article class="msg"><div class="msg-head" style="cursor:default">
      <span class="avatar" aria-hidden="true">${esc(initials(m.from.name || m.from.email || '?'))}</span>
      <span class="meta"><span class="from" style="display:block">${esc(isMe(m.from.email) ? 'Moi' : (m.from.name || m.from.email))}</span><span class="to" style="display:block">à ${esc(m.to || '…')}${m.cc ? ', ' + esc(m.cc) : ''}</span></span>
      <span class="date">${esc(fmtDate(m.date, true))}</span></div><div class="content"></div></article></div>
    <div class="reply-bar">
      <button class="btn primary" id="r-reply">${fMine ? 'Relancer' : 'Répondre'}</button>
      <button class="btn" id="r-all">À tous</button>
      <button class="btn" id="r-fwd">Transférer</button>
    </div>`;
  $('#back').onclick = e => { e.preventDefault(); goBack(); };
  afterTrust(trust); compactThread(v);
  const att = a => a.data ? Promise.resolve(a.data) : cachedFetch('fatt:' + folder + ':' + uid + ':' + a.idx, () => rapi('/free/attachment?' + new URLSearchParams({ folder, uid, idx: a.idx })).then(r => r.data), 'att').then(d => { a.data = d; return d; });
  renderBody(null, $('#msgs .content'), { acc: { html: fixMojibake(m.html), text: fixMojibake(m.text), att: m.attachments || [] }, att, src: { acc: 'free', folder, uid }, ctx: { date: m.date, hints: [isTrashFolder(folder) || /^inbox$/i.test(folder) ? '' : String(folder).split(/[/.]/).pop()].filter(Boolean) } });
  const move = async (to, label) => { hideGone([id]); patchCached(id, () => null); goBack(); toast(label); try { await rapi('/free/move', { method: 'POST', body: { folder, uids: [uid], to } }); badgeNow(0); } catch (e) { if (isNetErr(e)) queueAction({ t: 'act', ids: [id], kind: to === 'TRASH' ? 'trash' : 'archive' }); else { gone.delete(id); toast('Free : ' + e.message); refreshVisibleList(); } } };
  $('#t-archive').onclick = () => move('ARCHIVE', 'Archivé');
  { const ut = $('#t-untrash'); if (ut) ut.onclick = async () => { ut.disabled = true; try { await rapi('/free/move', { method: 'POST', body: { folder, uids: [uid], to: 'INBOX' } }); hideGone([id]); patchCached(id, () => null); Object.keys(state.lists).filter(k => k === 'INBOX' || k === 'TRASH').forEach(k => delete state.lists[k]); badgeNow(0); toast('Remis dans la réception Free'); goBack(); } catch (e) { ut.disabled = false; toast('Free : ' + e.message); } }; }
  $('#t-trash').onclick = () => move('TRASH', 'Placé dans la corbeille');
  $('#t-unread').onclick = async () => { setLocal([id], { unread: true }); patchCached(id, i => Object.assign({}, i, { unread: true })); goBack(); toast('Marqué non lu'); try { await rapi('/free/flags', { method: 'POST', body: { folder, uids: [uid], seen: false } }); ixTell([id], 'unread'); badgeNow(0); } catch (e) { localPatch.delete(id); toast(e.message); } };
  const fb = $('#t-block'); if (fb) fb.onclick = () => { goBack(); quickBlock({ id, fromEmail: m.from.email, fromName: m.from.name }); };
  const fw = $('#t-wait'); if (fw) fw.onclick = () => { const t = splitAddrs(m.to || '').map(parseAddr).find(a => a.email && !isMe(a.email)) || {}; waitSheet({ acc: 'free', folder, uid, messageId: m.messageId, to: t.name || t.email, toEmail: t.email, subject: m.subject, sentAt: m.date }, fw); };
  $('#t-fmove').onclick = () => freeMoveSheet(id, folder, uid);
  $('#t-flag').onclick = async () => {
    const v = !m.flagged;
    try { await rapi('/free/flags', { method: 'POST', body: { folder, uids: [uid], flagged: v } }); m.flagged = v; patchCached(id, i => Object.assign({}, i, { starred: v })); setLocal([id], { starred: v });
      const b = $('#t-flag'); b.classList.toggle('on', v); b.setAttribute('aria-pressed', v); b.innerHTML = v ? ICON.flagOn : ICON.flag; toast(v ? 'Suivi : il est dans Dossiers › Suivis' : 'Plus suivi'); }
    catch (e) { toast(e.message); }
  };
  state.thread = null; state.freeCtx = { id, folder, uid };
  bindReadTools();
  state.unsub = m.unsub ? { h: m.unsub, post: m.unsubPost, acc: 'free' } : null;
  const un = $('#t-unsub'); if (un) un.onclick = () => unsubscribe(m.unsub, m.unsubPost, 'free', m.from.name || m.from.email);
  $('#r-reply').onclick = () => openCompose(fMine ? 'relance' : 'reply', null, m);
  $('#r-all').onclick = () => openCompose('all', null, m);
  $('#r-fwd').onclick = () => openCompose('fwd', null, m);
  // rouvert depuis l'écran Brouillons : la réponse en cours revient toute seule
  if (state.resumeDraft) { const md = state.resumeDraft; state.resumeDraft = null; openCompose(md, null, m); }
}
/* Désabonnement (en-tête List-Unsubscribe) : un clic si l'expéditeur le permet, sinon mail de désinscription ou page web */
// Envoi de la demande de désabonnement : lien « un clic » via le relais, sinon mail, sinon page web de l'expéditeur
async function doUnsubscribe(h, post, acc) {
  const links = (h.match(/<[^>]+>/g) || []).map(x => x.slice(1, -1).trim());
  const web = links.find(u => /^https:/i.test(u)), mail = links.find(u => /^mailto:/i.test(u));
  if (web && /one-click/i.test(post || '') && relayOn()) { await rapi('/unsubscribe', { method: 'POST', body: { url: web } }); return 'ok'; }
  if (mail) {
    const u = new URL(mail.replace(/^mailto:/i, 'mailto://'));
    const to = decodeURIComponent(mail.replace(/^mailto:/i, '').split('?')[0]);
    const subject = u.searchParams.get('subject') || 'unsubscribe', body = u.searchParams.get('body') || 'unsubscribe';
    if (acc === 'free') await rapi('/free/send', { method: 'POST', body: { to, subject, text: body } });
    else await api('messages/send', { method: 'POST', body: { raw: buildRaw({ to, subject, body }) } });
    return 'ok';
  }
  if (web) { window.open(web, '_blank', 'noopener'); return 'web'; }
  throw new Error('aucun lien utilisable');
}
/* Nettoyage par expéditeur : tous ses mails à la corbeille (Gmail + Free), avec désabonnement en option */
async function senderCleanSheet(email, name, unsub) {
  email = String(email || '').toLowerCase();
  if (!email) { toast('Expéditeur inconnu'); return; }
  openSheet(`<span class="grip"></span><h2>Tous les mails de ${esc(name || email)}</h2><p class="fhint" style="margin:0">${esc(email)}</p><div id="sc-n" class="loading">Je compte…</div>
    ${unsub ? '<label class="switch">Me désabonner aussi<input type="checkbox" id="sc-un" checked></label>' : ''}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><button class="btn" data-close>Annuler</button><button class="btn danger" id="sc-ok" disabled>Tout supprimer</button></div>`);
  const count = async () => {
    if (relayOn() && (relayGmailOn() || freeOn())) return rapi('/sender/count?' + new URLSearchParams({ email }));
    let n = 0, tok = null; do { const r = await api('messages?' + new URLSearchParams(Object.assign({ q: 'from:' + email + ' -in:trash', maxResults: 500 }, tok ? { pageToken: tok } : {}))); n += (r.messages || []).length; tok = r.nextPageToken; } while (tok && n < 5000);
    return { gmail: n, free: 0 };
  };
  let c;
  try { c = await count(); } catch (e) { const el = $('#sc-n'); if (el) el.outerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  const total = (c.gmail || 0) + (c.free || 0), el = $('#sc-n'); if (!el) return;
  el.className = 'sc-n'; el.innerHTML = total ? `<b>${total} mail${total > 1 ? 's' : ''}</b>${freeOn() ? ` <small>Gmail ${c.gmail || 0} · Free ${c.free || 0}</small>` : ''}<br><small>Ils vont à la corbeille (récupérables 30 jours).</small>` : 'Aucun mail de cet expéditeur.';
  const ok = $('#sc-ok'); ok.disabled = !total && !unsub; if (!total) ok.textContent = 'Me désabonner';
  ok.onclick = async () => {
    ok.disabled = true; ok.textContent = 'Suppression…';
    try {
      if ($('#sc-un') && $('#sc-un').checked) { try { await doUnsubscribe(unsub.h, unsub.post, unsub.acc); } catch (e) { toast('Désabonnement impossible : ' + e.message); } }
      if (total) {
        if (relayOn() && (relayGmailOn() || freeOn())) await rapi('/sender/purge', { method: 'POST', body: { email } });
        else { let ids = [], tok = null; do { const r = await api('messages?' + new URLSearchParams(Object.assign({ q: 'from:' + email + ' -in:trash', maxResults: 500 }, tok ? { pageToken: tok } : {}))); ids = ids.concat((r.messages || []).map(m => m.id)); tok = r.nextPageToken; } while (tok); for (let i = 0; i < ids.length; i += 1000) await api('messages/batchModify', { method: 'POST', body: { ids: ids.slice(i, i + 1000), addLabelIds: ['TRASH'], removeLabelIds: ['INBOX', 'UNREAD'] } }); }
      }
      closeSheet(); Object.keys(state.lists).forEach(k => { state.lists[k] = Object.assign({}, state.lists[k], { items: state.lists[k].items.filter(i => i.fromEmail !== email) }); });
      toast(total ? total + ' mail' + (total > 1 ? 's' : '') + ' de ' + (name || email) + ' supprimé' + (total > 1 ? 's' : '') : 'Désabonnement envoyé');
      badgeNow(0); if (location.hash.startsWith('#/thread/') || location.hash.startsWith('#/free/')) goBack(); else route();
    } catch (e) { ok.disabled = false; ok.textContent = 'Tout supprimer'; toast('Échec : ' + e.message); }
  };
}
async function unsubscribe(h, post, acc, who) {
  const links = (h.match(/<[^>]+>/g) || []).map(x => x.slice(1, -1).trim());
  const web = links.find(u => /^https:/i.test(u)), mail = links.find(u => /^mailto:/i.test(u));
  const oneClick = web && /one-click/i.test(post || '') && relayOn();
  openSheet(`<span class="grip"></span><h2>Se désabonner ?</h2>
    <p style="margin:0;color:var(--muted);font-size:.85rem;line-height:1.5">${esc(who || 'Cet expéditeur')} ne devrait plus t'envoyer cette liste de diffusion. ${oneClick || mail ? 'La demande part directement depuis l’appli.' : 'La page de désinscription de l’expéditeur va s’ouvrir : confirme là-bas.'} Les mails déjà reçus restent en place.</p>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px"><button class="btn" data-close>Annuler</button><button class="btn primary" id="un-ok">Se désabonner</button></div>`);
  $('#un-ok').onclick = async () => {
    const b = $('#un-ok'); b.disabled = true; b.textContent = 'Envoi…';
    try {
      if (await doUnsubscribe(h, post, acc) === 'web') { closeSheet(); return; }
      closeSheet(); toast('Désabonnement envoyé');
      const ub = $('.unsub-bar'); if (ub) ub.innerHTML = '<span>Désabonnement demandé ✓</span>';
    } catch (e) {
      if (web) { closeSheet(); window.open(web, '_blank', 'noopener'); toast('Confirme sur la page de l’expéditeur'); }
      else { closeSheet(); toast('Échec : ' + e.message); }
    }
  };
}
async function threadAction(id, body, msg, leave) {
  // Retour immédiat à la liste : Gmail est prévenu en arrière-plan, en cas d'échec on le signale
  if (leave) { if (body.removeLabelIds && body.removeLabelIds.includes('INBOX')) hideGone([id]); goBack(); toast(msg); msg = null; }
  try {
    try { await api('threads/' + id + '/modify', { method: 'POST', body }); ixTell([id], (body.removeLabelIds || []).includes('INBOX') ? 'archive' : (body.addLabelIds || []).includes('UNREAD') ? 'unread' : (body.removeLabelIds || []).includes('UNREAD') ? 'read' : ''); }
    catch (e) { if (!isNetErr(e)) throw e; queueAction({ t: 'gmodify', id, body }); msg += ' (appliqué au retour du réseau)'; }
    if (body.removeLabelIds && body.removeLabelIds.includes('INBOX')) Object.entries(state.lists).forEach(([k, c]) => { if (['INBOX', 'UNREAD'].includes(keyOf(k))) c.items = c.items.filter(i => i.id !== id); });
    if (msg) toast(msg); badgeNow(0);
  } catch (e) { gone.delete(id); if (e.message !== 'auth') toast('Gmail : ' + e.message); if (leave) refreshVisibleList(); }
}
function goBack() {
  // Retour à la liste d'où vient le mail (réception, dossier, résultats de recherche)
  const last = state.lastList || sessionStorage.getItem('mb-last') || '#/list/INBOX';
  if (history.length > 1 && state.cameFromApp && state.prevHash === last) history.back();
  else location.hash = last;
}
window.addEventListener('hashchange', () => { state.cameFromApp = true; });

/* Expéditeur en tête du mail : qui, à qui, quand, avant tout le reste */
function senderTop(name, email, to, date, n, addr) {
  const me = isMe(email);
  return `<div class="sender-top"><span class="avatar" aria-hidden="true">${esc(initials(name || email || '?'))}</span>
    <span class="meta"><span class="from">${esc(me ? 'Moi' : name || email)}</span>${addr || ''}<span class="to rcps open">${splitAddrs(to || '').map((x, i) => `<span class="rcp">${i ? '' : 'à '}${esc(isMe(parseAddr(x).email) || /^moi$/i.test(x.trim()) ? 'moi' : x.trim())}</span>`).join('') || 'à …'}</span></span>
    <span class="date">${esc(fmtDate(date, true))}</span></div>`;
}
/* Destinataires : un par ligne (tous visibles une fois le mail ouvert ; « +2 » quand il est replié) */
function rcptHTML(toStr, ccStr) {
  const one = (x, cc) => { const a = parseAddr(x); return `<span class="rcp">${cc ? '<i>cc</i> ' : ''}${esc(isMe(a.email) ? 'moi' : a.name && a.name !== a.email ? a.name + ' <' + a.email + '>' : a.email)}</span>`; };
  const l = splitAddrs(toStr || '').map(x => one(x)).concat(splitAddrs(ccStr || '').map(x => one(x, true)));
  if (l.length) l[0] = l[0].replace('<span class="rcp">', '<span class="rcp">à '); else l.push('<span class="rcp">à …</span>');
  return `<span class="to rcps">${l.join('')}${l.length > 1 ? `<span class="rcp-more">+${l.length - 1}</span>` : ''}</span>`;
}
function messageEl(m, open) {
  const from = parseAddr(hdr(m, 'From'));
  const mine = isMe(from.email) || (m.labelIds || []).includes('SENT');
  const fresh = !mine && (m.labelIds || []).includes('UNREAD');
  // pièces jointes visibles même mail replié (sans les images intégrées au texte)
  const pa = { html: null, text: null, att: [] }; walkParts(m.payload, pa);
  const atts = pa.att.filter(a => !(a.cid && /^image\//.test(a.mime)) || /\.(pdf|docx?|xlsx?|zip)$/i.test(a.name));
  const el = document.createElement('article');
  el.className = 'msg ' + (mine ? 'out' : 'in') + (fresh ? ' fresh' : '') + (open ? '' : ' collapsed');
  el.innerHTML = `<button class="msg-head" aria-expanded="${open}">
      <span class="avatar" aria-hidden="true">${esc(initials(from.name))}</span>
      <span class="meta"><span class="from" style="display:block">${esc(mine ? 'Moi' : from.name)} <span class="dir ${mine ? 'out' : 'in'}">${mine ? '↗ Envoyé' : '↙ Reçu'}</span>${fresh ? ' <span class="new-b">Nouveau</span>' : ''}</span>${rcptHTML(hdr(m, 'To'), hdr(m, 'Cc'))}</span>
      <span class="date" title="${esc(fmtDate(+m.internalDate, true))}">${esc(relDate(+m.internalDate))}</span>
    </button>
    <div class="snippet">${esc(decodeEntities(m.snippet || ''))}</div>
    ${atts.length ? `<div class="msg-atts">📎 ${atts.length} pièce${atts.length > 1 ? 's' : ''} jointe${atts.length > 1 ? 's' : ''} : ${atts.slice(0, 3).map(a => esc(a.name)).join(', ')}${atts.length > 3 ? '…' : ''}</div>` : ''}
    <div class="content"></div>`;
  const ma = $('.msg-atts', el); if (ma) ma.onclick = () => { if (el.classList.contains('collapsed')) toggle(); setTimeout(() => { const t = $('.att-list, .atts', el); if (t) t.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 300); };
  let rendered = false;
  const toggle = () => {
    const c = el.classList.toggle('collapsed');
    $('.msg-head', el).setAttribute('aria-expanded', !c);
    if (!c && !rendered) { rendered = true; renderBody(m, $('.content', el)); }
  };
  $('.msg-head', el).onclick = toggle;
  if (open) { rendered = true; renderBody(m, $('.content', el)); }
  return el;
}

function renderBody(m, container, pre) {
  const acc = pre ? pre.acc : { html: null, text: null, att: [] };
  const fetcher = pre ? pre.att : (a => attData(m.id, a));
  if (!pre) walkParts(m.payload, acc);
  if (!pre && acc.html == null && acc.text == null && m.payload && m.payload.body && m.payload.body.data) {
    const t = decodeText(m.payload.body.data);
    if (/html/i.test(m.payload.mimeType)) acc.html = t; else acc.text = t;
  }
  let readable = settings.readable;
  let showImages = settings.images;
  // Texte seul : la newsletter réduite à son texte, sans mise en page ni images
  let textOnly = false;
  const body = document.createElement('div');
  body.className = 'msg-body';
  const host = document.createElement('div');
  body.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const tools = document.createElement('div');
  tools.className = 'msg-tools';
  const draw = () => {
    const plainMode = acc.html == null || textOnly;
    // images collées dans le mail (cid:) : pas de src tant qu'on ne les a pas récupérées, sinon le navigateur les croit cassées
    const html = (!plainMode ? cleanHtml(readable ? markHidden(acc.html) : acc.html, readable, showImages) : textToHtml(acc.text && acc.text.trim() ? acc.text : htmlText(acc.html || ''))).replace(/(<img\b[^>]*?)\ssrc=(["'])cid:/gi, '$1 data-cid=$2');
    const orig = !readable && !plainMode;
    shadow.innerHTML = `<style>${bodyCss(readable && !plainMode, plainMode, orig && isDarkUi())}@media print{.mail,.mail img,.mail video,.mail [style*="background-image"]{filter:none!important}.mail{background:#fff!important}.fit{zoom:1!important}}</style><div class="mail"><div class="fit">${html}</div></div>`;
    if (orig) fitWidth(shadow);
    const altOf = img => { const t = (img.getAttribute('alt') || '').trim(); if (t && t !== '[image]' && !/^une image contenant|^an image containing|description g[ée]n[ée]r[ée]e automatiquement/i.test(t)) { const s = document.createElement('span'); s.className = 'img-alt'; s.textContent = t; img.replaceWith(s); } else img.remove(); };
    shadow.querySelectorAll('img[data-cid]').forEach(img => {
      let cid = img.getAttribute('data-cid'); try { cid = decodeURIComponent(cid); } catch (e) {}
      cid = cid.replace(/[<>\s]/g, '').toLowerCase();
      const a = acc.att.find(x => x.cid && (x.cid.toLowerCase() === cid || x.cid.toLowerCase().split('@')[0] === cid.split('@')[0]));
      if (!a) { altOf(img); return; }
      fetcher(a).then(b64 => { img.addEventListener('error', () => altOf(img), { once: true }); img.src = 'data:' + (a.mime || 'image/png') + ';base64,' + b64; }).catch(() => altOf(img));
    });
    // image qui ne se charge pas : on affiche son texte (ex. « Alamo ») plutôt qu'un trou
    shadow.querySelectorAll('img:not([data-cid])').forEach(img => img.addEventListener('error', () => altOf(img), { once: true }));
    tools.innerHTML = (acc.html != null && !textOnly ? `<button data-t="mode">${readable ? 'Mise en forme d’origine' : 'Mode lisible'}</button>` : '') +
      (acc.html != null ? `<button data-t="text">${textOnly ? 'Version mise en page' : 'Texte seul'}</button>` : '') +
      (!showImages && shadow.querySelector('img[data-src]') ? '<button data-t="img">Afficher les images</button>' : '');
    $$('button', tools).forEach(b => b.onclick = () => { if (b.dataset.t === 'mode') readable = !readable; else if (b.dataset.t === 'text') textOnly = !textOnly; else showImages = true; draw(); });
  };
  shadow.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href');
    if (/^mailto:/i.test(href)) { const u = new URL(href); openComposeTo(decodeURIComponent(u.pathname), u.searchParams.get('subject') || ''); }
    else if (/^https?:/i.test(href)) window.open(href, '_blank', 'noopener');
  });
  draw();
  container.appendChild(body);
  container.appendChild(tools);
  // tout ce qui n'est pas réellement affiché dans le texte est montré : une photo marquée « intégrée » mais absente du texte
  // (fréquent avec l'iPhone ou Free) restait invisible partout
  const shown = a => a.cid && acc.html && !textOnly && acc.html.toLowerCase().includes('cid:' + a.cid.toLowerCase());
  const files = acc.att.filter(a => !shown(a));
  // photos jointes : affichées en grand sous le message, comme dans l'app Mail (jusqu'à 8 Mo chacune)
  const pics = files.filter(a => /^image\/(jpe?g|png|gif|webp|heic|heif)/i.test(a.mime || '') || /\.(jpe?g|png|gif|webp|heic)$/i.test(a.name || ''));
  if (pics.length) {
    const gal = document.createElement('div'); gal.className = 'msg-pics';
    pics.forEach(a => {
      const fig = document.createElement('button'); fig.type = 'button'; fig.className = 'msg-pic'; fig.setAttribute('aria-label', 'Ouvrir ' + (a.name || 'la photo'));
      fig.innerHTML = '<span class="loading">Chargement de la photo…</span>';
      if ((a.size || 0) <= 8e6) fetcher(a).then(d => { fig.innerHTML = ''; const im = document.createElement('img'); im.alt = a.name || 'photo'; im.src = 'data:' + (a.mime || 'image/jpeg') + ';base64,' + d; fig.appendChild(im); }).catch(() => { fig.innerHTML = '<span class="loading">Photo indisponible : touche « Ouvrir »</span>'; });
      else fig.innerHTML = '<span class="loading">Photo trop lourde pour l’aperçu : touche « Ouvrir »</span>';
      fig.onclick = () => openAttachment(fetcher, a, fig);
      gal.appendChild(fig);
    });
    container.appendChild(gal);
  }
  if (files.length) {
    const box = document.createElement('div');
    box.className = 'atts';
    box.innerHTML = `<div class="atts-h">📎 ${files.length} pièce${files.length > 1 ? 's' : ''} jointe${files.length > 1 ? 's' : ''}</div>`;
    const kind = a => { const n = (a.name || '').toLowerCase(), mt = (a.mime || '').toLowerCase(); if (/pdf/.test(mt) || n.endsWith('.pdf')) return ['PDF', 'PDF', 'pdf']; if (/^image\//.test(mt)) return ['IMG', 'Image', 'img']; if (/word|\.docx?$/.test(mt + n)) return ['DOC', 'Word', 'doc']; if (/sheet|excel|\.xlsx?$|\.csv$/.test(mt + n)) return ['XLS', 'Excel', 'xls']; if (/zip|compressed/.test(mt + n)) return ['ZIP', 'Archive', 'zip']; return [(n.split('.').pop() || 'FIC').slice(0, 4).toUpperCase(), 'Fichier', 'oth']; };
    files.forEach(a => {
      const [lab, type, cls] = kind(a);
      const c = document.createElement('div');
      c.className = 'attc';
      c.innerHTML = `<span class="thumb ${cls}">${esc(lab)}</span><span class="t"><b>${esc(a.name)}</b><small>${type} · ${esc(fmtSize(a.size))}</small></span><button class="btn">Ouvrir</button>${settings.dropbox && relayOn() ? `<button class="btn dbx-b" aria-label="Enregistrer dans Dropbox">${ICON.dropbox}</button>` : ''}`;
      const btn = $('button', c);
      const db = $('.dbx-b', c);
      // Dropbox : le relais reçoit où trouver la pièce jointe (Gmail : message + pièce ; Free : dossier + numéro)
      if (db) db.onclick = () => dbxSheet(a, pre ? Object.assign({}, pre.src, { idx: a.idx }) : { acc: 'gmail', mid: m.id, att: a.id }, pre ? pre.ctx || {} : { date: +m.internalDate, hints: (m.labelIds || []).map(id => (labelById(id) || {}).name).filter(Boolean).map(n => n.split('/').pop()) }, fetcher, db);
      btn.onclick = () => openAttachment(fetcher, a, btn);
      $('.t', c).onclick = () => btn.click();
      if (cls === 'img' && (a.size || 0) < 3e6) fetcher(a).then(d => { const th = $('.thumb', c); th.style.backgroundImage = `url(data:${a.mime || 'image/jpeg'};base64,${d})`; th.textContent = ''; }).catch(() => {});
      box.appendChild(c);
    });
    container.insertBefore(box, body);
  }
}

// L'appli est-elle en sombre ? (Réglages › Affichage, ou iPhone en mode sombre)
function isDarkUi() { return settings.theme === 'dark' || (settings.theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches); }
// Mise en page d'origine : le mail (souvent 600 px de large) est réduit pour tenir dans l'écran, comme Gmail
function fitWidth(shadow) {
  const box = shadow.querySelector('.mail'), fit = shadow.querySelector('.fit');
  if (!box || !fit) return;
  const go = () => {
    fit.style.zoom = '';
    const cs = getComputedStyle(box), w = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2, sw = fit.scrollWidth;
    if (w > 0 && sw > w + 4) fit.style.zoom = String(Math.max(0.45, w / sw));
  };
  requestAnimationFrame(go);
  shadow.querySelectorAll('img').forEach(i => { if (!i.complete) i.addEventListener('load', go, { once: true }); });
}
function bodyCss(readable, isText, darkOrig) {
  const base = `:host{display:block;contain:paint;overflow:hidden}
    .mail{word-wrap:break-word;overflow-wrap:anywhere}
    img{max-width:100%!important;height:auto!important}
    details{margin:12px 0}
    summary{display:inline-block;cursor:pointer;padding:8px 14px;border-radius:18px;border:1px dashed var(--line2);color:var(--muted);font-size:.72rem;list-style:none}
    summary::-webkit-details-marker{display:none}
    .img-alt{display:inline-block;padding:4px 10px;border:1px solid #8884;border-radius:8px;font-weight:700}`;
  if (readable || isText) return base + `
    .mail{color:var(--text);font-size:1rem;line-height:1.65;font-family:-apple-system,system-ui,sans-serif}
    .mail *{background:transparent!important;color:inherit!important;font-family:inherit!important;font-size:inherit!important;line-height:inherit!important;max-width:100%!important}
    .mail a{color:var(--accent)!important;text-decoration:underline}
    .mail summary{font-size:.72rem!important;color:var(--muted)!important}
    table,tbody,thead,tfoot,tr,td,th{display:block!important;width:auto!important;height:auto!important;border:0!important;padding:0!important}
    h1,h2,h3,h4{font-size:1.1em!important;font-weight:700;line-height:1.3!important;margin:.8em 0 .4em}
    p{margin:0 0 .8em}
    blockquote{margin:0 0 0 .2em;padding-left:.8em;border-left:3px solid var(--line2)}
    pre,.txt{white-space:pre-wrap;font-family:inherit!important;margin:0}
    hr{border:0;border-top:1px solid var(--line2)}`;
  return base + `
    .mail{background:#fff;color:#222;border-radius:10px;padding:10px 6px;font:16px/1.5 -apple-system,system-ui,sans-serif;overflow:hidden}
    .fit{display:block}
    summary{color:#555;border-color:#bbb}` + (darkOrig ? `
    .mail{background:#e9eaee;filter:invert(1) hue-rotate(180deg)}
    .mail img,.mail video,.mail [style*="background-image"],.mail [background]{filter:invert(1) hue-rotate(180deg)}
    .img-alt{filter:none}` : '');
}

function cleanHtml(html, readable, showImages) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,iframe,frame,frameset,object,embed,form,input,button,select,textarea,link,meta,base,noscript,title,svg,math').forEach(e => e.remove());
  doc.querySelectorAll('*').forEach(e => {
    Array.from(e.attributes).forEach(a => {
      const n = a.name.toLowerCase(), val = a.value.trim().toLowerCase();
      if (n.startsWith('on') || n === 'srcset' || n === 'formaction' || ((n === 'href' || n === 'src' || n === 'action' || n === 'background' || n === 'xlink:href') && /^(javascript|vbscript|data:text)/.test(val))) e.removeAttribute(a.name);
    });
  });
  doc.querySelectorAll('img').forEach(img => {
    const w = parseInt(img.getAttribute('width'), 10), h = parseInt(img.getAttribute('height'), 10);
    // pixels espions ; une image cachée mais avec une classe peut être le logo rendu visible par le style du mail
    if ((w && w <= 2) || (h && h <= 2) || (/display\s*:\s*none/i.test(img.getAttribute('style') || '') && !img.getAttribute('class'))) { img.remove(); return; }
    const src = img.getAttribute('src') || '';
    if (!/^(https?:|cid:|data:image\/)/i.test(src)) { img.remove(); return; }
    // l'iPhone bloque les images en http sur une page https : on passe en https
    if (/^http:/i.test(src)) img.setAttribute('src', 'https:' + src.slice(5));
    if (!showImages && /^https?:/i.test(src)) { img.setAttribute('data-src', src); img.removeAttribute('src'); img.setAttribute('alt', img.getAttribute('alt') || '[image]'); }
  });
  collapseQuotes(doc);
  if (readable) {
    doc.querySelectorAll('[data-hide]').forEach(e => e.remove());
    doc.querySelectorAll('style').forEach(e => e.remove());
    doc.querySelectorAll('*').forEach(e => ['style', 'class', 'bgcolor', 'color', 'face', 'size', 'width', 'height', 'background', 'align', 'valign', 'border', 'cellpadding', 'cellspacing'].forEach(a => e.removeAttribute(a)));
    doc.querySelectorAll('font,center,span:empty').forEach(e => { if (e.tagName !== 'SPAN') e.replaceWith(...e.childNodes); });
  } else {
    doc.querySelectorAll('style').forEach(s => { s.textContent = s.textContent.replace(/position\s*:\s*fixed/gi, 'position:static').replace(/@import[^;]+;/gi, ''); });
  }
  // les styles placés en tête du mail (règles qui montrent ou cachent un logo, par exemple) sont gardés
  if (!readable && doc.head && doc.body) Array.from(doc.head.querySelectorAll('style')).reverse().forEach(st => doc.body.insertBefore(st, doc.body.firstChild));
  doc.querySelectorAll('a[href]').forEach(a => { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer'); });
  return doc.body ? doc.body.innerHTML : '';
}
// Mode lisible : on affiche d'abord le mail avec son vrai style, hors de l'écran,
// pour savoir ce qu'il cache (texte technique, logo pour ordinateur) et ce qu'il montre (logo pour téléphone).
function markHidden(html) {
  let h;
  try {
    h = document.createElement('div');
    h.style.cssText = 'position:fixed;left:-10000px;top:0;width:' + Math.min(innerWidth || 390, 600) + 'px;pointer-events:none';
    document.body.appendChild(h);
    const sh = h.attachShadow({ mode: 'open' });
    sh.innerHTML = '<div class="mail">' + cleanHtml(html, false, false) + '</div>';
    sh.querySelectorAll('.mail *').forEach(e => {
      if (e.closest('details') || /^(STYLE|BR)$/.test(e.tagName)) return;
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || (cs.maxHeight === '0px' && cs.overflow === 'hidden')) e.setAttribute('data-hide', '1');
    });
    sh.querySelectorAll('img[data-src]').forEach(i => { i.setAttribute('src', i.getAttribute('data-src')); i.removeAttribute('data-src'); });
    return sh.querySelector('.mail').innerHTML;
  } catch (e) { return html; } finally { if (h) h.remove(); }
}
function collapseQuotes(doc) {
  const q = doc.querySelector('.gmail_quote, blockquote[type="cite"], #divRplyFwdMsg, #appendonsend, .moz-cite-prefix, div[style*="border-top:solid #E1E1E1"], div[style*="border-top: solid #E1E1E1"]');
  if (!q || !q.parentNode || q.closest('details')) return;
  const d = doc.createElement('details');
  const s = doc.createElement('summary');
  s.textContent = 'Afficher le message précédent';
  d.appendChild(s);
  const outlook = q.id === 'divRplyFwdMsg' || q.id === 'appendonsend' || /border-top/.test(q.getAttribute('style') || '');
  q.parentNode.insertBefore(d, q);
  if (outlook) { let n = q; while (n) { const nx = n.nextSibling; d.appendChild(n); n = nx; } }
  else d.appendChild(q);
}
function linkify(s) { return s.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, '<a href="$1">$1</a>'); }
function textToHtml(t) {
  const lines = t.replace(/\r\n/g, '\n').split('\n');
  let cut = lines.findIndex((l, i) => /^(Le .+ a écrit|On .+ wrote|-{2,}\s*(Original Message|Message d'origine|Message transféré)|De\s?:\s.+)/i.test(l.trim()) && lines.slice(i + 1).some(x => /^>/.test(x) || /^(Envoyé|Sent|Objet|Subject)\s?:/i.test(x)));
  const main = linkify(esc((cut > 0 ? lines.slice(0, cut) : lines).join('\n')));
  const quoted = cut > 0 ? `<details><summary>Afficher le message précédent</summary><div class="txt">${linkify(esc(lines.slice(cut).join('\n')))}</div></details>` : '';
  return `<div class="txt">${main}</div>${quoted}`;
}

const attCache = {};
async function attData(msgId, a) {
  if (a.data) return a.data.replace(/-/g, '+').replace(/_/g, '/');
  const k = msgId + a.id;
  if (!attCache[k]) attCache[k] = cachedFetch('att:' + msgId + ':' + a.id, () => api('messages/' + msgId + '/attachments/' + a.id).then(r => r.data.replace(/-/g, '+').replace(/_/g, '/')), 'att');
  return attCache[k];
}
async function openAttachment(fetcher, a, btn) {
  const label = btn.querySelector('.s') || btn; const old = label.textContent; label.textContent = '…';
  try {
    const b64 = await fetcher(a);
    const name = a.name || 'piece-jointe';
    const isPdf = /pdf/i.test(a.mime || '') || /\.pdf$/i.test(name);
    const isImg = !isPdf && (/^image\/(png|jpe?g|gif|webp|bmp|svg)/i.test(a.mime || '') || /\.(png|jpe?g|gif|webp|bmp)$/i.test(name));
    const type = isPdf ? 'application/pdf' : (a.mime || 'application/octet-stream');
    const blob = new Blob([b64ToBytes(b64)], { type });
    if (isPdf) await pdfViewer(blob, name);
    else if (isImg) { const url = URL.createObjectURL(blob); fileViewer(name, `<img src="${url}" alt="${esc(name)}">`, blob); setTimeout(() => URL.revokeObjectURL(url), 600000); }
    else shareFile(blob, name, true);
  } catch (e) { if (e.message !== 'auth') toast('Pièce jointe indisponible'); }
  label.textContent = old;
}
// Partager / enregistrer via la feuille de partage de l'iPhone (Fichiers, Mail, AirDrop…)
async function shareFile(blob, name, fallbackOpen) {
  const f = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = name; if (fallbackOpen) { link.target = '_blank'; link.rel = 'noopener'; }
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}
// Visionneuse plein écran (image ou PDF), avec Partager
function fileViewer(name, inner, blob) {
  const v = document.createElement('div'); v.className = 'fviewer';
  // 4.38 : Enregistrer (dans Fichiers) et Imprimer en direct, Partager pour le reste
  v.innerHTML = `<div class="fv-bar"><button class="fv-x" aria-label="Fermer">✕</button><b>${esc(name)}</b></div>
    <div class="fv-acts"><button class="fv-save">⬇︎ Enregistrer</button><button class="fv-print">🖨 Imprimer</button><button class="fv-share">Partager</button></div><div class="fv-body">${inner}</div>`;
  document.body.appendChild(v); document.body.style.overflow = 'hidden';
  const close = () => { v.remove(); document.body.style.overflow = ''; window.removeEventListener('hashchange', close); };
  $('.fv-x', v).onclick = close; window.addEventListener('hashchange', close);
  $('.fv-share', v).onclick = () => shareFile(blob, name);
  $('.fv-save', v).onclick = () => saveToFiles(blob, name);
  $('.fv-print', v).onclick = () => printViewer(v, name);
  return v;
}
/* Enregistrer dans l'app Fichiers : la feuille de partage de l'iPhone s'ouvre, il reste à toucher « Enregistrer dans Fichiers » */
async function saveToFiles(blob, name) {
  const f = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [f] })) {
    toast('Touche « Enregistrer dans Fichiers », puis choisis le dossier');
    try { await navigator.share({ files: [f] }); } catch (e) { if (e.name !== 'AbortError') toast('Enregistrement impossible : ' + e.message); }
    return;
  }
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 120000);
}
/* Imprimer : les pages affichées (PDF rendu ou image) partent à l'imprimante de l'iPhone (AirPrint) ;
   dans l'aperçu d'impression, « Partager » permet aussi de garder un PDF */
function printViewer(v, name) {
  const pages = [...v.querySelectorAll('.fv-body canvas.fv-page, .fv-body img')];
  if (!pages.length) { toast('Patiente, le document se charge…'); return; }
  let box = $('#print-file'); if (box) box.remove();
  box = document.createElement('div'); box.id = 'print-file';
  pages.forEach(p => { const img = document.createElement('img'); img.src = p.tagName === 'CANVAS' ? p.toDataURL('image/jpeg', 0.92) : p.src; img.alt = name; box.appendChild(img); });
  document.body.appendChild(box); document.body.classList.add('printing-file');
  const done = () => { document.body.classList.remove('printing-file'); box.remove(); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  const imgs = [...box.querySelectorAll('img')];
  Promise.all(imgs.map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))).then(() => setTimeout(() => { try { window.print(); } catch (e) { toast('Impression impossible ici'); } setTimeout(() => { if (document.body.classList.contains('printing-file')) done(); }, 60000); }, 200));
}
let pdfjsP = null;
const loadPdfjs = () => pdfjsP || (pdfjsP = new Promise((res, rej) => {
  const sc = document.createElement('script'); sc.src = 'vendor/pdf.min.js';
  sc.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js'; res(window.pdfjsLib); };
  sc.onerror = () => { pdfjsP = null; rej(new Error('Lecteur PDF indisponible (réseau)')); };
  document.head.appendChild(sc);
}));
async function pdfViewer(blob, name) {
  const v = fileViewer(name, '<div class="loading">Ouverture du PDF…</div>', blob);
  const body = $('.fv-body', v);
  try {
    const lib = await loadPdfjs();
    const doc = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
    body.innerHTML = '';
    const w = Math.min(body.clientWidth || innerWidth, 900) - 8, dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (let n = 1; n <= Math.min(doc.numPages, 60); n++) {
      if (!v.isConnected) return;
      const page = await doc.getPage(n);
      const vp0 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: (w / vp0.width) * dpr });
      const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; c.style.width = w + 'px'; c.className = 'fv-page';
      body.appendChild(c);
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    }
    if (doc.numPages > 60) body.insertAdjacentHTML('beforeend', '<p class="fhint" style="text-align:center">Les 60 premières pages sont affichées (et imprimées). « Enregistrer » ou « Partager » pour le document complet.</p>');
  } catch (e) { body.innerHTML = `<div class="empty">Impossible d’afficher ce PDF ici (${esc(e.message)}). Touche « Partager » pour l’ouvrir dans une autre app.</div>`; }
}

/* « J'attends une réponse » : le mail envoyé reste dans « En attente de réponse » (Aujourd'hui), avec une notification
   de relance au bout du délai choisi ; il en sort tout seul dès que la réponse arrive (vérifié par le relais) */
function waitOf(k) {
  return (LS.get('follows', { items: [] }).items || []).find(f => (k.threadId && f.threadId === k.threadId) || (k.messageId && f.messageId === k.messageId) || (k.uid && f.uid === k.uid && f.folder === k.folder)) || null;
}
async function loadFollows(force) {
  const c = LS.get('follows', null);
  if (c && !force && Date.now() - c.at < 120000) return c.items;
  if (!relayOn()) return [];
  const r = await rapi('/follows'); LS.set('follows', { at: Date.now(), items: r.items || [] }); return r.items || [];
}
function waitSheet(info, btn) {
  if (!relayOn()) { toast('Le suivi passe par ton relais : configure-le dans Réglages'); return; }
  const cur = waitOf(info);
  const day = d => new Date(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  openSheet(`<span class="grip"></span><h2>⏳ J’attends une réponse</h2>
    <p class="fhint" style="margin:0">${esc(info.to || info.toEmail || '')} · ${esc(info.subject || '')}</p>
    ${cur ? `<p style="margin:4px 0">${cur.done ? 'Relance envoyée, toujours sans réponse.' : 'Relance prévue ' + esc(day(cur.due)) + '.'} Le mail sort de la liste dès que la réponse arrive.</p>` : '<p class="fhint" style="margin:0">Le mail va tout de suite dans « En attente de réponse ». Je te préviens s’il n’y a pas de réponse au bout de :</p>'}
    <div class="wait-opts">${[[2, '2 jours'], [3, '3 jours'], [5, '5 jours'], [7, '1 semaine'], [14, '2 semaines']].map(([d, l]) => `<button class="btn" data-wd="${d}">${cur ? 'Relancer dans ' : ''}${l}</button>`).join('')}</div>
    <div style="display:grid;grid-template-columns:${cur ? '1fr 1fr' : '1fr'};gap:8px">${cur ? '<button class="btn danger" id="w-stop">Ne plus attendre</button>' : ''}<button class="btn" data-close>Fermer</button></div>`);
  const mark = on => { if (!btn) return; btn.classList.toggle('on', on); btn.innerHTML = ICON.clock + (on ? 'Attendue' : 'J’attends'); };
  $$('[data-wd]').forEach(b => b.onclick = async () => {
    const d = +b.dataset.wd; b.disabled = true;
    try {
      await rapi('/follow', { method: 'POST', body: Object.assign({}, info, { days: d, due: Date.now() + d * 864e5, manual: true }) });
      await loadFollows(true); LS.del('todayWait'); closeSheet(); mark(true);
      toast('En attente de réponse · relance ' + day(Date.now() + d * 864e5));
    } catch (e) { b.disabled = false; toast(e.message); }
  });
  const st = $('#w-stop'); if (st) st.onclick = async () => {
    try { await rapi('/follow/cancel', { method: 'POST', body: { id: cur.id } }); await loadFollows(true); LS.del('todayWait'); closeSheet(); mark(false); toast('Ne plus attendre : retiré'); }
    catch (e) { toast(e.message); }
  };
}
