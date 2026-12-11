// =========================================================
// CONFIGURATION — d'où viennent les données
// Les données sont les VRAIES données Ilévia, publiées en open data
// par la Métropole Européenne de Lille (MEL) sur data.lillemetropole.fr.
// =========================================================

const CONFIG = {
  // Adresse de l'API (format « OGC API Features » : on demande une collection, on reçoit du JSON)
  apiBase: 'https://data.lillemetropole.fr/geoserver/ogc/features/v1/collections/dsp_ilevia:',

  // Les collections utilisées
  collections: {
    stops: 'physical_stop',            // les quais : nom, adresse, lignes, position GPS
    passages: 'prochains_passages',    // les prochains départs en TEMPS RÉEL (mis à jour chaque minute)
    disruptions: 'perturbations',      // les perturbations du réseau
    colors: 'couleurs_lignes'          // la couleur officielle de chaque ligne
  },

  refreshEvery: 30,     // on recharge les horaires toutes les 30 secondes quand la page est ouverte
  timeout: 8000,        // au-delà de 8 secondes sans réponse, on considère que le réseau ne répond pas
  maxGroups: 4          // nombre maximum de « ligne + direction » annoncés d'un coup
};
