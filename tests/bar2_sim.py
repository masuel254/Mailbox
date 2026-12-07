"""Barre du bas : remise en place même si un champ caché garde le focus. TEST=bar2_sim.py sh tests/run.sh"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from fake_gmail import mock
from playwright.async_api import async_playwright
fails = []
def check(c, w): print(('ok   ' if c else 'ÉCHEC ') + w); c or fails.append(w)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844})
        await pg.add_init_script(mock)
        await pg.goto('http://localhost:8765/#/list/INBOX'); await pg.wait_for_timeout(1500)
        # champ resté actif puis caché, et barre décalée de 300 px vers le haut (comme sur iPhone)
        await pg.evaluate("const i=document.createElement('input');document.body.appendChild(i);i.focus();i.style.display='none';document.querySelector('#tabbar').style.bottom='300px'")
        await pg.wait_for_timeout(1300)
        r = await pg.evaluate("Math.round(innerHeight - document.querySelector('#tabbar').getBoundingClientRect().bottom)")
        check(abs(r) <= 2, 'barre recollée en bas (écart ' + str(r) + ' px)')
        # pendant qu'on tire pour actualiser, la barre n'est pas déplacée ; elle reste en bas
        await pg.evaluate("document.querySelector('#tabbar').style.bottom='';window.__pulling=true")
        await pg.wait_for_timeout(1300)
        tr = await pg.evaluate("document.querySelector('#tabbar').style.transform")
        r2 = await pg.evaluate("Math.round(innerHeight - document.querySelector('#tabbar').getBoundingClientRect().bottom)")
        check(tr == '' and abs(r2) <= 2, 'tirer pour actualiser : barre laissée en bas (' + repr(tr) + ', ' + str(r2) + ')')
        ob = await pg.evaluate("getComputedStyle(document.documentElement).overscrollBehaviorY")
        check(ob == 'none', 'pas d’élastique de page')
        await pg.evaluate("window.__pulling=false")
        log = await pg.evaluate("LS.get('pinLog2', [])")
        check(len(log) >= 1, 'diagnostic enregistré')
        await pg.goto('http://localhost:8765/#/settings'); await pg.wait_for_timeout(800)
        check('Diagnostic de la barre du bas' in await pg.text_content('#view'), 'diagnostic visible dans Réglages')
        await b.close()
    print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
asyncio.run(main())
