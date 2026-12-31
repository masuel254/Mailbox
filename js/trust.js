'use strict';
/* ---------- Vérification anti-arnaque (4.39) ----------
   Tout se calcule sur l'iPhone, rien n'est envoyé ailleurs.
   Indices : contrôle d'authenticité fait par Gmail ou Free (SPF, DKIM, DMARC),
   nom affiché qui imite un organisme connu, adresse de réponse différente,
   liens trompeurs, mots qui mettent la pression. */

// Organismes souvent imités : mot cherché dans le nom affiché → domaines officiels
const TRUST_BRANDS = [
  [/ameli|assurance maladie|cpam|s[ée]curit[ée] sociale/i, ['ameli.fr', 'assurance-maladie.fr', 'monespacesante.fr', 'cnam.fr']],
  [/mon espace sant/i, ['monespacesante.fr', 'ameli.fr', 'assurance-maladie.fr']],
  [/imp[oô]ts?|dgfip|finances publiques|tr[ée]sor public/i, ['impots.gouv.fr', 'dgfip.finances.gouv.fr', 'finances.gouv.fr']],
  [/\bcaf\b|allocations familiales/i, ['caf.fr']],
  [/antai|amende|crit.?air/i, ['antai.gouv.fr', 'certificat-air.gouv.fr']],
  [/france travail|p[ôo]le emploi/i, ['francetravail.fr', 'pole-emploi.fr']],
  [/urssaf/i, ['urssaf.fr']],
  [/ants\b|carte grise|permis de conduire/i, ['ants.gouv.fr']],
  [/la poste|colissimo/i, ['laposte.fr', 'laposte.net', 'colissimo.fr', 'notifications.laposte.fr']],
  [/chronopost/i, ['chronopost.fr']],
  [/\bdhl\b/i, ['dhl.com', 'dhl.fr', 'dhl.de']],
  [/\bups\b/i, ['ups.com']],
  [/mondial relay/i, ['mondialrelay.fr', 'mondialrelay.com']],
  [/paypal/i, ['paypal.com', 'paypal.fr']],
  [/amazon/i, ['amazon.fr', 'amazon.com', 'amazon.de', 'amazon.co.uk']],
  [/apple|icloud/i, ['apple.com', 'icloud.com', 'email.apple.com']],
  [/netflix/i, ['netflix.com']],
  [/microsoft|outlook|office 365/i, ['microsoft.com', 'outlook.com', 'office.com', 'office365.com']],
  [/google|gmail/i, ['google.com', 'gmail.com', 'accounts.google.com']],
  [/\bfree\b(?! ?mobile)|free mobile|freebox/i, ['free.fr', 'freemobile.fr', 'free-mobile.fr', 'proxad.net']],
  [/\borange\b|sosh/i, ['orange.fr', 'orange.com', 'sosh.fr']],
  [/\bsfr\b|red by sfr/i, ['sfr.fr', 'sfr.com']],
  [/bouygues/i, ['bouyguestelecom.fr', 'bouygues.com']],
  [/\bedf\b/i, ['edf.fr', 'edf.com']],
  [/engie/i, ['engie.fr', 'engie.com']],
  [/totalenergies|total energies/i, ['totalenergies.fr', 'totalenergies.com']],
  [/cr[ée]dit agricole/i, ['credit-agricole.fr', 'ca-*.fr']],
  [/bnp/i, ['bnpparibas.com', 'bnpparibas.fr', 'mabanque.bnpparibas']],
  [/soci[ée]t[ée] g[ée]n[ée]rale/i, ['societegenerale.fr', 'socgen.com']],
  [/\blcl\b/i, ['lcl.fr', 'lcl.com']],
  [/banque postale/i, ['labanquepostale.fr']],
  [/boursorama|boursobank/i, ['boursorama.fr', 'boursobank.com', 'boursorama.com']],
  [/cr[ée]dit mutuel|\bcic\b/i, ['creditmutuel.fr', 'cic.fr', 'e-i.com']],
  [/caisse d.[ée]pargne|banque populaire/i, ['caisse-epargne.fr', 'banquepopulaire.fr', 'bpce.fr']],
  [/vinted/i, ['vinted.fr', 'vinted.com']],
  [/leboncoin/i, ['leboncoin.fr']],
  [/\bcdiscount\b/i, ['cdiscount.com']],
  [/\bfnac\b|darty/i, ['fnac.com', 'darty.com', 'fnacdarty.com']],
  [/dropbox/i, ['dropbox.com', 'dropboxmail.com']],
  [/docusign/i, ['docusign.net', 'docusign.com']],
];
const FREEMAIL = /^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|aol|icloud|me|gmx|mail|proton|protonmail|laposte|free|orange|sfr|wanadoo|neuf|bbox|yandex)\.[a-z.]+$/i;
const PRESSURE = /\burgent|immediate action|action required|act now|at risk of|permanent(?:ly)? delet|will be (?:deleted|suspended|closed|locked)|account (?:suspended|locked|on hold)|verify your (?:account|identity)|final (?:notice|warning|reminder)|payment (?:failed|declined)|storage (?:is )?full|update your (?:billing|payment)|supprim[ée]s? d[ée]finitivement|stockage (?:est )?(?:plein|satur)|action (?:imm[ée]diate|requise)|compte (?:a [ée]t[ée] |sera )?(?:suspendu|bloqu|d[ée]sactiv|ferm)|derni(?:er|ère) (?:rappel|avertissement|relance)|sous (?:24|48|72) ?h|dans les (?:24|48) ?heures|v[ée]rifie[rz] (?:votre|vos) (?:identit|compte|informations|coordonn)|confirme[rz] (?:votre|vos) (?:identit|compte|informations|coordonn|paiement)|mettre? [àa] jour (?:vos|votre) (?:informations|coordonn|moyen|carte)|carte (?:bancaire|bleue) (?:expir|refus)|paiement (?:refus|[ée]chou|en attente)|remboursement (?:en attente|disponible)|colis (?:en attente|bloqu|retenu)|frais de (?:livraison|douane|r[ée]exp[ée]dition)|amende (?:impay|major)|poursuites|saisie/i;

