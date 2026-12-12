"""Ajoute l'app au menu démarrer, pour la trouver avec la recherche Windows.

Seulement pour l'exe. On retient le chemin de l'exe : si tu supprimes le raccourci
il ne revient pas, mais si tu déplaces l'exe il est refait au lancement suivant.
"""
import os
import subprocess
import sys

from store import APP_DIR

MARKER = os.path.join(APP_DIR, "shortcut.txt")

# Les chemins passent par des variables d'environnement, pas besoin d'échapper les apostrophes.
SCRIPT = (
    "$ErrorActionPreference = 'Stop';"
    "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:IPIXEL_LNK);"
    "$s.TargetPath = $env:IPIXEL_EXE;"
    "$s.WorkingDirectory = Split-Path -LiteralPath $env:IPIXEL_EXE;"
    "$s.Description = 'iPixel Studio';"
    "$s.Save()"
)


def ensure():
    """Crée le raccourci si besoin. Une erreur ici ne doit jamais bloquer l'app."""
    if sys.platform != "win32" or not getattr(sys, "frozen", False):
        return
    try:
        exe = sys.executable
        try:
            with open(MARKER, "r", encoding="utf-8") as f:
                if f.read() == exe:
                    return
        except FileNotFoundError:
            pass
        programs = os.path.join(os.environ["APPDATA"], "Microsoft", "Windows", "Start Menu", "Programs")
        env = dict(os.environ, IPIXEL_EXE=exe, IPIXEL_LNK=os.path.join(programs, "iPixel Studio.lnk"))
        subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", SCRIPT],
            env=env, check=True, timeout=30, stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        os.makedirs(APP_DIR, exist_ok=True)
        with open(MARKER, "w", encoding="utf-8") as f:
            f.write(exe)
    except Exception:
        pass
