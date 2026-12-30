"""Liste : on voit d'emblée si un mail est classé (dossier) ou « Non classé » (gris, ouvre Classer). TEST=fold_sim.py sh tests/run.sh"""
import sys, asyncio
from playwright.async_api import async_playwright
hdr = open('tests/today_sim.py').read().split('fails = []')[0]
ns = {'__file__': 'tests/today_sim.py'}; exec(hdr.split('"""', 2)[2], ns)
fails = []
def check(c, w):
    print(('ok   ' if c else 'ÉCHEC ') + w)
    if not c: fails.append(w)
async def ui():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844}, color_scheme='dark')
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        for s_ in (ns['mock'], ns['G'], ns['SET']): await pg.add_init_script(s_)
        await pg.goto(ns['APP']); await pg.wait_for_timeout(2500)
        r = await pg.evaluate("""() => { labelsCache = [{ id: 'Label_1', name: 'Banque & Assurances', type: 'user' }, { id: 'Label_2', name: 'Banque & Assurances/Direct Assurance', type: 'user' }];
          const base = { id: 't9', acc: 'gmail', subject: 'S', from: 'Signature Service', snippet: '', date: Date.now(), count: 1, labels: [] };
          return { cl: folderChips(Object.assign({}, base, { labels: ['Label_1', 'Label_2'] }), 'INBOX'), un: folderChips(base, 'INBOX'), inFolder: folderChips(base, 'Label_5') }; }""")
        check(r['cl'].count('chip lab fold') == 1 and r['cl'].endswith('Direct Assurance</span>'), 'mail classé : icône dossier et nom du dossier final ' + r['cl'][:80])
        check('Non classé' in r['un'] and 'data-file' in r['un'], 'mail non classé : « Non classé » en gris')
        check(r['inFolder'] == '', 'dans un dossier : pas de « Non classé »')
        # liste réelle : toucher « Non classé » ouvre Classer sans ouvrir le mail
        await pg.goto(ns['APP'] + '#/list/INBOX'); await pg.wait_for_timeout(2500)
        n = await pg.locator('#list .chip.unfiled').count()
        check(n > 0, 'liste Reçus : puces « Non classé » présentes (' + str(n) + ')')
        if n:
            h = await pg.evaluate('location.hash')
            await pg.locator('#list .chip.unfiled').first.click(); await pg.wait_for_timeout(1500)
            check(await pg.locator('#sheet:not([hidden]) .panel').count() == 1 and await pg.evaluate('location.hash') == h, 'toucher « Non classé » : fenêtre Classer ouverte, mail pas ouvert')
        await pg.keyboard.press('Escape'); await pg.evaluate('closeSheet()'); await pg.wait_for_timeout(300); await pg.screenshot(path='/tmp/fold.png')
        check(not errs, 'aucune erreur JavaScript ' + (errs[0] if errs else ''))
        await b.close()
asyncio.run(ui())
print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
