"""Étiquette du dossier sous un mail de la réception, même juste après la réouverture de l’appli (noms des dossiers gardés sur l’iPhone). TEST=chips_sim.py sh tests/run.sh
Ancien en-tête : : ouvre chaque écran et les gestes principaux, échoue à la moindre erreur JavaScript.
Lancé par tests/run.sh (qui démarre les faux serveurs IMAP, TimeTree, IA et le relais) ; aussi appelé par release.sh."""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from fake_gmail import mock
from playwright.async_api import async_playwright
G = open(os.path.join(os.path.dirname(__file__), 'fake_google.js')).read()
APP = os.environ.get('APP', 'http://localhost:8765/')
RELAY = os.environ.get('RELAY', 'http://localhost:8899')
SET = "const _s=JSON.parse(localStorage.getItem('ml.settings'));Object.assign(_s,{relayUrl:'%s',relayToken:'s',ai:true,freeEmail:'testuser',myName:'Samuel'});localStorage.setItem('ml.settings',JSON.stringify(_s));localStorage.setItem('ml.tipGestures','true');" % RELAY
TOUCH = """([sel, ms]) => new Promise(res => { const el = document.querySelector(sel); const r = el.getBoundingClientRect();
  const t = new Touch({ identifier: 1, target: el, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 });
  el.dispatchEvent(new TouchEvent('touchstart', { touches: [t], targetTouches: [t], changedTouches: [t], bubbles: true, cancelable: true }));
  setTimeout(() => { el.dispatchEvent(new TouchEvent('touchend', { touches: [], targetTouches: [], changedTouches: [t], bubbles: true, cancelable: true })); res(); }, ms); })"""
fails = []
def check(cond, what):
    print(('ok   ' if cond else 'ÉCHEC ') + what)
    if not cond: fails.append(what)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={'width': 390, 'height': 844}, color_scheme='dark', has_touch=True)
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.add_init_script(mock); await pg.add_init_script(G); await pg.add_init_script(SET)
        await pg.goto(APP + '#/list/INBOX'); await pg.wait_for_timeout(3500)
        check('Travail' in await pg.inner_text('#list'), 'étiquette Travail sous le mail de Claire')
        check(len(await pg.evaluate("JSON.parse(localStorage.getItem('ml.labelsSnap')||'[]')")) > 0, 'noms des dossiers gardés sur l’iPhone')
        # réouverture : noms pas encore rechargés, la liste redessinée garde l'étiquette
        await pg.evaluate("labelsCache = null; labelsSnap = null; reDraw()"); await pg.wait_for_timeout(300)
        check('Travail' in await pg.inner_text('#list'), 'étiquette affichée avant le rechargement des dossiers')
        # rappel d'agenda en attente : il compte pour l'icône de l'appli, pas comme un mail non lu
        await pg.evaluate("paintBadge({ gmail: 0, free: 0, total: 1 })")
        check(await pg.evaluate("state.counts.own") == 0 and await pg.evaluate("document.querySelector('#badge-inbox').hidden"), 'rappel d’agenda : aucun « 1 non lu » fantôme')
        check(await pg.evaluate("!document.querySelector('#badge-agenda').hidden && document.querySelector('#badge-agenda').textContent") == '1', 'rappel d’agenda : pastille sur l’onglet Agenda')
        await pg.goto(APP + '#/today'); await pg.wait_for_timeout(2500); await pg.evaluate("paintBadge({ gmail: 0, free: 0, total: 1 })")
        check(await pg.locator('.td-rem').count() == 1, 'rappel d’agenda : une ligne dans Aujourd’hui')
        await pg.goto(APP + '#/list/INBOX'); await pg.wait_for_timeout(1500)
        await pg.evaluate("paintBadge({ gmail: 2, free: 1, total: 4 })")
        check(await pg.evaluate("state.counts.own") == 3 and (await pg.evaluate("document.querySelector('#badge-inbox').textContent")) == '3', 'mails : 2 Gmail + 1 Free = 3 non lus')
        check(not errs, 'aucune erreur JavaScript' + (' : ' + ' | '.join(errs[:3]) if errs else ''))
        await b.close()
    print('\n' + ('TOUT EST BON' if not fails else str(len(fails)) + ' échec(s)'))
    sys.exit(1 if fails else 0)
asyncio.run(main())
