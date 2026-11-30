"""Agenda : rappel sur l'iPhone (oui/non, combien de temps avant). TEST=evrem_sim.py sh tests/run.sh"""
import asyncio, sys, os, json, urllib.request, time
sys.path.insert(0, os.path.dirname(__file__))
from fake_gmail import mock
from playwright.async_api import async_playwright
G = open(os.path.join(os.path.dirname(__file__), 'fake_google.js')).read()
SET = "const _s=JSON.parse(localStorage.getItem('ml.settings'));Object.assign(_s,{relayUrl:'http://localhost:8899',relayToken:'s'});localStorage.setItem('ml.settings',JSON.stringify(_s));localStorage.setItem('ml.tipGestures','true');window.__w=window.__w||[];"
fails = []
def check(c, w): print(('ok   ' if c else 'ÉCHEC ') + w); c or fails.append(w)
def req(p, body=None):
    r = urllib.request.Request('http://localhost:8899' + p, data=json.dumps(body).encode() if body is not None else None, headers={'Authorization': 'Bearer s', 'Content-Type': 'application/json'}); return json.loads(urllib.request.urlopen(r, timeout=30).read())
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        for s in (mock, G, SET): await pg.add_init_script(s)
        await pg.goto('http://localhost:8765/#/agenda'); await pg.wait_for_timeout(2500)
        await pg.evaluate("eventSheet({ title: '', start: new Date(Date.now() + 2 * 864e5) })"); await pg.wait_for_timeout(400)
        check(await pg.is_visible('#ev-nrem'), 'choix « Rappel sur l’iPhone » visible')
        check(await pg.input_value('#ev-nrem') == '0', 'par défaut : Non')
        await pg.fill('#ev-title', 'Dentiste'); await pg.select_option('#ev-nrem', '30')
        await pg.screenshot(path='/tmp/er1.png')
        await pg.click('#ev-ok'); await pg.wait_for_timeout(1500)
        w = await pg.evaluate('window.__w')
        check(any('"minutes":30' in x for x in w), 'Google Agenda : rappel 30 min aussi')
        it = req('/evrem')['items']
        check(len(it) == 1 and it[0]['key'] == 'g:n' and it[0]['mins'] == 30, 'relais : rappel enregistré ' + str(it))
        # prochain nouvel événement : dernier choix repris
        await pg.evaluate("eventSheet({ title: '', start: new Date(Date.now() + 864e5) })"); await pg.wait_for_timeout(400)
        check(await pg.input_value('#ev-nrem') == '30', 'dernier choix repris par défaut')
        await pg.evaluate("closeSheet()")
        # modification : Non → rappel retiré
        await pg.evaluate("eventSheet({ id: 'n', summary: 'Dentiste', start: { dateTime: new Date(Date.now() + 2 * 864e5).toISOString() }, end: { dateTime: new Date(Date.now() + 2 * 864e5 + 3600e3).toISOString() } })"); await pg.wait_for_timeout(400)
        check(await pg.input_value('#ev-nrem') == '30', 'événement existant : rappel affiché')
        await pg.select_option('#ev-nrem', '0'); await pg.click('#ev-ok'); await pg.wait_for_timeout(1500)
        check(req('/evrem')['items'] == [], 'Non : rappel retiré')
        check(not errs, 'aucune erreur JavaScript ' + (errs[0] if errs else ''))
        await b.close()
    # déclenchement : rappel dû dans moins d'une minute
    req('/evrem', {'key': 'g:t', 'mins': 10, 'start': int(time.time() * 1000) + 10 * 60000 + 2000, 'title': 'Test'})
    ok = False
    for i in range(20):
        time.sleep(6)
        if not req('/evrem')['items']: ok = True; break
    check(ok, 'le relais déclenche le rappel à l’heure')
    print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
asyncio.run(main())
