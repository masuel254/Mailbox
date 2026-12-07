"""Barre du bas au milieu après un retour d’arrière-plan : iOS garde la hauteur « clavier ouvert » (barre, écran visible et innerHeight disent tous ≈ 510 au lieu de 844). La barre doit revenir tout en bas, sans rien casser quand le clavier est vraiment ouvert. TEST=bar3_sim.py sh tests/run.sh"""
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
STALE = """() => { const vv = window.visualViewport; window.__ih = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => 510 });
  Object.defineProperty(vv, 'height', { configurable: true, get: () => 510 });
  document.querySelector('#tabbar').style.bottom = '334px'; }"""
UNSTALE = """() => { Object.defineProperty(window, 'innerHeight', window.__ih); delete window.visualViewport.height; document.querySelector('#tabbar').style.bottom = ''; }"""
BOT = "() => Math.round(document.querySelector('#tabbar').getBoundingClientRect().bottom)"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={'width': 390, 'height': 844}, color_scheme='dark', has_touch=True)
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.add_init_script(mock); await pg.add_init_script(G); await pg.add_init_script(SET)
        await pg.goto(APP + '#/list/INBOX'); await pg.wait_for_timeout(2500)
        await pg.evaluate('window.__pin()')
        check(await pg.evaluate(BOT) == 844, 'état normal : barre en bas')
        check(await pg.evaluate("document.querySelector('#tabbar').style.transform") in ('', None), 'état normal : aucun décalage')
        check(await pg.evaluate("(LS.get('fullH', {}).p || 0)") == 844, 'hauteur normale retenue (844)')
        # retour d'arrière-plan avec la hauteur « clavier » restée en mémoire
        await pg.evaluate(STALE)
        check(await pg.evaluate(BOT) == 510, 'bug reproduit : barre remontée à 510')
        await pg.evaluate('window.__pin()'); await pg.wait_for_timeout(300)
        check(await pg.evaluate(BOT) == 844, 'barre recollée en bas malgré la hauteur fausse (' + str(await pg.evaluate(BOT)) + ')')
        await pg.wait_for_timeout(1300)
        check(await pg.evaluate(BOT) == 844, 'toujours en bas après la vérification automatique')
        # iOS se remet d'aplomb : plus de décalage
        await pg.evaluate(UNSTALE); await pg.evaluate('window.__pin()')
        check(await pg.evaluate(BOT) == 844, 'iOS revenu à la normale : barre en bas, décalage retiré')
        # diagnostic réel du 7 déc. : fenêtre juste (844) mais écran visible resté « clavier » (497), aucun champ actif
        await pg.evaluate("() => { Object.defineProperty(window.visualViewport, 'height', { configurable: true, get: () => 497 }); }")
        await pg.evaluate('window.__pin()'); await pg.wait_for_timeout(1300)
        check(await pg.evaluate(BOT) == 844, 'écran visible faussé par iOS : la barre reste en bas (' + str(await pg.evaluate(BOT)) + ')')
        check(await pg.evaluate("document.querySelector('#tabbar').style.transform") in ('', None), 'écran visible faussé : aucun décalage appliqué')
        await pg.evaluate("() => { delete window.visualViewport.height; }")
        # clavier vraiment ouvert dans Écrire : on ne touche à rien
        await pg.goto(APP + '#/compose'); await pg.wait_for_timeout(1200)
        await pg.focus('#c-body')
        await pg.evaluate("() => { Object.defineProperty(window.visualViewport, 'height', { configurable: true, get: () => 510 }); }")
        before = await pg.evaluate("[...document.querySelectorAll('#tabbar, .reply-bar')].map(e => e.style.transform).join('|')")
        await pg.evaluate('window.__pin()')
        after = await pg.evaluate("[...document.querySelectorAll('#tabbar, .reply-bar')].map(e => e.style.transform).join('|')")
        check(before == after, 'clavier vraiment ouvert : rien n’est déplacé')
        check(not errs, 'aucune erreur JavaScript' + (' : ' + ' | '.join(errs[:3]) if errs else ''))
        await b.close()
    print('\n' + ('TOUT EST BON' if not fails else str(len(fails)) + ' échec(s)'))
    sys.exit(1 if fails else 0)
asyncio.run(main())
