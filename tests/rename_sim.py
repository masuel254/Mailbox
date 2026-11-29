"""Renommer un dossier Gmail depuis le dossier. TEST=rename_sim.py sh tests/run.sh"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from fake_gmail import mock
from playwright.async_api import async_playwright
LAB = """(()=>{window.__L=[{id:'INBOX',name:'INBOX',type:'system'},{id:'L1',name:'Administratif',type:'user'},{id:'L2',name:'Administratif/GRDF',type:'user'},{id:'L3',name:'Administratif/GRDF/2025',type:'user'}];window.__patch=[];
const _f=window.fetch;window.fetch=async(u,o)=>{u=String(u);const J=x=>new Response(JSON.stringify(x),{headers:{'Content-Type':'application/json'}});
 let m=u.match(/gmail\\/v1\\/users\\/me\\/labels\\/([^?]+)/);
 if(m&&o&&o.method==='PATCH'){const b=JSON.parse(o.body);const l=window.__L.find(x=>x.id===decodeURIComponent(m[1]));l.name=b.name;window.__patch.push(b.name);return J(l);}
 if(m){const l=window.__L.find(x=>x.id===decodeURIComponent(m[1]));return J(Object.assign({messagesTotal:3},l||{}));}
 if(/gmail\\/v1\\/users\\/me\\/labels$/.test(u))return J({labels:window.__L});
 return _f(u,o)};})();"""
fails = []
def check(c, w): print(('ok   ' if c else 'ÉCHEC ') + w); c or fails.append(w)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        for s in (mock, LAB): await pg.add_init_script(s)
        await pg.goto('http://localhost:8765/#/list/L2'); await pg.wait_for_timeout(2000)
        check(await pg.is_visible('#btn-ren'), 'bouton Renommer dans le dossier')
        await pg.click('#btn-ren'); await pg.wait_for_timeout(300)
        check(await pg.input_value('#ren-name') == 'GRDF', 'nom actuel proposé')
        await pg.fill('#ren-name', 'EDF-GRDF'); await pg.click('#ren-ok'); await pg.wait_for_timeout(1500)
        pt = await pg.evaluate('window.__patch')
        check(sorted(pt) == ['Administratif/EDF-GRDF', 'Administratif/EDF-GRDF/2025'], 'renommé avec son sous-dossier ' + str(pt))
        await pg.screenshot(path='/tmp/ren.png')
        check(not errs, 'aucune erreur JavaScript ' + (errs[0] if errs else ''))
        await b.close()
    print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
asyncio.run(main())
