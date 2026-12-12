'use strict';
/* ---------- Démarrage ---------- */
applySettings();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applySettings);
route();
if (auth.token() || relayGmailOn()) {
  api('profile').then(p => { if (p && p.emailAddress && p.emailAddress !== settings.email) { settings.email = p.emailAddress; saveSettings(); } }).catch(() => {});
  updateBadge();
}
/* Retour dans l'appli après l'avoir quittée : on repart de la réception (sauf mail en cours d'écriture, sauf retour éclair) */
let hiddenAt = 0, hiddenAtPrev = 0;
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') hiddenAt = Date.now(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  const away = hiddenAt && Date.now() - hiddenAt > 20000; hiddenAtPrev = hiddenAt; hiddenAt = 0;
  if (away && !/^#\/(compose|reply|fwd|search\/|smart\/|list\/INBOX$)/.test(location.hash || '') && !(/^#\/(thread|free)\//.test(location.hash || '') && /^#\/(search|smart)\//.test(state.lastList || '') && Date.now() - hiddenAtPrev < 600000) && !document.querySelector('#sheet.open')) {
    const home = (settings.home === 'today' ? '#/today' : '#/list/INBOX');
    if (location.hash !== home) { history.replaceState(null, '', home); window.dispatchEvent(new HashChangeEvent('hashchange')); }
    window.scrollTo(0, 0);
  }
  const h = location.hash || '#/list/INBOX';
  if (h.startsWith('#/list/') && state.listCtx) { const c = state.listCtx; const d = state.lists[c.cacheKey]; if (d && Date.now() - d.at > 60000) loadList(c.key, c.q, c.cacheKey, c.plain, true); }
  updateBadge();
});
setInterval(() => { if (document.visibilityState === 'visible' && (auth.token() || relayOn())) updateBadge(); }, 120000);
document.addEventListener('visibilitychange', () => { if (auth.token() || relayOn()) updateBadge(document.visibilityState === 'hidden' ? true : false); });
checkUpdate();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  // Le relais a signalé un nouveau mail ou un changement de non lus pendant que l'app est ouverte
  navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'mail') { refreshVisibleList(); setTimeout(() => updateBadge(true), 1500); } });
}
// Filet de sécurité : vérification chaque minute quand l'app est au premier plan
setInterval(() => { if (document.visibilityState === 'visible' && relayOn() && (relayGmailOn() || freeOn())) updateBadge(); }, 60000);
// Réception en direct : l'appli attend les changements signalés par le relais (nouveau mail, lu, supprimé…)
watchInbox();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') watchInbox(); });

