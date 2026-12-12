"""Fil : reçus/envoyés distincts, nouveau, pièces jointes, destinataires ; écrire : copie, copie cachée, accusés, un envoi unique. TEST=thread2_sim.py sh tests/run.sh"""
import asyncio, sys, os, json, time, base64
sys.path.insert(0, os.path.dirname(__file__))
from playwright.async_api import async_playwright
H = lambda **k: [{"name": n, "value": v} for n, v in k.items()]
now = int(time.time() * 1000)
def m(i, frm, to, lab, dt, snip, att=False, cc=''):
    p = {"mimeType": "multipart/mixed", "headers": H(From=frm, To=to, Cc=cc, Subject='Morieux compléments infos'), "parts": [{"mimeType": "text/plain", "body": {"data": base64.urlsafe_b64encode(snip.encode()).decode()}}]}
    if att: p["parts"].append({"mimeType": "image/jpeg", "filename": "IMG_6022.jpeg", "headers": H(**{"Content-Disposition": "attachment"}), "body": {"attachmentId": "A1", "size": 4200000}})
    return {"id": i, "threadId": 'tr', "labelIds": lab, "snippet": snip, "internalDate": str(dt), "payload": p}
T = {"id": "tr", "messages": [
  m('a1', 'Samuel <sam@gmail.com>', 'Rémi <remi@gp.fr>, Anne <a@gp.fr>, Paul <p@gp.fr>', ['SENT'], now - 5e6, 'Monsieur Lefebvre, voici les documents', True, 'Thomas <t@ex.fr>'),
  m('a2', 'Rémi <remi@gp.fr>', 'Samuel <sam@gmail.com>', ['INBOX'], now - 4e6, 'Bien reçu merci'),
  m('a3', 'Rémi <remi@gp.fr>', 'Samuel <sam@gmail.com>', ['INBOX', 'UNREAD'], now - 1e6, 'Voici la proposition', True)]}