// extensions de site courantes ; une extension inconnue (« .fjo ») trahit souvent une adresse inventée
const TLD_OK = new Set('fr com net org eu de be ch lu uk es it nl pt at ie pl se dk no fi cz gr ro hu us ca au nz jp cn in br mx ar ma tn dz sn ci re gp mq yt nc pf io co me tv info biz pro app dev ai cloud online shop store site tech email news live xyz top club page blog paris bzh corsica alsace gouv gov edu int mobi name asia travel immo bank insurance example'.split(' '));
// hébergements gratuits de fichiers ou de pages, très utilisés pour cacher un faux site
const FREEHOST = /(^|\.)(storage\.googleapis\.com|firebasestorage\.googleapis\.com|firebaseapp\.com|web\.app|blob\.core\.windows\.net|r2\.dev|pages\.dev|workers\.dev|netlify\.app|vercel\.app|github\.io|glitch\.me|ngrok(-free)?\.app|ngrok\.io|000webhostapp\.com|weebly\.com|wixsite\.com|sites\.google\.com|docs\.google\.com\/forms|forms\.gle|s3\.amazonaws\.com|amazonaws\.com|ipfs\.|dweb\.link|webflow\.io|godaddysites\.com|square\.site|mystrikingly\.com)$/i;
// services d'envoi et de protection qui réécrivent les liens (normal, pas un piège) :
// suivis de clics des newsletters, et filtres anti-virus d'entreprise (Mailinblack, Mimecast, Proofpoint, Outlook…)
const LINK_GUARD = /(sendgrid|mailchimp|mcusercontent|list-manage|sendinblue|brevo|mailjet|mjt\.lu|sparkpost|exacttarget|salesforce|hubspot|awstrack|cmail|createsend|sarbacane|emsecure|safelinks\.protection\.outlook|mailinblack|mimecast|urldefense|proofpoint|pphosted|linkprotect\.cudasvc|barracuda|vadesecure|vadesecure|trendmicro|sophos|protection\.sophos|cisco\.com\/c\/|secure-web\.cisco|fireeye|forcepoint|altospam|mailcontrol|messagelabs|symantec|zscaler|clicktime|avanan|checkpoint|libraesva|hornetsecurity|ironport)/i;
const domOf = e => String(e || '').toLowerCase().split('@')[1] || '';
// domaine principal : « mail.notifs.ameli.fr » → « ameli.fr »
function baseDom(d) {
  const p = String(d || '').toLowerCase().replace(/\.$/, '').split('.');
  if (p.length <= 2) return p.join('.');
  const sld = p[p.length - 2];
  return (/^(co|com|gouv|org|net|ac|gov)$/.test(sld) && p.length > 2 ? p.slice(-3) : p.slice(-2)).join('.');
}
const domIs = (d, list) => list.some(x => x.includes('*') ? new RegExp('^' + x.replace(/\./g, '\\.').replace('*', '[a-z0-9-]+') + '$').test(baseDom(d)) || new RegExp('(^|\\.)' + x.replace(/\./g, '\\.').replace('*', '[a-z0-9-]+') + '$').test(d) : d === x || d.endsWith('.' + x));
function hostOf(u) { try { return new URL(u, 'https://x.invalid').hostname.toLowerCase(); } catch (e) { return ''; } }

