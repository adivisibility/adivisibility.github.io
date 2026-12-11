// =========================================================
// ILÉVIA — tout ce qui parle à l'API de données ouvertes
// Chaque fonction renvoie une « promesse » (async) : le résultat arrive
// quand le serveur a répondu, sans bloquer la page pendant ce temps.
// =========================================================

// Un code de quai Ilévia ressemble à « REP003 » : lettres et chiffres uniquement.
// On VÉRIFIE ce format avant de l'envoyer au serveur (sécurité : on n'envoie jamais
// n'importe quel texte venu de l'adresse de la page dans une requête).
const isStopCode = code => /^[A-Z0-9]{3,10}$/.test(code || '');

// Entoure un texte d'apostrophes pour la requête, en doublant celles qu'il contient
const quote = text => `'${String(text).replace(/'/g, "''")}'`;

// Demande générique à l'API : collection + filtre (langage « CQL », proche du SQL)
async function queryIlevia(collection, filter, limit = 200) {
  const url = new URL(CONFIG.apiBase + collection + '/items');
  url.searchParams.set('f', 'application/geo+json');
  url.searchParams.set('limit', limit);
  if (filter) {
    url.searchParams.set('filter', filter);
    url.searchParams.set('filter-lang', 'cql-text');
  }
  // Si le serveur ne répond pas assez vite, on abandonne (sinon la page attendrait sans fin)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONFIG.timeout);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Ilévia a répondu ${response.status}`);
    const data = await response.json();
    return data.features.map(feature => feature.properties);
  } finally {
    clearTimeout(timer);
  }
}

// ⚠ Particularité de l'API : les heures finissent par « Z » (qui veut dire heure universelle)
// alors que ce sont des heures LOCALES (heure de Lille). On enlève donc le « Z ».
const parseLocalTime = iso => new Date(String(iso).replace(/Z$/, ''));

// « REPUBLIQUE BEAUX-ARTS » → « Republique Beaux-Arts » (plus lisible, et mieux prononcé)
const SMALL_WORDS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'à', 'au', 'aux', 'et', 'en', 'sur', 'sous']);
function niceName(text) {
  if (!text) return '';
  return text.toLowerCase().replace(/\s+/g, ' ').trim()
    .replace(/[\p{L}\d]+/gu, (word, offset) =>
      offset > 0 && SMALL_WORDS.has(word) ? word : word[0].toUpperCase() + word.slice(1));
}

// Retire les caractères invisibles et les emojis des messages Ilévia (la voix les lirait mal)
const cleanMessage = text => String(text || '')
  .replace(/[\u200B-\u200D\uFEFF]/g, ' ')
  .replace(/\p{Extended_Pictographic}/gu, '')
  .replace(/\s+/g, ' ')
  .trim();

// ---------------------------------------------------------
// Les 4 demandes dont le site a besoin
// ---------------------------------------------------------

// 1) Le quai scanné + les autres quais du même arrêt (pour « l'autre côté de la route »)
async function fetchStop(code) {
  const [stop] = await queryIlevia(CONFIG.collections.stops, `code_arret_physique=${quote(code)}`, 1);
  if (!stop) return null;
  const siblings = await queryIlevia(CONFIG.collections.stops,
    `code_arret_commercial=${quote(stop.code_arret_commercial)} AND commune=${quote(stop.commune)}`, 20);
  return {
    code,
    name: niceName(stop.nom_commercial_arret),
    commune: stop.commune,
    street: niceName([stop.type_voirie, stop.rue].filter(Boolean).join(' ')),
    lines: String(stop.code_ligne_public || '').split(',').map(l => l.trim()).filter(Boolean),
    siblings: siblings.map(s => s.code_arret_physique).filter(c => c !== code && isStopCode(c))
  };
}

// 2) Les prochains départs en temps réel pour une liste de quais
async function fetchPassages(codes) {
  const list = codes.filter(isStopCode).map(quote).join(',');
  if (!list) return [];
  const rows = await queryIlevia(CONFIG.collections.passages, `code_arret_physique IN (${list})`, 300);
  return rows.map(r => ({
    stop: r.code_arret_physique,
    line: r.code_ligne,
    direction: niceName(r.sens_ligne),
    time: parseLocalTime(r.heure_estimee_depart)
  }));
}

// 3) Les perturbations en cours sur les lignes de l'arrêt
async function fetchDisruptions(lines) {
  const rows = await queryIlevia(CONFIG.collections.disruptions, null, 200);
  const now = new Date();
  return rows
    .map(r => ({
      line: (String(r.cible).match(/LineRef::([^:]+):/) || [])[1],   // « ILEVIA:LineRef::18:LOC » → « 18 »
      type: r.type_perturbation,
      end: parseLocalTime(r.heure_fin_prevue),
      message: cleanMessage(r.message)
    }))
    .filter(d => d.line && lines.includes(d.line) && d.end > now && d.message);
}

// 4) Les couleurs officielles des lignes (pour les pastilles)
async function fetchColors(lines) {
  if (!lines.length) return {};
  const rows = await queryIlevia(CONFIG.collections.colors,
    `code_ligne_public IN (${lines.map(quote).join(',')})`, 50);
  return Object.fromEntries(rows.map(r => [r.code_ligne_public, {
    background: '#' + r.couleur_fond_hexadecimal,
    text: '#' + r.couleur_texte_hexadecimal
  }]));
}

// Recherche d'arrêts par nom (page de démonstration)
async function searchStops(text) {
  // On enlève accents et caractères spéciaux : les noms Ilévia sont en MAJUSCULES sans accents
  const clean = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[^A-Z0-9 \-]/g, ' ').trim();
  if (clean.length < 2) return [];
  const rows = await queryIlevia(CONFIG.collections.stops, `nom_commercial_arret ILIKE ${quote('%' + clean + '%')}`, 40);
  return rows.map(r => ({
    code: r.code_arret_physique,
    name: niceName(r.nom_commercial_arret),
    commune: r.commune,
    street: niceName([r.type_voirie, r.rue].filter(Boolean).join(' ')),
    address: niceName(r.adresse || ''),
    lines: String(r.code_ligne_public || '').replace(/,/g, ', ')
  }));
}
