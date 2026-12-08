"""Nouvel événement : en partant chercher le lieu dans Google Maps, iOS recharge souvent l’appli. Au retour, le formulaire revient avec ce qui était rempli. TEST=evdraft_sim.py sh tests/run.sh"""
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
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, color_scheme='dark', has_touch=True)
        pg = await ctx.new_page()
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.add_init_script(mock); await pg.add_init_script(G); await pg.add_init_script(SET)
        await pg.goto(APP + '#/agenda'); await pg.wait_for_timeout(2000)
        await pg.click('#ag-new'); await pg.wait_for_timeout(600)
        await pg.fill('#ev-title', 'Ferry Douvres'); await pg.fill('#ev-s', '07:30'); await pg.fill('#ev-note', 'billets dans le mail')
        async with ctx.expect_page() as maps:
            await pg.click('#ev-gm')
        m = await maps.value; await m.close()
        # iOS a rechargé l'appli pendant le passage dans Maps : on revient sur Reçus
        await pg.goto(APP + '#/list/INBOX'); await pg.reload(); await pg.wait_for_timeout(3500)
        check(await pg.locator('#ev-title').count() == 1, 'formulaire rouvert au retour')
        if await pg.locator('#ev-title').count():
            check(await pg.input_value('#ev-title') == 'Ferry Douvres', 'titre gardé')
            check(await pg.input_value('#ev-s') == '07:30', 'heure gardée')
            check(await pg.input_value('#ev-note') == 'billets dans le mail', 'note gardée')
            check(location_ok := (await pg.evaluate('location.hash')).startswith('#/agenda'), 'on est dans l’Agenda')
            check(not await pg.locator('#ev-gm-tip').is_hidden(), 'rappel « Coller le lien » affiché')
            await pg.click('#sheet [data-close]'); await pg.wait_for_timeout(400)
        check(await pg.evaluate("LS.get('evDraft', null)") is None, 'Annuler efface le brouillon')
        await pg.reload(); await pg.wait_for_timeout(2500)
        check(await pg.locator('#ev-title').count() == 0, 'pas de formulaire fantôme ensuite')
        check(not errs, 'aucune erreur JavaScript' + (' : ' + ' | '.join(errs[:3]) if errs else ''))
        await b.close()
    print('\n' + ('TOUT EST BON' if not fails else str(len(fails)) + ' échec(s)'))
    sys.exit(1 if fails else 0)
asyncio.run(main())
