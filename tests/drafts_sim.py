"""Brouillons (écran, pastille, reprise), destinataires récents sous « À », fichier partagé depuis l'iPhone. TEST=drafts_sim.py sh tests/run.sh"""
import sys, asyncio, urllib.request, uuid, json
from playwright.async_api import async_playwright
hdr = open('tests/today_sim.py').read().split('fails = []')[0]
ns = {'__file__': 'tests/today_sim.py'}; exec(hdr.split('"""', 2)[2], ns)
APP = ns['APP'].split('#')[0].rstrip('/')
fails = []
def check(c, w):
    print(('ok   ' if c else 'ÉCHEC ') + w)
    if not c: fails.append(w)
def share(name, data):
    b = uuid.uuid4().hex
    body = (f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: application/pdf\r\n\r\n').encode() + data + f'\r\n--{b}--\r\n'.encode()
    r = urllib.request.Request('http://localhost:8899/share/file', data=body, method='POST', headers={'Authorization': 'Bearer s', 'Content-Type': 'multipart/form-data; boundary=' + b})
    return json.loads(urllib.request.urlopen(r, timeout=20).read())
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        for s_ in (ns['mock'], ns['G'], ns['SET']): await pg.add_init_script(s_)
        await pg.add_init_script("try{localStorage.setItem('ml.recentTo', JSON.stringify([{e:'remi@ex.fr',name:'Rémi Lefebvre',at:1}]))}catch(e){}")
        await pg.goto(APP + '/#/list/INBOX'); await pg.wait_for_timeout(1500)
        # 1. nouveau mail : récents visibles sans toucher « À »
        await pg.goto(APP + '/#/compose'); await pg.wait_for_timeout(1500)
        check('d=n' in pg.url, 'nouveau mail : numéro de brouillon propre (' + pg.url.split('?')[-1] + ')')
        vis = await pg.locator('.sugg-fav').is_visible()
        check(vis and 'Rémi' in (await pg.text_content('.sugg-fav')), 'récents affichés sous « À » sans y toucher')
        await pg.locator('.sugg-fav button').first.dispatch_event('mousedown'); await pg.wait_for_timeout(300)
        check('remi@ex.fr' in await pg.input_value('#c-to'), 'un toucher sur un récent le met dans « À »')
        await pg.fill('#c-subj', 'Devis cuisine'); await pg.fill('#c-body', 'Bonjour, voici ma demande')
        await pg.wait_for_timeout(1000)
        await pg.click('#back'); await pg.wait_for_timeout(800)
        # 2. second brouillon distinct
        await pg.goto(APP + '/#/compose'); await pg.wait_for_timeout(1200)
        check(await pg.locator('.dr-bar').count() == 1, 'Écrire : bandeau « 1 brouillon en cours »')
        check(await pg.locator('.dr-bar .dr-x').text_content() == 'Supprimer', 'bandeau : bouton Supprimer à côté de Voir')
        await pg.fill('#c-to', 'x@ex.fr'); await pg.fill('#c-body', 'Deuxième'); await pg.wait_for_timeout(1000)
        await pg.click('#back'); await pg.wait_for_timeout(800)
        badge = await pg.text_content('#badge-drafts')
        check(badge == '2' and await pg.locator('#badge-drafts').is_visible(), 'pastille 2 sur Écrire (' + str(badge) + ')')
        await pg.goto(APP + '/#/drafts'); await pg.wait_for_timeout(800)
        n = await pg.locator('.dr-row').count(); t = await pg.text_content('#view')
        check(n == 2 and 'Devis cuisine' in t and 'Deuxième' in t, 'écran Brouillons : les deux brouillons (' + str(n) + ')')
        await pg.screenshot(path='/tmp/drafts.png')
        await pg.click('.dr-row:has-text("Devis cuisine") .dr-open'); await pg.wait_for_timeout(1200)
        check(await pg.input_value('#c-subj') == 'Devis cuisine' and 'voici ma demande' in await pg.input_value('#c-body'), 'brouillon repris tel quel')
        await pg.goto(APP + '/#/labels'); await pg.wait_for_timeout(1000)
        check('Brouillons · 2' in await pg.text_content('#view'), 'tuile Dossiers › Brouillons · 2')
        # 2b. carnet complet du relais : quelqu'un absent des contacts, trouvé en tapant le début du prénom
        def rq(path, data=None):
            r = urllib.request.Request('http://localhost:8899' + path, data=json.dumps(data).encode() if data is not None else None, method='POST' if data is not None else 'GET', headers={'Authorization': 'Bearer s', 'Content-Type': 'application/json'})
            return json.loads(urllib.request.urlopen(r, timeout=20).read())
        rq('/contacts/top'); await pg.wait_for_timeout(3000)
        sv = rq('/contacts/seen', {'addrs': '"REMI LEFEBVRE" <remi.lefebvre@gpauto.fr>', 'sent': True})
        sg = rq('/contacts/suggest?q=rem')
        check(sv.get('ok') and any(x['email'] == 'remi.lefebvre@gpauto.fr' for x in sg['items']), 'relais : envoi ajouté au carnet, trouvé avec « rem »')
        await pg.evaluate("localStorage.removeItem('ml.recentTo')")
        await pg.goto(APP + '/#/compose?mode=new&d=t2'); await pg.wait_for_timeout(1200)
        await pg.fill('#c-to', 'rem'); await pg.wait_for_timeout(1200)
        txt = await pg.text_content('.sugg:not(.sugg-fav)') if await pg.locator('.sugg:not(.sugg-fav)').count() else ''
        check('remi.lefebvre@gpauto.fr' in (txt or ''), 'en tapant « rem », Rémi Lefebvre est proposé')
        await pg.fill('#c-to', ''); await pg.click('#back'); await pg.wait_for_timeout(500)
        await pg.goto(APP + '/#/compose'); await pg.wait_for_timeout(1200)
        n0 = await pg.evaluate("draftList().length")
        await pg.click('.dr-bar .dr-x'); await pg.wait_for_timeout(500)
        ok = pg.locator('.cfm [data-v="1"]')
        if await ok.count(): await ok.last.click(); await pg.wait_for_timeout(500)
        check(await pg.evaluate("draftList().length") == 0 and await pg.locator('.dr-bar').count() == 0, 'Tout supprimer depuis le bandeau (' + str(n0) + ' → 0)')
        # 3. fichier partagé depuis l'iPhone
        r = share('FR_Rights-EU-payments.pdf', b'%PDF-1.4 test')
        check(r.get('ok'), 'relais : fichier partagé reçu')
        await pg.goto(APP + '/#/list/INBOX'); await pg.wait_for_timeout(500)
        await pg.evaluate("checkSharedFiles()"); await pg.wait_for_timeout(1500)
        check('FR_Rights-EU-payments.pdf' in (await pg.text_content('#sheet') or ''), 'MailBox propose le fichier reçu')
        await pg.screenshot(path='/tmp/share.png')
        await pg.click('#sh-go'); await pg.wait_for_timeout(2000)
        check('FR_Rights-EU-payments.pdf' in await pg.text_content('#view') and await pg.input_value('#c-subj') == 'FR_Rights-EU-payments', 'nouveau mail avec le fichier en pièce jointe')
        left = json.loads(urllib.request.urlopen(urllib.request.Request('http://localhost:8899/share/files', headers={'Authorization': 'Bearer s'})).read())['items']
        check(not left, 'fichier retiré du relais une fois repris')
        share('Carte.pdf', b'%PDF-1.4 deux')
        await pg.goto(APP + '/#/shared'); await pg.wait_for_timeout(2500)
        check('Carte.pdf' in await pg.text_content('#view') and '#/compose' in pg.url, 'notification touchée : nouveau mail direct avec le fichier')
        check(not errs, 'aucune erreur JavaScript ' + (errs[0] if errs else ''))
        await b.close()
asyncio.run(main())
print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