mock = """
window.__T=%s; window.__calls=[]; window.__sentOk=false;
const _f=window.fetch;
window.fetch=async(u,o)=>{u=String(u);const J=(x,st)=>new Response(JSON.stringify(x),{status:st||200,headers:{'Content-Type':'application/json'}});
 if(!u.includes('googleapis'))return _f(u,o);
 const p=decodeURIComponent(u.replace(/.*gmail\\/v1\\/users\\/me\\//,'')); window.__calls.push((o&&o.method||'GET')+' '+p.slice(0,160));
 if(/messages\\/send/.test(u)){ window.__sends=(window.__sends||0)+1; if(window.__failSend){ window.__sentOk=true; throw new TypeError('Load failed'); } return J({id:'s1',threadId:'s1'}); }
 if(/messages\\?q=in:sent/.test(p)) return J(window.__sentOk?{messages:[{id:'s1'}]}:{});
 if(/threads\\/tr/.test(u))return J(window.__T);
 if(/\\/threads\\?/.test(u))return J({threads:[{id:'tr'}]});
 if(u.endsWith('/labels'))return J({labels:[]});
 if(u.includes('profile'))return J({emailAddress:'sam@gmail.com'});
 return J({});};
localStorage.setItem('ml.settings',JSON.stringify({clientId:'x.apps.googleusercontent.com',email:'sam@gmail.com',fontSize:18,theme:'dark',images:true,readable:true}));
localStorage.setItem('ml.token',JSON.stringify({v:'tok',exp:Date.now()+3e6}));localStorage.setItem('ml.tipGestures','true');
""" % json.dumps(T)
fails = []
def check(c, w): print(('ok   ' if c else 'ÉCHEC ') + w); c or fails.append(w)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width': 390, 'height': 844})
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.add_init_script(mock)
        await pg.goto('http://localhost:8765/#/thread/tr'); await pg.wait_for_timeout(2000)
        cls = await pg.evaluate("[...document.querySelectorAll('#msgs .msg')].map(x=>x.className)")
        check(len(cls) == 3 and 'fresh' in cls[0] and 'in' in cls[1] and 'out' in cls[2], 'le plus récent en haut : nouveau / reçu / envoyé ' + str(cls))
        check('collapsed' not in cls[0], 'le plus récent est ouvert')
        t = await pg.text_content('#msgs')
        check('↗ Envoyé' in t and '↙ Reçu' in t and 'Nouveau' in t, 'étiquettes Envoyé, Reçu, Nouveau')
        n = await pg.evaluate("document.querySelectorAll('#msgs .msg-atts').length")
        check(n == 2, 'pièces jointes signalées même mail replié (' + str(n) + ')')
        await pg.click('#msgs .msg:last-child .msg-head'); await pg.wait_for_timeout(500)
        vis = await pg.evaluate("[...document.querySelectorAll('#msgs .msg:last-child .rcp')].filter(x=>x.offsetParent).length")
        check(vis == 4, 'tous les destinataires visibles, un par ligne (' + str(vis) + ')')
        await pg.screenshot(path='/tmp/t2.png', full_page=True)
        # écrire
        await pg.goto('http://localhost:8765/#/compose'); await pg.wait_for_timeout(800)
        await pg.click('#c-ccsum'); await pg.wait_for_timeout(400)
        lab = await pg.text_content('#cform')
        check('Copie' in lab and 'Copie cachée' in lab, 'Copie / Copie cachée nommées')
        await pg.evaluate("$('#c-to').value='a@ex.fr, b@ex.fr, c@ex.fr'; $('#c-to').dispatchEvent(new Event('input'))")
        check(await pg.locator('#c-to-in').evaluate("e => e.parentNode.querySelectorAll('.achip').length") == 3, 'destinataires en 3 pastilles')
        await pg.evaluate("$('#c-cc').value='Thomas Morieux <t@ex.fr>'; $('#c-cc').dispatchEvent(new Event('input'))")
        await pg.evaluate("$('#c-bcc').value='Abel Morieux <z@ex.fr>'; $('#c-bcc').dispatchEvent(new Event('input'))")
        await pg.click('#c-ccsum'); await pg.wait_for_timeout(400)
        av = await pg.evaluate("[...document.querySelectorAll('#c-ccsum .av')].map(x=>x.textContent)")
        check(av == ['TM', 'AM'] and not await pg.evaluate("document.querySelector('#c-ccbox').classList.contains('op')"), 'replié : initiales visibles ' + str(av))
        await pg.screenshot(path='/tmp/t4.png')
        await pg.click('#c-ccsum'); await pg.wait_for_timeout(400)
        check(await pg.evaluate("document.querySelector('#c-ccbox').classList.contains('op')"), 'second appui : rouvert')
        await pg.fill('#c-subj', 'Test')
        await pg.click('#c-opt'); await pg.wait_for_timeout(300)
        await pg.click('#c-dsn-l'); await pg.wait_for_timeout(200)
        check(not await pg.is_checked('#c-dsn'), 'accusé de réception refusé pour Gmail (explication)')
        await pg.click('label.c-sw:has(#c-read)'); await pg.wait_for_timeout(200)
        check(await pg.is_checked('#c-read') and await pg.text_content('#c-optn') == '1', 'accusé de lecture activé, pastille 1')
        await pg.screenshot(path='/tmp/t5.png')
        await pg.screenshot(path='/tmp/t3.png', full_page=True)
        await pg.evaluate("window.__failSend = true")
        await pg.click('#send'); await pg.click('#send', force=True); await pg.wait_for_timeout(12500)
        calls = await pg.evaluate('window.__calls'); sends = await pg.evaluate('window.__sends || 0')
        check(sends == 1, 'un seul envoi malgré le double appui et la coupure (' + str(sends) + ')')
        ox = await pg.evaluate("LS.get('outboxN', 0)")
        check(ox == 0, 'pas remis dans « À envoyer » : Gmail l’avait déjà reçu')
        sendc = [c for c in calls if 'send' in c]
        check(not errs, 'aucune erreur JavaScript ' + (errs[0] if errs else ''))
        await b.close()
    print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
asyncio.run(main())
