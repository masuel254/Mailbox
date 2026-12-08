"""Semaine en frise + raccourci « Lieu → MailBox » (Google Maps envoie le lien au relais, l’appli remplit le lieu en revenant). TEST=weekshare_sim.py sh tests/run.sh"""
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
import json, urllib.request
fails = []
def check(cond, what):
    print(('ok   ' if cond else 'ÉCHEC ') + what)
    if not cond: fails.append(what)
def share(txt):
    r = urllib.request.Request('http://localhost:8899/share/loc', data=json.dumps({'url': txt}).encode(), headers={'Authorization': 'Bearer s', 'Content-Type': 'application/json'}, method='POST')
    return json.loads(urllib.request.urlopen(r, timeout=20).read())
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={'width': 390, 'height': 844}, color_scheme='dark', has_touch=True)
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.add_init_script(mock); await pg.add_init_script(G); await pg.add_init_script(SET)
        await pg.goto(APP + '#/agenda'); await pg.wait_for_timeout(1500)
        await pg.click('#ag-seg [data-m=week]'); await pg.wait_for_timeout(2500)
        n = await pg.locator('.wfrise .wrow').count()
        check(6 <= n <= 7, 'frise : une ligne par jour (week-end libre regroupé) ' + str(n))
        check(await pg.locator('.wfrise .wrow.today').count() == 1, 'aujourd’hui mis en avant')
        check('rendez-vous' in await pg.inner_text('.wsumline') or 'Aucun' in await pg.inner_text('.wsumline'), 'résumé de la semaine')
        await pg.screenshot(path='/tmp/week.png', full_page=True)
        # raccourci avec le formulaire ouvert
        await pg.click('#ag-new'); await pg.wait_for_timeout(600); await pg.fill('#ev-title', 'Ferry')
        check(share('Port de Calais (Entrée Ferry) · Calais\nhttps://maps.app.goo.gl/abc123')['ok'], 'raccourci : lien reçu par le relais')
        await pg.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); await pg.wait_for_timeout(2000)
        check(await pg.input_value('#ev-loc') == 'https://maps.app.goo.gl/abc123', 'formulaire ouvert : lieu rempli ' + await pg.input_value('#ev-loc'))
        check(await pg.input_value('#ev-title') == 'Ferry', 'titre déjà saisi gardé')
        await pg.click('#sheet [data-close]'); await pg.wait_for_timeout(400)
        # raccourci sans formulaire : un nouvel événement s'ouvre avec le lieu
        await pg.goto(APP + '#/list/INBOX'); await pg.wait_for_timeout(800)
        share('Port de Calais (Entrée Ferry) · Calais\nhttps://maps.app.goo.gl/xyz')
        await pg.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); await pg.wait_for_timeout(3500)
        check(await pg.locator('#ev-loc').count() == 1 and await pg.input_value('#ev-loc') == 'https://maps.app.goo.gl/xyz', 'sans formulaire : nouvel événement avec le lieu')
        if await pg.locator('#ev-title').count(): check(await pg.input_value('#ev-title') == 'Port de Calais (Entrée Ferry)', 'titre proposé d’après le lieu')
        check(json.loads(urllib.request.urlopen(urllib.request.Request('http://localhost:8899/share/loc', headers={'Authorization': 'Bearer s'}), timeout=20).read())['item'] is None, 'lien repris une seule fois')
        check(not errs, 'aucune erreur JavaScript' + (' : ' + ' | '.join(errs[:3]) if errs else ''))
        await b.close()
    print('\n' + ('TOUT EST BON' if not fails else str(len(fails)) + ' échec(s)'))
    sys.exit(1 if fails else 0)
asyncio.run(main())
