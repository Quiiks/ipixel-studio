"""Sauvegarde ce que tu fais (dessin, image, dernier envoi).

Le fichier est dans %APPDATA%\\iPixelStudio\\state.json.
On écrit d'abord dans un .tmp puis on renomme, comme ça pas de fichier cassé si ça coupe au milieu.
"""
import os

APP_DIR = os.path.join(os.environ.get("APPDATA") or os.path.expanduser("~"), "iPixelStudio")
STATE_FILE = os.path.join(APP_DIR, "state.json")


def load():
    """Renvoie le JSON sauvegardé, ou None si rien n'a encore été sauvé."""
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
