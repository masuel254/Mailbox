"""Choix A : mail affiché dans sa mise en page d'origine, en sombre, ajusté à la largeur. TEST=layout_sim.py sh tests/run.sh"""
import sys, asyncio
from playwright.async_api import async_playwright
hdr = open('tests/today_sim.py').read().split('fails = []')[0]
ns = {'__file__': 'tests/today_sim.py'}; exec(hdr.split('"""', 2)[2], ns)
fails = []
def check(c, w):
    print(('ok   ' if c else 'ÉCHEC ') + w)
    if not c: fails.append(w)
MAIL = '''<html><head><style>.t{width:600px}</style></head><body><table class="t" width="600"><tr><td><span style="background:#1d4ea0;color:#f2d21b;padding:6px">Alamo</span></td><td align="right"><b>Confirmation Number: 1397280153</b></td></tr>
<tr><td colspan="2"><h1>Your reservation is Checked-In.</h1><p>Hi, SAMUEL. Accelerated check-in will help save you time at the counter.</p></td></tr>
<tr><td>CDW/LDW</td><td align="right">INCLUDED</td></tr></table></body></html>'''
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844}, color_scheme='dark')
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        for s_ in (ns['mock'], ns['G'], ns['SET']): await pg.add_init_script(s_)
        await pg.goto(ns['APP'] + '#/list/INBOX'); await pg.wait_for_timeout(1500)
        check(await pg.evaluate("settings.readable === false"), 'mise en page d’origine par défaut')
        await pg.evaluate("""(h) => { const host = document.createElement('div'); host.id = 'tt'; host.style.width = '350px'; document.body.prepend(host);
          const sh = host.attachShadow({mode:'open'}); sh.innerHTML = '<style>' + bodyCss(false, false, isDarkUi()) + '</style><div class="mail"><div class="fit">' + cleanHtml(h, false, true) + '</div></div>'; fitWidth(sh); }""", MAIL)
        await pg.wait_for_timeout(500)
        z = await pg.evaluate("parseFloat(document.querySelector('#tt').shadowRoot.querySelector('.fit').style.zoom || 1)")
        check(0.45 <= z < 1, 'mail large réduit pour tenir dans l’écran (zoom ' + str(round(z, 2)) + ')')
        f = await pg.evaluate("getComputedStyle(document.querySelector('#tt').shadowRoot.querySelector('.mail')).filter")
        check('invert' in f, 'mail passé en sombre')
        ok = await pg.evaluate("!!document.querySelector('#tt').shadowRoot.querySelector('style + .mail style, .fit style')")
        check(ok, 'styles du mail gardés')
        await pg.locator('#tt').screenshot(path='/tmp/layoutA.png')
        check(not errs, 'aucune erreur JavaScript ' + (errs[0] if errs else ''))
        await b.close()
asyncio.run(main())
print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
