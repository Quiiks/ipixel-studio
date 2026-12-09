"""iPixel Studio : lance la fenêtre de l'application."""
import os
import sys

import webview

from api import Api


def resource(*parts):
    """Chemin d'une ressource, aussi bien en script qu'en .exe (PyInstaller)."""
    base = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
    return os.path.join(base, *parts)


if __name__ == "__main__":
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
    api.window = window
    webview.start(debug=False)
