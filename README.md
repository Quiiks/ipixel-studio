# iPixel Studio

Pilotage PC d'un panneau LED Bluetooth **iPixel** (testé sur un Funscreen ACT1033, 64 × 16).
Interface en tuiles, éditeur de pixel art, import d'image et de GIF, mise en page avant envoi,
et sauvegarde dans la mémoire du panneau.

## Fonctionnalités

- **Dessin** pixel par pixel : crayon, gomme, pot, pipette, palette.
- **Image** : cadrage (contenir / remplir / étirer), zoom, décalage, rotation, miroir.
- **GIF animé** : lecture image par image, même cadrage que les images fixes.
- **Rendu** : mode « Net » pour le pixel art, calage sur pixels entiers, correction gamma.
- **Mémoire du panneau** : l'image ou le GIF est enregistré dans l'emplacement 1 à 9.
- **Télécommande** : allumer / éteindre, luminosité, effacer l'écran, horloge.
- **Journal** intégré pour le diagnostic.
- Sauvegarde automatique de ton travail (dessin, mise en page, dernier envoi) entre les lancements.

## Installation

Python 3.10 ou plus, sous Windows 10/11 (WebView2 requis, présent par défaut sur Windows 11).

```bash
pip install -r requirements.txt
```

## Lancer

```bash
python app/main.py
```

## Construire l'exécutable

```bash
pip install pyinstaller
cd app
pyinstaller --noconfirm --onefile --windowed --name iPixelStudio \
  --add-data "web;web" --collect-all webview --collect-all bleak \
  --collect-submodules winrt --collect-all PIL main.py
```

L'exécutable est créé dans `app/dist/`.

## Structure

```
app/
  main.py      lance la fenêtre
  api.py       pont entre l'interface et le Bluetooth
  ble.py       protocole BLE (connexion, commandes, envoi par blocs)
  store.py     sauvegarde de l'état (%APPDATA%\iPixelStudio)
  web/         interface (HTML, CSS, JavaScript)
docs/
  PROTOCOLE.md ce qui est vérifié et ce qui reste à valider
```

## État du projet

Version de test. Vérifié sur le matériel :
- connexion BLE, allumer / éteindre, luminosité ;
- envoi d'un GIF et sauvegarde dans l'emplacement 1 (rallumage du panneau) ;
- accusés de réception du panneau.

À valider : envoi d'images fixes en mode canal, suppression d'un emplacement, choix de l'emplacement affiché au démarrage.
Détail dans [docs/PROTOCOLE.md](docs/PROTOCOLE.md).

## Crédits

- Protocole d'envoi GIF : [pypixelcolor](https://github.com/lucagoc/pypixelcolor) (lucagoc).
- Format des tailles et des modèles : application officielle iPixel Color (analyse de l'APK).

Projet non officiel, sans lien avec la marque iPixel. Licence MIT (voir [LICENSE](LICENSE)).
