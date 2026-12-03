"""Corbeille : bandeau « Remettre dans la réception » (Free et Gmail), Réception Gmail dans Classer. TEST=untrash_sim.py sh tests/run.sh"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from fake_gmail import mock
from playwright.async_api import async_playwright
G = open(os.path.join(os.path.dirname(__file__), 'fake_google.js')).read()
SET = "const _s=JSON.parse(localStorage.getItem('ml.settings'));Object.assign(_s,{relayUrl:'http://localhost:8899',relayToken:'s',freeEmail:'testuser'});localStorage.setItem('ml.settings',JSON.stringify(_s));localStorage.setItem('ml.tipGestures','true');"
# fil Gmail « TT1 » entièrement dans la corbeille ; on note les appels untrash / modify
GT = """(()=>{window.__calls=[];const _f=window.fetch;window.fetch=async(u,o)=>{u=String(u);
if(/threads\\/TT1\\/(untrash|modify)/.test(u)){window.__calls.push(u.split('/').pop()+' '+((o&&o.body)||''));return new Response('{}',{headers:{'Content-Type':'application/json'}});}
if(/threads\\/TT1\\?/.test(u))return new Response(JSON.stringify({id:'TT1',messages:[{id:'MM1',threadId:'TT1',labelIds:['TRASH'],internalDate:String(Date.now()-3600e3),payload:{mimeType:'text/plain',headers:[{name:'From',value:'EDF <c@edf.fr>'},{name:'To',value:'moi@gmail.com'},{name:'Subject',value:'Votre nouveau contrat'}],body:{data:btoa('Bonjour')}}}]}),{headers:{'Content-Type':'application/json'}});
return _f(u,o)};})();"""
fails = []
def check(c, w): print(('ok   ' if c else 'ÉCHEC ') + w); c or fails.append(w)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        for s in (mock, G, SET, GT): await pg.add_init_script(s)
        await pg.goto('http://localhost:8765/#/list/INBOX'); await pg.wait_for_timeout(2500)
        it = await pg.evaluate("(({folder, uid, subject}) => ({folder, uid, subject}))(state.lists[state.current].items.find(i => i.acc === 'free'))")
        # mail Free mis à la corbeille, puis ouvert depuis la corbeille
        r = await pg.evaluate("(f) => rapi('/free/move', { method: 'POST', body: { folder: f.folder, uids: [f.uid], to: 'TRASH' } })", it)
        tuid = (r.get('uids') or [None])[0] or await pg.evaluate("rapi('/free/list?folder=Trash').then(r => (r.items||r.messages||[]).map(m=>m.uid).pop())")
        await pg.goto('http://localhost:8765/#/free/Trash/' + str(tuid)); await pg.wait_for_timeout(2000)
        check(await pg.locator('#t-untrash').count() == 1, 'bandeau corbeille sur un mail Free de la corbeille')
        await pg.screenshot(path='/tmp/ut1.png')
        await pg.click('#t-fmove'); await pg.wait_for_timeout(2000)
        t = await pg.text_content('#sheet')
        check('Réception Gmail' in t and 'Réception Free' in t, 'Classer propose Réception Gmail et Réception Free')
        await pg.evaluate("closeSheet()"); await pg.wait_for_timeout(400)
        await pg.click('#t-untrash'); await pg.wait_for_timeout(2500)
        inbox = await pg.evaluate("rapi('/free/list?folder=INBOX').then(r => JSON.stringify(r))")
        check(it['subject'] in inbox, 'le mail Free est revenu dans la réception Free')
        # Gmail : fil dans la corbeille
        await pg.goto('http://localhost:8765/#/thread/TT1'); await pg.wait_for_timeout(2000)
        check(await pg.locator('#t-untrash').count() == 1, 'bandeau corbeille sur un fil Gmail de la corbeille')
        await pg.click('#t-untrash'); await pg.wait_for_timeout(1500)
        c = await pg.evaluate("window.__calls")
        check(any(x.startswith('untrash') for x in c) and any('INBOX' in x for x in c), 'Gmail : untrash + étiquette Réception ' + str(c))
        # un mail normal n'a pas le bandeau
        fu = await pg.evaluate("rapi('/free/list?folder=INBOX').then(r => (r.items||r.messages||[])[0].uid)")
        await pg.goto('http://localhost:8765/#/free/INBOX/' + str(fu)); await pg.wait_for_timeout(2000)
        check(await pg.locator('#t-untrash').count() == 0, 'pas de bandeau sur un mail de la réception')
        check(not errs, 'aucune erreur JavaScript ' + (errs[0] if errs else ''))
        await b.close()
    print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
asyncio.run(main())
