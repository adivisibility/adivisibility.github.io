// =========================================================
// MODE « JE MONTE DANS LE BUS »
// 1) la personne choisit son bus (ligne + direction)
// 2) elle choisit où elle descend (ou « annoncer tous les arrêts »)
// 3) pendant le trajet, le GPS du téléphone suit le bus et la voix annonce :
//    « Prochain arrêt : … », « Plus que 3 arrêts avant … »,
//    « Votre arrêt est le prochain, préparez-vous à descendre », « Vous êtes arrivé ».
//
// ⚠ Limite d'un SITE web : le téléphone met la page en pause quand on change d'application
// ou qu'on éteint l'écran. On garde donc l'écran allumé (Wake Lock) et on le dit à la personne.
// Des annonces avec l'écran éteint ou sur Instagram demanderaient une vraie application.
// =========================================================

const TRIP = {
  arrivalRadius: 45,     // à moins de 45 m d'un arrêt (+ la précision du GPS), on considère qu'on y est
  departRadius: 90,      // à plus de 90 m de l'arrêt où l'on était, le bus est reparti
  lookAhead: 4           // si le GPS « saute » un arrêt, on regarde jusqu'à 4 arrêts plus loin
};

const trip = {
  stops: [],             // les arrêts du trajet, dans l'ordre : { code, name, lat, lon }
  line: '', direction: '',
  destination: -1,       // index de l'arrêt où l'on descend (-1 = annoncer tous les arrêts)
  next: 1,               // index du prochain arrêt
  at: 0,                 // index de l'arrêt où le bus se trouve (-1 = entre deux arrêts)
  watchId: null, simulation: null, wakeLock: null
};

// Distance en mètres entre deux points GPS (formule de haversine)
function distance(lat1, lon1, lat2, lon2) {
  const R = 6371000, rad = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2 +
            Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Les noms GTFS sont du type « Rue De Toul » : on remet « de » en minuscule
const tidyName = name => niceName(name);

// ---------------------------------------------------------
// Affichage du mode trajet
// ---------------------------------------------------------
function showTrip(on) {
  $('#app').dataset.mode = on ? 'trip' : '';
  $('#trip').hidden = !on;
  window.scrollTo(0, 0);
}

function setTripScreen(title, status) {
  $('#trip-title').textContent = title;
  $('#trip-status').textContent = status || '';
}

// Affiche une liste de gros boutons ; chaque choix appelle onPick
function showChoices(items, onPick) {
  $('#trip-choices').replaceChildren(...items.map(item => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'trip-choice';
    if (item.line) {
      const badge = lineBadge(item.line);
      badge.setAttribute('aria-hidden', 'true');      // le texte du bouton dit déjà « Ligne 18 »
      button.append(badge);
    }
    const label = document.createElement('span');
    label.textContent = item.label;
    button.append(label);
    button.addEventListener('click', () => { vibrate(40); onPick(item); });
    li.append(button);
    return li;
  }));
  $('#trip-choices').hidden = items.length === 0;
  $('#trip-choices button')?.focus();
}

function tripControls(tracking) {
  $('#trip-repeat').hidden = !tracking;
  $('#trip-simulate').hidden = !tracking || trip.simulation !== null;
}

// ---------------------------------------------------------
// Étape 1 : quel bus ?
// ---------------------------------------------------------
async function startTripFlow() {
  showTrip(true);
  tripControls(false);
  setTripScreen(t().ui.tripChooseBus, '');
  showChoices([], () => {});
  let options;
  try {
    options = await busOptions();
  } catch {
    setTripScreen(t().ui.tripChooseBus, t().tripNoData);
    speak([t().tripNoData]);
    return;
  }
  if (!options.length) {
    setTripScreen(t().ui.tripChooseBus, t().tripNoBus);
    speak([t().tripNoBus]);
    return;
  }
  if (options.length === 1) { chooseDestination(options[0]); return; }   // un seul bus possible : on ne demande pas
  showChoices(options, chooseDestination);
  speak([t().tripChooseBusSpeech(options.map(o => o.label))]);
}

