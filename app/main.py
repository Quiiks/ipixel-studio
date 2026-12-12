"""Lance la fenêtre de l'app."""
import os
import sys
import threading

import webview

import shortcut
from api import Api


def resource(*parts):
    """Renvoie le chemin d'un fichier, en script ou dans l'exe."""
    base = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
    return os.path.join(base, *parts)


if __name__ == "__main__":
    threading.Thread(target=shortcut.ensure, daemon=True).start()
    api = Api()
    window = webview.create_window(
        "iPixel Studio",
        resource("web", "index.html"),
        js_api=api,
        width=1280,
        height=840,
        min_size=(1040, 700),
        background_color="#07070b",
    )
    api._window = window
    webview.start(debug=False)
