"""Classer un mail Free : tes dossiers Gmail proposés (Maison › Chaudière). TEST=fmove_sim.py sh tests/run.sh"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from fake_gmail import mock
from playwright.async_api import async_playwright
G = open(os.path.join(os.path.dirname(__file__), 'fake_google.js')).read()
SET = "const _s=JSON.parse(localStorage.getItem('ml.settings'));Object.assign(_s,{relayUrl:'http://localhost:8899',relayToken:'s',freeEmail:'testuser'});localStorage.setItem('ml.settings',JSON.stringify(_s));localStorage.setItem('ml.tipGestures','true');"
LAB = "(()=>{const _f=window.fetch;window.fetch=async(u,o)=>{u=String(u);if(/gmail\\/v1\\/users\\/me\\/labels$/.test(u))return new Response(JSON.stringify({labels:[{id:'INBOX',name:'INBOX',type:'system'},{id:'L8',name:'Maison',type:'user'},{id:'L9',name:'Maison/Chaudière',type:'user'},{id:'L7',name:'Ménage IA',type:'user'}]}),{headers:{'Content-Type':'application/json'}});return _f(u,o)};})();"
fails = []
def check(c, w): print(('ok   ' if c else 'ÉCHEC ') + w); c or fails.append(w)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        for s in (mock, G, SET, LAB): await pg.add_init_script(s)
        await pg.goto('http://localhost:8765/#/list/INBOX'); await pg.wait_for_timeout(2500)
        it = await pg.evaluate("(({folder, uid}) => ({folder, uid}))(state.lists[state.current].items.find(i => i.acc === 'free'))")
        await pg.goto('http://localhost:8765/#/free/' + it['folder'] + '/' + str(it['uid'])); await pg.wait_for_timeout(2000)
        await pg.click('#t-fmove'); await pg.wait_for_timeout(2000)
        t = await pg.text_content('#sheet')
        check('Tes dossiers Gmail' in t and 'Chaudière' in t and 'Maison ›' in t and 'Ménage IA' not in t.split('Tes dossiers Gmail')[1].split('Le mail Free')[0], 'dossiers Gmail proposés, Maison › Chaudière')
        await pg.screenshot(path='/tmp/fm1.png')
        check(not errs, 'aucune erreur JavaScript ' + (errs[0] if errs else ''))
        await b.close()
    print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
asyncio.run(main())
