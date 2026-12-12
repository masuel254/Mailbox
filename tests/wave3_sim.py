"""Vague 3 (4.37) : mise en forme, modèles, brouillons partagés avec Gmail. TEST=wave3_sim.py sh tests/run.sh"""
import asyncio, sys, os, base64, re
sys.path.insert(0, os.path.dirname(__file__))
src = open(os.path.join(os.path.dirname(__file__), 'thread2_sim.py')).read().split('fails = []')[0]
ns = {'__file__': os.path.join(os.path.dirname(__file__), 'thread2_sim.py')}; exec(src.split('"""', 2)[2], ns)
GD = base64.urlsafe_b64encode('Texte commencé sur le PC'.encode()).decode()
extra = r""" if(/\/drafts\/D9\?format=full/.test(u)) return J({id:'D9',message:{id:'m9',threadId:'m9',internalDate:String(Date.now()-3600e3),payload:{mimeType:'text/plain',headers:[{name:'To',value:'Paul <paul@ex.fr>'},{name:'Subject',value:'Devis toiture'}],body:{data:'%s'}}}});
 if(/\/drafts\?maxResults/.test(u)) return J({drafts:[{id:'D9'}].concat(window.__gid?[{id:window.__gid}]:[])});
 if(/\/drafts\/G1/.test(u)&&o&&o.method==='PUT'){ window.__dput=(window.__dput||0)+1; window.__draftRaw=JSON.parse(o.body).message.raw; return J({id:'G1'}); }
 if(/\/drafts\/(G1|D9)/.test(u)&&o&&o.method==='DELETE'){ window.__ddel=(window.__ddel||[]).concat(u.match(/drafts\/(\w+)/)[1]); return J({}); }
 if(/\/drafts$/.test(u)&&o&&o.method==='POST'){ window.__gid='G1'; window.__draftRaw=JSON.parse(o.body).message.raw; return J({id:'G1'}); }
 if(/messages\/send/.test(u)&&o&&o.body){ window.__sendRaw=JSON.parse(o.body).raw; }
 if(u.endsWith('/labels'))return J({labels:[]});
""" % GD
mock = ns['mock'].replace(" if(/messages\\/send/.test(u)){", extra + " if(/messages\\/send/.test(u)){", 1).replace(" if(u.endsWith('/labels'))return J({labels:[]});\n", "", 1)
from playwright.async_api import async_playwright
fails = []
def check(c, w): print(('ok   ' if c else 'ÉCHEC ') + w); c or fails.append(w)
def mime(raw):
    t = base64.urlsafe_b64decode(raw + '=' * (-len(raw) % 4)).decode('latin1')
    h = re.search(r'Content-Type: text/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)', t)
    return t, (base64.b64decode(h.group(1).replace('\r\n', '')).decode() if h else '')
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844}, color_scheme='dark')
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.add_init_script(mock)
        await pg.goto('http://localhost:8765/#/compose'); await pg.wait_for_timeout(1500)
        await pg.fill('#c-to-in', 'x@ex.fr,'); await pg.fill('#c-subj', 'Point dossier')
        await pg.click('#c-body'); await pg.keyboard.type('Bonjour, voici le point ')
        await pg.click('#c-fmt [data-cmd="bold"]'); await pg.keyboard.type('important')
        await pg.click('#c-fmt [data-cmd="bold"]'); await pg.keyboard.type(' du jour.')
        v = await pg.evaluate("$('#c-body').value")
        check('**important**' in v, 'gras appliqué pendant l’écriture (' + v[:60].replace('\n', ' ') + ')')
        await pg.screenshot(path='/tmp/w3_compose.png')
        await pg.wait_for_timeout(5200)
        raw = await pg.evaluate("window.__draftRaw")
        check(raw and 'Point dossier' in mime(raw)[0] or (raw and 'Point' in mime(raw)[0]), 'brouillon envoyé chez Gmail quelques secondes après')
        await pg.click('#c-fmt [data-cmd="tpl"]'); await pg.wait_for_timeout(500)
        await pg.fill('#tpl-name', 'Point du jour'); await pg.click('#tpl-save'); await pg.wait_for_timeout(300)
        check(await pg.evaluate("JSON.parse(localStorage.getItem('ml.templates')||'[]').length") == 1, 'modèle enregistré')
        await pg.click('#send'); await pg.wait_for_timeout(11500)
        sr = await pg.evaluate("window.__sendRaw")
        t, h = mime(sr) if sr else ('', '')
        check('multipart/alternative' in t and '<b>important</b>' in h, 'mail envoyé avec version mise en forme (gras)')
        check('**' not in base64.b64decode(re.search(r'text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)', t).group(1).replace('\r\n', '')).decode() if t else False, 'version texte simple sans les **')
        check('G1' in (await pg.evaluate("window.__ddel") or []), 'brouillon Gmail supprimé après l’envoi')
        await pg.goto('http://localhost:8765/#/drafts'); await pg.wait_for_timeout(2000)
        check('Devis toiture' in await pg.text_content('#view'), 'Brouillons : brouillon commencé dans Gmail listé')
        await pg.screenshot(path='/tmp/w3_drafts.png')
        await pg.click('[data-g="0"]'); await pg.wait_for_timeout(1500)
        check(await pg.input_value('#c-subj') == 'Devis toiture' and 'Texte commencé sur le PC' in await pg.evaluate("$('#c-body').value") and 'paul@ex.fr' in await pg.evaluate("$('#c-to').value"), 'brouillon Gmail repris dans MailBox')
        await pg.click('#c-fmt [data-cmd="tpl"]'); await pg.wait_for_timeout(400); await pg.click('[data-t="0"]'); await pg.wait_for_timeout(300)
        check('Bonjour, voici le point' in await pg.evaluate("$('#c-body').value"), 'modèle inséré dans un autre mail')
        check(not errs, 'aucune erreur JavaScript ' + (errs[0] if errs else ''))
        await b.close()
asyncio.run(main())
print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
