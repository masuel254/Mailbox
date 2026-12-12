'use strict';
/* ---------- Rédaction ---------- */
function openCompose(mode, m, fm) {
  state.composeFrom = { mode, m, fm };
  location.hash = '#/compose?mode=' + mode;
}
function openComposeTo(to, subject) { state.composeFrom = { mode: 'new', to, subject }; location.hash = '#/compose?mode=new&t=' + Date.now(); }
function htmlText(html) {
  const d = new DOMParser().parseFromString(html.replace(/<(br|\/p|\/div|\/tr|\/h\d|\/li)[^>]*>/gi, '$&\n'), 'text/html');
  d.querySelectorAll('style,script').forEach(e => e.remove());
  return (d.body ? d.body.textContent : '').replace(/\n{3,}/g, '\n\n').trim();
}
function plainOf(m) {
  const acc = { html: null, text: null, att: [] };
  walkParts(m.payload, acc);
  if (acc.text) return acc.text;
  if (acc.html) {
    const d = new DOMParser().parseFromString(acc.html.replace(/<(br|\/p|\/div|\/tr|\/h\d|\/li)[^>]*>/gi, '$&\n'), 'text/html');
    d.querySelectorAll('style,script').forEach(e => e.remove());
    return (d.body ? d.body.textContent : '').replace(/\n{3,}/g, '\n\n').trim();
  }
  return decodeEntities(m.snippet || '');
}
function renderCompose(params) {
  const src = state.composeFrom || {};
  const mode = params.get('mode') || 'new';
  // Nouveau mail : chaque brouillon a son propre numéro (plusieurs brouillons possibles en même temps)
  let dId = params.get('d');
  if (mode === 'new' && !dId) { dId = 'n' + Date.now(); try { params.set('d', dId); history.replaceState(history.state, '', '#/compose?' + params.toString()); } catch (e) {} }
  const m = src.m;
  const fm = src.fm;
  let to = src.to || '', cc = '', subject = src.subject || '', body = '', threadId = null, inReplyTo = '', references = '', fwdAtts = [], fetchAtt = a => attData(m.id, a);
  const gd = src.gdraft || null;
  if (gd) { to = gd.to || ''; cc = gd.cc || ''; subject = gd.subject || ''; body = gd.body || ''; threadId = gd.threadId || null; inReplyTo = gd.inReplyTo || ''; references = gd.references || ''; }
  // Réponse : l'ancien mail n'est plus dans la zone de texte, il est replié dessous et ajouté à l'envoi
  let quote = '';
  if (fm && mode !== 'new') {
    const subj = fm.subject;
    const date = fmtDate(fm.date, true);
    const original = fm.text || htmlText(fm.html || '');
    if (mode === 'fwd') {
      subject = /^(tr|fwd?)\s*:/i.test(subj) ? subj : 'Tr: ' + subj;
      body = `\n\n---------- Message transféré ----------\nDe : ${fm.fromRaw}\nDate : ${date}\nObjet : ${subj}\nÀ : ${fm.to}\n\n${cleanQuoted(original)}`;
      fwdAtts = fm.attachments || [];
      fetchAtt = a => a.data ? Promise.resolve(a.data) : rapi('/free/attachment?' + new URLSearchParams({ folder: fm.folder, uid: fm.uid, idx: a.idx })).then(r => r.data);
    } else {
      subject = /^re\s*:/i.test(subj) ? subj : 'Re: ' + subj;
      to = fm.replyTo || fm.fromRaw;
      // Relancer mon propre mail : mêmes destinataires, même adresse d'envoi (Free), il ne reste que le texte à écrire
      if (mode === 'relance') { to = fm.to || ''; cc = fm.cc || ''; }
      if (mode === 'all') {
        const seen = new Set(splitAddrs(to).map(a => parseAddr(a).email.toLowerCase()));
        cc = splitAddrs(fm.to + ',' + fm.cc).filter(a => { const e = parseAddr(a).email.toLowerCase(); if (!e || seen.has(e) || isMe(e)) return false; seen.add(e); return true; }).join(', ');
      }
      inReplyTo = fm.messageId;
      references = ((fm.references || '') + ' ' + fm.messageId).trim();
      quote = (mode === 'relance' ? `\n\nMon message du ${date} :\n` : `\n\nLe ${date}, ${fm.from.name || fm.from.email} a écrit :\n`) + cleanQuoted(original).split('\n').map(l => '> ' + l).join('\n');
    }
  }
  if (m && mode !== 'new') {
    const subj = hdr(m, 'Subject');
    const from = hdr(m, 'From'), replyTo = hdr(m, 'Reply-To');
    const fromMe = isMe(parseAddr(from).email);
    const date = fmtDate(+m.internalDate, true);
    const original = plainOf(m);
    if (mode === 'fwd') {
      subject = /^(tr|fwd?)\s*:/i.test(subj) ? subj : 'Tr: ' + subj;
      body = `\n\n---------- Message transféré ----------\nDe : ${from}\nDate : ${date}\nObjet : ${subj}\nÀ : ${hdr(m, 'To')}\n\n${cleanQuoted(original)}`;
      const acc = { html: null, text: null, att: [] }; walkParts(m.payload, acc); fwdAtts = acc.att;
    } else {
      subject = /^re\s*:/i.test(subj) ? subj : 'Re: ' + subj;
      to = fromMe ? hdr(m, 'To') : (replyTo || from);
      if (mode === 'relance') { to = hdr(m, 'To'); cc = hdr(m, 'Cc'); }
      if (mode === 'all') {
        const seen = new Set(splitAddrs(to).map(a => parseAddr(a).email.toLowerCase()));
        cc = splitAddrs(hdr(m, 'To') + ',' + hdr(m, 'Cc')).filter(a => { const e = parseAddr(a).email.toLowerCase(); if (!e || seen.has(e) || isMe(e)) return false; seen.add(e); return true; }).join(', ');
      }
      threadId = m.threadId;
      inReplyTo = hdr(m, 'Message-ID') || hdr(m, 'Message-Id');
      references = ((hdr(m, 'References') || '') + ' ' + inReplyTo).trim();
      quote = (mode === 'relance' ? `\n\nMon message du ${date} :\n` : `\n\nLe ${date}, ${parseAddr(from).name} a écrit :\n`) + cleanQuoted(original).split('\n').map(l => '> ' + l).join('\n');
    }
  }
  if (src.prefill) body = src.prefill + body;
  // Signature (Réglages) : ajoutée au-dessus de la citation
  const sigOf = a => String((a === 'free' ? settings.sigFree : settings.sigGmail) || '').trim();
  const startAcc = fm ? 'free' : 'gmail';
  if (sigOf(startAcc) && !src.prefill && !gd) body = '\n\n' + sigOf(startAcc) + body;
  const title = mode === 'fwd' ? 'Transférer' : mode === 'new' ? 'Nouveau message' : mode === 'relance' ? 'Relancer' : 'Répondre';
  $('#view').innerHTML = `
    <div class="top c-stick ${settings.ai ? 'c-top3' : ''}"><a class="back" href="#" id="back" aria-label="Fermer (le brouillon est gardé)">${ICON.back}Fermer</a><h1 style="text-align:center;font-size:1.1rem">${esc(title)}</h1><span style="display:flex;gap:8px;align-items:center"><button type="button" class="c-optb" id="c-opt" aria-label="Options d’envoi" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg><span class="bd" id="c-optn" hidden></span></button>${settings.ai ? `<button type="button" class="c-optb c-aib" id="c-ai" aria-label="Rédiger avec l’IA" aria-expanded="false">${ICON.spark}</button>` : ''}<button class="btn primary" id="send" style="height:44px">${ICON.send}Envoyer</button></span></div>
    <div class="c-optbox card" id="c-optbox">
      <label class="c-sw"><span class="ic">✓✓</span><span class="tx"><b>Accusé de lecture</b><small>Le destinataire choisit de le renvoyer ou non</small></span><input type="checkbox" id="c-read"><span class="tg" aria-hidden="true"></span></label>
      <label class="c-sw" id="c-dsn-l"><span class="ic">📬</span><span class="tx"><b>Accusé de réception</b><small id="c-dsn-h">Depuis Free seulement</small></span><input type="checkbox" id="c-dsn"><span class="tg" aria-hidden="true"></span></label>
      <button type="button" class="c-sw c-later-row" id="c-later"><span class="ic">⏰</span><span class="tx"><b>Envoyer plus tard</b><small>Le mail part tout seul à l’heure choisie</small></span><span class="val" id="c-later-v">Maintenant ›</span></button>
      <label class="c-sw"><span class="ic">🔔</span><span class="tx"><b>Relance si pas de réponse</b><small>Je te préviens si personne ne répond</small></span><select id="c-follow"><option value="0">Non</option><option value="2">2 jours</option><option value="3">3 jours</option><option value="5">5 jours</option><option value="7">1 semaine</option></select></label>
    </div>
    ${settings.ai ? `<div class="c-optbox c-aibox card" id="c-aibox">
      <div class="ai-h">${ICON.spark}<b>Rédiger avec l’IA</b></div>
      <div class="ai-cfg"><textarea id="ai-int" rows="2" placeholder="${mode === 'new' ? 'Ce que tu veux dire (facultatif) : ex. demander un devis pour l’élagage, dispo samedi' : 'Ta consigne (facultatif) : ex. oui pour jeudi mais pas avant 10 h'}"></textarea>
      <div class="ai-chips">${(mode === 'new' ? ['Demande de devis', 'Relance', 'Réclamation', 'Prise de rendez-vous', 'Remerciement'] : mode === 'fwd' ? ['Pour info', 'Peux-tu t’en occuper ?', 'Ton avis ?'] : mode === 'relance' ? ['Relance polie', 'Relance ferme', 'Toujours d’actualité ?', 'Je reste disponible'] : ['Accepter', 'Refuser poliment', 'Demander une précision', 'Remercier', 'Reporter']).map(x => `<button type="button" class="ai-chip" data-chip="${esc(x)}">${esc(x)}</button>`).join('')}</div>
      <div class="ai-sel"><label>Ton<select id="ai-tone"><option>Cordial</option><option>Formel</option><option>Amical</option><option>Ferme</option></select></label><label>Longueur<select id="ai-len"><option>Courte</option><option>Moyenne</option><option>Détaillée</option></select></label></div>
      <button type="button" class="btn primary" id="ai-go">Rédiger</button>
      <button type="button" class="linkish" id="ai-fresh" hidden>Ignorer mon texte et repartir de zéro</button></div>
      <div class="ai-adj" id="ai-adj" hidden><button type="button" class="btn" data-adj="autre">↻ Autre version</button><button type="button" class="btn" data-adj="court">Plus court</button><button type="button" class="btn" data-adj="formel">Plus formel</button><button type="button" class="btn" data-adj="undo">✕ Annuler</button><button type="button" class="btn ai-edit" id="ai-edit">✎ Changer la consigne</button></div>
      <p class="fhint" style="margin:6px 2px 2px">Le texte du mail part chez l’IA seulement quand tu appuies sur un bouton.</p>
    </div>` : ''}
    <form class="compose card" id="cform" style="gap:0">
      ${freeOn() ? `<div class="row"><label for="c-from">De</label><select id="c-from" style="flex:1;height:50px;border:none;background:transparent;font-size:1rem;color:var(--text)"><option value="gmail" ${fm ? '' : 'selected'}>${esc(settings.email || 'Gmail')}</option><option value="free" ${fm ? 'selected' : ''}>${esc(settings.freeEmail)}</option></select></div>` : ''}
      <div class="row"><label for="c-to">À</label><textarea id="c-to" class="c-addr" rows="1" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false">${esc(to)}</textarea><button type="button" class="c-book" id="c-book" aria-label="Choisir dans mes contacts"><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4.5-6 8-6s7 2 8 6"/></svg></button></div>
      <div class="row c-ccrow"><button type="button" class="c-ccsum" id="c-ccsum" aria-expanded="false"></button></div>
      <div class="c-ccbox" id="c-ccbox">
      <div class="row" id="row-cc"><label for="c-cc">Copie<small>Cc</small></label><textarea id="c-cc" class="c-addr" rows="1" inputmode="email" autocapitalize="off" spellcheck="false">${esc(cc)}</textarea></div>
      <div class="row" id="row-bcc"><label for="c-bcc">Copie cachée<small>Cci</small></label><textarea id="c-bcc" class="c-addr" rows="1" inputmode="email" autocapitalize="off" spellcheck="false"></textarea></div>
      <p class="fhint" style="margin:2px 4px 6px">Copie cachée : ces personnes reçoivent le mail, mais les autres destinataires ne le savent pas.</p>
      </div>
      <div class="row"><label for="c-subj">Objet</label><input id="c-subj" type="text" value="${esc(subject)}"></div>
      ${fwdAtts.length ? `<div class="row" style="flex-wrap:wrap;padding:8px 4px">${fwdAtts.map(a => `<span class="chip">${ICON.clip} ${esc(a.name)}</span>`).join(' ')}</div>` : ''}
      <div class="row att-row"><button type="button" class="btn" id="c-att">${ICON.clip}Joindre une photo ou un fichier</button><input type="file" id="c-file" multiple hidden></div>
      <div class="att-list" id="c-atts" hidden></div>
      <label for="c-body" class="sr">Message</label>
      <div class="c-fmt" id="c-fmt" role="toolbar" aria-label="Mise en forme"><button type="button" data-cmd="bold" aria-label="Gras"><b>G</b></button><button type="button" data-cmd="italic" aria-label="Italique"><i>I</i></button><button type="button" data-cmd="insertUnorderedList" aria-label="Liste à puces">• Liste</button><button type="button" data-cmd="link" aria-label="Lien">🔗 Lien</button><button type="button" data-cmd="tpl" aria-label="Modèles">📄 Modèles</button></div>
      <textarea id="c-body"></textarea>
      ${quote ? `<button type="button" class="c-quote" id="c-quote" aria-expanded="false">Message d’origine<span>›</span></button><div class="c-qbox" id="c-qbox" hidden>${esc(quote.replace(/^\n+/, '').replace(/^> ?/gm, ''))}</div>` : ''}
    </form>
    <p class="fhint" id="c-draft-h" style="margin:6px 4px 0"></p>`;
  { const others = mode === 'new' ? draftList().filter(d => !d.key.endsWith(':' + dId)) : []; if (others.length) {
    // bandeau : voir les brouillons, ou les supprimer d'ici sans ouvrir l'écran Brouillons
    const bar = document.createElement('div'); bar.className = 'dr-bar';
    bar.innerHTML = `${ICON.pen}<span>${others.length} brouillon${others.length > 1 ? 's' : ''} en cours</span><button type="button" class="dr-x">${others.length > 1 ? 'Tout supprimer' : 'Supprimer'}</button><a href="#/drafts">Voir ›</a>`;
    $('#cform').before(bar);
    $('.dr-x', bar).onclick = async () => {
      const one = others.length === 1, d0 = others[0];
      const what = one ? '« ' + (d0.subject || d0.orig || String(d0.body || '').trim().slice(0, 40) || 'sans objet') + ' »' : 'les ' + others.length + ' brouillons';
      if (!(await askConfirm('Supprimer ' + what + ' ?', 'Supprimer'))) return;
      others.forEach(d => { LS.del(d.key); if (d.gid) api('drafts/' + d.gid, { method: 'DELETE' }).catch(() => {}); }); bar.remove(); paintDraftBadge(); toast(one ? 'Brouillon supprimé' : 'Brouillons supprimés');
    };
  } }
  const ta = richBody($('#c-body'));
  const added = [];
  ta.value = body;
  if ($('#c-quote')) $('#c-quote').onclick = () => { const b = $('#c-qbox'), o = b.hidden; b.hidden = !o; $('#c-quote').setAttribute('aria-expanded', String(o)); };
  // Brouillon enregistré sur l'iPhone à chaque frappe : rien n'est perdu si l'appli se ferme
  const dKey = 'draft:' + mode + ':' + (mode === 'new' ? dId : (threadId || (fm ? fm.folder + '/' + fm.uid : '') || (m ? m.id : '') || 'new'));
  // Où rouvrir ce brouillon depuis l'écran Brouillons
  const back = mode === 'new' ? '#/compose?mode=new&d=' + dId : m ? '#/thread/' + encodeURIComponent(m.threadId || m.id) : fm ? '#/free/' + encodeURIComponent(fm.folder) + '/' + fm.uid : '';
  const gDraft = { id: (gd && gd.id) || null, busy: false };
  const snap = () => ({ to: $('#c-to').value, cc: $('#c-cc').value, bcc: $('#c-bcc').value, subject: $('#c-subj').value, body: ta.value, from: $('#c-from') ? $('#c-from').value : 'gmail', at: Date.now(), mode, back, gid: gDraft.id, gthread: threadId, irt: inReplyTo, refs: references, orig: (m ? hdr(m, 'Subject') : fm ? fm.subject : '') || '' });
  const initial = JSON.stringify(Object.assign(snap(), { at: 0 }));
  const dirty = () => JSON.stringify(Object.assign(snap(), { at: 0 })) !== initial || added.length;
  let dT = null;
  const saveDraft = () => { clearTimeout(dT); dT = setTimeout(() => { if (!dirty()) return; LS.set(dKey, snap()); const h = $('#c-draft-h'); if (h) h.textContent = 'Brouillon enregistré à ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); }, 700); };
  const dropDraft = () => { clearTimeout(dT); clearTimeout(gT); LS.del(dKey); if (gDraft.id) { const id = gDraft.id; gDraft.id = null; api('drafts/' + id, { method: 'DELETE' }).catch(() => {}); } };
  // Brouillon aussi chez Gmail (retrouvé sur l'ordinateur), quelques secondes après la dernière frappe ; pièces jointes comprises jusqu'à 8 Mo
  let gT = null;
  const gBuild = () => {
    if (!document.body.contains(ta) || ($('#c-from') && $('#c-from').value === 'free') || !dirty()) return null;
    const attSize = added.reduce((n, a) => n + (a.b64 || '').length, 0);
    const o = { to: splitAddrs($('#c-to').value).join(', '), cc: splitAddrs($('#c-cc').value).join(', '), bcc: splitAddrs($('#c-bcc').value).join(', '), subject: $('#c-subj').value, body: plainOfRich(ta.value).replace(/\s+$/, '') + quote, html: ta.html() + quoteHtml(quote), inReplyTo, references };
    if (added.length && attSize < 11e6) o.attachments = added.map(a => ({ name: a.name, mime: a.mime, b64: a.b64 }));
    return Object.assign({ raw: buildRaw(o) }, threadId ? { threadId } : {});
  };
  const gUpload = async message => {
    if (gDraft.busy) { gDraft.next = message; return; }
    gDraft.busy = true;
    try {
      if (gDraft.id) { try { await api('drafts/' + gDraft.id, { method: 'PUT', body: { id: gDraft.id, message } }); } catch (e) { if (/404|not found/i.test(e.message)) gDraft.id = null; else throw e; } }
      if (!gDraft.id) { const r = await api('drafts', { method: 'POST', body: { message } }); gDraft.id = r && r.id; }
      const cur = LS.get(dKey, null); if (cur) { cur.gid = gDraft.id; LS.set(dKey, cur); }
    } catch (e) {} finally { gDraft.busy = false; if (gDraft.next) { const n = gDraft.next; gDraft.next = null; gUpload(n); } }
  };
  const gSync = () => { clearTimeout(gT); gT = setTimeout(() => { const msg = gBuild(); if (msg) gUpload(msg); }, 4000); };
  const gFlush = () => { clearTimeout(gT); const msg = gBuild(); if (msg) gUpload(msg); };
  const old = gd ? null : LS.get(dKey, null);
  if (old && Date.now() - old.at < 14 * 864e5 && (old.body !== body || old.to !== to)) {
    $('#c-to').value = old.to || ''; $('#c-cc').value = old.cc || ''; $('#c-bcc').value = old.bcc || ''; $('#c-subj').value = old.subject || ''; ta.value = old.body || ''; if (quote) { const qi = ta.value.search(/\n*(Le [^\n]* a écrit|Mon message du [^\n]*) :\n>/); if (qi >= 0) ta.value = ta.value.slice(0, qi); }

    if (old.from && $('#c-from')) $('#c-from').value = old.from;
    if (old.gid) gDraft.id = old.gid;
    toast('Brouillon du ' + new Date(old.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) + ' restauré', { label: 'Repartir de zéro', run: () => { dropDraft(); renderCompose(params); } });
  }
  ['#c-to', '#c-cc', '#c-bcc', '#c-subj'].forEach(s => $(s).addEventListener('input', saveDraft)); ta.addEventListener('input', saveDraft);
  ['#c-to', '#c-cc', '#c-bcc', '#c-subj'].forEach(s => $(s).addEventListener('input', gSync)); ta.addEventListener('input', gSync);
  // Changer d'expéditeur échange la signature
  if ($('#c-from')) $('#c-from').onchange = e => { const a = e.target.value, b = a === 'free' ? 'gmail' : 'free'; if (sigOf(b) && ta.value.includes(sigOf(b))) ta.value = ta.value.replace(sigOf(b), sigOf(a)); else if (sigOf(a) && !ta.value.includes(sigOf(a))) { const qi = ta.value.search(/\n\nLe .* a écrit :\n|\n\n---------- Message transféré/); ta.value = qi >= 0 ? ta.value.slice(0, qi) + '\n\n' + sigOf(a) + ta.value.slice(qi) : ta.value.replace(/\s*$/, '') + '\n\n' + sigOf(a); } saveDraft(); };
  ['#c-to', '#c-cc', '#c-bcc'].forEach(s => addrSuggest($(s), saveDraft));
  // Envoi programmé
  let laterAt = 0;
  const laterBtn = $('#c-later');
  const setLater = at => { laterAt = at; $('#c-later-v').textContent = at ? new Date(at).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }) + ' à ' + new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) + ' ✕' : 'Maintenant ›'; if (typeof optN === 'function') optN(); laterBtn.classList.toggle('on', !!at); $('#send').lastChild.textContent = at ? 'Programmer' : 'Envoyer'; };
  laterBtn.onclick = () => {
    if (!relayOn()) { toast('L’envoi programmé passe par ton relais : configure-le dans Réglages'); return; }
    if (laterAt) { setLater(0); return; }
    const q = quickDates();
    openSheet(`<span class="grip"></span><h2>Envoyer plus tard</h2><p class="fhint" style="margin:0">Le mail attend sur ton serveur et part tout seul, même iPhone éteint.</p>
      <div class="qd">${q.map((x, i) => `<button class="btn" data-q="${i}">${esc(x[0])}<small>${esc(x[1].toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }))}</small></button>`).join('')}</div>
      <label class="f">Ou une date précise<input type="datetime-local" id="cl-at"></label>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><button class="btn" data-close>Annuler</button><button class="btn primary" id="cl-ok">Choisir</button></div>`);
    const pick = at => { if (!at || at < Date.now() + 60000) { toast('Choisis un moment dans le futur'); return; } closeSheet(); setLater(at); };
    $$('[data-q]').forEach(b => b.onclick = () => pick(q[+b.dataset.q][1].getTime()));
    $('#cl-ok').onclick = () => pick(new Date($('#cl-at').value).getTime());
  };
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.max(ta.scrollHeight, window.innerHeight * 0.45) + 'px'; };
  ta.addEventListener('input', grow); grow();
  setTimeout(() => { if (!to) $('#c-to').focus(); else { ta.focus(); ta.setSelectionRange(0, 0); } }, 50);
  // Retour : le brouillon reste enregistré (pas de question), avec un « Supprimer » dans le bandeau
  $('#back').onclick = e => { e.preventDefault(); if (dirty()) { clearTimeout(dT); LS.set(dKey, snap()); gFlush(); toast('Brouillon enregistré', { label: 'Supprimer', run: () => { dropDraft(); toast('Brouillon supprimé'); } }); } else dropDraft(); goBack(); };
  $('#c-book').onclick = () => contactPicker($('#c-to'), saveDraft);
  // Copie / copie cachée : chacune son bouton, bien nommée
  // Copie / copie cachée : une ligne résumé (initiales de chacun, même replié) ; un appui ouvre, un second referme
  const ccSum = () => {
    const ini = sel => splitAddrs($(sel).value).map(parseAddr).filter(a => a.email).map(a => `<span class="av" title="${esc(a.name || a.email)}">${esc(initials(a.name && a.name !== a.email ? a.name : a.email.split('@')[0]))}</span>`);
    const c = ini('#c-cc'), b = ini('#c-bcc'), open = $('#c-ccbox').classList.contains('op');
    const grp = l => `<span class="avs">${l.slice(0, 4).join('')}${l.length > 4 ? `<span class="av more">+${l.length - 4}</span>` : ''}</span>`;
    const html = (c.length || b.length ? `${c.length ? `<span class="k">Copie</span>${grp(c)}` : ''}${b.length ? `<span class="k">Cachée</span>${grp(b)}<span class="eye" aria-label="copie cachée">${ICON_EYE_OFF}</span>` : ''}` : (open ? '<span class="k">Copie, copie cachée</span>' : '<span class="cc-plus" aria-hidden="true">+</span><span class="k cc-add">Ajouter Copie / Cachée</span>'))
      // accordéon bien visible (4.37.9) : « Ouvrir / Masquer » + flèche dans un rond
      + `<span class="cc-tog">${open ? 'Masquer' : 'Ouvrir'}<span class="cc-ring" aria-hidden="true"><span class="chev ${open ? 'up' : ''}"></span></span></span>`;
    if ($('#c-ccsum').innerHTML !== html) $('#c-ccsum').innerHTML = html;
    $('#c-ccsum').setAttribute('aria-expanded', open);
  };
  $('#c-ccsum').onclick = () => { const o = $('#c-ccbox').classList.toggle('op'); ccSum(); if (o) setTimeout(() => ($('#c-cc').value ? $('#c-bcc') : $('#c-cc')).focus(), 260); else { const a = document.activeElement; if (a && a.closest && a.closest('#c-ccbox')) a.blur(); } };
  ['#c-cc', '#c-bcc'].forEach(x => { $(x).addEventListener('input', ccSum); $(x).addEventListener('blur', ccSum); });
  ccSum();
  // Plusieurs destinataires : un par ligne, tous visibles
  $$('.c-addr').forEach(el => {
    if (el.dataset.chips) return;  // champs à pastilles (4.34) : mise en forme gérée par addrSuggest
    const fit = () => { el.style.height = 'auto'; el.style.height = Math.max(50, el.scrollHeight) + 'px'; };
    const fmt = () => {
      const v = el.value, end = el.selectionStart >= v.length - 1, parts = splitAddrs(v);
      const tail = /[,;\n]\s*$/.test(v) ? ',\n' : '';
      const nv = parts.join(',\n') + tail;
      if (nv !== v && end) { el.value = nv; el.selectionStart = el.selectionEnd = nv.length; }
      fit();
    };
    el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); el.value = el.value.replace(/[,;\s]*$/, '') + ',\n'; fit(); el.dispatchEvent(new Event('input')); } });
    el.addEventListener('input', fmt); el.addEventListener('blur', () => { el.value = splitAddrs(el.value).join(',\n'); fit(); });
    setTimeout(() => { if (el.value) el.value = splitAddrs(el.value).join(',\n'); fit(); }, 0);
  });
  // Accusés : la lecture se demande partout ; la réception (DSN) seulement en envoyant depuis Free (Gmail ne le permet pas)
  // Options d'envoi (bouton à côté d'Envoyer) : pastille = nombre d'options actives
  var optN = () => { const n = [$('#c-read').checked, $('#c-dsn').checked, +$('#c-follow').value > 0, !!laterAt].filter(Boolean).length; $('#c-optn').hidden = !n; $('#c-optn').textContent = n; $('#c-opt').classList.toggle('on', !!n); };
  $('#c-opt').onclick = () => { const o = $('#c-optbox').classList.toggle('op'); if (o && scrollY > 60) scrollTo(0, 0); $('#c-opt').setAttribute('aria-expanded', o); };
  const syncRR = () => { const fr = $('#c-from') && $('#c-from').value === 'free'; if (!fr) $('#c-dsn').checked = false; $('#c-dsn-l').classList.toggle('off', !fr); $('#c-dsn-h').textContent = fr ? 'Le serveur te confirme la remise du mail' : 'Depuis Free seulement : Gmail ne le permet pas'; optN(); };
  $('#c-dsn').addEventListener('change', () => { if ($('#c-dsn').checked && !($('#c-from') && $('#c-from').value === 'free')) { $('#c-dsn').checked = false; toast(freeOn() ? 'Gmail ne permet pas l’accusé de réception : choisis ton adresse Free dans « De »' : 'Gmail ne permet pas l’accusé de réception'); } optN(); });
  ['#c-read', '#c-follow'].forEach(x => $(x).addEventListener('change', optN));
  if ($('#c-from')) $('#c-from').addEventListener('change', syncRR); syncRR();
  // ---------- Rédaction avec l'IA (bouton ✨ à côté d'Envoyer) ----------
  if (settings.ai && $('#c-ai')) {
    const box = $('#c-aibox'), btn = $('#c-ai');
    const openAi = o => { if (o && scrollY > 60) scrollTo(0, 0); box.classList.toggle('op', o); btn.setAttribute('aria-expanded', o); btn.classList.toggle('on', o); if (o) { $('#c-optbox').classList.remove('op'); $('#c-opt').setAttribute('aria-expanded', false); } };
    btn.onclick = () => openAi(!box.classList.contains('op'));
    $('#c-opt').addEventListener('click', () => { if ($('#c-optbox').classList.contains('op')) openAi(false); });
    // le mail se découpe en : mon texte | signature + citation (jamais touchées par l'IA)
    const acc = () => ($('#c-from') && $('#c-from').value) || startAcc;
    const cut = () => { const v = ta.value, sg = sigOf(acc()); let i = v.search(/\n*Le [^\n]* a écrit :\n|\n*---------- Message transféré/); if (i < 0) i = v.length; if (sg) { const j = v.indexOf(sg); if (j >= 0 && j < i) i = j; } return { head: v.slice(0, i).trim(), tail: v.slice(i).replace(/^\n*/, '') }; };
    const orig = () => { try { return (fm ? (fm.text || htmlText(fm.html || '')) : m ? plainOf(m) : '').slice(0, 8000); } catch (e) { return ''; } };
    let before = null, lastAI = '', lastBody = null;
    const fresh = $('#ai-fresh');
    const syncBtn = () => { const has = !!cut().head && ta.value !== lastBody; if (!$('#ai-go').disabled) $('#ai-go').textContent = has ? 'Mettre au propre mon texte' : 'Rédiger'; fresh.hidden = !has; };
    ta.addEventListener('input', syncBtn); syncBtn();
    $$('[data-chip]', box).forEach(c => c.onclick = () => { const on = !c.classList.contains('on'); $$('[data-chip]', box).forEach(x => x.classList.remove('on')); c.classList.toggle('on', on); });
    const run = async (o) => {
      const go = $('#ai-go'), lbl = go.textContent; go.disabled = true; go.textContent = 'L’IA rédige…'; $$('[data-adj]', box).forEach(x => x.disabled = true);
      const c = cut(), chip = (box.querySelector('[data-chip].on') || {}).dataset;
      try {
        const r = await rapi('/ai/write', { method: 'POST', body: Object.assign({
          mode: mode === 'relance' ? 'reply' : mode, to: $('#c-to').value, subject: $('#c-subj').value, original: mode === 'new' ? '' : orig(),
          draft: o.fresh ? '' : (o.adjust ? lastAI : c.head), intent: [mode === 'relance' ? 'C’est une relance : le mail cité est le mien, envoyé et resté sans réponse' : '', chip && chip.chip, $('#ai-int').value.trim()].filter(Boolean).join('. '),
          tone: $('#ai-tone').value, length: $('#ai-len').value, signed: !!sigOf(acc()), today: new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        }, o.adjust ? { adjust: o.adjust } : {}) });
        const txt = String(r.body || '').trim(); if (!txt) throw new Error('aucun texte, reformule la consigne');
        if (before === null || ta.value !== lastBody) before = ta.value;
        ta.value = txt + '\n\n' + c.tail; lastAI = txt; lastBody = ta.value;
        if (r.subject && !$('#c-subj').value.trim()) $('#c-subj').value = String(r.subject).slice(0, 120);
        grow(); saveDraft(); $('#ai-adj').hidden = false; box.classList.add('done'); ta.scrollIntoView({ block: 'nearest' });
      } catch (e) { toast('IA : ' + e.message); }
      go.disabled = false; go.textContent = lbl; $$('[data-adj]', box).forEach(x => x.disabled = false); syncBtn();
    };
    $('#ai-go').onclick = () => run({});
    $('#ai-edit').onclick = () => { box.classList.remove('done'); $('#ai-adj').hidden = true; syncBtn(); };
    fresh.onclick = () => run({ fresh: 1 });
    $$('[data-adj]', box).forEach(b => b.onclick = () => {
      if (b.dataset.adj === 'undo') { if (before !== null) { ta.value = before; before = null; lastBody = null; grow(); saveDraft(); syncBtn(); } $('#ai-adj').hidden = true; box.classList.remove('done'); return; }
      run({ adjust: b.dataset.adj });
    });
    if (src.ai) { delete src.ai; setTimeout(() => openAi(true), 80); }
  }
  // identifiant unique du message : un même mail ne part jamais deux fois, même après une coupure réseau
  const msgId = '<mb.' + Date.now().toString(36) + '.' + Math.random().toString(36).slice(2, 10) + '@' + (String(settings.email || 'gmail.com').split('@')[1] || 'gmail.com') + '>';
  // Pièces jointes ajoutées depuis l'iPhone (Photothèque, appareil photo, Fichiers)
  const MAX_ATT = 20 * 1048576;
  const drawAtts = () => {
    const box = $('#c-atts');
    box.hidden = !added.length;
    box.innerHTML = added.map((a, i) => `<span class="att-chip">${ICON.clip}<span class="att-n">${esc(a.name)}</span><span class="att-s">${fmtMo(a.size)}</span><button type="button" data-rm="${i}" aria-label="Retirer ${esc(a.name)}">×</button></span>`).join('');
    $$('[data-rm]', box).forEach(b => b.onclick = () => { added.splice(+b.dataset.rm, 1); drawAtts(); });
  };
  const readB64 = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(f); });
  $('#c-att').onclick = () => $('#c-file').click();
  $('#c-file').onchange = async e => {
    const files = [...e.target.files]; e.target.value = '';
    for (const f of files) {
      const total = added.reduce((x, a) => x + a.size, 0) + fwdAtts.reduce((x, a) => x + (a.size || 0), 0);
      if (total + f.size > MAX_ATT) { toast('Trop lourd : 20 Mo maximum de pièces jointes par mail'); break; }
      try { added.push({ name: f.name || 'piece-jointe', mime: f.type || 'application/octet-stream', size: f.size, b64: await readB64(f) }); } catch (err) { toast('Lecture impossible : ' + (f.name || 'fichier')); }
    }
    drawAtts();
  };
  // Fichiers partagés depuis l'iPhone (raccourci « Envoyer avec MailBox ») : ajoutés en pièces jointes
  if (src.shared && src.shared.length) (async () => {
    const ids = src.shared; src.shared = null;
    for (const id of ids) {
      try { const f = await rapi('/share/file?id=' + encodeURIComponent(id)); added.push({ name: f.name, mime: f.mime || 'application/octet-stream', size: f.size || 0, b64: f.data }); drawAtts(); }
      catch (e) { toast('Fichier partagé indisponible : ' + e.message); }
    }
    rapi('/share/drop', { method: 'POST', body: { ids } }).catch(() => {});
    if (!$('#c-subj').value.trim() && added.length === 1) $('#c-subj').value = added[0].name.replace(/\.[a-z0-9]{2,5}$/i, '');
    saveDraft();
  })();
  $('#send').onclick = async () => {
    const addrs = s => splitAddrs($(s).value).join(', ');
    const o = { to: addrs('#c-to'), cc: addrs('#c-cc'), bcc: addrs('#c-bcc'), subject: $('#c-subj').value, body: plainOfRich(ta.value).replace(/\s+$/, '') + quote, html: ta.html() + quoteHtml(quote), inReplyTo, references, msgId, readReceipt: $('#c-read').checked, dsn: $('#c-dsn').checked, firstAt: Date.now() };
    if (!o.to && !o.cc && !o.bcc) { toast('Ajoute un destinataire'); $('#c-to').focus(); return; }
    const bad = splitAddrs([o.to, o.cc, o.bcc].join(',')).map(a => parseAddr(a).email).filter(e => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
    if (bad.length) { toast('Adresse invalide : ' + bad[0]); return; }
    const btn = $('#send'); btn.disabled = true; btn.lastChild.textContent = 'Envoi…';
    const follow = +$('#c-follow').value || 0;
    const viaFreeX = $('#c-from') && $('#c-from').value === 'free';
    const toEmail = (parseAddr(splitAddrs(o.to)[0] || '').email || '').toLowerCase();
    if (follow && !relayOn()) { toast('Le rappel passe par ton relais : configure-le dans Réglages'); btn.disabled = false; btn.lastChild.textContent = laterAt ? 'Programmer' : 'Envoyer'; return; }
    if (laterAt) {
      try {
        const atts = (fwdAtts.length ? await Promise.all(fwdAtts.map(async a => ({ name: a.name, mime: a.mime, b64: await fetchAtt(a) }))) : []).concat(added.map(a => ({ name: a.name, mime: a.mime, b64: a.b64 })));
        const oo = Object.assign({}, o, atts.length ? { attachments: atts } : {});
        await rapi('/schedule', { method: 'POST', body: Object.assign({ acc: viaFreeX ? 'free' : 'gmail', at: laterAt, to: o.to, toEmail, subject: o.subject, followDays: follow },
          viaFreeX ? { free: { to: o.to, cc: o.cc, bcc: o.bcc, subject: o.subject, text: o.body, html: o.html, inReplyTo: o.inReplyTo, references: o.references, attachments: oo.attachments, msgId, readReceipt: o.readReceipt, dsn: o.dsn } } : { raw: buildRaw(oo), threadId }) });
        dropDraft(); state.composeFrom = null;
        toast('Programmé pour le ' + new Date(laterAt).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short' }) + ' à ' + new Date(laterAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }), { label: 'Voir', run: () => { location.hash = '#/scheduled'; } });
        goBack();
      } catch (e) { btn.disabled = false; btn.lastChild.textContent = 'Programmer'; toast('Échec : ' + e.message); }
      return;
    }
    // Annuler l'envoi : 5 secondes (3 possible dans Réglages)
    const us = Math.max(3, Math.min(5, +settings.undoSec || 5));
    const cancelled = await new Promise(res => { const t = setTimeout(() => res(false), us * 1000 + 200); toast('Envoi dans ' + us + ' secondes…', { label: 'Annuler', ms: us * 1000, run: () => { clearTimeout(t); res(true); } }); });
    if (cancelled) { btn.disabled = false; btn.lastChild.textContent = 'Envoyer'; toast('Envoi annulé, ton message est toujours là'); return; }
    try {
      o.attachments = (fwdAtts.length ? await Promise.all(fwdAtts.map(async a => ({ name: a.name, mime: a.mime, b64: await fetchAtt(a) }))) : []).concat(added.map(a => ({ name: a.name, mime: a.mime, b64: a.b64 })));
      if (!o.attachments.length) delete o.attachments;
      const viaFree = $('#c-from') && $('#c-from').value === 'free';
      let sent = null;
      if (viaFree) sent = await rapi('/free/send', { method: 'POST', body: { to: o.to, cc: o.cc, bcc: o.bcc, subject: o.subject, text: o.body, html: o.html, inReplyTo: o.inReplyTo, references: o.references, attachments: o.attachments, msgId, readReceipt: o.readReceipt, dsn: o.dsn } });
      else sent = await gmailSend(o, threadId);
      dropDraft(); rememberRecent([o.to, o.cc, o.bcc].join(','));
      if (!viaFree && relayOn()) rapi('/contacts/seen', { method: 'POST', body: { addrs: [o.to, o.cc, o.bcc].filter(Boolean).join(', '), sent: true } }).catch(() => {});
      if (follow) rapi('/follow', { method: 'POST', body: { acc: viaFree ? 'free' : 'gmail', days: follow, sentAt: Date.now(), to: parseAddr(splitAddrs(o.to)[0] || '').name || toEmail, toEmail, subject: o.subject, threadId: sent && sent.threadId, messageId: sent && sent.id && viaFree ? sent.id : null } }).then(() => toast('Je te préviens si pas de réponse sous ' + follow + ' jours')).catch(e => toast('Rappel non enregistré : ' + e.message));
      Object.keys(state.lists).forEach(k => delete state.lists[k]);
      state.composeFrom = null;
      toast('Message envoyé');
      goBack();
    } catch (e) {
      // Pas de réseau (avion, métro) : le message part dans « À envoyer » au lieu d'être perdu
      if (isNetErr(e)) {
        // Gros mail : la connexion peut lâcher alors que Gmail l'a déjà reçu. On vérifie avant de le remettre en attente.
        const viaFree0 = $('#c-from') && $('#c-from').value === 'free';
        if (!viaFree0 && navigator.onLine && await gmailAlreadySent(o)) { dropDraft(); state.composeFrom = null; toast('Message envoyé'); goBack(); return; }
        if (!o.attachments && added.length) o.attachments = added.map(a => ({ name: a.name, mime: a.mime, b64: a.b64 }));
        const viaFree = $('#c-from') && $('#c-from').value === 'free';
        await outboxAdd(Object.assign({ acc: viaFree ? 'free' : 'gmail', subject: o.subject, to: o.to, follow: follow ? { acc: viaFree ? 'free' : 'gmail', days: follow, to: parseAddr(splitAddrs(o.to)[0] || '').name || toEmail, toEmail, subject: o.subject } : null },
          viaFree ? { body: { to: o.to, cc: o.cc, bcc: o.bcc, subject: o.subject, text: o.body, inReplyTo: o.inReplyTo, references: o.references, attachments: o.attachments, msgId, readReceipt: o.readReceipt, dsn: o.dsn } } : { o, threadId }));
        dropDraft(); state.composeFrom = null;
        toast('Pas de réseau : rangé dans « À envoyer », il partira tout seul au retour de la connexion');
        goBack(); return;
      }
      btn.disabled = false; btn.lastChild.textContent = 'Envoyer'; if (e.message !== 'auth') toast('Échec : ' + e.message);
    }
  };
}

/* Destinataires (choix A, 4.34) : pastilles dans le champ + liste sous le champ, comme Gmail.
   Le textarea d'origine (#c-to…) reste la valeur de référence, mais caché : sa propriété value lit/écrit les pastilles,
   si bien que le reste de l'écran (brouillon, envoi, carnet) n'a rien à changer. */
function addrSuggest(ta, onPick) {
  if (!ta) return;
  const row = ta.closest('.row');
  const wrap = document.createElement('div'); wrap.className = 'addr';
  const typ = document.createElement('input');
  typ.type = 'email'; typ.className = 'addr-in'; typ.id = ta.id + '-in';
  ['autocomplete', 'autocapitalize', 'spellcheck', 'autocorrect'].forEach((a, k) => typ.setAttribute(a, ['off', 'off', 'false', 'off'][k]));
  typ.setAttribute('enterkeyhint', 'next');
  const lab = row.querySelector('label[for="' + ta.id + '"]'); if (lab) lab.setAttribute('for', typ.id);
  ta.dataset.chips = '1'; ta.style.display = 'none'; ta.before(wrap); wrap.appendChild(typ);
  const box = document.createElement('div'); box.className = 'asug'; box.hidden = true;
  row.after(box);
  // iPhone : toucher la liste fait perdre la main au champ ; on garde la liste ouverte pendant ce toucher
  let keepT = 0; const keep = () => { keepT = Date.now(); };
  box.addEventListener('pointerdown', keep, true); box.addEventListener('touchstart', keep, { capture: true, passive: true }); box.addEventListener('mousedown', keep, true);
  const held = () => Date.now() - keepT < 900;
  const proto = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  let toks = splitAddrs(proto.get.call(ta) || '').map(x => x.trim()).filter(Boolean);
  const changed = () => { ta.dispatchEvent(new Event('input')); if (onPick) onPick(); };
  Object.defineProperty(ta, 'value', {
    configurable: true,
    get() { const p = typ.value.trim(); return toks.concat(p ? [p] : []).join(', '); },
    set(v) { toks = splitAddrs(String(v || '')).map(x => x.trim()).filter(Boolean); typ.value = ''; render(); }
  });
  ta.focus = () => typ.focus();
  const okMail = e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e || '');
  function render() {
    wrap.querySelectorAll('.achip').forEach(c => c.remove());
    toks.forEach((t, k) => {
      const a = parseAddr(t), nm = a.name && a.name !== a.email ? a.name : '';
      const c = document.createElement('button'); c.type = 'button'; c.className = 'achip' + (okMail(a.email) ? '' : ' bad');
      c.title = a.email || t;
      c.innerHTML = `<span class="av">${esc(initials(nm || a.email || t))}</span><span class="nm">${esc(nm ? firstName(nm) + (nm.split(/\s+/).length > 1 ? ' ' + nm.split(/\s+/).slice(-1)[0][0] + '.' : '') : (a.email || t))}</span><span class="x" aria-hidden="true">✕</span>`;
      c.setAttribute('aria-label', 'Retirer ' + (nm || a.email || t));
      c.onclick = () => { toks.splice(k, 1); render(); changed(); typ.focus(); };
      typ.before(c);
    });
    typ.placeholder = toks.length ? '' : (ta.id === 'c-to' ? 'Nom ou adresse' : '');
  }
  const commit = txt => {
    const parts = splitAddrs(txt || '').map(x => x.trim()).filter(Boolean); if (!parts.length) return false;
    const have = new Set(toks.map(t => (parseAddr(t).email || t).toLowerCase()));
    parts.forEach(p => { const e = (parseAddr(p).email || p).toLowerCase(); if (!have.has(e)) { toks.push(p); have.add(e); } });
    typ.value = ''; render(); changed(); return true;
  };
  let list = null;
  const pool = async () => { if (list) return list; const c = LS.get('gcontacts', null); list = c ? c.list : []; if (!list.length) { try { list = await loadContacts(); } catch (e) { list = []; } } else if (Date.now() - (c.at || 0) > 6 * 3600e3) loadContacts(true).then(l => { list = l; }).catch(() => {}); return list; };
  // Carnet complet du relais (tous tes échanges Gmail et Free), interrogé pendant que tu tapes ; un résultat vide n'est pas gardé (carnet en cours de lecture)
  const remote = new Map(); let rT = null;
  const ask = cur => { if (!relayOn() || remote.has(cur)) return; clearTimeout(rT); rT = setTimeout(async () => { try { const r = await rapi('/contacts/suggest?q=' + encodeURIComponent(cur)); if ((r.items || []).length) remote.set(cur, r.items); if (nz(typ.value.trim()) === cur) draw(); } catch (e) {} }, 180); };
  const nz = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const rel = t => { if (!t) return ''; const d = Math.floor((Date.now() - t) / 864e5); return d <= 0 ? 'aujourd’hui' : d === 1 ? 'hier' : d === 2 ? 'avant-hier' : d < 31 ? 'il y a ' + d + ' j' : d < 365 ? 'il y a ' + Math.round(d / 30) + ' mois' : 'il y a plus d’un an'; };
  const meta = r => [r.sent ? r.sent + ' envoyé' + (r.sent > 1 ? 's' : '') : r.count ? r.count + ' reçu' + (r.count > 1 ? 's' : '') : '', rel(r.last)].filter(Boolean).join(' · ');
  const hl = (txt, cur) => {
    const t = String(txt || ''); if (!cur) return esc(t);
    const n = nz(t); let i = n.startsWith(cur) ? 0 : n.search(new RegExp('[^a-z0-9]' + cur.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))) ; if (i > 0) i++;
    if (i < 0 || n.length !== t.length) return esc(t);
    return esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + cur.length)) + '</mark>' + esc(t.slice(i + cur.length));
  };
  let shown = [];
  const draw = async () => {
    const cur = nz(typ.value.trim());
    const got = new Set(toks.map(t => (parseAddr(t).email || '').toLowerCase()));
    const focused = document.activeElement === typ;
    if (!focused && !cur && !box.dataset.all && !held()) { box.hidden = true; return; }
    const pl = await pool(), byE = new Map(); pl.forEach(p => (p.emails || []).forEach(e => byE.set(e, p)));
    let res = [], title = '';
    if (!cur) {
      title = 'Récents';
      res = recentPeople(pl, got, 12).map(r => { const p = byE.get(r.e) || {}, l = LS.get('recentTo', []).find(x => x.e === r.e); return { name: r.name, e: r.e, sent: p.sent, count: p.count, last: Math.max(p.last || 0, (l && l.at) || 0) }; });
    } else {
      const add = (name, e, sc, m) => { e = String(e || '').toLowerCase(); if (!e || got.has(e) || isMe(e)) return; const ex = res.find(x => x.e === e); if (ex) { ex.sc = Math.max(ex.sc, sc); if (!ex.name && name) ex.name = name; ['sent', 'count', 'last'].forEach(k => { if ((m[k] || 0) > (ex[k] || 0)) ex[k] = m[k]; }); } else res.push(Object.assign({ name: name && name !== e ? name : '', e, sc }, m)); };
      const score = (n, em) => n.startsWith(cur) || em.startsWith(cur) ? 3 : n.split(/[^a-z0-9]+/).some(w => w.startsWith(cur)) || em.split(/[^a-z0-9]+/).some(w => w.startsWith(cur)) ? 2 : cur.length >= 3 && (n.includes(cur) || em.includes(cur)) ? 1 : 0;
      pl.forEach(p => (p.emails || []).forEach(e => { const sc = score(nz(p.name), nz(e)); if (sc) add(p.name, e, sc * 1000 + (p.sent || 0) * 5 + (p.count || 0) + ((p.last || 0) > Date.now() - 90 * 864e5 ? 50 : 0), { sent: p.sent, count: p.count, last: p.last }); }));
      LS.get('recentTo', []).forEach(r => { const sc = score(nz(r.name), nz(r.e)); if (sc) add(r.name, r.e, sc * 1000 + 300, { last: r.at }); });
      const rem = remote.get(cur); if (!rem) ask(cur);
      (rem || []).forEach(r => add(r.name, r.email, r.sc + 100, { sent: r.sent, count: r.count, last: r.last }));
      res.sort((a, b) => b.sc - a.sc); res = res.slice(0, 6);
      if (!res.length && !rem && relayOn()) { box.hidden = false; box.innerHTML = '<div class="as-wait">Recherche dans tous tes échanges…</div>'; shown = []; return; }
    }
    shown = res;
    box.hidden = !res.length;
    // champ vide (choix A, 4.37.5) : une seule ligne de pastilles « Récents », « + N » déplie la liste complète
    if (title && !box.dataset.all) {
      box.className = 'asug asug-pills';
      // même prénom deux fois (deux adresses d'une personne) : on ajoute le début du domaine, ex. « Françoise · free »
      const fn = r => firstName(r.name || r.e), cnt = {}; res.forEach(r => { cnt[fn(r)] = (cnt[fn(r)] || 0) + 1; });
      const lab = r => fn(r) + (cnt[fn(r)] > 1 ? ' · ' + ((r.e.split('@')[1] || '').split('.')[0]) : '');
      box.innerHTML = res.map((r, i) => `<button type="button" class="rp" data-i="${i}" title="${esc(r.e)}"><span class="av">${esc(initials(r.name || r.e))}</span>${esc(lab(r))}</button>`).join('') + '<button type="button" class="rp rp-more" hidden></button>';
      const pills = $$('.rp:not(.rp-more)', box), more = $('.rp-more', box);
      // on retire les dernières pastilles jusqu'à ce que tout (avec « + N ») tienne sur la ligne
      const fit = () => {
        pills.forEach(p => { p.hidden = false; }); more.hidden = true;
        let n = pills.length;
        // deux lignes de pastilles au maximum (demande de Samuel)
        const over = () => new Set([...pills, more].filter(p => !p.hidden).map(p => p.offsetTop)).size > 2;
        while (n > 1 && over()) { pills[--n].hidden = true; more.hidden = false; more.textContent = '+ ' + (pills.length - n); }
        while (n > 1 && over()) { pills[--n].hidden = true; more.textContent = '+ ' + (pills.length - n); }
      };
      fit(); requestAnimationFrame(fit); if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
      pills.forEach(b => { b.onpointerdown = ev => ev.preventDefault(); b.onclick = () => { const r = shown[+b.dataset.i]; if (!r) return; commit(fmtRecipient(r.name, r.e)); typ.focus(); draw(); }; });
      more.onpointerdown = ev => ev.preventDefault();
      more.onclick = () => { keep(); box.dataset.all = '1'; typ.focus(); draw(); };
      return;
    }
    box.className = 'asug';
    box.innerHTML = (title ? `<div class="as-k">${title}</div>` : '') + res.map((r, i) => `<button type="button" class="as-row" data-i="${i}"><span class="av">${esc(initials(r.name || r.e))}</span><span class="as-t"><b>${hl(r.name || r.e, cur)}</b><small>${hl(r.e, r.name ? cur : '')}${meta(r) ? ' · ' + esc(meta(r)) : ''}</small></span></button>`).join('');
    $$('.as-row', box).forEach(b => {
      b.onpointerdown = ev => ev.preventDefault();   // garde le clavier ouvert ; le choix se fait au toucher complet (pas en faisant défiler)
      b.onclick = () => { const r = shown[+b.dataset.i]; if (!r) return; delete box.dataset.all; commit(fmtRecipient(r.name, r.e)); typ.focus(); draw(); };
    });
  };
  typ.addEventListener('input', () => {
    const v = typ.value;
    if (/[,;]\s*$/.test(v) || (/\s$/.test(v) && okMail(v.trim()))) commit(v); else changed();
    draw();
  });
  typ.addEventListener('keydown', ev => {
    if (ev.key === 'Backspace' && !typ.value && toks.length) { ev.preventDefault(); toks.pop(); render(); changed(); draw(); }
    if (ev.key === 'Enter') { ev.preventDefault(); if (typ.value.trim() && shown.length) { const r = shown[0]; commit(fmtRecipient(r.name, r.e)); draw(); } else if (typ.value.trim()) commit(typ.value); }
  });
  typ.addEventListener('focus', () => { wrap.classList.add('on'); if (!held()) delete box.dataset.all; draw(); });
  document.addEventListener('pointerdown', e => { if (box.dataset.all && !box.contains(e.target) && !wrap.contains(e.target)) { delete box.dataset.all; if (document.activeElement !== typ) box.hidden = true; } }, true);
  typ.addEventListener('blur', () => setTimeout(() => {
    if (document.activeElement === typ || held()) return;
    wrap.classList.remove('on');
    if (okMail(parseAddr(typ.value.trim()).email)) commit(typ.value);
    box.hidden = true; ta.dispatchEvent(new Event('blur'));
  }, 150));
  wrap.addEventListener('click', ev => { if (ev.target === wrap) typ.focus(); });
  render();
}
const fmtRecipient = (name, e) => name && name !== e ? '"' + String(name).replace(/"/g, '') + '" <' + e + '>' : e;
const firstName = n => { n = String(n || ''); return n.includes('@') ? n.split('@')[0] : n.split(/\s+/)[0]; };
// Personnes récentes : d'abord celles à qui tu viens d'écrire depuis MailBox, puis les plus récentes d'après le relais
function rememberRecent(addrs) {
  const now = Date.now(), cur = LS.get('recentTo', []);
  splitAddrs(addrs || '').map(parseAddr).filter(a => a.email && !isMe(a.email)).reverse().forEach(a => {
    const e = a.email.toLowerCase(); const i = cur.findIndex(x => x.e === e); if (i >= 0) cur.splice(i, 1);
    cur.unshift({ e, name: a.name && a.name !== a.email ? a.name : '', at: now });
  });
  LS.set('recentTo', cur.slice(0, 40));
}
function recentPeople(list, skip, n) {
  // seulement les personnes à qui TU as écrit, de la plus récente à la plus ancienne (plus de « fréquents » pour compléter)
  const out = [], seen = new Set([...(skip || [])].map(mailKey)), byE = new Map();
  list.forEach(p => (p.emails || []).forEach(e => byE.set(e, p)));
  const add = (e, name) => { e = String(e || '').toLowerCase(); const k = mailKey(e); if (!e || seen.has(k) || isMe(e) || bulkAddr(e)) return; seen.add(k); out.push({ e, name: name || (byE.get(e) || {}).name || '' }); };
  const cand = [];
  LS.get('recentTo', []).forEach(r => cand.push({ e: r.e, name: r.name, at: r.at || 0 }));
  list.filter(p => p.ls).forEach(p => cand.push({ e: p.lsE || (p.emails || [])[0], name: p.name, at: p.ls }));
  cand.sort((a, b) => b.at - a.at).forEach(c => add(c.e, c.name));
  return out.slice(0, n);
}
// Contacts les plus utiles : souvent écrits et récemment
// Les gens à qui tu écris (d'après tes envois) passent avant ceux qui t'écrivent : une newsletter ne remonte plus
function frequentContacts(list, skip, n) {
  const now = Date.now(), out = [], sentAny = list.some(p => p.sent);
  list.forEach(p => { const e = (p.emails || [])[0]; if (!e || (skip && skip.has(e)) || isMe(e) || bulkAddr(e)) return;
    if (sentAny && !p.sent) return;
    out.push({ name: p.name, e, sc: (p.sent || 0) * 5 + (p.count || 0) + ((p.last || 0) > now - 60 * 864e5 ? 20 : 0) }); });
  return out.sort((a, b) => b.sc - a.sc).slice(0, n);
}
/* Carnet d'adresses : recherche, plusieurs choix, ajout d'un coup dans « À » */
async function contactPicker(input, onPick) {
  let list = []; const c = LS.get('gcontacts', null); list = c ? c.list : [];
  if (!list.length) { try { list = await loadContacts(); } catch (e) { list = []; } }
  const nz = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const already = new Set(splitAddrs(input.value).map(x => (parseAddr(x).email || '').toLowerCase()));
  const rows = []; list.forEach(p => (p.emails || []).forEach(e => { if (!isMe(e)) rows.push({ name: p.name && p.name !== e ? p.name : '', e, count: p.count || 0 }); }));
  rows.sort((a, b) => (a.name || a.e).localeCompare(b.name || b.e, 'fr', { sensitivity: 'base' }));
  const fav = frequentContacts(list, null, 8);
  const sel = new Set();
  openSheet(`<span class="grip"></span><h2>Mes contacts</h2>
    <input type="search" id="cp-q" class="blk-q" placeholder="Rechercher (${rows.length})" autocomplete="off">
    ${fav.length ? `<div class="cp-fav">${fav.map(f => `<button type="button" class="cp-chip" data-e="${esc(f.e)}"><span class="av">${esc(initials(f.name || f.e))}</span>${esc(firstName(f.name || f.e))}</button>`).join('')}</div>` : ''}
    <div class="cp-list" id="cp-list"></div>
    <button class="btn primary" id="cp-ok" disabled>Ajouter</button>`);
  const box = $('#cp-list'), ok = $('#cp-ok');
  const upd = () => { ok.disabled = !sel.size; ok.textContent = sel.size ? 'Ajouter ' + sel.size + ' destinataire' + (sel.size > 1 ? 's' : '') : 'Ajouter'; $$('.cp-chip', $('#sheet')).forEach(b => b.classList.toggle('on', sel.has(b.dataset.e))); };
  const draw = () => {
    const q = nz($('#cp-q').value.trim());
    const res = rows.filter(r => !q || nz(r.name).includes(q) || nz(r.e).includes(q)).slice(0, 200);
    box.innerHTML = res.length ? res.map(r => `<label class="cp-row"><input type="checkbox" value="${esc(r.e)}" ${sel.has(r.e) || already.has(r.e) ? 'checked' : ''} ${already.has(r.e) ? 'disabled' : ''}><span class="av">${esc(initials(r.name || r.e))}</span><span class="cp-t"><b>${esc(r.name || r.e)}</b>${r.name ? `<small>${esc(r.e)}</small>` : ''}</span></label>`).join('') : '<p class="fhint">Aucun contact. Tu peux taper l’adresse directement dans « À ».</p>';
    $$('input[type=checkbox]', box).forEach(cb => cb.onchange = () => { cb.checked ? sel.add(cb.value) : sel.delete(cb.value); upd(); });
  };
  $('#cp-q').oninput = draw; draw();
  $$('.cp-chip', $('#sheet')).forEach(b => b.onclick = () => { const e = b.dataset.e; if (already.has(e)) return; sel.has(e) ? sel.delete(e) : sel.add(e); draw(); upd(); });
  ok.onclick = () => {
    const byE = new Map(rows.map(r => [r.e, r.name]));
    const cur = splitAddrs(input.value).map(x => x.trim()).filter(Boolean);
    sel.forEach(e => cur.push(fmtRecipient(byE.get(e), e)));
    input.value = cur.join(', ') + ', '; closeSheet(); if (onPick) onPick(); input.dispatchEvent(new Event('input'));
  };
}
/* ---------- Construction du mail (MIME) ---------- */
const encWord = s => /^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + utf8B64(s) + '?=';
function encAddrs(s) {
  return splitAddrs(s).map(a => {
    const p = a.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
    if (!p || !p[1].trim()) return (p ? p[2] : a).trim();
    const name = p[1].trim().replace(/"/g, '');
    return (/^[\x20-\x7e]*$/.test(name) ? '"' + name + '"' : encWord(name)) + ' <' + p[2].trim() + '>';
  }).join(', ');
}
const wrap76 = s => s.replace(/.{1,76}/g, '$&\r\n').replace(/\r\n$/, '');
/* Gros mails (photos) : au-delà de ~5 Mo, Gmail exige l'envoi « upload » */
async function gmailSend(o, threadId) {
  const mime = buildMime(o);
  if (mime.length < 4500000) { const raw = toUrlB64(btoa(mime)); return api('messages/send', { method: 'POST', body: threadId ? { raw, threadId } : { raw } }); }
  const t = await accessToken();
  if (!t) { auth.login(); throw new Error('auth'); }
  const b = 'up_' + Math.random().toString(36).slice(2);
  const body = '--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(threadId ? { threadId } : {}) + '\r\n--' + b + '\r\nContent-Type: message/rfc822\r\n\r\n' + mime + '\r\n--' + b + '--';
  const r = await fetch('https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart', { method: 'POST', headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'multipart/related; boundary=' + b }, body });
  if (!r.ok) { let m = 'Erreur ' + r.status; try { m = (await r.json()).error.message; } catch (e) {} throw new Error(m); }
  return r.json().catch(() => null);
}
/* Ce mail est-il déjà dans « Envoyés » ? (même identifiant, ou même objet au même destinataire depuis le premier essai) */
async function gmailAlreadySent(o) {
  try {
    if (o.msgId) { const r = await api('messages?' + new URLSearchParams({ q: 'in:sent rfc822msgid:' + o.msgId.replace(/[<>]/g, ''), maxResults: 1 })); if (r && r.messages && r.messages.length) return true; }
    const to = (parseAddr(splitAddrs(o.to || o.cc || o.bcc)[0] || '').email || '');
    if (!to || !o.firstAt) return false;
    const q = 'in:sent to:' + to + ' after:' + Math.floor((o.firstAt - 120000) / 1000) + (o.subject ? ' subject:"' + String(o.subject).replace(/"/g, '').slice(0, 80) + '"' : '');
    const r = await api('messages?' + new URLSearchParams({ q, maxResults: 1 }));
    return !!(r && r.messages && r.messages.length);
  } catch (e) { return false; }
}
const ICON_EYE_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 6.1A10 10 0 0 1 12 6c5 0 9 6 9 6a17 17 0 0 1-3 3.5M6.2 7.6A17 17 0 0 0 3 12s4 6 9 6a9 9 0 0 0 4.2-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
function buildRaw(o) { return toUrlB64(btoa(buildMime(o))); }
function buildMime(o) {
  const h = [];
  if (o.to) h.push('To: ' + encAddrs(o.to));
  if (o.cc) h.push('Cc: ' + encAddrs(o.cc));
  if (o.bcc) h.push('Bcc: ' + encAddrs(o.bcc));
  h.push('Subject: ' + encWord(o.subject || ''));
  if (o.msgId) h.push('Message-ID: ' + o.msgId);
  if (o.readReceipt && settings.email) h.push('Disposition-Notification-To: ' + settings.email);
  if (o.inReplyTo) { h.push('In-Reply-To: ' + o.inReplyTo); h.push('References: ' + (o.references || o.inReplyTo)); }
  h.push('MIME-Version: 1.0');
  let textPart = ['Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', wrap76(utf8B64(o.body || ''))].join('\r\n');
  // mise en forme (gras, listes, liens) : version HTML à côté du texte simple
  if (o.html) { const ab = 'alt_' + Math.random().toString(36).slice(2); textPart = ['Content-Type: multipart/alternative; boundary="' + ab + '"', '', '--' + ab, textPart, '--' + ab, ['Content-Type: text/html; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', wrap76(utf8B64('<div dir="ltr" style="font-family:-apple-system,Helvetica,Arial,sans-serif;font-size:15px">' + o.html + '</div>'))].join('\r\n'), '--' + ab + '--'].join('\r\n'); }
  let msg;
  if (o.attachments && o.attachments.length) {
    const b = 'ml_' + Math.random().toString(36).slice(2);
    const parts = [textPart].concat(o.attachments.map(a => [
      'Content-Type: ' + (a.mime || 'application/octet-stream') + '; name="' + encWord(a.name).replace(/"/g, '') + '"',
      'Content-Disposition: attachment; filename="' + encWord(a.name).replace(/"/g, '') + '"',
      'Content-Transfer-Encoding: base64', '', wrap76(a.b64)].join('\r\n')));
    msg = h.concat(['Content-Type: multipart/mixed; boundary="' + b + '"', '', parts.map(p => '--' + b + '\r\n' + p).join('\r\n') + '\r\n--' + b + '--']).join('\r\n');
  } else {
    msg = h.join('\r\n') + '\r\n' + textPart;
  }
  return msg;
}

// Texte de l'ancien mail nettoyé avant citation : restes d'images (cid, descriptions automatiques d'Outlook), lignes vides en série
function cleanQuoted(t) {
  return String(t || '')
    .replace(/\[cid:[^\]]*\]/gi, '')
    .replace(/\[(Une image contenant|An image containing|Image)[^\]]*\]/gi, '')
    .replace(/<cid:[^>]*>/gi, '')
    .replace(/^[ \t]*[*•·][ \t]*$/gm, '')
    .replace(/^[\s\u2500-\u259f\u2261\u2630]+$/gm, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ---------- Brouillons : tout ce qui a été commencé et pas envoyé (gardé sur l'iPhone) ---------- */
function draftList() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i); if (!k || !k.startsWith('ml.draft:')) continue;
      const v = LS.get(k.slice(3), null);
      if (!v || !v.at) continue;
      if (Date.now() - v.at > 30 * 864e5) { LS.del(k.slice(3)); continue; }
      const [, mode, ...rest] = k.slice(3).split(':'), id = rest.join(':');
      // anciens brouillons (avant 4.33) : on retrouve d'où ils viennent avec leur clé
      const back = v.back || (mode === 'new' ? '#/compose?mode=new&d=' + id : id.includes('/') ? '#/free/' + encodeURIComponent(id.slice(0, id.lastIndexOf('/'))) + '/' + id.slice(id.lastIndexOf('/') + 1) : '#/thread/' + encodeURIComponent(id));
      if (!String(v.body || '').trim() && !String(v.subject || '').trim() && !String(v.to || '').trim()) continue;
      out.push(Object.assign({}, v, { key: k.slice(3), mode: v.mode || mode, back }));
    }
  } catch (e) {}
  return out.sort((a, b) => b.at - a.at);
}
function paintDraftBadge() { const b = $('#badge-drafts'); if (!b) return; const n = draftList().length; b.hidden = !n; b.textContent = n || ''; }
function openDraft(d) {
  if (d.mode === 'new') { state.composeFrom = null; location.hash = d.back; return; }
  state.resumeDraft = d.mode; location.hash = d.back;
}
function renderDrafts() {
  const list = draftList();
  const kind = { new: 'Nouveau mail', reply: 'Réponse', all: 'Réponse à tous', fwd: 'Transfert', relance: 'Relance' };
  const when = t => { const d = new Date(t), today = new Date().toDateString() === d.toDateString(); return today ? 'aujourd’hui ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }); };
  $('#view').innerHTML = `<div class="top"><a class="back" href="#/labels">${ICON.back}Dossiers</a><a class="btn primary dr-new" href="#/compose">${ICON.pen}Écrire</a></div>
    <h1 class="thread-title">Brouillons</h1>
    <p class="fhint">Les mails commencés et pas encore envoyés. Ils se gardent tout seuls pendant que tu écris, 30 jours sur cet iPhone. Touche un brouillon pour le reprendre.</p>
    ${list.length ? `<div class="dr-list">${list.map((d, i) => `<div class="dr-row"><button type="button" class="dr-open" data-i="${i}">
      <span class="dr-top"><b>${esc(splitAddrs(d.to || '').map(a => { const p = parseAddr(a); return firstName(p.name || p.email); }).join(', ') || 'Sans destinataire')}</b><small>${esc(when(d.at))}</small></span>
      <span class="dr-subj">${esc(d.subject || d.orig || '(sans objet)')}</span>
      <span class="dr-body">${esc(String(d.body || '').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Pas encore de texte')}</span>
      <span class="dr-kind">${esc(kind[d.mode] || 'Brouillon')}</span></button>
      <button type="button" class="dr-del" data-del="${i}" aria-label="Supprimer ce brouillon">${ICON.trash || '✕'}</button></div>`).join('')}</div>`
      : '<div class="empty">Aucun brouillon. Quand tu commences un mail sans l’envoyer, il arrive ici.</div>'}
    <div id="dr-gm"></div>`;
  $$('.dr-open').forEach(b => b.onclick = () => openDraft(list[+b.dataset.i]));
  // Brouillons commencés dans Gmail (ordinateur, appli Gmail) : listés ici et repris dans MailBox
  (async () => {
    const box = $('#dr-gm'); if (!box) return;
    let ids = [];
    try { ids = (((await api('drafts?maxResults=25')) || {}).drafts || []).map(d => d.id); } catch (e) { return; }
    const known = new Set(list.map(d => d.gid).filter(Boolean)); ids = ids.filter(id => !known.has(id));
    if (!ids.length || !$('#dr-gm')) return;
    const ds = (await pool(ids, 4, id => api('drafts/' + id + '?format=full').catch(() => null))).filter(Boolean);
    const rows = ds.map(d => { const m = d.message || {}, acc = { html: null, text: null, att: [] }; walkParts(m.payload || {}, acc); return { id: d.id, m, to: hdr(m, 'To'), cc: hdr(m, 'Cc'), subject: hdr(m, 'Subject'), body: (acc.text != null ? acc.text : htmlText(acc.html || '')).replace(/\r/g, '').trim(), at: +m.internalDate || 0, att: acc.att.filter(a => a.name).length }; });
    if (!rows.length || !$('#dr-gm')) return;
    box.innerHTML = '<div class="sh-k" style="padding:16px 4px 4px">Commencés dans Gmail</div><div class="dr-list">' + rows.map((d, i) => `<div class="dr-row"><button type="button" class="dr-open" data-g="${i}">
      <span class="dr-top"><b>${esc(splitAddrs(d.to || '').map(a => { const p = parseAddr(a); return firstName(p.name || p.email); }).join(', ') || 'Sans destinataire')}</b><small>${esc(d.at ? new Date(d.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '')}</small></span>
      <span class="dr-subj">${esc(d.subject || '(sans objet)')}</span><span class="dr-body">${esc(d.body.replace(/\s+/g, ' ').slice(0, 120) || 'Pas encore de texte')}</span>
      <span class="dr-kind gm">Gmail${d.att ? ' · 📎 ' + d.att : ''}</span></button><button type="button" class="dr-del" data-gx="${i}" aria-label="Supprimer ce brouillon">${ICON.trash}</button></div>`).join('') + '</div>';
    $$('[data-g]', box).forEach(b => b.onclick = () => { const d = rows[+b.dataset.g]; state.composeFrom = { mode: 'new', gdraft: { id: d.id, to: d.to, cc: d.cc, subject: d.subject, body: d.body, threadId: d.m.threadId && d.m.threadId !== d.m.id ? d.m.threadId : null, inReplyTo: hdr(d.m, 'In-Reply-To'), references: hdr(d.m, 'References') } }; location.hash = '#/compose?mode=new&d=g' + d.id; });
    $$('[data-gx]', box).forEach(b => b.onclick = async () => { const d = rows[+b.dataset.gx]; if (!(await askConfirm('Supprimer ce brouillon Gmail ?', 'Supprimer'))) return; try { await api('drafts/' + d.id, { method: 'DELETE' }); toast('Brouillon supprimé'); renderDrafts(); } catch (e) { toast('Suppression impossible : ' + e.message); } });
  })();
  $$('.dr-del').forEach(b => b.onclick = async () => { const d = list[+b.dataset.del]; if (!(await askConfirm('Supprimer ce brouillon ?', 'Supprimer'))) return; LS.del(d.key); if (d.gid) api('drafts/' + d.gid, { method: 'DELETE' }).catch(() => {}); if (d.gmailOnly) api('drafts/' + d.gmailOnly, { method: 'DELETE' }).catch(() => {}); paintDraftBadge(); toast('Brouillon supprimé'); renderDrafts(); });
}

/* Fichier partagé depuis une autre app de l'iPhone : proposé dès que MailBox s'ouvre */
let shareBusy = false;
async function checkSharedFiles() {
  if (shareBusy || !relayOn() || !navigator.onLine || document.visibilityState !== 'visible') return;
  shareBusy = true;
  try {
    const r = await rapi('/share/files'); const seen = new Set(LS.get('shareSeen', []));
    const items = (r.items || []).filter(f => !seen.has(f.id));
    if (!items.length) return;
    LS.set('shareSeen', [...seen, ...items.map(f => f.id)].slice(-50));
    const kb = n => n > 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' Mo' : Math.max(1, Math.round(n / 1024)) + ' Ko';
    openSheet(`<span class="grip"></span><h2>${items.length > 1 ? items.length + ' fichiers reçus' : 'Fichier reçu'}</h2>
      <p class="fhint">Partagé depuis ton iPhone avec « Envoyer avec MailBox ».</p>
      <div class="sh-files">${items.map(f => `<div class="sh-f">${ICON.clip}<span><b>${esc(f.name)}</b><small>${kb(f.size || 0)}</small></span></div>`).join('')}</div>
      <button class="btn primary" id="sh-go" style="width:100%">${ICON.pen}Écrire un mail avec</button>
      <button class="btn" id="sh-later" style="width:100%;margin-top:8px">Plus tard</button>`);
    $('#sh-go').onclick = () => { closeSheet(); state.composeFrom = { mode: 'new', shared: items.map(f => f.id) }; location.hash = '#/compose?mode=new&t=' + Date.now(); };
    $('#sh-later').onclick = () => { closeSheet(); toast('Le fichier reste disponible 2 h : Réglages › Envoyer avec MailBox'); LS.set('shareSeen', LS.get('shareSeen', []).filter(id => !items.some(f => f.id === id))); };
  } catch (e) {} finally { shareBusy = false; }
}
setTimeout(checkSharedFiles, 1500);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(checkSharedFiles, 800); });

/* Notification « Fichier reçu » touchée : nouveau mail tout de suite, avec les fichiers en attente */
async function openSharedCompose() {
  $('#view').innerHTML = '<div class="loading">Préparation du mail…</div>';
  let items = [];
  try { items = (await rapi('/share/files')).items || []; } catch (e) {}
  LS.set('shareSeen', [...LS.get('shareSeen', []), ...items.map(f => f.id)].slice(-50));
  if (!items.length) { toast('Le fichier a déjà été repris ou a expiré (2 h)'); location.replace('#/compose'); return; }
  state.composeFrom = { mode: 'new', shared: items.map(f => f.id) };
  location.replace('#/compose?mode=new&t=' + Date.now());
}

/* ---------- Vague 3 (4.37) : mise en forme du texte ----------
   Le champ du message devient éditable avec gras, italique, listes et liens (comme Gmail).
   Sa propriété value garde un texte simple balisé (**gras**, _italique_, « • » pour les listes, « texte (lien) »)
   pour que brouillons, IA, signature et citation continuent de fonctionner sans changement. */
function richBody(old) {
  const ed = document.createElement('div');
  ed.id = old.id; ed.className = 'c-rich'; ed.contentEditable = 'true'; ed.setAttribute('role', 'textbox'); ed.setAttribute('aria-multiline', 'true'); ed.dataset.ph = 'Ton message';
  old.replaceWith(ed);
  const escH = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = t => escH(t).replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])_([^_\n]+)_(?=[\s.,;:!?)]|$)/g, '$1<i>$2</i>').replace(/([^\s(]+[^\n(]*?) \((https?:\/\/[^\s)]+)\)/g, (m0, a, u) => '<a href="' + u + '">' + a + '</a>');
  const toHtml = txt => {
    const lines = String(txt || '').split('\n'); let h = '', ul = false;
    lines.forEach(l => { const m = /^\s*[•\-\*] (.*)$/.exec(l); if (m) { if (!ul) { h += '<ul>'; ul = true; } h += '<li>' + inline(m[1]) + '</li>'; return; } if (ul) { h += '</ul>'; ul = false; } h += '<div>' + (l ? inline(l) : '<br>') + '</div>'; });
    if (ul) h += '</ul>'; return h;
  };
  const toTxt = node => {
    let out = '';
    const walk = (n, inLi) => n.childNodes.forEach(c => {
      if (c.nodeType === 3) { out += c.nodeValue.replace(/ /g, ' '); return; }
      if (c.nodeType !== 1) return;
      const t = c.tagName;
      if (t === 'BR') { out += '\n'; return; }
      if (t === 'B' || t === 'STRONG') { const x = c.textContent; if (x.trim()) out += '**' + x + '**'; return; }
      if (t === 'I' || t === 'EM') { const x = c.textContent; if (x.trim()) out += '_' + x + '_'; return; }
      if (t === 'A') { const x = c.textContent, u = c.getAttribute('href') || ''; out += x && u && x !== u ? x + ' (' + u + ')' : (x || u); return; }
      if (t === 'LI') { if (out && !out.endsWith('\n')) out += '\n'; out += '• '; walk(c, true); out += '\n'; return; }
      if (t === 'UL' || t === 'OL') { if (out && !out.endsWith('\n')) out += '\n'; walk(c); return; }
      if (t === 'DIV' || t === 'P') { if (out && !out.endsWith('\n')) out += '\n'; walk(c); if (!out.endsWith('\n')) out += '\n'; return; }
      walk(c);
    });
    walk(node); return out.replace(/\n$/, '');
  };
  Object.defineProperty(ed, 'value', { configurable: true, get() { return toTxt(ed); }, set(v) { ed.innerHTML = v ? toHtml(v) : ''; } });
  ed.value = old.value || '';
  // HTML propre pour l'envoi (balises simples seulement)
  ed.html = () => { const d = document.createElement('div'); d.innerHTML = toHtml(toTxt(ed)); return d.innerHTML; };
  ed.setSelectionRange = (a) => { try { const r = document.createRange(), sel = getSelection(); r.selectNodeContents(ed); r.collapse(a === 0); sel.removeAllRanges(); sel.addRange(r); } catch (e) {} };
  // coller : texte simple (pas les couleurs et polices d'une autre appli)
  ed.addEventListener('paste', e => { const t = (e.clipboardData || window.clipboardData).getData('text/plain'); if (t == null) return; e.preventDefault(); document.execCommand('insertText', false, t); });
  setTimeout(() => {
    const bar = document.getElementById('c-fmt'); if (!bar) return;
    bar.querySelectorAll('[data-cmd]').forEach(b => {
      b.onpointerdown = ev => ev.preventDefault();   // garde la sélection dans le message
      b.onclick = async () => {
        const c = b.dataset.cmd;
        if (c === 'tpl') return templateSheet(ed);
        if (document.activeElement !== ed) ed.focus();
        if (c === 'link') {
          const sel = getSelection(), txt = sel ? String(sel) : '';
          const u = prompt('Adresse du lien', 'https://'); if (!u || !/^https?:\/\/\S+/.test(u.trim())) return;
          if (txt) document.execCommand('createLink', false, u.trim()); else document.execCommand('insertHTML', false, '<a href="' + u.trim().replace(/"/g, '') + '">' + escH(u.trim()) + '</a>&nbsp;');
        } else document.execCommand(c, false, null);
        ed.dispatchEvent(new Event('input'));
      };
    });
  }, 0);
  return ed;
}
const plainOfRich = t => String(t || '').replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/(^|[\s(])_([^_\n]+)_(?=[\s.,;:!?)]|$)/g, '$1$2');
function quoteHtml(q) {
  if (!q) return '';
  const lines = String(q).replace(/^\n+/, '').split('\n'), head = lines.shift() || '';
  const esc2 = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return '<br><div style="color:#555">' + esc2(head) + '</div><blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex;color:#555">' + lines.map(l => esc2(l.replace(/^> ?/, ''))).join('<br>') + '</blockquote>';
}

/* Modèles : textes enregistrés pour les messages qui reviennent souvent */
function templateSheet(ed) {
  const list = LS.get('templates', []);
  openSheet(`<span class="grip"></span><h2>📄 Mes modèles</h2>
    ${list.length ? `<div class="tpl-list">${list.map((t, i) => `<div class="dr-row"><button type="button" class="dr-open" data-t="${i}"><span class="dr-top"><b>${esc(t.name)}</b></span><span class="dr-body">${esc(plainOfRich(t.text).replace(/\s+/g, ' ').slice(0, 110))}</span></button><button type="button" class="dr-del" data-x="${i}" aria-label="Supprimer le modèle">${ICON.trash}</button></div>`).join('')}</div>` : '<p class="fhint">Aucun modèle pour l’instant. Écris un message type, puis enregistre-le ici pour le réutiliser en un toucher.</p>'}
    <label class="f" style="margin-top:12px">Enregistrer le message actuel comme modèle<input id="tpl-name" placeholder="Nom du modèle, ex. Envoi de documents" autocomplete="off"></label>
    <button class="btn primary" id="tpl-save" style="width:100%">Enregistrer comme modèle</button>`);
  $$('[data-t]').forEach(b => b.onclick = () => {
    const t = list[+b.dataset.t]; closeSheet();
    const cur = ed.value, sig = (cur.match(/\n\n--[\s\S]*$/) || [''])[0];
    ed.value = (cur.replace(sig, '').trim() ? cur.replace(sig, '').replace(/\s+$/, '') + '\n\n' : '') + t.text + sig;
    ed.dispatchEvent(new Event('input')); ed.focus(); toast('Modèle « ' + t.name + ' » inséré');
  });
  $$('[data-x]').forEach(b => b.onclick = async () => { const t = list[+b.dataset.x]; if (!(await askConfirm('Supprimer le modèle « ' + t.name + ' » ?', 'Supprimer'))) return; list.splice(+b.dataset.x, 1); LS.set('templates', list); templateSheet(ed); });
  $('#tpl-save').onclick = () => {
    const name = $('#tpl-name').value.trim(), text = ed.value.replace(/\n\n--[\s\S]*$/, '').trim();
    if (!name) { toast('Donne un nom au modèle'); return; }
    if (!text) { toast('Écris d’abord le message à garder'); return; }
    list.push({ name, text }); LS.set('templates', list); closeSheet(); toast('Modèle « ' + name + ' » enregistré');
  };
}
