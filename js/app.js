// =========================================================
// AdiVisibility — logique du site
// Ordre de lecture conseillé :
//   1) réglages  2) données Ilévia  3) phrases  4) voix  5) affichage  6) démarrage
// =========================================================

const $ = selector => document.querySelector(selector);

// ---------------------------------------------------------
// 1) RÉGLAGES (gardés sur le téléphone grâce à localStorage)
// ---------------------------------------------------------
const SETTINGS_KEY = 'adivisibility-settings';
const settings = Object.assign(
  { lang: 'fr-FR', rate: 1, size: 1, voice: true },
  JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')
);
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
const t = () => I18N[settings.lang] || I18N['fr-FR'];

// ---------------------------------------------------------
// 2) DONNÉES ILÉVIA (vraies données, temps réel)
// ---------------------------------------------------------
// Le QR code contient le code officiel du quai : index.html?arret=REP003
const stopCode = (new URLSearchParams(location.search).get('arret') || '').toUpperCase();

const state = {
  stop: null,          // infos du quai (nom, rue, lignes, autres quais)
  passages: [],        // prochains départs (ce quai + les autres quais du même arrêt)
  disruptions: [],     // perturbations en cours sur ses lignes
  colors: {},          // couleurs officielles des lignes
  updatedAt: null,     // heure de la dernière mise à jour réussie
  planned: [],         // horaires PRÉVUS (GTFS) : servent quand le temps réel n'annonce rien
  plannedNext: [],     // les prochains bus prévus, avec leur direction
  unknown: false,      // le code du QR n'existe pas chez Ilévia
  error: false         // Ilévia ne répond pas (pas de réseau…)
};

// Copie locale : si le réseau tombe, on garde les dernières infos reçues
const CACHE_KEY = `adivisibility-stop-${stopCode}`;
function saveCache() {
  localStorage.setItem(CACHE_KEY, JSON.stringify({
    stop: state.stop, colors: state.colors, disruptions: state.disruptions,
    passages: state.passages, updatedAt: state.updatedAt
  }));
}
function loadCache() {
  const saved = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
  if (!saved) return;
  Object.assign(state, saved);
  state.updatedAt = saved.updatedAt ? new Date(saved.updatedAt) : null;
  state.passages = saved.passages.map(p => ({ ...p, time: new Date(p.time) }));
}

// Recharge les horaires et les perturbations (appelé au démarrage puis toutes les 30 s)
async function refreshLive() {
  if (!state.stop) return;
  try {
    const [passages, disruptions] = await Promise.all([
      fetchPassages([state.stop.code, ...state.stop.siblings]),
      fetchDisruptions(state.stop.lines)
    ]);
    Object.assign(state, { passages, disruptions, updatedAt: new Date(), error: false });
    saveCache();
  } catch {
    state.error = true;   // on garde les anciennes données, et on le dira à la personne
  }
  renderBoard();
  renderStatus();
}

// Premier chargement complet. On le lance DÈS l'ouverture de la page,
// pour que les infos soient prêtes au moment où la personne touche l'écran.
async function loadEverything() {
  // Les horaires prévus se chargent en parallèle (fichier du site, pas l'API Ilévia)
  const planned = loadSchedule(stopCode).then(departures => {
    state.planned = departures;
    if (departures.stopName && state.stop) { state.stop.name = niceName(departures.stopName); renderPlate(); }
    return refreshPlanned();
  }).catch(() => {});
  try {
    const stop = await fetchStop(stopCode);
    if (!stop) { state.unknown = true; renderPlate(); return; }
    state.stop = stop;
    if (state.planned.stopName) stop.name = niceName(state.planned.stopName);   // nom avec accents
    state.colors = await fetchColors(stop.lines).catch(() => state.colors);
    renderPlate();
  } catch {
    state.error = true;
    if (!state.stop) { renderPlate(); await planned; return; }   // ni réseau ni copie locale
  }
  await Promise.all([refreshLive(), planned]);
}

// Les 2 prochains bus PRÉVUS (une direction chacun), avec le nom de leur direction
async function refreshPlanned() {
  const now = Date.now();
  const picked = new Map();
  for (const dep of state.planned) {
    if (dep.time <= now) continue;
    if (picked.size >= 2) break;
    const key = `${dep.line}|${dep.pattern}`;
    if (picked.has(key)) continue;
    const patterns = await loadLine(dep.line).catch(() => []);
    picked.set(key, { line: dep.line, time: dep.time, direction: niceName(patterns[dep.pattern]?.d || '') });
  }
  state.plannedNext = [...picked.values()];
}

