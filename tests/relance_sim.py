"""Relancer un mail envoyé (Gmail et Free) : mêmes destinataires, même objet, même adresse d’envoi, texte vide à écrire. TEST=relance_sim.py sh tests/run.sh"""
import asyncio, sys, os, json, urllib.request
sys.path.insert(0, os.path.dirname(__file__))
from fake_gmail import mock
from playwright.async_api import async_playwright
G = open(os.path.join(os.path.dirname(__file__), 'fake_google.js')).read()
SET = "const _s=JSON.parse(localStorage.getItem('ml.settings'));Object.assign(_s,{relayUrl:'http://localhost:8899',relayToken:'s'});localStorage.setItem('ml.settings',JSON.stringify(_s));localStorage.setItem('ml.tipGestures','true');"
fails = []
def check(c, w): print(('ok   ' if c else 'ÉCHEC ') + w); c or fails.append(w)
def req(p):
    r = urllib.request.Request('http://localhost:8899' + p, headers={'Authorization': 'Bearer s'}); return json.loads(urllib.request.urlopen(r, timeout=30).read())
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        for s in (mock, G, SET): await pg.add_init_script(s)
        await pg.goto('http://localhost:8765/#/thread/t2'); await pg.wait_for_timeout(1500)
        check((await pg.text_content('#r-reply')).strip() == 'Relancer', 'Gmail envoyé : bouton Relancer')
        await pg.click('#r-reply'); await pg.wait_for_timeout(1200)
        to = await pg.evaluate("$('#c-to').value"); subj = await pg.input_value('#c-subj'); body = await pg.evaluate("$('#c-body').value")
        check('j@ex.fr' in to, 'Gmail : même destinataire ' + to)
        check(subj.lower().startswith('re:'), 'Gmail : même objet ' + subj)
        check('Mon message du' not in body and '>' not in body, 'Gmail : zone de texte sans citation ni >')
        check(await pg.locator('#c-quote').count() == 1 and await pg.locator('#c-qbox').is_hidden(), 'Gmail : mon message replié sous « Message d’origine »')
        await pg.click('#c-quote'); check(await pg.locator('#c-qbox').is_visible() and '>' not in await pg.text_content('#c-qbox'), 'Message d’origine dépliable, lisible, sans >')
        check(await pg.evaluate("cleanQuoted('A\\n[cid:fe7e-1]\\n[Une image contenant logo, Police Description générée automatiquement]\\n \\u2261\\n *\\n\\n\\n\\nB')") == 'A\n\nB', 'restes d’images et lignes vides retirés de la citation')
        check('Relancer' in await pg.text_content('.top h1'), 'titre Relancer')
        await pg.evaluate("localStorage.removeItem('ml.draft'); Object.keys(localStorage).filter(k => /draft/i.test(k)).forEach(k => localStorage.removeItem(k))")
        await pg.goto('http://localhost:8765/#/list/INBOX'); await pg.wait_for_timeout(500)
        await pg.goto('http://localhost:8765/#/free/Sent/1'); await pg.wait_for_timeout(2500)
        check((await pg.text_content('#r-reply')).strip() == 'Relancer', 'Free envoyé : bouton Relancer')
        await pg.click('#r-reply'); await pg.wait_for_timeout(1200)
        to = await pg.evaluate("$('#c-to').value")
        check(to and 'testuser' not in to and 's@free.fr' not in to, 'Free : destinataire d’origine, pas moi ' + to)
        check(not await pg.locator('#c-from').count() or await pg.input_value('#c-from') == 'free', 'Free : envoi depuis Free')
        await pg.goto('http://localhost:8765/#/thread/t1'); await pg.wait_for_timeout(1500)
        check((await pg.text_content('#r-reply')).strip() == 'Répondre', 'mail reçu : Répondre')
        check(not errs, 'aucune erreur JavaScript ' + (errs[0] if errs else ''))
        await b.close()
    print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
asyncio.run(main())
