"""Écrire : avec un grand texte (26 px), les panneaux Options et IA s’affichent en entier, sans rien couper ni chevaucher. TEST=opt_sim.py sh tests/run.sh"""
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
        await pg.add_init_script(mock); await pg.add_init_script(G); await pg.add_init_script(SET)
        await pg.add_init_script("const _t=JSON.parse(localStorage.getItem('ml.settings'));_t.fontSize=26;localStorage.setItem('ml.settings',JSON.stringify(_t));")
        await pg.goto(APP + '#/compose'); await pg.wait_for_timeout(1500)
        for btn, box in (('#c-opt', '#c-optbox'), ('#c-ai', '#c-aibox')):
            await pg.click(btn); await pg.wait_for_timeout(600)
            r = await pg.evaluate("s => { const e = document.querySelector(s); return [e.scrollHeight, e.clientHeight]; }", box)
            check(r[0] <= r[1] + 1, box + ' entier ' + str(r))
        await pg.screenshot(path='/tmp/opt.png')
        await b.close()
    print('\n' + ('TOUT EST BON' if not fails else str(len(fails)) + ' échec(s)'))
    sys.exit(1 if fails else 0)
asyncio.run(main())
