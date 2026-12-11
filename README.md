# AdiVisibility — site des arrêts de bus

Le QR code fixé sur la plaque de l'arrêt ouvre ce site. Le site lit à voix haute le nom de l'arrêt, les lignes et les prochains passages **en temps réel**, avec les vraies données Ilévia (open data de la MEL).

## Les fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | La structure de la page (écran d'accueil, plaque, boutons, réglages, aide son) |
| `css/style.css` | L'apparence (couleurs, tailles, contraste) |
| `js/data.js` | La configuration : adresse de l'API Ilévia, fréquence de mise à jour |
| `js/ilevia.js` | Les demandes à l'API Ilévia : quai, prochains passages, perturbations, couleurs des lignes |
| `js/horaires.js` | Lit les horaires **prévus** (préparés à partir du GTFS) |
| `js/trajet.js` | Le mode « Je monte dans le bus » : annonce des arrêts pendant le trajet (GPS) |
| `outils/preparer_horaires.py` | Découpe le GTFS Ilévia (60 Mo) en petits fichiers dans `data/` |
| `.github/workflows/publier.yml` | Publie le site à chaque `git push` et chaque nuit, avec les horaires du jour |
| `js/i18n.js` | Tous les textes et toutes les annonces, en 4 langues |
| `js/app.js` | La logique : calcul des horaires, voix, boutons, réglages |
| `sw.js` | Le *service worker* : garde une copie du site sur le téléphone pour qu'il marche sans réseau |
| `outils/generer_qr.py` | Fabrique les QR codes à imprimer pour chaque arrêt |

## Tester sur ton ordinateur

Le mode hors-ligne ne marche pas si tu ouvres `index.html` en double-cliquant dessus. Il faut un petit serveur local. Dans le dossier du projet :

```powershell
python -m http.server 8000
```

Ouvre ensuite <http://localhost:8000> dans Chrome. Sans arrêt dans l'adresse, tu tombes sur la page de démonstration. Pour simuler un scan directement : <http://localhost:8000/?arret=REP003> (République Beaux-Arts, quai boulevard de la Liberté).

## Le site en ligne

Le site est publié gratuitement avec GitHub Pages : **https://adivisibility.github.io/**

- Organisation GitHub : `adivisibility` (l'adresse ne dépend du compte d'aucun étudiant). Pensez à y ajouter les autres membres de l'équipe.
- Dépôt : `adivisibility/adivisibility.github.io` (public, obligatoire pour GitHub Pages gratuit).
- Pour mettre à jour le site : modifier les fichiers, puis dans le dossier du projet :

```powershell
git add -A
git commit -m "Ce que j'ai changé"
git push
```

Le site se met à jour 2 à 3 minutes après le `push` (suivi dans l'onglet « Actions » du dépôt).
Chaque nuit, GitHub relance aussi la publication pour mettre à jour les horaires prévus (7 jours d'avance).

⚠ GitHub met en pause les tâches de nuit d'un dépôt public sans aucune activité pendant 60 jours. Si ça arrive : onglet « Actions », bouton « Enable workflow ».

Pour tester les horaires prévus en local, il faut d'abord les fabriquer (le dossier `data/` n'est pas dans git) :

```powershell
python outils/preparer_horaires.py
```

⚠ À chaque modification du site, augmentez le numéro `VERSION` en haut de `sw.js`. Sinon, les téléphones garderont l'ancienne copie.

## Fabriquer les QR codes

```powershell
pip install "qrcode[pil]"
```

```powershell
python outils/generer_qr.py https://adivisibility.github.io/ REP003 REP005
```

Mettez à la fin les **codes de quai** Ilévia (une plaque = un quai = un code). Pour trouver un code, ouvrez le site sans `?arret=` et cherchez l'arrêt : le code s'affiche sous chaque quai.

Les images apparaissent dans `outils/qr-codes/`, une par quai. Le QR code contient `https://adivisibility.github.io/?arret=REP003` : il ne changera **jamais**, tant que l'organisation GitHub existe. Elles utilisent le niveau de correction d'erreur le plus élevé : le code reste lisible même si 30 % est abîmé.

N'utilisez pas les sites « générateur de QR code gratuit ». Beaucoup créent des codes qui passent par leur serveur et cessent de marcher après l'essai gratuit.

## Ce qui reste à faire

- [ ] Tester sur de vrais téléphones : un iPhone (Safari) et un Android (Chrome), avec et sans VoiceOver ou TalkBack.
- [x] Données réelles Ilévia : quais, prochains passages en temps réel, perturbations, couleurs des lignes.
- [ ] Vérifier la licence du jeu « Prochains passages » auprès de la MEL (pas indiquée sur le portail) avant une diffusion publique.
- [x] Horaires prévus (GTFS) : « Prochain bus prévu demain à 5 h 32 » quand le temps réel n'annonce rien.
- [x] Mode « Je monte dans le bus » : annonce de chaque arrêt, nombre d'arrêts restants, alerte avant de descendre.
- [ ] Tester le mode trajet dans un vrai bus (ligne 18 ou L5 depuis Université Catholique).
- [ ] Annonces avec l'écran éteint ou dans une autre application : impossible pour un site web, il faudrait une application installée.
- [ ] Choisir avec l'IJA le quai de test et y faire un essai sur place.
- [ ] Idées de l'IJA pas encore faites : être prévenu avant son arrêt quand on est dans le bus (GPS), commande vocale, détecter qu'on est arrivé à l'arrêt.

## D'où viennent les données

API « OGC API Features » de data.lillemetropole.fr (pas de clé, gratuite) :

- `dsp_ilevia:physical_stop` : les quais (nom, rue, commune, lignes) ;
- `dsp_ilevia:prochains_passages` : les prochains départs, mis à jour chaque minute ;
- `dsp_ilevia:perturbations` : les messages de perturbation par ligne ;
- `dsp_ilevia:couleurs_lignes` : les couleurs officielles.

Particularité : les heures finissent par « Z » (heure universelle) mais sont en réalité à l'heure de Lille. `js/ilevia.js` enlève ce « Z ».
