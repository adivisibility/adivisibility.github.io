"""
Prépare les HORAIRES PRÉVUS d'Ilévia pour le site, à partir du fichier GTFS officiel.

C'est quoi le GTFS ? Le format standard des horaires de transport (utilisé par Google Maps,
Citymapper…). Ilévia le publie chaque nuit : https://media.ilevia.fr/opendata/gtfs.zip
C'est un zip de tableaux (CSV) : les arrêts, les lignes, chaque trajet de bus et ses heures.

Problème : le fichier des heures fait 60 Mo. Bien trop gros pour un téléphone.
Ce script le découpe en petits fichiers JSON, juste ce dont le site a besoin :

  data/arrets.json          tous les quais : nom (avec accents), position GPS
  data/horaires/REP003.json  les départs prévus d'UN quai, pour 7 jours
  data/lignes/18.json        les parcours d'UNE ligne : la liste des arrêts dans l'ordre
                             (sert au mode « Je suis dans le bus »)

Le site s'en sert :
  - quand le temps réel n'annonce rien (la nuit) : « Prochain bus prévu à 5 h 32 »
  - pour annoncer les arrêts pendant le trajet.

Lancement (Python seul, rien à installer) :
  python outils/preparer_horaires.py
Sur GitHub, il est lancé automatiquement chaque nuit (voir .github/workflows/).
"""
import csv
import io
import json
import shutil
import sys
import urllib.request
import zipfile
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

GTFS_URL = "https://media.ilevia.fr/opendata/gtfs.zip"
NB_JOURS = 7                                   # une semaine : le site reste juste même si la mise à jour de la nuit échoue
SORTIE = Path(__file__).resolve().parent.parent / "data"


def lire_csv(archive, nom):
    """Lit un tableau du zip GTFS, ligne par ligne (dictionnaires)."""
    with archive.open(nom) as fichier:
        yield from csv.DictReader(io.TextIOWrapper(fichier, encoding="utf-8-sig"))


def minutes(heure):
    """« 25:10:00 » → 1510 minutes. En GTFS, après minuit on continue à compter : 24 h, 25 h…"""
    h, m, _ = heure.split(":")
    return int(h) * 60 + int(m)


def ecrire_json(chemin, donnees):
    chemin.parent.mkdir(parents=True, exist_ok=True)
    # separators compacts = fichier plus léger à télécharger
    chemin.write_text(json.dumps(donnees, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def main():
    # 1) Récupérer le GTFS (ou utiliser un zip déjà téléchargé passé en argument)
    if len(sys.argv) > 1:
        archive = zipfile.ZipFile(sys.argv[1])
    else:
        print("Téléchargement du GTFS Ilévia…")
        with urllib.request.urlopen(GTFS_URL, timeout=120) as reponse:
            archive = zipfile.ZipFile(io.BytesIO(reponse.read()))

    # 2) Les jours à préparer, à l'heure de Lille
    aujourd_hui = datetime.now(ZoneInfo("Europe/Paris")).date()
    jours = [aujourd_hui + timedelta(days=i) for i in range(NB_JOURS)]
    jours_gtfs = {j.strftime("%Y%m%d"): i for i, j in enumerate(jours)}

    # 3) Quels « services » (calendriers) roulent ces jours-là ?
    services = defaultdict(set)                # service_id → numéros des jours où il roule
    for ligne in lire_csv(archive, "calendar_dates.txt"):
        if ligne["date"] in jours_gtfs and ligne["exception_type"] == "1":
            services[ligne["service_id"]].add(jours_gtfs[ligne["date"]])

    # 4) Les lignes et les trajets de ces jours-là
    lignes = {r["route_id"]: r["route_short_name"] for r in lire_csv(archive, "routes.txt")}
    trajets = {}                               # trip_id → (ligne, direction affichée, jours)
    for t in lire_csv(archive, "trips.txt"):
        if t["service_id"] in services:
            trajets[t["trip_id"]] = (lignes[t["route_id"]], t["trip_headsign"].strip(), services[t["service_id"]])

    # 5) Les arrêts de chaque trajet, dans l'ordre
    arrets_du_trajet = defaultdict(list)      # trip_id → [(ordre, quai, minutes, peut monter)]
    for st in lire_csv(archive, "stop_times.txt"):
        if st["trip_id"] in trajets:
            arrets_du_trajet[st["trip_id"]].append(
                (int(st["stop_sequence"]), st["stop_id"], minutes(st["departure_time"]), st["pickup_type"] != "1"))

    # 6) On regroupe les trajets qui font exactement le même parcours (« parcours » = suite de quais)
    parcours_par_ligne = defaultdict(list)    # ligne → liste de parcours {d: direction, s: [quais]}
    index_parcours = {}                        # (ligne, direction, quais) → numéro dans sa ligne
    departs = defaultdict(list)               # quai → [(minutes depuis aujourd'hui 0 h, ligne, n° parcours)]

    for trip_id, (ligne, direction, numeros_jours) in trajets.items():
        etapes = sorted(arrets_du_trajet.get(trip_id, []))
        if len(etapes) < 2:
            continue
        quais = tuple(e[1] for e in etapes)
        cle = (ligne, direction, quais)
        if cle not in index_parcours:
            index_parcours[cle] = len(parcours_par_ligne[ligne])
            parcours_par_ligne[ligne].append({"d": direction, "s": list(quais)})
        numero = index_parcours[cle]
        for jour in numeros_jours:
            for i, (_, quai, mn, peut_monter) in enumerate(etapes):
                if peut_monter and i < len(etapes) - 1:    # au terminus, on ne monte pas
                    departs[quai].append((jour * 1440 + mn, ligne, numero))

    # 7) Écriture des fichiers (on repart d'un dossier vide pour ne pas garder de vieux fichiers)
    if SORTIE.exists():
        shutil.rmtree(SORTIE)

    arrets = {}
    for s in lire_csv(archive, "stops.txt"):
        if s["location_type"] == "0":
            arrets[s["stop_id"]] = [s["stop_name"].strip(), round(float(s["stop_lat"]), 6), round(float(s["stop_lon"]), 6)]
    ecrire_json(SORTIE / "arrets.json", arrets)

    for ligne, liste in parcours_par_ligne.items():
        ecrire_json(SORTIE / "lignes" / f"{ligne}.json", liste)

    for quai, liste in departs.items():
        liste.sort()
        ecrire_json(SORTIE / "horaires" / f"{quai}.json", {
            "n": arrets.get(quai, [quai])[0],          # le nom du quai, avec ses accents
            "base": aujourd_hui.isoformat(),           # les minutes comptent depuis ce jour à 0 h
            "d": [[mn, ligne, numero] for mn, ligne, numero in liste],
        })

    ecrire_json(SORTIE / "infos.json", {"genere": datetime.now(ZoneInfo("Europe/Paris")).isoformat(timespec="minutes"),
                                        "jours": [j.isoformat() for j in jours]})
    taille = sum(f.stat().st_size for f in SORTIE.rglob("*.json")) / 1e6
    print(f"{len(arrets)} quais, {len(departs)} quais avec départs, "
          f"{sum(len(v) for v in parcours_par_ligne.values())} parcours sur {len(parcours_par_ligne)} lignes, "
          f"{taille:.1f} Mo au total dans {SORTIE}")


if __name__ == "__main__":
    main()
