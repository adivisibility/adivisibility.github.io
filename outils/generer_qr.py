"""
Génère le QR code (image PNG) d'un ou plusieurs quais Ilévia.

Chaque quai a un code officiel Ilévia (ex. « REP003 » = République Beaux-Arts,
quai boulevard de la Liberté). Ce code ne change pas : le QR code imprimé reste
donc valable tant que l'adresse du site ne change pas.
→ Trouver le code d'un quai : ouvrir le site sans « ?arret=… » et chercher l'arrêt.

Pourquoi un script plutôt qu'un site « générateur de QR code gratuit » ?
Beaucoup de ces sites créent des QR codes « dynamiques » qui passent par LEUR serveur
et cessent de marcher à la fin de l'essai gratuit. Un QR code fixé à un arrêt doit
fonctionner pendant des années : on le génère donc nous-mêmes, il contient
directement l'adresse de notre site.

Installation (une seule fois) :   pip install "qrcode[pil]"
Lancement :   python outils/generer_qr.py https://adivisibility.github.io/ REP003 REP005
"""
import re
import sys
from pathlib import Path

import qrcode


def main():
    if len(sys.argv) < 3:
        print("Usage : python outils/generer_qr.py <adresse du site> <CODE_QUAI> [<CODE_QUAI> ...]")
        print("Exemple : python outils/generer_qr.py https://adivisibility.github.io/ REP003 REP005")
        sys.exit(1)

    base = sys.argv[1].rstrip("/") + "/"
    dossier = Path(__file__).parent / "qr-codes"
    dossier.mkdir(exist_ok=True)

    for code in sys.argv[2:]:
        code = code.upper()
        # Même vérification que dans le site : lettres et chiffres uniquement
        if not re.fullmatch(r"[A-Z0-9]{3,10}", code):
            print(f"Code ignoré (format invalide) : {code}")
            continue
        adresse = f"{base}?arret={code}"
        qr = qrcode.QRCode(
            # Niveau H : le code reste lisible même si 30 % est abîmé (rayure, tag, saleté)
            error_correction=qrcode.constants.ERROR_CORRECT_H,
            box_size=20,   # 20 pixels par carré : bonne qualité pour l'impression
            border=4,      # marge blanche obligatoire autour du code
        )
        qr.add_data(adresse)
        qr.make(fit=True)
        image = qr.make_image(fill_color="black", back_color="white")  # contraste maximal
        fichier = dossier / f"{code}.png"
        image.save(fichier)
        print(f"{fichier.name}  ->  {adresse}")

    print(f"\nQR codes enregistrés dans : {dossier}")


if __name__ == "__main__":
    main()
