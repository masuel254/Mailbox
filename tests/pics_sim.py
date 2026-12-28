"""Photos d'un mail : une photo marquée « intégrée » mais absente du texte (cas iPhone / Free) doit être visible, en pièce jointe et en grand sous le message. TEST=pics_sim.py sh tests/run.sh"""
import json, sys, urllib.request, asyncio
from playwright.async_api import async_playwright
hdr = open('tests/today_sim.py').read().split('fails = []')[0]
ns = {'__file__': 'tests/today_sim.py'}; exec(hdr.split('"""', 2)[2], ns)
fails = []
def check(c, w):
    print(('ok   ' if c else 'ÉCHEC ') + w)
    if not c: fails.append(w)
r = urllib.request.Request('http://localhost:8899/free/list?folder=Maison', headers={'Authorization': 'Bearer s'})
items = json.loads(urllib.request.urlopen(r, timeout=30).read())['items']
items2 = items
uid = [x for x in items if x['subject'] == 'Photos chantier'][0]['uid']
async def ui():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        for s_ in (ns['mock'], ns['G'], ns['SET']): await pg.add_init_script(s_)
        await pg.goto(ns['APP'] + '#/free/Maison/' + str(uid)); await pg.wait_for_timeout(4000)
        check(await pg.locator('.attc').count() == 1, 'photo listée en pièce jointe')
        check(await pg.locator('.msg-pic img').count() == 1, 'photo affichée en grand sous le message')
        w = await pg.evaluate("(document.querySelector('.msg-pic img')||{}).naturalWidth || 0")
        check(w == 40, 'image réellement chargée (' + str(w) + ' px)')
        await pg.evaluate("window.print = () => { window.__printed = document.querySelectorAll('#print-file img').length; }")
        await pg.locator('.attc').first.click(); await pg.wait_for_timeout(1500)
        check(await pg.locator('.fviewer .fv-save').count() == 1 and await pg.locator('.fviewer .fv-print').count() == 1, 'visionneuse : boutons Enregistrer et Imprimer')
        await pg.screenshot(path='/tmp/viewer.png')
        await pg.click('.fviewer .fv-print'); await pg.wait_for_timeout(800)
        check(await pg.evaluate("window.__printed") == 1, 'Imprimer : la page part à l’impression')
        await pg.click('.fviewer .fv-x'); await pg.wait_for_timeout(300)
        uid2 = [x for x in items2 if x['subject'] == 'Signature Outlook'][0]['uid']
        await pg.goto(ns['APP'] + '#/free/Maison/' + str(uid2)); await pg.wait_for_timeout(3500)
        info = await pg.evaluate("(()=>{const h=[...document.querySelectorAll('#view *')].map(e=>e.shadowRoot).filter(Boolean)[0]; if(!h) return null; const i=h.querySelector('img'); return {src:i?i.getAttribute('src').slice(0,15):'', w:i?i.naturalWidth:0, alt:!!h.querySelector('.img-alt')}})()")
        check(info and info['src'].startswith('data:image') and info['w'] == 60 and not info['alt'], 'logo de signature Outlook (cid) affiché, pas sa description ' + str(info))
        await pg.screenshot(path='/tmp/sig.png')
        check(not errs, 'aucune erreur JavaScript ' + (errs[0] if errs else ''))
        h = await pg.evaluate("cleanHtml('<p>x</p><img src=\"http://ex.com/logo.png\" alt=\"Alamo\">', true, true)")
        check('https://ex.com/logo.png' in h, 'image en http passée en https')
        h = await pg.evaluate("""cleanHtml(markHidden('<style>.mob{display:block!important}@media(min-width:900px){.mob{display:none!important}}</style>'
          + '<img class="desk" style="display:none" src="https://ex.com/big.png" alt="Grand">'
          + '<img class="mob" style="display:none" src="https://ex.com/logo.png" alt="Alamo">'
          + '<p>Bonjour</p><div style="display:none">watermark: X</div><p style="max-height:0;overflow:hidden">cache</p>'), true, true)""")
        check("logo.png" in h, 'logo rendu visible par le style du mail : gardé')
        check('watermark' not in h and 'cache' not in h, 'textes cachés du mail : retirés')
        check('Bonjour' in h, 'texte normal gardé')
        n = await pg.evaluate("""(() => { const acc = {att: []}; walkParts({mimeType:'multipart/related', headers:[], parts:[
          {mimeType:'text/html', headers:[], body:{data:'PGltZyBzcmM9ImNpZDpsb2dvMSI-'}},
          {mimeType:'image/png', filename:'', headers:[{name:'Content-ID', value:'<logo1>'}], body:{attachmentId:'A1', size:900}}]}, acc);
          return acc.att.length + ':' + (acc.att[0]||{}).cid; })()""")
        check(n == '1:logo1', 'image Gmail collée sans nom de fichier : retrouvée (' + n + ')')
        await pg.screenshot(path='/tmp/pics.png', full_page=True)
        await b.close()
asyncio.run(ui())
print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