/* ---------- Tirer pour rafraîchir (toutes les listes) ---------- */
async function pullRefresh() {
  const view = (location.hash || '#/list/INBOX').slice(2).split('?')[0].split('/')[0];
  if (view === 'list' || view === 'search') { const c = state.listCtx; if (c) return loadList(c.key, c.q, c.cacheKey, c.plain, 'fresh'); }
  if (view === 'today') return renderToday(true);
  if (view === 'agenda') { state.agCache = null; return renderAgenda(); }
  if (view === 'contacts') return loadContacts(true).then(() => renderContacts());
  if (view === 'labels') { state.folders = null; LS.del('foldersCache'); return renderLabels(); }
  return route();
}
(() => {
  const ind = document.createElement('div'); ind.id = 'ptr'; ind.setAttribute('aria-hidden', 'true'); ind.innerHTML = '<span class="ptr-i">↓</span><span class="ptr-t">Tirer pour actualiser</span>';
  document.body.appendChild(ind);
  let y0 = null, x0 = 0, dy = 0, busy = false, on = false;
  const NO = ['compose', 'thread', 'free'];
  const set = (h, t, arm) => { ind.style.transform = `translateY(${Math.min(h, 90) - 60}px)`; ind.style.opacity = Math.min(1, h / 50); ind.querySelector('.ptr-t').textContent = t; ind.classList.toggle('arm', !!arm); };
  document.addEventListener('touchstart', e => {
    const view = (location.hash || '#/list/INBOX').slice(2).split('/')[0];
    if (busy || scrollY > 0 || NO.includes(view) || !$('#sheet').hidden || e.touches.length !== 1) { y0 = null; return; }
    if (e.target.closest('input,textarea,select,.sheet')) { y0 = null; return; }
    y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; dy = 0; on = false;
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (y0 === null) return;
    const t = e.touches[0]; dy = t.clientY - y0;
    if (!on) { if (Math.abs(t.clientX - x0) > Math.abs(dy) || dy < 8 || scrollY > 0) { if (Math.abs(t.clientX - x0) > 12 || dy < -4) y0 = null; return; } on = true; }
    const h = dy * 0.55; window.__pulling = true;
    set(h, h > 70 ? 'Relâcher pour actualiser' : 'Tirer pour actualiser', h > 70);
  }, { passive: true });
  document.addEventListener('touchend', async () => {
    setTimeout(() => { window.__pulling = false; }, 600);
    if (y0 === null || !on) { y0 = null; return; }
    y0 = null;
    if (dy * 0.55 <= 70) { set(0, '', false); return; }
    busy = true; ind.classList.add('busy'); set(80, 'Actualisation…', false);
    try { await Promise.race([pullRefresh(), sleep(12000)]); } catch (e) {}
    busy = false; ind.classList.remove('busy'); set(0, '', false);
  });
})();
// A− / A+ dans un mail : taille du texte réglée d'un geste (gardée pour la suite)
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-fs]'); if (!b) return; settings.fontSize = Math.max(14, Math.min(28, settings.fontSize + +b.dataset.fs)); saveSettings(); toast('Taille du texte : ' + settings.fontSize + ' px'); });
// Astuce affichée une seule fois : les gestes ne se devinent pas
setTimeout(() => { if (!LS.get('tipGestures', false) && (location.hash || '').match(/#\/(list|today)/)) { LS.set('tipGestures', true); toast('Astuce : appui long sur un mail ou un dossier pour voir toutes ses actions', { label: 'OK', run: () => {} }); } }, 2500);
onNetChange();
// Bouton « Plus » d'un mail : déplie les autres actions sur place, sans nouvelle fenêtre
// « Plus » dans un mail : les actions rares s'ouvrent dans une feuille ; chaque bouton y déclenche le vrai bouton caché du mail
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('#t-more'); if (!b) return; const m = $('#tb-more'); if (!m) return;
  const sub = ($('.thread-title') || {}).textContent || '';
  openSheet(`<span class="grip"></span><h2 class="am-t">Autres actions</h2>${sub ? `<p class="fhint am-s">${esc(sub)}</p>` : ''}<div class="amenu">${$$('button', m).map(x => `<button class="btn ${x.className}" data-px="${x.id}" ${x.getAttribute('aria-pressed') ? 'aria-pressed="' + x.getAttribute('aria-pressed') + '"' : ''}>${x.innerHTML}</button>`).join('')}</div>`);
  $$('#sheet [data-px]').forEach(x => x.onclick = ev => { ev.stopPropagation(); const id = x.dataset.px; closeSheet(); setTimeout(() => { const t = document.getElementById(id); if (t) t.click(); }, 0); });
});
// Relais pas à jour : bandeau avec la commande à copier (sinon certaines fonctions échouent sans explication)
async function checkRelayVersion() {
  if (!relayOn() || !navigator.onLine) return;
  let r; try { r = await rapi('/status'); } catch (e) { return; }
  const old = document.getElementById('relay-old'); if (old) old.remove();
  if (r && r.relayVersion && !verLt(r.relayVersion, MIN_RELAY)) return;
  const cmd = 'curl -fsSL https://raw.githubusercontent.com/masuel254/Mailbox/main/relay/install.sh | sudo bash';
  const b = document.createElement('div'); b.id = 'relay-old';
  b.innerHTML = `<b>Ton relais n’est pas à jour</b> (${esc((r && r.relayVersion) || 'ancienne version')}). Lance la commande dans Termius.<div><button type="button" id="ro-copy">Copier la commande</button><button type="button" id="ro-x" aria-label="Fermer">✕</button></div>`;
  document.body.appendChild(b);
  $('#ro-copy').onclick = () => { navigator.clipboard.writeText(cmd).then(() => toast('Commande copiée : colle-la dans Termius')).catch(() => toast(cmd)); };
  $('#ro-x').onclick = () => b.remove();
}
setTimeout(checkRelayVersion, 4000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(checkRelayVersion, 3000); });

/* Zoom avec deux doigts : sur iPhone, les barres fixes (bas d'écran) restent accrochées à la page non zoomée et
   finissent au milieu de l'écran. On les masque tant que la page est zoomée, elles reviennent au dézoom. */
if (window.visualViewport) {
  const vvFix = () => document.body.classList.toggle('zoomed', window.visualViewport.scale > 1.02);
  window.visualViewport.addEventListener('resize', vvFix); window.visualViewport.addEventListener('scroll', vvFix);
}
/* Zoom resté actif en changeant d'écran (ex. après un champ touché) : on revient à la taille normale,
   sinon la barre du bas reste cachée. Basculer la balise viewport force iPhone à dézoomer. */
window.addEventListener('hashchange', () => setTimeout(() => {
  const vv = window.visualViewport; if (!vv || vv.scale <= 1.02) return;
  const m = document.querySelector('meta[name=viewport]'); if (!m) return;
  const c = m.getAttribute('content');
  m.setAttribute('content', 'width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover');
  setTimeout(() => { m.setAttribute('content', c); document.body.classList.toggle('zoomed', vv.scale > 1.02); }, 350);
}, 150));
/* iPhone : barres fixes du bas (Répondre, onglets, sélection) qui « remontent » au milieu de l'écran.
   Cause : après un clavier, un retour d'arrière-plan ou un défilement à inertie, iOS garde parfois une ancienne
   hauteur d'écran pour les éléments fixés en bas. On mesure où la barre est vraiment et on la recolle au bas
   de l'écran visible ; on force aussi iOS à la redessiner quand le défilement s'arrête. */
(() => {
  const vv = window.visualViewport;
  // « en train d'écrire » seulement si le clavier est vraiment ouvert : un champ resté actif après coup (caché, fermé)
  // bloquait la remise en place de la barre, qui restait alors au milieu de l'écran
  const field = a => a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable);
  const kbOpen = () => vv && vv.height < window.innerHeight - 120;
  const typing = () => { const a = document.activeElement; if (!field(a)) return false; if (!a.isConnected || !a.getClientRects().length) { try { a.blur(); } catch (e) {} return false; } return kbOpen(); };
  const dbg = o => { try { const l = LS.get('pinLog2', []); l.push(Object.assign({ at: Date.now(), h: location.hash.slice(0, 30) }, o)); LS.set('pinLog2', l.slice(-15)); } catch (e) {} };
  const bars = () => ['.reply-bar', '#tabbar', '#selbar'].map(s => document.querySelector(s)).filter(el => el && el.getClientRects().length && getComputedStyle(el).position === 'fixed');
  /* Vraie cause (déc. 2026) : au retour d'arrière-plan, iOS garde parfois la hauteur d'écran « clavier ouvert »
     (≈ 510 au lieu de 852) alors que le clavier est fermé. La barre, l'écran visible ET innerHeight disent tous 510 :
     se comparer à eux ne détectait rien. Référence indépendante : la plus grande hauteur vue sans clavier dans cette
     orientation (gardée sur l'iPhone, plafonnée à la taille de l'écran). */
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const okey = () => innerWidth > innerHeight ? 'l' : 'p';
  const scrMax = () => Math.max(screen.width, screen.height);
  const scrFor = () => okey() === 'l' ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
  const fullH = () => {
    const m = LS.get('fullH', {}), k = okey(), cur = Math.round(Math.max(innerHeight, vv ? vv.height : 0));
    const anyField = field(document.activeElement);
    if (!anyField && cur > (m[k] || 0) && cur <= scrMax() + 2) { m[k] = cur; LS.set('fullH', m); }
    let h = m[k] || cur;
    // appli installée, écran plein (barre d'état transparente) : la hauteur normale est celle de l'écran
    if (standalone && !anyField) h = Math.max(h, scrFor());
    return h;
  };
  const stale = () => { if (field(document.activeElement)) return false; const h = fullH(); return innerHeight < h - 120 && (!vv || vv.height < h - 120); };
  let nudged = 0;
  // remet iOS d'aplomb : petit changement de la balise viewport (oblige à recalculer la hauteur d'écran)
  const nudge = () => { if (Date.now() - nudged < 4000) return; nudged = Date.now(); const m = document.querySelector('meta[name=viewport]'); if (!m) return; const c = m.content; m.content = c + ', maximum-scale=1'; setTimeout(() => { m.content = c; window.scrollTo(window.scrollX, window.scrollY); setTimeout(pin, 80); }, 60); };
  const pin = () => {
    if (!vv || vv.scale > 1.02 || typing()) return;
    // page tirée vers le bas (actualiser) : iOS décale l'écran visible le temps de l'élastique ; mesurer à ce moment-là
    // faisait remonter la barre au milieu. On la laisse à sa place normale et on revérifie une fois relâché.
    if (window.__pulling || scrollY < 0 || vv.offsetTop < 0) { bars().forEach(el => { el.style.transform = ''; }); return; }
    /* Clavier fermé : on ne se fie JAMAIS à l'écran visible d'iOS (visualViewport). Au retour d'arrière-plan il garde
       souvent la hauteur « clavier ouvert » (diagnostic du 7 déc. : vh=609 pour ih=956) et la barre était remontée de
       347 points par ce code même. Référence : la hauteur de la fenêtre, ou la hauteur normale retenue si iOS l'a faussée. */
    const st = stale();
    let bottom = innerHeight;
    if (st) { bottom = fullH(); nudge(); }
    bars().forEach(el => {
      el.style.transform = '';
      const d = Math.round(bottom - el.getBoundingClientRect().bottom);
      if ((d > 2 && d < 800) || (d < -2 && d > -800)) { el.style.transform = `translateY(${d}px)`; dbg({ d, st: st ? 1 : 0, full: fullH(), scr: screen.height, ih: innerHeight, vh: Math.round(vv.height), ot: Math.round(vv.offsetTop), sy: Math.round(scrollY), el: el.id || el.className }); try { LS.set('pinDbg', { at: Date.now(), d, ih: innerHeight, vh: Math.round(vv.height), ot: Math.round(vv.offsetTop), el: el.id || el.className }); } catch (e) {} }
    });
  };
  const repaint = () => { bars().forEach(el => { el.style.willChange = 'transform'; void el.offsetHeight; requestAnimationFrame(() => { el.style.willChange = ''; }); }); pin(); };
  let t = 0; const soon = (ms) => { clearTimeout(t); t = setTimeout(repaint, ms); };
  window.addEventListener('scroll', () => soon(120), { passive: true });
  window.addEventListener('resize', () => soon(60));
  if (vv) { vv.addEventListener('resize', () => soon(60)); vv.addEventListener('scroll', () => soon(120)); }
  // Après le clavier : si iOS a zoomé sur le champ, on revient à l'échelle normale (sinon les barres restent masquées)
  const unzoom = () => { if (!vv || vv.scale <= 1.02) return; const m = document.querySelector('meta[name=viewport]'); if (!m) return; const c = m.content; m.content = c + ', maximum-scale=1'; setTimeout(() => { m.content = c; document.body.classList.toggle('zoomed', vv.scale > 1.02); repaint(); }, 60); };
  document.addEventListener('focusout', () => { setTimeout(() => { if (typing()) return; unzoom(); window.scrollTo(window.scrollX, window.scrollY); repaint(); }, 250); });
  // en partant en arrière-plan : on ferme le clavier, iOS n'a plus de hauteur « clavier » à garder (le brouillon reste enregistré)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { const a = document.activeElement; if (field(a)) try { a.blur(); } catch (e) {} } });
  // au retour : plusieurs vérifications, iOS remet sa hauteur d'écran en place en plusieurs temps
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') [50, 300, 800, 1600].forEach(ms => setTimeout(repaint, ms)); });
  window.addEventListener('pageshow', () => [50, 300, 800].forEach(ms => setTimeout(repaint, ms)));
  window.addEventListener('hashchange', () => { const a = document.activeElement; if (field(a) && !kbOpen()) try { a.blur(); } catch (e) {} setTimeout(repaint, 350); setTimeout(repaint, 1200); });
  // chaque fin de toucher : la barre est revérifiée tout de suite (au lieu d'attendre)
  document.addEventListener('touchend', () => soon(150), { passive: true });
  // filet de sécurité : vérification légère toutes les 1,5 s quand l'appli est affichée
  setInterval(() => { if (document.visibilityState === 'visible') pin(); }, 1000);
  window.__pin = pin;  // pour les tests
})();
// Ligne du haut d'un mail figée : un trait apparaît sous elle quand on a défilé
window.addEventListener('scroll', () => { const t = document.querySelector('.th-top'); if (t) t.classList.toggle('stuck', window.scrollY > 8); }, { passive: true });

/* Liste : en faisant défiler vers le bas, le haut (titre, onglets) se replie pour laisser la place aux mails ; il revient en remontant */
(() => {
  const v = document.getElementById('view'); if (!v) return;
  let last = 0, acc = 0;
  v.addEventListener('scroll', () => {
    const y = v.scrollTop, d = y - last; last = y;
    if (!document.querySelector('.sticky-head .home-seg')) { document.body.classList.remove('hd-min'); return; }
    if (y < 30) { acc = 0; document.body.classList.remove('hd-min'); return; }
    acc = (acc > 0) === (d > 0) ? acc + d : d;
    if (acc > 40 && y > 140) document.body.classList.add('hd-min');
    else if (acc < -50) document.body.classList.remove('hd-min');
  }, { passive: true });
  window.addEventListener('hashchange', () => { document.body.classList.remove('hd-min'); last = 0; acc = 0; });
})();
