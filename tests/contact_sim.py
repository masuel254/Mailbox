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
print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