// Les bus qui partent de ce quai dans les 2 prochaines heures, du plus proche au plus lointain.
// On part des horaires prévus (qui connaissent le parcours), et on reprend le nom de direction
// du temps réel quand il correspond (il est plus lisible).
async function busOptions() {
  const schedule = await loadSchedule(stopCode);
  const now = Date.now();
  const soon = schedule.filter(d => d.time > now - 5 * 60000 && d.time < now + 120 * 60000);
  const seen = new Map();
  for (const dep of soon) {
    const patterns = await loadLine(dep.line);
    const pattern = patterns[dep.pattern];
    const key = `${dep.line}|${simplify(pattern.d)}`;
    if (seen.has(key)) continue;
    const live = state.passages.find(p => p.stop === stopCode && p.line === dep.line &&
      (simplify(pattern.d).includes(simplify(p.direction)) || simplify(p.direction).includes(simplify(pattern.d))));
    const direction = live ? live.direction : tidyName(pattern.d);
    seen.set(key, { line: dep.line, direction, pattern, label: `${t().ui.lineWord} ${dep.line} ${t().towardsWord} ${direction}` });
  }
  return [...seen.values()];
}

// ---------------------------------------------------------
// Étape 2 : où descendez-vous ?
// ---------------------------------------------------------
async function chooseDestination(option) {
  const all = await loadAllStops();
  const start = option.pattern.s.indexOf(stopCode);
  trip.stops = option.pattern.s.slice(start).map(code => {
    const [name, lat, lon] = all[code] || [code, 0, 0];
    return { code, name: tidyName(name), lat, lon };
  });
  trip.line = option.line;
  trip.direction = option.direction;

  const choices = [{ label: t().ui.tripAllStops, index: -1 },
    ...trip.stops.slice(1).map((s, i) => ({ label: s.name, index: i + 1 }))];
  setTripScreen(t().ui.tripChooseStop, option.label);
  showChoices(choices, choice => startTracking(choice.index));
  speak([t().tripChooseStopSpeech(option.label)]);
}