/* Résultat du contrôle d'authenticité (en-tête Authentication-Results) */
function authOf(raw, fromDom) {
  // les commentaires entre parenthèses (« (2048-bit key; unprotected) ») contiennent parfois des « ; » : on les retire
  let s = String(raw || '').toLowerCase().replace(/\([^()]*\)/g, ' ').replace(/\s+/g, ' ');
  if (!s) return { known: false };
  const parts = s.split(';').map(x => x.trim());
  const res = k => { const p = parts.find(x => x.startsWith(k + '=')); return p ? (p.match(/^\w+=(\w+)/) || [])[1] || '' : ''; };
  const prop = (k, re) => parts.filter(x => x.startsWith(k + '=')).map(x => (x.match(re) || [])[1] || '').filter(Boolean);
  const dmarc = res('dmarc'), spf = res('spf'), dkim = res('dkim');
  const dkimOk = parts.filter(x => /^dkim=pass/.test(x)).map(x => (x.match(/header\.(?:d|i)=@?([a-z0-9.-]+)/) || [])[1] || '').filter(Boolean);
  const spfDom = prop('spf', /smtp\.(?:mailfrom|helo)=(?:[^\s@]*@)?([a-z0-9.-]+)/)[0] || '';
  const fb = baseDom(fromDom);
  const aligned = dkimOk.some(d => baseDom(d) === fb);
  const spfAligned = spf === 'pass' && spfDom && baseDom(spfDom) === fb;
  const fail = dmarc === 'fail' || (/^(fail|softfail)$/.test(spf) && dkim !== 'pass');
  const ok = !fail && (dmarc === 'pass' || aligned || spfAligned);
  return { known: !!(dmarc || spf || dkim), ok, fail, dmarc, spf, dkim };
}

