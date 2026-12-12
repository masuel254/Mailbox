"""Vague 2 (4.36) : réponse d'absence, règles automatiques, fichiers échangés. TEST=wave2_sim.py sh tests/run.sh"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(__file__))
src = open(os.path.join(os.path.dirname(__file__), 'thread2_sim.py')).read().split('fails = []')[0]
ns = {'__file__': os.path.join(os.path.dirname(__file__), 'thread2_sim.py')}; exec(src.split('"""', 2)[2], ns)
extra = r""" if(/settings\/vacation/.test(u)){ if(o&&o.method==='PUT'){ window.__vac=JSON.parse(o.body); return J(window.__vac);} return J(window.__vac||{enableAutoReply:false}); }
 if(/settings\/filters\/F1/.test(u)&&o&&o.method==='DELETE'){ window.__fdel=1; return J({}); }
 if(/settings\/filters/.test(u)){ if(o&&o.method==='POST'){ window.__fnew=JSON.parse(o.body); return J({id:'F2'});} return J({filter:[{id:'F1',criteria:{from:'chronopost.fr'},action:{addLabelIds:['L1'],removeLabelIds:['INBOX']}}]}); }
 if(/messages\?q=/.test(p)&&/has:attachment/.test(p)) return J({messages:[{id:'a3'}]});
 if(/messages\/a3\?format=full/.test(p)) return J(window.__T.messages[2]);
 if(u.endsWith('/labels'))return J({labels:[{id:'L1',name:'Colis',type:'user'},{id:'L2',name:'Administratif',type:'user'}]});
"""
mock = ns['mock'].replace(" if(u.endsWith('/labels'))return J({labels:[]});", extra)
from playwright.async_api import async_playwright
fails = []
def check(c, w): print(('ok   ' if c else 'ÉCHEC ') + w); c or fails.append(w)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844}, color_scheme='dark')
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.add_init_script(mock)
        await pg.goto('http://localhost:8765/#/list/INBOX'); await pg.wait_for_timeout(1200)
        await pg.evaluate("vacationSheet()"); await pg.wait_for_timeout(800)
        await pg.check('#va-on'); await pg.fill('#va-from', '2026-12-20'); await pg.fill('#va-to', '2026-12-27')
        await pg.screenshot(path='/tmp/w2_vac.png')
        await pg.click('#va-ok'); await pg.wait_for_timeout(800)
        vac = await pg.evaluate("window.__vac")
        check(vac and vac['enableAutoReply'] and vac['endTime'] and vac['responseBodyPlainText'], 'absence enregistrée chez Gmail (du 20 au 27)')
        await pg.goto('http://localhost:8765/#/today'); await pg.wait_for_timeout(1500)
        check(await pg.locator('#vac-ban').count() == 1, 'Aujourd’hui : bandeau « Réponse d’absence active »')
        await pg.goto('http://localhost:8765/#/rules'); await pg.wait_for_timeout(1500)
        t = await pg.text_content('#ru-list')
        check('chronopost.fr' in t and 'Colis' in t, 'écran Règles : règle existante lisible (' + t.strip()[:60] + ')')
        await pg.screenshot(path='/tmp/w2_rules.png')
        await pg.click('#ru-new'); await pg.wait_for_timeout(800)
        await pg.fill('#ru-from', 'factures@edf.fr'); await pg.select_option('#ru-lab', 'L2'); await pg.click('#ru-ok'); await pg.wait_for_timeout(800)
        f = await pg.evaluate("window.__fnew")
        check(f and f['criteria']['from'] == 'factures@edf.fr' and f['action']['addLabelIds'] == ['L2'] and 'INBOX' in f['action']['removeLabelIds'], 'nouvelle règle créée dans Gmail')
        await pg.click('[data-del="0"]'); await pg.wait_for_timeout(300); await pg.click('.cfm [data-v="1"]'); await pg.wait_for_timeout(800)
        check(await pg.evaluate("window.__fdel") == 1, 'règle supprimée')
        await pg.goto('http://localhost:8765/#/files/remi%40gp.fr'); await pg.wait_for_timeout(2000)
        t = await pg.text_content('#fl-list')
        check('IMG_6022.jpeg' in t, 'fichiers échangés avec Rémi listés')
        await pg.screenshot(path='/tmp/w2_files.png')
        await pg.goto('http://localhost:8765/#/thread/tr'); await pg.wait_for_timeout(1800)
        check(await pg.locator('#t-rule').count() == 1, 'Plus › Toujours classer')
        check(not errs, 'aucune erreur JavaScript ' + (errs[0] if errs else ''))
        await b.close()
asyncio.run(main())
print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