// ---------------------------------------------------------
// Étape 3 : le suivi pendant le trajet
// ---------------------------------------------------------
async function startTracking(destination) {
  trip.destination = destination;
  trip.next = 1;
  trip.at = 0;
  showChoices([], () => {});
  tripControls(true);
  await keepScreenOn();

  const dest = trip.stops[destination];
  setTripScreen(`${t().ui.lineWord} ${trip.line} ${t().towardsWord} ${trip.direction}`, nextStopText());
  speak([t().tripStart(trip.line, trip.direction, dest?.name), ...nextStopSentences(), t().tripKeepOpen]);

  if (!('geolocation' in navigator)) { speak([t().tripNoGps]); return; }
  trip.watchId = navigator.geolocation.watchPosition(onPosition, error => {
    // code 1 = la personne a refusé la localisation
    speak([error.code === 1 ? t().tripGpsDenied : t().tripNoGps]);
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
}

function remainingTo(destination) { return destination - trip.next + 1; }

// Ce qu'on affiche en grand pendant le trajet
function nextStopText() {
  const next = trip.stops[trip.next];
  if (!next) return '';
  const lines = [`${t().ui.tripNext} ${next.name}`];
  if (trip.destination > 0 && trip.next < trip.destination) {
    lines.push(t().tripRemaining(remainingTo(trip.destination), trip.stops[trip.destination].name));
  }
  return lines.join('\n');
}

// Ce qu'on dit quand le bus repart d'un arrêt
function nextStopSentences() {
  const next = trip.stops[trip.next];
  if (!next) return [];
  if (trip.next === trip.destination) return [t().tripDestNext(next.name)];
  const parts = [t().tripNextStop(next.name)];
  if (trip.destination > 0) parts.push(t().tripRemaining(remainingTo(trip.destination), trip.stops[trip.destination].name));
  return parts;
}

// Appelé à chaque nouvelle position GPS (environ chaque seconde)
function onPosition({ coords }) {
  const { latitude: lat, longitude: lon, accuracy } = coords;
  const radius = TRIP.arrivalRadius + Math.min(accuracy || 0, 50);

  // Le bus est-il arrivé à l'un des prochains arrêts ?
  let arrived = -1, best = Infinity;
  for (let i = trip.next; i < Math.min(trip.stops.length, trip.next + TRIP.lookAhead); i++) {
    const d = distance(lat, lon, trip.stops[i].lat, trip.stops[i].lon);
    if (d < radius && d < best) { arrived = i; best = d; }
  }
  if (arrived !== -1) {
    trip.at = arrived;
    trip.next = arrived + 1;
    const stop = trip.stops[arrived];
    if (arrived === trip.destination) { finishTrip(stop); return; }
    vibrate(80);
    $('#trip-status').textContent = `${t().ui.tripAt} ${stop.name}`;
    speak([t().tripArrivedAt(stop.name)]);
    if (trip.next >= trip.stops.length) { finishTrip(stop); }      // terminus
    return;
  }

  // Le bus vient-il de repartir de l'arrêt où il était ?
  if (trip.at !== -1) {
    const here = trip.stops[trip.at];
    if (distance(lat, lon, here.lat, here.lon) > TRIP.departRadius) {
      trip.at = -1;
      $('#trip-status').textContent = nextStopText();
      if (trip.next === trip.destination) vibrate([300, 150, 300]);   // vibration forte : on descend bientôt
      speak(nextStopSentences());
    }
  }
}

function finishTrip(stop) {
  vibrate([400, 200, 400, 200, 400]);
  chime([880, 660, 880]);
  const isDest = trip.stops.indexOf(stop) === trip.destination;
  setTripScreen(t().ui.tripDone, isDest ? t().tripArrivedDest(stop.name) : t().tripTerminus(stop.name));
  speak([isDest ? t().tripArrivedDest(stop.name) : t().tripTerminus(stop.name)]);
  stopTracking();
  tripControls(false);
}

function stopTracking() {
  if (trip.watchId !== null) navigator.geolocation.clearWatch(trip.watchId);
  clearInterval(trip.simulation);
  trip.watchId = null;
  trip.simulation = null;
  trip.wakeLock?.release().catch(() => {});
  trip.wakeLock = null;
}

// Garder l'écran allumé pendant le trajet (sinon le téléphone met la page en pause)
async function keepScreenOn() {
  try { trip.wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* pas disponible */ }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && trip.wakeLock === null && (trip.watchId !== null || trip.simulation !== null)) keepScreenOn();
});

// ---------------------------------------------------------
// Simulation (pour les démonstrations et les tests, sans monter dans un bus)
// On fait « rouler » un faux bus d'arrêt en arrêt et on envoie ses positions au même code que le GPS.
// ---------------------------------------------------------
function simulateTrip() {
  if (trip.watchId !== null) { navigator.geolocation.clearWatch(trip.watchId); trip.watchId = null; }
  tripControls(true);
  $('#trip-simulate').hidden = true;
  const path = [];
  for (let i = 0; i < trip.stops.length - 1; i++) {
    const a = trip.stops[i], b = trip.stops[i + 1];
    for (let k = 0; k < 3; k++) path.push([a.lat, a.lon]);         // le bus s'arrête ~3 s
    for (let k = 1; k <= 6; k++) path.push([a.lat + (b.lat - a.lat) * k / 6, a.lon + (b.lon - a.lon) * k / 6]);
  }
  let step = 0;
  trip.simulation = setInterval(() => {
    if (step >= path.length || trip.simulation === null) { clearInterval(trip.simulation); return; }
    const [latitude, longitude] = path[step++];
    onPosition({ coords: { latitude, longitude, accuracy: 10 } });
  }, 1000);
}

// ---------------------------------------------------------
// Boutons du mode trajet
// ---------------------------------------------------------
$('#trip-repeat').addEventListener('click', () => {
  vibrate(40);
  const sentences = nextStopSentences();
  speak(sentences.length ? sentences : lastParts);
});
$('#trip-cancel').addEventListener('click', () => {
  vibrate(40);
  stopTracking();
  showTrip(false);
  speak([t().tripCancelled]);
  document.querySelector('[data-action="trip"]').focus();
});
$('#trip-simulate').addEventListener('click', () => { vibrate(40); simulateTrip(); });