/* Liens du mail : leur destination réelle, et les textes qui annoncent un autre site */
function linksOf(html, text) {
  const out = [];
  if (html) {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      doc.querySelectorAll('a[href]').forEach(a => {
        const href = a.getAttribute('href') || '';
        if (!/^https?:/i.test(href)) return;
        const t = (a.textContent || '').trim();
        const shown = (t.match(/^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/:?#]|\s*$)/i) || [])[1] || '';
        out.push({ host: hostOf(href), shown: shown.toLowerCase(), text: t.slice(0, 60) });
      });
    } catch (e) {}
  } else (String(text || '').match(/https?:\/\/[^\s<>"')]+/g) || []).forEach(u => out.push({ host: hostOf(u), shown: '', text: '' }));
  return out.filter(l => l.host);
}

/* Analyse complète. info = { name, email, auth, replyTo, html, text, known, mine } */
function trustCheck(info) {
  const email = String(info.email || '').toLowerCase(), dom = domOf(email), base = baseDom(dom);
  const name = String(info.name || '');
  const reasons = [];   // { lvl: 'ok' | 'warn' | 'bad', t }
  let bad = 0, warn = 0;
  const add = (lvl, t) => { reasons.push({ lvl, t }); if (lvl === 'bad') bad++; else if (lvl === 'warn') warn++; };

  // 1. authenticité
  const au = authOf(info.auth, dom);
  if (au.fail) add('bad', 'Le contrôle d’authenticité a échoué : ce mail ne vient sans doute pas de ' + (dom || 'cette adresse'));
  else if (au.ok) add('ok', 'Adresse d’envoi vérifiée : le mail vient bien de ' + base);
  else if (au.known) add('unk', 'Le contrôle d’authenticité ne confirme pas l’adresse, sans la contredire');
  else add('unk', info.acc === 'free' ? 'Free n’a pas transmis de contrôle d’authenticité pour ce mail' : 'Pas de contrôle d’authenticité disponible pour ce mail');

  // 2. nom affiché qui imite un organisme
  const brand = TRUST_BRANDS.find(([re]) => re.test(name) || re.test(String(info.subject || '').slice(0, 80)) && re.test(name));
  const nameHit = TRUST_BRANDS.find(([re]) => re.test(name));
  let mismatch = false;
  if (nameHit && dom && !domIs(dom, nameHit[1])) {
    const who = (name.match(nameHit[0]) || [name])[0];
    mismatch = true;
    if (FREEMAIL.test(dom)) add('bad', 'Le nom dit « ' + who + ' » mais l’adresse est une boîte perso (' + dom + ')');
    else add('bad', 'Le nom dit « ' + who + ' » mais l’adresse vient de ' + base + ', qui n’est pas son site officiel');
  } else if (nameHit && dom) add('ok', 'L’adresse correspond bien au nom affiché');
  void brand;

  // 3. adresse de réponse différente
  const rt = parseAddr(info.replyTo || '').email || '';
  if (rt && baseDom(domOf(rt)) !== base && !FREEMAIL.test(dom) && (nameHit || FREEMAIL.test(domOf(rt))))
    add('warn', 'Si tu réponds, ta réponse part vers une autre adresse : ' + rt.toLowerCase());

  // 4. liens
  const links = linksOf(info.html, info.text);
  const fake = links.filter(l => l.shown && baseDom(l.shown) !== baseDom(l.host) && !/^(?:click|links?|email|e|t|track|go|r|redirect|mail)\./.test(l.host) && !LINK_GUARD.test(l.host));
  const weird = links.filter(l => /^xn--|\.xn--/.test(l.host) || /^\d+\.\d+\.\d+\.\d+$/.test(l.host) || /(bit\.ly|tinyurl|t\.co|is\.gd|cutt\.ly|rb\.gy|shorturl)/.test(l.host));
  if (fake.length) add(au.ok && !mismatch ? 'warn' : 'bad', 'Un lien affiche « ' + fake[0].shown + ' » mais ouvre en réalité ' + fake[0].host);
  if (weird.length) add('warn', 'Lien caché ou raccourci : ' + weird[0].host);
  if (nameHit && links.length && !fake.length) {
    const off = links.filter(l => !domIs(l.host, nameHit[1]) && baseDom(l.host) !== base && !/(apple\.com|google\.com|play\.google|facebook|twitter|x\.com|linkedin|youtube|instagram)/.test(l.host));
    if (!off.length) add('ok', links.length + ' lien' + (links.length > 1 ? 's' : '') + ', tous vers le site officiel');
  }

  // 4 bis. adresse inventée : extension inconnue, nom de site sans voyelles
  const tld = dom.split('.').pop(), label = base.split('.')[0] || '';
  if (dom && !TLD_OK.has(tld)) add('warn', 'Extension d’adresse inhabituelle (.' + tld + ') : souvent une adresse inventée');
  if (label.length >= 4 && !/[aeiouy]/i.test(label)) add('warn', 'Nom de site qui ressemble à une suite de lettres au hasard (' + base + ')');
  // 4 ter. il se fait passer pour toi
  const me = norm => String(norm || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/gi, '').toLowerCase();
  const myNames = [settings.email, settings.freeEmail].filter(Boolean).map(e => me(String(e).split('@')[0]));
  if (name && myNames.some(n => n.length >= 5 && me(name) === n) && !isMe(email)) add('bad', 'Le nom affiché est le tien (« ' + name + ' ») mais l’adresse n’est pas la tienne');
  // 4 quater. pas adressé à toi
  const tos = splitAddrs(info.to || '').map(parseAddr).map(a => a.email).filter(Boolean);
  if (tos.length && !tos.some(isMe) && !info.list && !info.known) add('warn', 'Ce mail n’est pas adressé à toi mais à ' + tos[0]);
  // 4 cinquies. liens vers un hébergement gratuit
  const fh = links.find(l => FREEHOST.test(l.host));
  if (fh) add('warn', 'Lien vers un hébergement gratuit de fichiers (' + fh.host + '), souvent utilisé pour cacher un faux site');

  // 5. pression
  const body = (String(info.subject || '') + ' ' + (info.text || (info.html || '').replace(/<[^>]+>/g, ' '))).slice(0, 8000);
  const pr = body.match(PRESSURE);
  const linkOut = links.some(l => baseDom(l.host) !== base);
  // la pression ne compte que pour un inconnu non vérifié qui imite un organisme ou envoie vers un autre site
  if (pr && !au.ok && !info.known && (nameHit || linkOut || rt || warn)) add('warn', 'Le mail met la pression (« ' + pr[0].trim() + ' »)');

  // 6. déjà en contact
  if (info.known) add('ok', 'Tu as déjà écrit à cette adresse');

  const level = bad || warn >= 3 ? 'bad' : warn ? 'warn' : au.ok || info.known ? 'ok' : 'unk';
  return { level, reasons, mismatch, dom, base, au, info };
}

const TRUST_TITLE = { ok: 'Expéditeur vérifié', warn: 'À vérifier avant de cliquer', bad: 'Probablement une arnaque', unk: 'Expéditeur non vérifiable' };
const TRUST_ICON = { ok: '✓', warn: '!', bad: '✕', unk: '?' };

/* Bandeau sous le titre du mail ; touché, il déplie le détail */
function trustBanner(r) {
  if (!r) return '';
  const first = (r.reasons.find(x => x.lvl === r.level) || r.reasons[0] || {}).t || (r.level === 'unk' ? 'Pas de contrôle d’authenticité disponible pour ce mail' : '');
  const tips = r.level === 'bad' ? '<p class="tr-tip">Ne clique sur aucun lien et ne donne aucune information. En cas de doute, ouvre toi-même l’app ou le site officiel.</p>'
    : r.level === 'warn' ? '<p class="tr-tip">Avant de cliquer, vérifie l’adresse de l’expéditeur, ou passe par l’app ou le site officiel.</p>' : '';
  return `<div class="trust ${r.level}" id="trust"><button class="tr-head" aria-expanded="false" aria-controls="tr-more">
      <span class="tr-ic" aria-hidden="true">${TRUST_ICON[r.level]}</span>
      <span class="tr-txt"><b>${TRUST_TITLE[r.level]}</b><span>${esc(first)}</span></span>
      <span class="tr-chev" aria-hidden="true">›</span></button>
    <div class="tr-more" id="tr-more" hidden><ul>${r.reasons.map(x => `<li class="${x.lvl}"><span aria-hidden="true">${x.lvl === 'ok' ? '✓' : x.lvl === 'bad' ? '✕' : x.lvl === 'unk' ? '?' : '!'}</span>${esc(x.t)}</li>`).join('') || '<li class="unk"><span aria-hidden="true">?</span>Rien à signaler, mais rien de confirmé non plus</li>'}</ul>${tips}<button class="btn tr-ai" id="tr-ai">✦ Demander l’avis de l’IA</button><div class="tr-aiout" id="tr-aiout" aria-live="polite"></div>${r.info && r.info.auth ? `<details class="tr-raw"><summary>Détail technique</summary><code>${esc(String(r.info.auth).slice(0, 600))}</code></details>` : ''}</div></div>`;
}
/* lecture compacte : vert ou gris = petite pastille dans la ligne des étiquettes (le bandeau s'ouvre au toucher) */
function syncTrustPill() {
  const v = $('.th-compact'), t = $('#trust'), chips = v && $('.thread-chips', v); if (!chips) return;
  let p = $('#tr-pill', chips);
  const lvl = t && ['ok', 'unk'].find(c => t.classList.contains(c));
  if (!lvl) { if (p) p.remove(); return; }
  if (!p) { p = document.createElement('button'); p.id = 'tr-pill'; chips.insertBefore(p, $('.chip-btn', chips)); }
  p.className = 'chip chip-btn tr-pill ' + lvl;
  p.innerHTML = lvl === 'ok' ? '✓ Vérifié' : '? Non vérifiable';
  p.setAttribute('aria-expanded', t.classList.contains('open'));
  p.onclick = () => { const h = $('#trust .tr-head'); if (h) h.click(); p.setAttribute('aria-expanded', $('#trust').classList.contains('open')); };
}
function wireTrust(root) {
  const b = $('#trust .tr-head', root || document); if (!b) return;
  const ai = $('#tr-ai'); if (ai) ai.onclick = () => trustAI(ai);
  b.onclick = () => { const m = $('#tr-more'), o = m.hidden; m.hidden = !o; b.setAttribute('aria-expanded', o); $('#trust').classList.toggle('open', o); };
  syncTrustPill();
}

/* Adresse de l'expéditeur sous son nom : domaine en gras, en orange s'il ne colle pas */
// points de coupure possibles après les points, tirets et soulignés
const wb = t => esc(t).replace(/([._-])/g, '$1<wbr>');
function fromAddrHTML(email, r, known) {
  if (!email || isMe(email)) return '';
  const [loc, d] = String(email).toLowerCase().split('@');
  return `<button class="from-addr${r && r.mismatch ? ' warn' : ''}" data-copy="${esc(email)}" aria-label="Copier l’adresse ${esc(email)}"><span class="fa-loc">${wb(loc)}</span><wbr><b>@${wb(d || '')}</b></button>${known ? '<span class="fa-known">déjà en contact</span>' : ''}`;
}
function wireFromAddr(root) {
  const b = $('.from-addr', root || document); if (!b) return;
  b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy); toast('Adresse copiée'); } catch (e) { toast(b.dataset.copy); } };
}
function knownAddr(email) {
  const e = String(email || '').toLowerCase();
  return !!e && LS.get('recentTo', []).some(r => String(r.e || '').toLowerCase() === e);
}

/* Après affichage : boutons, puis (via le relais) contact déjà connu et liens comparés aux listes publiques */
function afterTrust(t) {
  trustCur = t; wireFromAddr(); wireTrust();
  if (!t || typeof relayOn === 'function' && !relayOn()) return;
  const info = t.r.info, hosts = [...new Set(linksOf(t.html, t.text).map(l => l.host))].slice(0, 80);
  const memo = (state.trustMemo = state.trustMemo || {});
  const cached = (k, f) => memo[k] && Date.now() - memo[k].at < 3600e3 ? Promise.resolve(memo[k].v) : f().then(v => { memo[k] = { at: Date.now(), v }; return v; }).catch(() => null);
  const email = String(info.email || '').toLowerCase();
  Promise.all([
    info.known ? Promise.resolve(true) : cached('ct:' + email, () => rapi('/contacts/suggest?q=' + encodeURIComponent(email)).then(r => (r.items || []).some(x => String(x.email).toLowerCase() === email && x.sent > 0))),
    hosts.length ? cached('ph:' + hosts.slice().sort().join(','), () => rapi('/trust/check', { method: 'POST', body: { hosts } })) : Promise.resolve(null)
  ]).then(([known, res]) => {
    if (!$('#trust')) return;
    const r = known && !info.known ? trustCheck(Object.assign({}, info, { known: true })) : t.r;
    if (res && (res.listed || []).length) { r.reasons.unshift({ lvl: 'bad', t: 'Lien signalé comme faux site dans les listes anti-arnaque : ' + res.listed[0] }); r.level = 'bad'; }
    else if (res && res.n) r.reasons.push({ lvl: 'ok', t: 'Aucun lien signalé dans les listes anti-arnaque (OpenPhish, Phishing.Database)' });
    if (r === t.r && !res) return;
    t.r = r;
    const open = $('#trust').classList.contains('open');
    $('#trust').outerHTML = trustBanner(r); wireTrust();
    if (open) $('#trust .tr-head').click();
    if (known && !info.known) { const a = $('.from-addr'); if (a && !$('.sender-top .fa-known')) a.insertAdjacentHTML('afterend', '<span class="fa-known">déjà en contact</span>'); }
  });
}

/* Avis de l'IA (Groq, via le relais) : seulement sur demande */
let trustCur = null;
async function trustAI(btn) {
  const r = trustCur && trustCur.r, out = $('#tr-aiout'); if (!r || !out) return;
  const i = r.info, links = [...new Set(linksOf(trustCur.html, trustCur.text).map(l => l.host + (l.shown ? ' (texte affiché : ' + l.shown + ')' : '')))].slice(0, 20);
  const body = String(i.text || (i.html || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ')).replace(/\s+/g, ' ').slice(0, 6000);
  const text = ['Nom affiché : ' + (i.name || ''), 'Adresse : ' + (i.email || ''), 'Adresse de réponse : ' + (i.replyTo || 'la même'), 'Samuel lui a déjà écrit : ' + (i.known ? 'oui' : 'non'),
    'Contrôle d’authenticité : ' + (i.auth || 'aucun'), 'Liens vers : ' + (links.join(', ') || 'aucun'), 'Indices de l’appli : ' + r.reasons.map(x => x.t).join(' | '),
    'À savoir : beaucoup d’entreprises font passer les liens par un filtre de sécurité qui les réécrit (Mailinblack, Mimecast, Proofpoint, Outlook Safe Links, Barracuda…), et les newsletters par un suivi de clics : ce n’est pas suspect en soi.',
    'Objet : ' + (i.subject || ''), 'Texte : ' + body].join('\n');
  btn.disabled = true; btn.textContent = '✦ Analyse en cours…';
  try {
    const a = await rapi('/ai/trust', { method: 'POST', body: { text } });
    const v = { sur: 'ok', douteux: 'warn', arnaque: 'bad' }[a.verdict] || 'unk';
    out.className = 'tr-aiout ' + v;
    out.innerHTML = `<b>IA : ${esc(a.titre || { ok: 'Ça semble sûr', warn: 'Douteux', bad: 'Arnaque probable', unk: 'Avis incertain' }[v])}</b>${(a.raisons || []).length ? '<ul>' + a.raisons.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : ''}${a.conseil ? '<p>' + esc(a.conseil) + '</p>' : ''}`;
    btn.remove();
    const rank = { unk: 0, ok: 1, warn: 2, bad: 3 };
    const trusted = r.au && r.au.ok && i.known && !r.reasons.some(x => x.lvl === 'bad');
    const nv = trusted && v === 'bad' ? 'warn' : v;
    if ((nv === 'bad' || nv === 'warn') && rank[nv] > rank[r.level]) {
      const v2 = nv; r.level = v2; const tb = $('#trust'); tb.classList.remove('ok', 'warn', 'unk'); tb.classList.add(v2);
      syncTrustPill(); $('#trust .tr-ic').textContent = TRUST_ICON[v2]; $('#trust .tr-txt b').textContent = TRUST_TITLE[v2]; $('#trust .tr-txt span').textContent = 'Avis de l’IA : ' + (a.titre || '');
    }
  } catch (e) { btn.disabled = false; btn.textContent = '✦ Demander l’avis de l’IA'; out.textContent = 'IA indisponible : ' + e.message; }
}
