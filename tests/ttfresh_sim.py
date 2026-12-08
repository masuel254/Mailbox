"""TimeTree : un rendez-vous ajouté à l'instant apparaît après « Actualiser » dans l'Agenda (le relais relit TimeTree au lieu de servir sa copie). TEST=ttfresh_sim.py sh tests/run.sh"""
import json, time, sys, urllib.request
fails = []
def check(c, w):
    print(('ok   ' if c else 'ÉCHEC ') + w)
    if not c: fails.append(w)
def get(p):
    r = urllib.request.Request('http://localhost:8899' + p, headers={'Authorization': 'Bearer s'}); return json.loads(urllib.request.urlopen(r, timeout=30).read())
now = int(time.time() * 1000); frm, to = now - 86400000, now + 40 * 86400000
titles = lambda r: [x.get('title') for x in r.get('items', [])]
r = get('/timetree/events?from=%d&to=%d' % (frm, to))
check('Dîner chez Mamie' in titles(r), 'TimeTree lu (copie de départ)')
# rendez-vous ajouté dans TimeTree (téléphone) après la copie du relais
json.dump([{'uuid': 'new1', 'title': 'Dentiste B', 'start_at': now + 5 * 86400000, 'end_at': now + 5 * 86400000 + 3600000, 'start_timezone': 'Europe/Paris', 'all_day': False, 'category': 1, 'type': 0}], open('/tmp/tt_extra.json', 'w'))
time.sleep(16)
r = get('/timetree/events?from=%d&to=%d&fresh=1' % (frm, to))
check('Dentiste B' in titles(r), 'après Actualiser : le nouveau rendez-vous est là ' + str(titles(r)[:6]))
print('\nTOUT EST BON' if not fails else '\nÉCHEC'); sys.exit(1 if fails else 0)
