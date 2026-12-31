"""Écrire avec l'IA : panneau ✨, rédiger, mettre au propre, ajuster, annuler. TEST=aiwrite_sim.py sh tests/run.sh"""
import asyncio, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from fake_gmail import mock
from playwright.async_api import async_playwright
G = open(os.path.join(os.path.dirname(__file__), 'fake_google.js')).read()
SET = "const _s=JSON.parse(localStorage.getItem('ml.settings'));Object.assign(_s,{relayUrl:'http://localhost:8899',relayToken:'s',ai:true,freeEmail:'testuser',sigGmail:'Samuel M.',sigFree:'Samuel M.'});localStorage.setItem('ml.settings',JSON.stringify(_s));localStorage.setItem('ml.tipGestures','true');"
fails = []
def check(c, w): print(('ok   ' if c else 'ÉCHEC ') + w); c or fails.append(w)
def aiw(): return open('/tmp/aiw.txt').read() if os.path.exists('/tmp/aiw.txt') else ''
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        for s in (mock, G, SET): await pg.add_init_script(s)
        await pg.goto('http://localhost:8765/#/list/INBOX'); await pg.wait_for_timeout(2500)
        # Réponse IA depuis un mail Free : l'écran Répondre s'ouvre avec le panneau IA déplié
        it = await pg.evaluate("(({folder, uid}) => ({folder, uid}))(state.lists[state.current].items.find(i => i.acc === 'free'))")
        await pg.goto('http://localhost:8765/#/free/' + it['folder'] + '/' + str(it['uid'])); await pg.wait_for_timeout(2000)
        await pg.click('#t-ai'); await pg.wait_for_timeout(400); await pg.click('#sheet [data-ai="ai-rep"]'); await pg.wait_for_timeout(1200)
        check('#/compose' in pg.url and await pg.evaluate("$('#c-aibox').classList.contains('op')"), 'Réponse IA ouvre Répondre avec le panneau IA')
        await pg.click('[data-chip="Accepter"]'); await pg.fill('#ai-int', 'pas avant 10 h')
        await pg.click('#ai-go'); await pg.wait_for_timeout(2000)
        v = await pg.evaluate("$('#c-body').value")
        check(v.startswith('Bonjour,\nMerci') and 'a écrit :' not in v and await pg.locator('#c-quote').count() == 1, 'réponse écrite, citation gardée à part (repliée)')
        t = aiw(); check('Accepter. pas avant 10 h' in t and 'Mail d’origine' in t and 'réponse au mail' in t, 'consigne et mail d’origine envoyés')
        check(await pg.evaluate("$('#c-aibox').classList.contains('done') && !$('#ai-int').offsetParent"), 'après rédaction, le panneau se réduit aux réglages fins')
        await pg.screenshot(path='/tmp/aiw1.png', full_page=True)
        await pg.click('[data-adj="court"]'); await pg.wait_for_timeout(1500)
        check((await pg.evaluate("$('#c-body').value")).startswith('Bonjour,\nOui pour jeudi.'), 'Plus court appliqué')
        await pg.click('[data-adj="undo"]'); await pg.wait_for_timeout(500)
        v2 = await pg.evaluate("$('#c-body').value")
        check(not await pg.evaluate("$('#c-aibox').classList.contains('done')"), 'consigne de nouveau visible après Annuler')
        check('Merci pour votre message' not in v2 and 'Oui pour jeudi' not in v2, 'Annuler remet le texte d’avant')
        # Nouveau mail : brouillon mis au propre, objet proposé, signature gardée
        await pg.goto('http://localhost:8765/#/compose?mode=new&t=1'); await pg.wait_for_timeout(1200)
        check(await pg.locator('#c-ai').count() == 1, 'bouton ✨ dans Nouveau message')
        await pg.fill('#c-to-in', 'jardin@ex.fr')
        await pg.evaluate("const t=$('#c-body'); t.value='slt je veux un devis pr couper les arbres\\n\\n'+t.value; t.dispatchEvent(new Event('input'))")
        await pg.click('#c-ai'); await pg.wait_for_timeout(400)
        check((await pg.text_content('#ai-go')) == 'Mettre au propre mon texte', 'bouton « Mettre au propre » quand j’ai écrit')
        await pg.click('#ai-go'); await pg.wait_for_timeout(2000)
        v3 = await pg.evaluate("$('#c-body').value"); t = aiw()
        check('Brouillon de Samuel' in t and 'couper les arbres' in t and 'Ne signe pas' in t, 'brouillon envoyé à mettre au propre, sans signer')
        check(v3.rstrip().endswith('Samuel M.') and 'couper les arbres' not in v3, 'mon texte remplacé, signature gardée')
        check(await pg.input_value('#c-subj') == 'Demande de devis élagage', 'objet proposé pour un nouveau mail')
        await pg.screenshot(path='/tmp/aiw2.png')
        # le panneau d'options referme celui de l'IA
        await pg.click('#c-opt'); await pg.wait_for_timeout(300)
        check(not await pg.evaluate("$('#c-aibox').classList.contains('op')"), 'ouvrir les options referme le panneau IA')
        check(not errs, 'aucune erreur JavaScript ' + (errs[0] if errs else ''))
        await b.close()
    print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
asyncio.run(main())
