"""Dropbox : connexion (faux Dropbox, PKCE), enregistrement d’une pièce jointe Gmail puis Free, dossier parcouru, récents et dossier proposé d’après le classement. TEST=dropbox_sim.py sh tests/run.sh"""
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
def req(p):
    r = urllib.request.Request('http://localhost:8899' + p, headers={'Authorization': 'Bearer s'}); return json.loads(urllib.request.urlopen(r, timeout=30).read())
def ups():
    try: return json.load(open('/tmp/dbx_up.json'))
    except Exception: return []
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={'width': 390, 'height': 844}, color_scheme='dark', has_touch=True)
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.add_init_script(mock); await pg.add_init_script(G); await pg.add_init_script(SET)
        # 1. connexion
        await pg.goto(APP + '#/settings'); await pg.wait_for_timeout(2000)
        await pg.evaluate("document.querySelector('details[data-set=dropbox]').open = true"); await pg.wait_for_timeout(800)
        check('Redirect URIs' in await pg.inner_text('#s-dbx') and 'localhost:8899/auth/dropbox/callback' in await pg.inner_text('#s-dbx'), 'mode d’emploi avec l’adresse de retour')
        await pg.fill('#dbx-key', 'abcd1234efgh567'); await pg.click('#dbx-go'); await pg.wait_for_timeout(3500)
        st = req('/dropbox/status')
        check(st.get('on') and st.get('name') == 'Test Dropbox', 'Dropbox relié au relais ' + str(st))
        check('Connecté' in await pg.inner_text('#s-dbx'), 'Réglages : Connecté')
        # 2. pièce jointe Gmail (dossier Travail, pas de dossier du même nom) : parcourir jusqu'à Documents/Santé
        await pg.goto(APP + '#/thread/t1'); await pg.wait_for_timeout(2500)
        check(await pg.locator('.attc .dbx-b').count() > 0, 'bouton Dropbox sur la pièce jointe')
        await pg.click('.attc .dbx-b'); await pg.wait_for_timeout(1200)
        nm = await pg.input_value('#dbx-n')
        check(len(nm) > 8 and nm[4] == '-' and nm[7] == ' ', 'nom proposé avec la date ' + nm)
        check('Pas de dossier « Travail »' in await pg.inner_text('#sheet'), 'recherche du dossier Travail')
        await pg.click('#dbx-browse'); await pg.wait_for_timeout(800)
        await pg.click('#dbx-l [data-in="/Documents"]'); await pg.wait_for_timeout(800)
        await pg.click('#dbx-l [data-in="/Documents/Santé"]'); await pg.wait_for_timeout(800)
        await pg.click('#dbx-pick'); await pg.wait_for_timeout(500)
        check(await pg.input_value('#dbx-n') == nm, 'nom gardé après avoir parcouru')
        await pg.click('#dbx-go'); await pg.wait_for_timeout(2500)
        u = ups()
        check(len(u) == 1 and u[0]['path'].startswith('/Documents/Santé/') and u[0]['ascii'] and u[0]['size'] > 0, 'Gmail : fichier dans Documents/Santé ' + str(u))
        check(await pg.locator('.attc .dbx-b.done').count() == 1, 'bouton coché après envoi')
        # 3. même dossier Gmail une 2e fois : Documents/Santé proposé d'après Travail
        await pg.goto(APP + '#/list/INBOX'); await pg.wait_for_timeout(300); await pg.goto(APP + '#/thread/t1'); await pg.wait_for_timeout(2500)
        await pg.click('.attc .dbx-b'); await pg.wait_for_timeout(800)
        on = await pg.locator('#sheet .dbx-r.on').get_attribute('data-p')
        check(on == '/Documents/Santé', 'dossier proposé d’après Travail : ' + str(on))
        await pg.evaluate('closeSheet()')
        # 4. Free : le relais va chercher la pièce jointe lui-même
        items = req('/free/list?folder=INBOX')['items']
        dv = [x for x in items if 'Devis' in (x.get('subject') or '') and x.get('attach')] or [x for x in items if 'Devis' in (x.get('subject') or '')]
        await pg.goto(APP + '#/free/INBOX/' + str(dv[0]['uid'])); await pg.wait_for_timeout(2500)
        await pg.click('.attc .dbx-b'); await pg.wait_for_timeout(800)
        await pg.click('#sheet .dbx-r[data-p="/Documents/Santé"]'); await pg.click('#dbx-go'); await pg.wait_for_timeout(3000)
        u = ups()
        check(len(u) == 2 and u[1]['path'].startswith('/Documents/Santé/') and u[1]['head'].startswith('%PDF') if len(u) == 2 else False, 'Free : PDF envoyé par le relais ' + str(u[-1:]))
        check(not errs, 'aucune erreur JavaScript' + (' : ' + ' | '.join(errs[:3]) if errs else ''))
        await pg.screenshot(path='/tmp/dbx.png')
        await b.close()
    print('\n' + ('TOUT EST BON' if not fails else str(len(fails)) + ' échec(s)'))
    sys.exit(1 if fails else 0)
asyncio.run(main())