// ---------------------------------------------------------
// 3) LES PHRASES ANNONCÉES
// ---------------------------------------------------------
const minutesUntil = date => Math.max(0, Math.round((date - Date.now()) / 60000));
const formatTime = date => t().time(date.getHours(), date.getMinutes());

// Les départs de CE quai, regroupés par « ligne + direction », du plus proche au plus lointain
function departureGroups() {
  const groups = new Map();
  state.passages
    .filter(p => p.stop === stopCode && p.time > Date.now() - 30000)   // on ignore les bus déjà partis
    .sort((a, b) => a.time - b.time)
    .forEach(p => {
      const key = `${p.line}|${p.direction}`;
      if (!groups.has(key)) groups.set(key, { line: p.line, direction: p.direction, times: [] });
      groups.get(key).times.push(p.time);
    });
  return [...groups.values()]
    .slice(0, CONFIG.maxGroups)
    .map(g => ({ ...g, minutes: g.times.slice(0, 2).map(minutesUntil) }));   // 2 prochains par direction
}

// Directions desservies par les AUTRES quais du même arrêt, mais pas par celui-ci
function otherQuayDirections() {
  const here = new Set(state.passages.filter(p => p.stop === stopCode).map(p => p.direction));
  return [...new Set(state.passages.filter(p => p.stop !== stopCode).map(p => p.direction))]
    .filter(d => !here.has(d))
    .slice(0, 4);
}

// Si les infos datent (pas de réseau), on le dit AVANT de les donner
function staleWarning() {
  if (!state.error || !state.updatedAt) return [];
  return [t().stale(formatTime(state.updatedAt))];
}

function whereMessage() {
  if (state.unknown) return [t().unknownStop];
  if (!state.stop) return [state.error ? t().networkError : t().loading];
  const parts = [t().where(state.stop)];
  const others = otherQuayDirections();
  if (others.length) parts.push(t().otherQuays(others));
  return parts;
}

