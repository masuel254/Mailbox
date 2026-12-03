"""Free : un même mail (même identifiant) n'est envoyé qu'une fois. TEST=freeonce_sim.py sh tests/run.sh"""
import json, urllib.request, sys
def req(p, body):
    r = urllib.request.Request('http://localhost:8899' + p, data=json.dumps(body).encode(), headers={'Authorization': 'Bearer s', 'Content-Type': 'application/json'}); return json.loads(urllib.request.urlopen(r, timeout=60).read())
b = {'to': 'x@ex.fr', 'subject': 'Une fois', 'text': 'hello', 'msgId': '<mb.test123.abc@free.fr>', 'readReceipt': True}
r1 = req('/free/send', b); r2 = req('/free/send', b)
import os
n = open('/tmp/smtp_count').read() if os.path.exists('/tmp/smtp_count') else '?'
last = open('/tmp/smtp_last').read() if os.path.exists('/tmp/smtp_last') else ''
ok = r1.get('id') == r2.get('id') == '<mb.test123.abc@free.fr>' and n == '1' and 'Disposition-Notification-To' in last
print('envois SMTP :', n)
print(('ok   ' if ok else 'ÉCHEC ') + 'même identifiant, même résultat ' + str(r1) + ' ' + str(r2))
log = open('/tmp/_relay.log').read() if __import__('os').path.exists('/tmp/_relay.log') else ''
print('\nTOUT EST BON' if ok else '\nÉCHEC'); sys.exit(0 if ok else 1)
