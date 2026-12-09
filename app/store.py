"""Sauvegarde de l'état de l'app (dessin, mise en page de l'image, dernier envoi).

Fichier : %APPDATA%\\iPixelStudio\\state.json. Écriture atomique : pas de fichier à moitié écrit.
"""
import os

APP_DIR = os.path.join(os.environ.get("APPDATA") or os.path.expanduser("~"), "iPixelStudio")
STATE_FILE = os.path.join(APP_DIR, "state.json")


def load():
    """Renvoie le texte JSON sauvegardé, ou None s'il n'y en a pas."""
    try:
        with open(STATE_FILE, "r", encoding="utf-8") as f:
            return f.read()
    except FileNotFoundError:
        return None


def save(text):
    os.makedirs(APP_DIR, exist_ok=True)
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, STATE_FILE)