// « Aujourd'hui », « demain » ou le jour de la semaine
function dayWord(date) {
  const days = Math.round((new Date(date).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000);
  if (days === 0) return '';
  if (days === 1) return t().tomorrow;
  return new Intl.DateTimeFormat(settings.lang, { weekday: 'long' }).format(date);
}

// Quand le temps réel n'annonce aucun bus (la nuit…), on donne le prochain bus PRÉVU
function plannedSentences() {
  if (!state.plannedNext.length) return [];
  return [t().nextPlanned(state.plannedNext.map(p => ({
    line: p.line, direction: p.direction, time: formatTime(p.time), day: dayWord(p.time)
  })))];
}

// short = version courte de l'accueil : 1 horaire par direction, 3 directions maximum
function passagesMessage({ short = false } = {}) {
  if (state.unknown) return [t().unknownStop];
  if (!state.updatedAt) {
    if (state.plannedNext.length) return [t().noLive, ...plannedSentences()];   // pas de temps réel : horaires prévus
    return [state.error ? t().networkError : t().loading];
  }
  let groups = departureGroups();
  if (short) groups = groups.slice(0, 3).map(g => ({ ...g, minutes: g.minutes.slice(0, 1) }));
  if (groups.length) return [...staleWarning(), t().passages(groups)];
  return [...staleWarning(), t().noPassages, ...plannedSentences()];
}

// Les messages Ilévia sont en français : on les fait lire par une voix française,
// même si le site est réglé dans une autre langue.
function trafficMessage() {
  if (!state.disruptions.length) return [t().trafficNone];
  return state.disruptions.map(d => ({ text: t().trafficItem(d.line, d.message), lang: 'fr-FR' }));
}

function trafficShort() {
  const lines = [...new Set(state.disruptions.map(d => d.line))];
  return lines.length ? [t().trafficShort(lines)] : [];
}

// ---------------------------------------------------------
// 4) LA VOIX (Web Speech API : la synthèse vocale intégrée au téléphone)
// ---------------------------------------------------------
const hasSpeech = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
let lastParts = [];
let watchdog;

// Choisir une voix de la bonne langue, en préférant une voix INSTALLÉE sur le téléphone
// (« localService ») : une voix en ligne doit d'abord télécharger le son, ce qui ajoute un délai.
function pickVoice(lang) {
  const voices = hasSpeech ? speechSynthesis.getVoices() : [];
  const code = lang.toLowerCase();
  const sameLang = voices.filter(v => v.lang.toLowerCase().replace('_', '-').startsWith(code.slice(0, 2)));
  return sameLang.find(v => v.localService && v.lang.toLowerCase().replace('_', '-') === code)
      || sameLang.find(v => v.localService)
      || sameLang[0];
}

// On découpe en phrases : la 1re phrase, courte, démarre plus vite qu'un long texte d'un bloc.
// (Ça évite aussi un bug de Chrome qui coupe les textes de plus de ~15 secondes.)
function splitSentences(text) {
  return text.split(/(?<=[.!?])\s+/)
    .flatMap(sentence => sentence.length > 180 ? sentence.split(/(?<=[,;:])\s+/) : [sentence])
    .filter(s => s.trim());
}

// parts : liste de textes, ou d'objets { text, lang } quand un morceau est dans une autre langue.
// append : true = on AJOUTE à la suite de ce qui est en train d'être lu (sans couper).
function speak(parts, { button = null, append = false } = {}) {
  parts = parts.filter(Boolean).map(p => (typeof p === 'string' ? { text: p } : p));
  lastParts = append ? [...lastParts, ...parts] : parts;
  $('#message').textContent = lastParts.map(p => p.text).join(' ');   // TOUJOURS afficher le texte

  if (!hasSpeech || !settings.voice || !parts.length) return;
  if (!append) speechSynthesis.cancel();

  const utterances = parts.flatMap(part => splitSentences(part.text).map(sentence => {
    const lang = part.lang || settings.lang;
    const u = new SpeechSynthesisUtterance(lang.startsWith('fr') ? I18N['fr-FR'].toSpeech(sentence)
                                                                 : (t().toSpeech?.(sentence) ?? sentence));
    u.lang = lang;
    u.rate = settings.rate;
    u.volume = 1;                                   // volume maximum AUTORISÉ par le téléphone
    const voice = pickVoice(lang);
    if (voice) u.voice = voice;
    return u;
  }));
  if (!utterances.length) return;

  let started = false;
  utterances[0].onstart = () => { started = true; if (button) setPressed(button); };
  utterances[utterances.length - 1].onend = () => setPressed(null);
  utterances.forEach(u => {
    u.onerror = event => {
      setPressed(null);
      // « interrupted » = on a coupé volontairement pour lire autre chose : ce n'est pas une panne
      if (event.error !== 'interrupted' && event.error !== 'canceled') voiceFailed();
    };
  });

  // Chien de garde : si la voix n'a pas démarré au bout de 4 s, on prévient la personne
  if (!append) {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => { if (!started && !speechSynthesis.speaking) voiceFailed(); }, 4000);
  }
  utterances.forEach(u => speechSynthesis.speak(u));
}

function voiceFailed() {
  setStatus(t().ui.voiceFailed);
  const banner = $('#no-sound');
  banner.classList.remove('alert');
  void banner.offsetWidth;                          // astuce pour relancer l'animation
  banner.classList.add('alert');
  vibrate([200, 100, 200]);
}

// Vibration (Android uniquement : l'iPhone ne la permet pas depuis un site web)
const vibrate = pattern => { if (navigator.vibrate) navigator.vibrate(pattern); };

// Petit carillon, fabriqué directement par le navigateur (Web Audio API) : il sonne
// IMMÉDIATEMENT au toucher, pendant que la voix se prépare. La personne sait tout de suite
// que le son marche.
let audioCtx;
function chime(notes = [660, 880]) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;
  audioCtx = audioCtx || new AudioCtx();
  const start = audioCtx.currentTime;
  notes.forEach((frequency, i) => {
    const oscillator = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    oscillator.frequency.value = frequency;
    const at = start + i * 0.12;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.7, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.25);
    oscillator.connect(gain).connect(audioCtx.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.3);
  });
}

// ---------------------------------------------------------
// 5) AFFICHAGE
// ---------------------------------------------------------
function setPressed(button) {
  document.querySelectorAll('.action').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
}

let statusMessage = '';
let offlineReady = false;
function setStatus(text) { statusMessage = text; renderStatus(); }
function renderStatus() {
  const ui = t().ui;
  let text = statusMessage;
  if (!text && state.updatedAt) {
    text = state.error ? t().stale(formatTime(state.updatedAt)) : `${ui.updated} ${formatTime(state.updatedAt)}.`;
  }
  $('#status').textContent = text;
  $('#source').textContent = ui.source;
}

