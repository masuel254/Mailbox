"""Aujourd’hui : En bref en points courts, En attente lisible, Tout retirer (avec Annuler) et glisser jusqu’au bout pour retirer un mail. TEST=today_sim.py sh tests/run.sh"""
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
SWIPE = """(sel) => new Promise(res => { const el = document.querySelector(sel); const r = el.getBoundingClientRect(); const y = r.top + r.height / 2;
  const mk = x => new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
  el.dispatchEvent(new TouchEvent('touchstart', { touches: [mk(r.right - 10)], changedTouches: [mk(r.right - 10)], bubbles: true }));
  let x = r.right - 10; const step = () => { x -= 40; el.dispatchEvent(new TouchEvent('touchmove', { touches: [mk(x)], changedTouches: [mk(x)], bubbles: true }));
    if (x > r.left + 20) setTimeout(step, 16); else { el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [mk(x)], bubbles: true })); setTimeout(res, 500); } }; step(); })"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={'width': 390, 'height': 844}, color_scheme='dark', has_touch=True)
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.add_init_script(mock); await pg.add_init_script(G); await pg.add_init_script(SET)
        await pg.goto(APP + '#/today'); await pg.wait_for_timeout(5000)
        check(await pg.locator('#td-brief li').count() == 2, 'En bref : points courts, sans doublon (4 reçus dont 3 identiques → 2)')
        n = await pg.locator('#td-wait .td-swipe').count()
        print('en attente :', n)
        if n:
            await pg.screenshot(path='/tmp/today.png', full_page=True)
            check(await pg.locator('#td-wait .tw-s').count() == n, 'objet sur sa propre ligne')
            await pg.evaluate(SWIPE, '#td-wait .td-w'); await pg.wait_for_timeout(400)
            check(await pg.locator('#td-wait .td-swipe').count() == n - 1, 'glisser jusqu’au bout retire le mail')
            if n > 1:
                await pg.click('#tw-all'); await pg.wait_for_timeout(400)
                check(await pg.locator('#td-wait .td-swipe').count() == 0, 'Tout retirer vide la liste')
                hid = await pg.evaluate("JSON.parse(localStorage.getItem('ml.waitHide')||'[]').length")
                check(hid >= n, 'retraits gardés sur l’iPhone')
        else:
            check(False, 'données de test sans mail en attente')
        # écran gardé sur l'iPhone avec une ligne restée ouverte : au réaffichage, les gestes doivent marcher
        await pg.evaluate("""() => { const sn = LS.get('todaySnap'); const d = document.createElement('div'); d.innerHTML = sn.h; const r = d.querySelector('.td-w'); r.dataset.open = '1'; r.style.transform = 'translateX(-96px)'; sn.h = d.innerHTML; LS.set('todaySnap', sn); LS.del('waitHide'); }""")
        await pg.goto(APP + '#/list/INBOX'); await pg.wait_for_timeout(300); await pg.goto(APP + '#/today'); await pg.wait_for_timeout(5000)
        check(await pg.locator('#td-wait .td-w[data-b]').count() > 0, 'copie restée ouverte : gestes rebranchés')
        n2 = await pg.locator('#td-wait .td-swipe').count()
        if n2: await pg.evaluate(SWIPE, '#td-wait .td-w'); await pg.wait_for_timeout(400); check(await pg.locator('#td-wait .td-swipe').count() == n2 - 1, 'retrait par glissement après réouverture')
        check(not errs, 'aucune erreur JavaScript' + (' : ' + ' | '.join(errs[:3]) if errs else ''))
        await b.close()
    print('\n' + ('TOUT EST BON' if not fails else str(len(fails)) + ' échec(s)'))
    sys.exit(1 if fails else 0)
asyncio.run(main())
