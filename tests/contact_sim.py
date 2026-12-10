"""« Tous les échanges avec » : Free cherche dans tous les dossiers (rangés ou pas), y compris quand la personne est seulement en copie. TEST=contact_sim.py sh tests/run.sh"""
import json, sys, urllib.request, urllib.parse
fails = []
def check(c, w):
    print(('ok   ' if c else 'ÉCHEC ') + w)
    if not c: fails.append(w)
q = 'from:paul@ex.fr OR to:paul@ex.fr OR cc:paul@ex.fr'
r = urllib.request.Request('http://localhost:8899/free/search?' + urllib.parse.urlencode({'q': q, 'limit': 300}), headers={'Authorization': 'Bearer s'})
items = json.loads(urllib.request.urlopen(r, timeout=60).read())['items']
where = sorted(set(x['folder'] for x in items)); subj = [x['subject'] for x in items]
print('trouvés :', subj, where)
check(any(x['folder'] == 'Sent' for x in items), 'mail envoyé à Paul trouvé')
check('Copro travaux' in subj, 'mail rangé dans Maison, Paul seulement en copie, trouvé')
# l'écran lui-même (bug 4.31.3 : « Can't find variable: contactQ »)
import asyncio
from playwright.async_api import async_playwright
sys.path.insert(0, 'tests'); hdr = open('tests/today_sim.py').read().split('fails = []')[0]
ns = {'__file__': 'tests/today_sim.py'}; exec(hdr.split('"""', 2)[2], ns)
async def ui():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        for s_ in (ns['mock'], ns['G'], ns['SET']): await pg.add_init_script(s_)
        await pg.goto(ns['APP'] + '#/search/' + urllib.parse.quote(q)); await pg.wait_for_timeout(4000)
        txt = await pg.inner_text('#view')
        check('Impossible de charger' not in txt and not errs, 'écran Échanges sans erreur ' + (errs[0] if errs else ''))
        check('Copro travaux' in txt, 'écran Échanges : mail rangé en copie affiché')
        await b.close()
asyncio.run(ui())
print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
