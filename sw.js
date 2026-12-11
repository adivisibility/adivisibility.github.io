// =========================================================
// SERVICE WORKER = un petit programme qui tourne en arrière-plan dans le navigateur.
// Rôle ici : garder une copie du site sur le téléphone après la 1re visite,
// pour qu'il marche même sans réseau (dans le bus, en zone blanche…).
//
// ⚠ À chaque modification du site, augmente le numéro de VERSION :
//    sinon les téléphones garderont l'ancienne copie.
// =========================================================
const VERSION = 'adivisibility-v8';

const FILES = [
  './',
  './index.html',
  './css/style.css',
  './js/data.js',
  './js/ilevia.js',
  './js/horaires.js',
  './js/trajet.js',
  './js/i18n.js',
  './js/app.js'
];

// Installation : on télécharge et on range tous les fichiers du site
self.addEventListener('install', event => {
  // { cache: 'reload' } : on télécharge des copies fraîches, jamais celles du cache du navigateur
  event.waitUntil(caches.open(VERSION).then(cache =>
    cache.addAll(FILES.map(url => new Request(url, { cache: 'reload' })))));
  self.skipWaiting();
});

// Activation : on supprime les copies des anciennes versions
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
  );
  self.clients.claim();
});

// À chaque demande de fichier :
// 1) on essaie le réseau (pour avoir la version la plus récente)
// 2) si pas de réseau, on sert la copie enregistrée
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  // Les horaires Ilévia (temps réel) ne passent PAS par cette copie : une vieille copie
  // d'horaires serait trompeuse. C'est app.js qui garde la dernière réponse et prévient
  // la personne si elle date.
  if (new URL(event.request.url).hostname === 'data.lillemetropole.fr') return;
  event.respondWith(
    // cache: 'no-cache' = « vérifie auprès du serveur s'il y a une version plus récente »
    // (sinon le navigateur peut ressortir une vieille copie de son propre cache)
    fetch(event.request, { cache: 'no-cache' })
      .then(response => {
        const copy = response.clone();
        caches.open(VERSION).then(cache => cache.put(event.request, copy));  // met la copie à jour (police comprise)
        return response;
      })
      // ignoreSearch : « index.html?arret=republique » utilise la même copie que « index.html »
      .catch(() => caches.match(event.request, { ignoreSearch: true }))
  );
});