function applyLanguage() {
  const ui = t().ui;
  document.documentElement.lang = settings.lang.slice(0, 2);
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = ui[el.dataset.i18n]; });
  document.querySelectorAll('[data-i18n-aria]').forEach(el => el.setAttribute('aria-label', ui[el.dataset.i18nAria]));
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = ui[el.dataset.i18nPlaceholder]; });
  if (!hasSpeech) statusMessage = ui.noSpeech;
  renderStatus();
}

function applyVoiceMode() {
  $('#message').setAttribute('aria-live', hasSpeech && settings.voice ? 'off' : 'polite');
}

// Pastille de ligne aux couleurs officielles Ilévia
function lineBadge(line) {
  const badge = document.createElement('b');
  badge.className = 'line-badge';
  const color = state.colors[line];
  if (color) { badge.style.background = color.background; badge.style.color = color.text; }
  const hidden = document.createElement('span');
  hidden.className = 'visually-hidden';
  hidden.textContent = `${t().ui.lineWord} `;
  badge.append(hidden, line);
  return badge;
}

function renderPlate() {
  const name = state.stop?.name || (state.unknown ? '?' : '…');
  $('#stop-name').textContent = name;
  $('#stop-place').textContent = state.stop ? `${state.stop.street}, ${state.stop.commune}` : '';
  $('#welcome-stop').textContent = state.stop ? `${t().ui.stopLabel} ${name}` : '';
  document.title = `${name} — AdiVisibility`;

  const list = $('#stop-lines');
  list.replaceChildren(...(state.stop?.lines || []).map(line => {
    const li = document.createElement('li');
    li.append(lineBadge(line));
    return li;
  }));
  renderBoard();
}

// Tableau des prochains départs (pour les personnes malvoyantes qui lisent l'écran)
function renderBoard() {
  const board = $('#board');
  const groups = departureGroups();
  board.replaceChildren(...groups.map(g => {
    const li = document.createElement('li');
    const direction = document.createElement('span');
    direction.className = 'board-direction';
    direction.textContent = g.direction;
    const minutes = document.createElement('span');
    minutes.className = 'board-minutes';
    minutes.textContent = g.minutes.map(m => (m <= 1 ? t().ui.approaching : `${m} ${t().ui.minShort}`)).join(' · ');
    li.append(lineBadge(g.line), direction, minutes);
    return li;
  }));
  board.hidden = groups.length === 0;

  const count = state.disruptions.length;
  $('#traffic-count').textContent = count ? String(count) : '';
  $('#traffic-count').hidden = count === 0;
}

// Page démo : recherche d'un arrêt dans les données Ilévia
function initDemo() {
  const input = $('#search');
  const results = $('#demo-list');
  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    // On attend que la personne ait fini de taper (350 ms) avant d'interroger Ilévia
    timer = setTimeout(async () => {
      const text = input.value.trim();
      if (text.length < 2) { results.replaceChildren(); $('#search-status').textContent = t().ui.searchHint; return; }
      try {
        const stops = await searchStops(text);
        $('#search-status').textContent = stops.length ? '' : t().ui.searchEmpty;
        results.replaceChildren(...stops.map(s => {
          const li = document.createElement('li');
          const a = document.createElement('a');
          a.href = `?arret=${encodeURIComponent(s.code)}`;
          const title = document.createElement('strong');
          title.textContent = `${s.name} — ${s.commune}`;
          const detail = document.createElement('span');
          detail.textContent = [s.address, s.street].filter(Boolean).join(', ');
          const meta = document.createElement('span');
          meta.textContent = `${t().ui.linesWord} ${s.lines} · ${s.code}`;
          a.append(title, detail, meta);
          li.append(a);
          return li;
        }));
      } catch {
        $('#search-status').textContent = t().networkError;
      }
    }, 350);
  });
}

// ---------------------------------------------------------
// 6) DÉMARRAGE ET BRANCHEMENT DES BOUTONS
// ---------------------------------------------------------
function initSettingsForm() {
  $('#language').value = settings.lang;
  const rateInput = document.querySelector(`input[name="rate"][value="${settings.rate}"]`)
                 || document.querySelector('input[name="rate"][value="1"]');
  rateInput.checked = true;
  settings.rate = Number(rateInput.value);
  document.querySelector(`input[name="size"][value="${settings.size}"]`).checked = true;
  $('#voice-toggle').checked = settings.voice;
  document.documentElement.dataset.size = settings.size;

  $('#language').addEventListener('change', event => {
    settings.lang = event.target.value;
    saveSettings();
    applyLanguage();
    renderPlate();
    speak(whereMessage());
  });
  document.querySelectorAll('input[name="rate"]').forEach(input => input.addEventListener('change', () => {
    settings.rate = Number(input.value);
    saveSettings();
    speak([t().soundOk]);                           // on fait entendre la nouvelle vitesse
  }));
  document.querySelectorAll('input[name="size"]').forEach(input => input.addEventListener('change', () => {
    settings.size = Number(input.value);
    document.documentElement.dataset.size = settings.size;
    saveSettings();
  }));
  $('#voice-toggle').addEventListener('change', event => {
    settings.voice = event.target.checked;
    if (!settings.voice && hasSpeech) speechSynthesis.cancel();
    saveSettings();
    applyVoiceMode();
  });
}

