// =========================================================
// HORAIRES PRÉVUS (GTFS Ilévia, préparés chaque nuit par outils/preparer_horaires.py)
// Le temps réel dit « dans 4 minutes » mais seulement pour la prochaine heure environ.
// Les horaires PRÉVUS servent :
//   - la nuit, ou avant le 1er bus : « Prochain bus prévu demain à 5 h 32 »
//   - pour connaître la liste des arrêts d'une ligne (mode « Je suis dans le bus »)
// =========================================================

const memo = {};   // on garde en mémoire ce qui a déjà été téléchargé

async function getJson(url) {
  if (!memo[url]) {
    memo[url] = fetch(url).then(response => {
      if (!response.ok) throw new Error(`${url} : ${response.status}`);
      return response.json();
    });
    memo[url].catch(() => delete memo[url]);   // en cas d'échec, on pourra réessayer
  }
  return memo[url];
}

// Tous les quais du réseau : { REP003: ['République Beaux-Arts', 50.63, 3.06], … }
const loadAllStops = () => getJson('data/arrets.json');

// Les parcours d'une ligne : [{ d: 'Lomme Anatole France', s: ['DUO001', 'RDT001', …] }, …]
const loadLine = line => getJson(`data/lignes/${encodeURIComponent(line)}.json`);

// Les départs prévus d'un quai, transformés en vraies dates
async function loadSchedule(code) {
  const data = await getJson(`data/horaires/${code}.json`);
  const [y, m, d] = data.base.split('-').map(Number);
  const midnight = new Date(y, m - 1, d).getTime();            // minuit, heure du téléphone
  const departures = data.d.map(([minutes, line, pattern]) => ({
    time: new Date(midnight + minutes * 60000),
    line,
    pattern                                                     // numéro du parcours dans data/lignes/<ligne>.json
  }));
  departures.stopName = data.n;                                 // nom du quai avec accents (« République »)
  return departures;
}

// Comparer deux noms en ignorant accents, majuscules et ponctuation
const simplify = text => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
