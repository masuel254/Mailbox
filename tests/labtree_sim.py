"""Classer : dossiers parents en titre, cocher un sous-dossier coche le parent ; Écrire : barre du haut figée. TEST=labtree_sim.py sh tests/run.sh"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from fake_gmail import mock
from playwright.async_api import async_playwright
G = open(os.path.join(os.path.dirname(__file__), 'fake_google.js')).read()
SET = "const _s=JSON.parse(localStorage.getItem('ml.settings'));Object.assign(_s,{relayUrl:'http://localhost:8899',relayToken:'s',ai:true});localStorage.setItem('ml.settings',JSON.stringify(_s));localStorage.setItem('ml.tipGestures','true');"
LAB = """(()=>{const _f=window.fetch;window.fetch=async(u,o)=>{u=String(u);if(u.endsWith('/labels'))return new Response(JSON.stringify({labels:[
{id:'L1',name:'Maison',type:'user'},{id:'L2',name:'Maison/Toiture',type:'user'},{id:'L3',name:'Maison/Chaudière',type:'user'},{id:'L4',name:'Santé',type:'user'},{id:'L5',name:'Santé/Santé',type:'user'},{id:'L6',name:'Voyages',type:'user'},{id:'L7',name:'Maison/Toiture/Devis',type:'user'}]}),{headers:{'Content-Type':'application/json'}});return _f(u,o)};})();"""
fails = []
def check(c, w): print(('ok   ' if c else 'ÉCHEC ') + w); c or fails.append(w)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        for s in (mock, G, SET, LAB): await pg.add_init_script(s)
        await pg.goto('http://localhost:8765/#/list/INBOX'); await pg.wait_for_timeout(2500)
        tid = await pg.evaluate("state.lists[state.current].items.find(i => i.acc !== 'free').id")
        await pg.goto('http://localhost:8765/#/thread/' + tid); await pg.wait_for_timeout(2000)
        await pg.click('#t-label'); await pg.wait_for_timeout(1200)
        check(await pg.locator('#lab-rows .lp').count() == 3, 'Maison, Maison/Toiture et Santé affichés en dossiers principaux')
        await pg.click('#lab-rows .check[data-full="Maison/Toiture/Devis"]'); await pg.wait_for_timeout(200)
        st = await pg.evaluate("Object.fromEntries($$('#lab-rows .check').map(c => [c.dataset.full, c.querySelector('input').checked]))")
        check(st['Maison/Toiture/Devis'] and st['Maison/Toiture'] and st['Maison'] and not st['Maison/Chaudière'], 'cocher Devis coche Toiture et Maison')
        await pg.screenshot(path='/tmp/lab1.png')
        await pg.click('#lab-rows .check[data-full="Maison"]'); await pg.wait_for_timeout(200)
        st = await pg.evaluate("Object.fromEntries($$('#lab-rows .check').map(c => [c.dataset.full, c.querySelector('input').checked]))")
        check(not st['Maison'] and not st['Maison/Toiture'] and not st['Maison/Toiture/Devis'], 'décocher Maison décoche ses sous-dossiers')
        await pg.evaluate("closeSheet()")
        # Écrire : Envoyer reste visible en faisant défiler
        await pg.goto('http://localhost:8765/#/compose?mode=new&t=2'); await pg.wait_for_timeout(1200)
        await pg.evaluate("$('#c-body').value = 'ligne\\n'.repeat(120); $('#c-body').dispatchEvent(new Event('input'))")
        await pg.evaluate("scrollTo(0, 1500)"); await pg.wait_for_timeout(400)
        y = await pg.evaluate("$('#send').getBoundingClientRect().top")
        check(scrollY_ok := (0 <= y < 90) and await pg.evaluate("scrollY") > 500, 'Envoyer reste en haut quand on fait défiler (' + str(round(y)) + ')')
        await pg.screenshot(path='/tmp/lab2.png')
        await pg.click('#c-ai'); await pg.wait_for_timeout(900)
        check(await pg.evaluate("scrollY") < 60, 'ouvrir le panneau IA remonte pour le montrer')
        check(not errs, 'aucune erreur JavaScript ' + (errs[0] if errs else ''))
        await b.close()
    print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
asyncio.run(main())
