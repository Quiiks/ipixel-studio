# iPixel Studio

Petit logiciel pour piloter un panneau LED iPixel en Bluetooth depuis le PC.
L'app du téléphone marche, mais elle est pas pratique pour faire du pixel art. Du coup j'ai fait celle-ci.

Testé sur un Funscreen ACT1033 (64 × 16).

## Ce que ça fait

- Dessiner pixel par pixel (crayon, gomme, pot, pipette)
- Mettre une image ou un GIF sur le panneau, et régler le cadrage (zoom, décalage, rotation, miroir)
- Envoyer un GIF animé
- Régler le rendu : mode « Net » pour le pixel art, gamma
- Garder l'image dans la mémoire du panneau (emplacement 1 à 9), pour qu'elle reste après une coupure
- Allumer / éteindre, luminosité, effacer l'écran, synchro de l'heure
- Un journal pour voir ce qui se passe si ça bugge

## Télécharger (le plus simple)

Va dans l'onglet **Releases** du dépôt et télécharge le `.exe`. Double-clic, c'est tout.
Pas besoin d'installer Python.

Windows peut afficher « Windows a protégé votre PC ». Clique sur « Informations complémentaires », puis « Exécuter quand même ». C'est normal, l'exe n'est pas signé.

## Lancer depuis le code

Il faut Python 3.10 ou plus.

```bash
pip install -r requirements.txt
python app/main.py
```

## Refaire l'exe soi-même

```bash
pip install pyinstaller
cd app
pyinstaller --noconfirm --onefile --windowed --name iPixelStudio ^
  --add-data "web;web" --collect-all webview --collect-all bleak ^
  --collect-submodules winrt --collect-all PIL main.py
```

L'exe sort dans `app/dist/`.

## Les fichiers

```
app/
  main.py      lance la fenêtre
  api.py       le lien entre l'interface et le Bluetooth
  ble.py       le protocole du panneau (connexion, commandes, envoi par blocs)
  store.py     la sauvegarde de ton travail
  web/         l'interface (HTML, CSS, JS)
docs/
  PROTOCOLE.md ce qu'on sait du protocole, et ce qui reste à tester
```

## Ce qui reste à faire

- Vérifier l'envoi des images fixes dans la mémoire du panneau
- Pouvoir supprimer un emplacement
- Choisir quel emplacement s'affiche au démarrage
- Dithering et palette limitée pour améliorer les dégradés

Le détail du protocole est dans [docs/PROTOCOLE.md](docs/PROTOCOLE.md).

## Crédits

- Le format d'envoi des GIF vient de [pypixelcolor](https://github.com/lucagoc/pypixelcolor) (lucagoc)
- Les tailles et modèles viennent de l'app officielle iPixel Color (analyse de l'APK)

Projet non officiel, pas lié à la marque iPixel.
Licence MIT, voir [LICENSE](LICENSE).
