# Protocole iPixel : état des connaissances

Ce document résume ce qui est vérifié, ce qui vient d'une source externe, et ce qui reste à valider.

## Connexion et BLE

| Élément | Valeur | Source | Statut |
|---|---|---|---|
| Nom annoncé | `LED_BLE_xxxx` | APK 3.8.1 | Vérifié (le panneau apparaît au scan) |
| Service | `0000fa00` | APK 3.8.1 | Partiel |
| Écriture | `0000fa02` | APK 3.8.1, pypixelcolor | Vérifié sur ACT1033 |
| Notification | `0000fa03` | pypixelcolor | Accusés reçus (`05 00 03 00 01`) |
| Taille (publicité) | octet 6 des données fabricant (ID `0x5452`) | APK 3.8.1 | Non lu sur ACT1033 (pas de donnée fabricant) |

## Commandes simples (vérifiées)

- Allumer / éteindre : `05 00 07 01 <0|1>`
- Luminosité : `05 00 04 80 <0..100>`
- Effacer l'écran : `04 00 03 80`
- Synchro horloge : `08 00 01 80 <h> <m> <s> 00`
- Afficher l'horloge : `0b 00 06 01 <style 1..8> <24 h 0|1> <date 0|1> <année sur 2 chiffres> <mois> <jour> <jour de semaine 1=lundi>` (format de pypixelcolor). Sur ACT1033, codes 0 à 8 acceptés (`05 00 06 01 01`), style 9 refusé (`05 00 06 01 00`). Le code 0 n'a pas d'affichage à lui sur ce panneau, l'app propose les codes 1 à 8. Avec la date activée, le panneau l'affiche un instant puis revient à l'horloge : l'app envoie toujours sans date et dessine la date elle-même. Noms des styles 1 à 8 sur ACT1033 : Luigi, sablier, grenouille, cloche, T-Rex, Tetris, arc-en-ciel, clock.

## Envoi GIF / image (vérifié sur ACT1033)

Format pypixelcolor (`send_image.py`) :

```
longueur (2, LE = 2 + taille du bloc)
type (2)        : 03 00 = GIF, 02 00 = image
option (1)      : 00 premier bloc, 02 suivants
taille (4, LE)  : taille totale du fichier
CRC32 (4, LE)   : CRC32 du fichier entier
tail (1)        : 02 = GIF, 00 = image
slot (1)        : emplacement mémoire du panneau
données         : fenêtre de 12 Ko max
```

- Un accusé est attendu après chaque bloc.
- Octet de statut : `01` = bloc reçu, on continue ; `03` = transfert terminé.
- `slot = 0` : le GIF s'affiche mais n'est **pas** sauvegardé.
- `slot = 1` : sauvegardé dans la mémoire (vérifié par coupure de courant).

## À valider

- Format exact des images fixes (RGB brut ou GIF 1 image) : le code envoie encore du RGB brut, à vérifier.
- Commande pour supprimer un emplacement.
- Commande pour choisir l'emplacement affiché au démarrage.

## Sources

- pypixelcolor (lucagoc) : `commands/send_image.py`, `docs/commands/content.md`
- APK officiel 3.8.1 : `ipixels/core/SendCore`, `ipixels/ui/ChooseActivity`, `AppConfig`
