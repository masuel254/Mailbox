"""Anti-arnaque : bandeau vert / orange / rouge sous le titre, adresse de l'expéditeur visible, liens comparés aux listes publiques via le relais. TEST=trust_sim.py sh tests/run.sh"""
import json, sys, urllib.request, asyncio
from playwright.async_api import async_playwright
hdr = open('tests/today_sim.py').read().split('fails = []')[0]
ns = {'__file__': 'tests/today_sim.py'}; exec(hdr.split('"""', 2)[2], ns)
fails = []
def check(c, w):
    print(('ok   ' if c else 'ÉCHEC ') + w)
    if not c: fails.append(w)
r = urllib.request.Request('http://localhost:8899/trust/check', data=json.dumps({'hosts': ['faux-ameli-remboursement.example', 'www.secure-paypa1.example', 'monespacesante.fr']}).encode(), headers={'Authorization': 'Bearer s', 'Content-Type': 'application/json'})
res = json.loads(urllib.request.urlopen(r, timeout=30).read())
check(sorted(res['listed']) == ['faux-ameli-remboursement.example', 'www.secure-paypa1.example'], 'relais : sites signalés trouvés ' + str(res))
r = urllib.request.Request('http://localhost:8899/free/list?folder=INBOX', headers={'Authorization': 'Bearer s'})
items = json.loads(urllib.request.urlopen(r, timeout=30).read())['items']
async def ui():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844}, color_scheme='dark')
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        for s_ in (ns['mock'], ns['G'], ns['SET']): await pg.add_init_script(s_)
        await pg.goto(ns['APP']); await pg.wait_for_timeout(2500)
        lv = lambda o: pg.evaluate('o => trustCheck(o).level', o)
        ok = {'name': 'Mon espace santé', 'email': 'ne-pas-repondre@monespacesante.fr', 'subject': 'Un nouveau document',
              'auth': 'mx.google.com; dkim=pass header.i=@monespacesante.fr; spf=pass smtp.mailfrom=x@monespacesante.fr; dmarc=pass (p=REJECT) header.from=monespacesante.fr',
              'html': '<a href="https://am.monespacesante.fr/doc">Voir le document</a> <a href="https://www.monespacesante.fr/questions-frequentes">www.monespacesante.fr/questions-frequentes</a>'}
        check(await lv(ok) == 'ok', 'vrai mail Mon espace santé : vert')
        check(await lv(dict(ok, email='ameli.sante@gmail.com', auth='mx.google.com; dkim=pass header.i=@gmail.com; spf=pass; dmarc=pass header.from=gmail.com')) == 'bad', 'nom « Mon espace santé » mais adresse Gmail : rouge')
        check(await lv(dict(ok, email='info@ameli-remb.xyz', auth='mx.google.com; dkim=pass header.i=@ameli-remb.xyz; dmarc=pass')) == 'bad', 'nom officiel mais domaine inconnu : rouge')
        check(await lv(dict(ok, auth='mx.google.com; spf=fail; dkim=fail; dmarc=fail')) == 'bad', 'contrôle d’authenticité raté : rouge')
        check(await lv({'name': 'Boutique', 'email': 'a@shop.example', 'auth': 'mx.google.com; dkim=pass header.i=@shop.example; dmarc=pass', 'html': '<a href="https://evil.example/x">www.shop.example</a>'}) == 'warn', 'lien qui annonce un autre site : orange')
        check(await lv({'name': 'Inconnu', 'email': 'a@b.example', 'html': 'Votre compte sera suspendu sous 24h <a href="https://autre.example/x">ici</a>'}) == 'warn', 'pression + lien vers un autre site : orange')
        check(await lv({'acc': 'free', 'name': 'REMI LEFEBVRE', 'email': 'remi@garage.example', 'html': 'C’est urgent, merci <a href="https://www.garage.example">www.garage.example</a>'}) == 'unk', 'collègue qui écrit « urgent », liens vers son propre site : pas orange')
        await pg.evaluate("settings.email = 'jeandupont@exemple.fr'")
        ph = {'acc': 'free', 'name': 'jeandupont', 'email': 'alert-648-x@kqhty.fjo', 'to': 'me@aol.com', 'subject': 'IMMEDIATE ACTION REQUIRED: Your Photos & Videos Are at Risk of Permanent Deletion!',
              'auth': 'relais-mailbox; dkim=none; spf=none', 'html': '<a href="https://storage.googleapis.com/x/y.html">Update billing</a>'}
        check(await lv(ph) == 'bad', 'faux mail « photos supprimées » (nom = le tien, .fjo, pas adressé à toi) : rouge')
        mib = {'acc': 'free', 'name': 'REMI', 'email': 'remi@garage.example', 'known': True, 'auth': 'relais-mailbox; dkim=pass header.d=garage.example; dmarc=pass header.from=garage.example',
               'html': '<a href="https://mibc-fr-03.mailinblack.com/x?u=garage">www.garage.example</a>'}
        check(await lv(mib) == 'ok', 'lien réécrit par Mailinblack (filtre d’entreprise) : pas d’alerte')
        free = 'smtp6-g21.free.fr; dkim=pass (2048-bit key; unprotected) header.d=garage.example header.i=@garage.example header.b="abc"; dkim-atps=neutral'
        check(await lv({'acc': 'free', 'name': 'REMI', 'email': 'remi@garage.example', 'auth': free, 'text': 'Bonjour'}) == 'ok', 'en-tête Free avec « (… ; unprotected) » : vert')
        check(await lv({'acc': 'free', 'name': 'REMI', 'email': 'remi@garage.example', 'auth': 'spf=pass', 'text': 'Bonjour'}) != 'bad', 'SPF seul sans domaine : pas rouge')
        check(await lv({'name': 'X', 'email': 'a@shop.example', 'auth': 'mx; spf=pass smtp.mailfrom=bounce@mail.shop.example; dkim=none', 'text': 'x'}) == 'ok', 'SPF aligné sur le domaine : vert')
        check(await lv({'name': 'Rémi', 'email': 'remi@b.example', 'auth': 'mx.google.com; spf=pass smtp.mailfrom=remi@b.example', 'text': 'Salut', 'known': True}) == 'ok', 'contact connu : vert')
        # Mail Free ouvert : adresse sous le nom et bandeau
        m = items[0]; print('  (mail Free :', {k: m.get(k) for k in ('from','fromEmail','subject')}, ')')
        await pg.goto(ns['APP'] + '#/free/INBOX/' + str(m['uid'])); await pg.wait_for_timeout(3500)
        check(await pg.locator('.sender-top .from-addr b').count() == 1, 'adresse de l’expéditeur affichée, domaine en gras')
        check(await pg.locator('#trust').count() == 1, 'bandeau de vérification présent')
        await pg.evaluate("document.querySelector('.from-addr').outerHTML = fromAddrHTML('avisage-ne-pas-repondre-tres-long@notifications.chronopost.fr', null, true)")
        vis = await pg.evaluate("(() => { const a = document.querySelector('.from-addr'), m = a.parentElement.getBoundingClientRect(), r = a.getBoundingClientRect(); return a.textContent.includes('avisage-ne-pas-repondre-tres-long@notifications.chronopost.fr') && r.right <= m.right + 1 && a.scrollWidth <= a.clientWidth + 1; })()")
        check(vis, 'adresse longue : affichée en entier, sur deux lignes')
        await pg.locator('.sender-top').screenshot(path='/tmp/addr.png')
        check(await pg.locator('#tr-pill').count() == 1, 'lecture compacte : pastille « Vérifié / Non vérifiable » dans les étiquettes')
        await pg.click('#tr-pill'); await pg.wait_for_timeout(300)
        check(await pg.locator('#tr-more').is_visible(), 'pastille touchée : détail déplié')
        # faux mail rendu à la main : lien signalé par le relais
        await pg.evaluate("""() => { const t = { r: trustCheck({ name: 'Ameli', email: 'service@ameli.fr', auth: 'dmarc=pass header.from=ameli.fr', html: '<a href="https://faux-ameli-remboursement.example/login">Me rembourser</a>' }), html: '<a href="https://faux-ameli-remboursement.example/login">x</a>' };
          document.querySelector('#trust').outerHTML = trustBanner(t.r); afterTrust(t); }""")
        await pg.wait_for_timeout(1500)
        check(await pg.locator('#trust.bad').count() == 1, 'lien présent dans les listes anti-arnaque : rouge')
        await pg.click('#trust .tr-head'); await pg.wait_for_timeout(300)
        await pg.click('#tr-ai'); await pg.wait_for_timeout(1500)
        check(await pg.locator('#tr-aiout.bad').count() == 1 and 'Faux mail Ameli' in await pg.locator('#tr-aiout').inner_text(), 'avis de l’IA affiché dans le bandeau')
        await pg.screenshot(path='/tmp/trust.png')
        await pg.evaluate("(o) => { document.querySelector('#trust').outerHTML = trustBanner(trustCheck(o)); wireTrust(); }", ok)
        await pg.wait_for_timeout(200)
        check((await pg.locator('#tr-pill').inner_text()).strip() == '✓ Vérifié' and not await pg.locator('#trust').is_visible(), 'vert : pastille « ✓ Vérifié », bandeau replié')
        st = await pg.evaluate("({ ai: !!document.querySelector('.toolbar.icons #t-ai'), conv: !!document.querySelector('#tb-more #t-conv'), bar: !!document.querySelector('.contact-bar'), row: !!document.querySelector('.from-row .date'), top: Math.round(document.querySelector('#msgs').getBoundingClientRect().top) })")
        print('  ', st)
        check(st['ai'] and st['conv'] and not st['bar'] and st['row'], 'lecture compacte : bouton IA, « Tous les échanges » dans Plus, date sur la ligne du nom')
        check(st['top'] < 430, 'le corps du mail commence haut (' + str(st['top']) + ' px)')
        await pg.click('#t-ai'); await pg.wait_for_timeout(400)
        check(await pg.locator('#sheet [data-ai="ai-sum"]').count() == 1, 'bouton IA : Résumer proposé')
        await pg.evaluate('closeSheet()'); await pg.wait_for_timeout(300)
        await pg.locator('.th-top').scroll_into_view_if_needed(); await pg.screenshot(path='/tmp/ok.png')
        check(not errs, 'aucune erreur JavaScript ' + (errs[0] if errs else ''))
        await b.close()
asyncio.run(ui())
print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