let firstLoad;    // la promesse du premier chargement (lancé à l'ouverture de la page)
let welcomeTurn = 0;   // change à chaque toucher : permet d'annuler la fin de l'accueil

function initButtons() {
  const actions = {
    where: whereMessage,
    times: passagesMessage,
    traffic: trafficMessage,
    repeat: () => lastParts
  };
  document.querySelectorAll('.action').forEach(button => button.addEventListener('click', () => {
    vibrate(40);
    welcomeTurn++;                                  // un toucher coupe la fin du message d'accueil
    statusMessage = '';
    renderStatus();
    if (button.dataset.action === 'trip') { startTripFlow(); return; }
    speak(actions[button.dataset.action](), { button });
  }));

  // Écran d'accueil : le premier toucher « débloque » le son
  $('#welcome').addEventListener('click', async () => {
    chime();                                        // 1) son IMMÉDIAT : on sait que ça marche
    vibrate([60, 40, 60]);
    $('#welcome').hidden = true;
    $('#app').hidden = false;
    document.querySelector('[data-action="where"]').focus({ preventScroll: true });
    window.scrollTo(0, 0);

    const whereButton = document.querySelector('[data-action="where"]');
    speak([t().volumeHint], { button: whereButton });   // 2) phrase courte tout de suite
    const myTurn = ++welcomeTurn;

    // 3) dès que les données Ilévia sont là (souvent déjà le cas), on enchaîne sans couper.
    // Message COURT (retour IJA : les habitués touchent vite les boutons) : le nom de l'arrêt,
    // le prochain bus de chaque direction, les perturbations. Le détail est derrière les boutons.
    await Promise.race([firstLoad, new Promise(resolve => setTimeout(resolve, CONFIG.timeout))]);
    if (myTurn !== welcomeTurn) return;             // la personne a déjà touché un bouton : on se tait
    const intro = state.stop ? [t().welcomeStop(state.stop.name)] : whereMessage();
    speak([...intro, ...passagesMessage({ short: true }), ...trafficShort(), t().welcomeButtons],
      { button: whereButton, append: true });
  });

  const help = $('#sound-help');
  $('#no-sound').addEventListener('click', () => { vibrate([200, 100, 200]); help.showModal(); });
  $('#close-help').addEventListener('click', () => help.close());
  $('#test-sound').addEventListener('click', () => { chime([880]); speak([t().soundOk]); });
}

function registerOffline() {
  // Le « service worker » garde une copie du site sur le téléphone après la 1re visite.
  // Il ne fonctionne qu'en https:// (ou en local sur http://localhost).
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js')
      .then(() => navigator.serviceWorker.ready)
      .then(() => { offlineReady = true; })
      .catch(() => { /* pas de hors-ligne possible ici */ });
  }
  window.addEventListener('online', refreshLive);
}

// --- Lancement ---
if (hasSpeech) {
  speechSynthesis.getVoices();                                 // demande la liste des voix tout de suite
  speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices();
}
applyLanguage();
applyVoiceMode();
initSettingsForm();
initButtons();
registerOffline();

if (isStopCode(stopCode)) {
  loadCache();                       // 1) affiche tout de suite la dernière copie, s'il y en a une
  renderPlate();
  firstLoad = loadEverything();      // 2) va chercher les données fraîches chez Ilévia
  // 3) puis met à jour toutes les 30 s tant que la page est visible
  setInterval(() => { if (!document.hidden) { refreshLive(); refreshPlanned(); } }, CONFIG.refreshEvery * 1000);
  $('#welcome').focus();
} else {
  // Pas d'arrêt dans l'adresse : page de démonstration
  $('#welcome').hidden = true;
  $('#no-sound').hidden = true;
  $('#demo').hidden = false;
  initDemo();
}
