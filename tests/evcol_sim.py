"""Agenda : choisir la couleur d'un événement (Google et TimeTree). TEST=evcol_sim.py sh tests/run.sh"""
import asyncio, sys, os, json
sys.path.insert(0, os.path.dirname(__file__))
from fake_gmail import mock
from playwright.async_api import async_playwright
G = open(os.path.join(os.path.dirname(__file__), 'fake_google.js')).read()
SET = "const _s=JSON.parse(localStorage.getItem('ml.settings'));Object.assign(_s,{relayUrl:'http://localhost:8899',relayToken:'s'});localStorage.setItem('ml.settings',JSON.stringify(_s));localStorage.setItem('ml.tipGestures','true');window.__w=window.__w||[];"
fails = []
def check(c, w): print(('ok   ' if c else 'ÉCHEC ') + w); c or fails.append(w)
async def main():
    open('/tmp/ttposts.log', 'w').close()
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        for s in (mock, G, SET): await pg.add_init_script(s)
        await pg.goto('http://localhost:8765/#/agenda'); await pg.wait_for_timeout(3000)
        await pg.evaluate("eventSheet({ title: '', start: new Date(Date.now() + 2 * 864e5) })"); await pg.wait_for_timeout(400)
        n = await pg.evaluate("document.querySelectorAll('#ev-col .ev-dot').length")
        check(n == 12, 'Google : 11 couleurs + par défaut (' + str(n) + ')')
        await pg.fill('#ev-title', 'Test couleur'); await pg.click('#ev-col [data-col="11"]')
        await pg.screenshot(path='/tmp/ec1.png')
        await pg.click('#ev-ok'); await pg.wait_for_timeout(1500)
        w = await pg.evaluate('window.__w')
        check(any('"colorId":"11"' in x for x in w), 'Google : couleur Tomate envoyée')
        # TimeTree
        await pg.evaluate("eventSheet({ title: '', start: new Date(Date.now() + 2 * 864e5) })"); await pg.wait_for_timeout(400)
        opt = await pg.evaluate("[...document.querySelectorAll('#ev-dest option')].map(o => o.value).find(v => v.startsWith('t:'))")
        await pg.select_option('#ev-dest', opt); await pg.wait_for_timeout(200)
        n = await pg.evaluate("document.querySelectorAll('#ev-col .ev-dot').length")
        check(n == 2, 'TimeTree : étiquettes du calendrier (' + str(n) + ')')
        await pg.fill('#ev-title', 'Test TT'); await pg.click('#ev-col [data-col="1"]'); await pg.click('#ev-ok'); await pg.wait_for_timeout(1500)
        log = open('/tmp/ttposts.log').read()
        check('"label_id":1' in log, 'TimeTree : étiquette envoyée ' + log[:200])
        check(not errs, 'aucune erreur JavaScript ' + (errs[0] if errs else ''))
        await b.close()
    print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
asyncio.run(main())
