require('http').createServer((q, r) => { let b=''; q.on('data', d => b += d); q.on('end', () => { r.setHeader('Content-Type','application/json');
 if (q.url.endsWith('/models')) return r.end('{"data":[]}');
 const sys = JSON.parse(b).messages[0].content; let c;
 if (/en tâche/.test(sys)) c = { title: 'Envoyer le devis à Claire', due: '2026-11-25T09:00' };
 else if (/résumes/.test(sys)) c = { resume: 'Claire propose un point jeudi.', points: ['Point MRP V3'], chronologie: [{date:'18/11',qui:'Claire',fait:'propose jeudi'},{date:'19/11',qui:'Samuel',fait:'accepte'}], engagements: [{qui:'Samuel',quoi:'envoyer le devis',quand:'mardi'}], echeances: [{quoi:'Envoyer le devis', date:'2026-11-24'}] };
 else if (/Tu rédiges un mail pour Samuel/.test(sys)) { const u = JSON.parse(b).messages[1].content; require('fs').writeFileSync('/tmp/aiw.txt', sys + '\n----\n' + u); c = { subject: /nouveau mail/.test(sys) ? 'Demande de devis élagage' : '', body: /Raccourcis/.test(sys) ? 'Bonjour,\nOui pour jeudi.' : 'Bonjour,\nMerci pour votre message. Jeudi me convient, plutôt après 10 h.\nBien cordialement' }; }
 else if (/propositions de réponse/.test(sys)) c = { variants: [{label:'Accepter', body:'Bonjour Claire,\nJeudi 10h me va.\nSamuel'},{label:'Décliner', body:'Bonjour,\nPas dispo.\nSamuel'}] };
 else if (/choisis le dossier/.test(sys)) c = { folder: 'Maison', why: 'facture énergie' };
 else if (/synthèse de son agenda/.test(sys)) { require('fs').writeFileSync('/tmp/agin.txt', JSON.parse(b).messages[1].content); c = { titre: 'Une semaine chargée en début de semaine', resume: 'Trois rendez-vous, dont un dîner familial dimanche.', jours: [{ jour: 'vendredi 20', points: ['Comité produit à 9 h en visio'] }], attention: ['Déjeuner samedi puis dîner à Calais dimanche'], libre: ['Jeudi après-midi libre'], preparer: ['Ordre du jour du comité'] }; }
 else if (/repères un rendez-vous/.test(sys)) c = { found: true, title: 'Point MRP V3', start: '2026-11-26T10:00', end: null, allDay: false, location: 'Visio', note: 'Proposé par Claire' };
 else if (/retrouver des mails/.test(sys)) c = { queries: ['Pergola'], resume: 'portail', indices: 'artisan' };
 else if (/évalues des mails candidats/.test(sys)) c = { results: [{ i: 0, score: 9, why: 'intervention portail' }], contact: { name: 'EDF', email: 'c@edf.fr' } };
 else if (/ménage dans la messagerie/.test(sys)) c = { items: JSON.parse(b).messages[1].content.split('\n').map((l, i) => ({ i, v: /Exteralu/.test(l) ? 'garder' : 'virer', why: 'Promotions sans intérêt' })) };
 else if (/écran d’accueil/.test(sys)) c = { points: ['Réponds à Claire Dubois pour jeudi', 'Réponds à Claire Dubois pour jeudi', 'Réponds à Claire Dubois, pour jeudi', 'Comité produit à 9 h'], mails: [{ i: 0, tag: 'Travail' }] };
 else if (/expert en sécurité/.test(sys)) c = { verdict: 'arnaque', titre: 'Faux mail Ameli', raisons: ['Le site du lien n’est pas ameli.fr'], conseil: 'Supprime-le.' };
 else c = { q: 'devred', resume: 'x' };
 r.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(c) } }] })); }); }).listen(8977);
