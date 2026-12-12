"""Le pont entre l'interface web (JS) et le Bluetooth (ble.py)."""
import base64
import collections
import datetime
import io

import webview
from PIL import Image

import ble
import store


class Api:
    def __init__(self):
        self._window = None
        self.journal = collections.deque(maxlen=500)
        self._panel = ble.Panel(self._log)
        self.name = None

    # journal (affiché dans la fenêtre)
    def _log(self, text):
        ts = datetime.datetime.now().strftime("%H:%M:%S")
        self.journal.append(f"[{ts}] {text}")

    def get_log(self):
        return list(self.journal)

    def _run(self, what, fn):
        """Lance une action BLE et renvoie {ok, lines} ou {ok, error}."""
        try:
            out = fn()
            return {"ok": True, "lines": out if isinstance(out, list) else None}
        except Exception as exc:  # noqa: BLE001 (on attrape tout, l'erreur part vers l'interface)
            msg = str(exc) or exc.__class__.__name__
            self._log(f"ERREUR {what} : {msg}")
            return {"ok": False, "error": msg}

    # au lancement de l'app
    def get_init(self):
        return {
            "sizes": [list(s) for s in ble.SIZES],
            "state": store.load(),
            "connected": self._panel.connected,
            "name": self.name,
        }

    def save_state(self, text):
        try:
            store.save(text)
            return {"ok": True}
        except OSError as exc:
            return {"ok": False, "error": str(exc)}

    # connexion
    def scan_connect(self):
        def go():
            self._log("Recherche du panneau lancée (8 s)")
            res = self._panel.connect()
            self.name = res["name"]
            self._log(f"Connecté : {res['name']}")
            return res
        try:
            res = go()
            return {"ok": True, **res}
        except Exception as exc:  # noqa: BLE001
            msg = str(exc) or exc.__class__.__name__
            self._log(f"ERREUR connexion : {msg}")
            return {"ok": False, "error": msg}

    def disconnect(self):
        def go():
            self._panel.disconnect()
            self.name = None
            self._log("Panneau déconnecté.")
        return self._run("déconnexion", go)

    # boutons de la télécommande
    def _need(self):
        if not self._panel.connected:
            raise RuntimeError("Connecte d'abord le panneau.")

    def power(self, on):
        def go():
            self._need()
            self._panel.power(bool(on))
            self._log("Panneau allumé." if on else "Panneau éteint.")
        return self._run("commande power", go)

    def brightness(self, level):
        def go():
            self._need()
            self._panel.brightness(level)
            self._log(f"Luminosité : {int(level)} %")
        return self._run("luminosité", go)

    def clear(self):
        def go():
            self._need()
            self._panel.clear()
            self._log("Écran du panneau vidé.")
        return self._run("vidage", go)

    def sync_clock(self):
        def go():
            self._need()
            replies = self._panel.sync_clock()
            for r in replies:
                self._log(f"Réponse horloge : {r.hex(' ')}")
            return [r.hex(" ") for r in replies]
        return self._run("synchro de l'horloge", go)

    def show_clock(self, style, format_24, show_date):
        def go():
            self._need()
            for r in self._panel.show_clock(style, bool(format_24), bool(show_date)):
                self._log(f"Réponse style d'horloge : {r.hex(' ')}")
            self._log(f"Horloge affichée (code {int(style)})")
        return self._run("affichage de l'horloge", go)

    def hw_info(self):
        def go():
            self._need()
            replies = self._panel.hw_info()
            for r in replies:
                self._log(f"Réponse infos : {r.hex(' ')}")
            return [r.hex(" ") for r in replies]
        return self._run("infos matériel", go)

    def gatt(self):
        def go():
            self._need()
            lines = self._panel.gatt_report()
            for line in lines:
                self._log(line)
            return lines
        return self._run("diagnostic GATT", go)

    # envoi
    def send_frame(self, b64, w, h, slot=1):
        """Reçoit l'image finale (pixels RGB en base64) et l'envoie."""
        def go():
            self._need()
            rgb = base64.b64decode(b64)
            if len(rgb) != w * h * 3:
                raise RuntimeError(f"Taille de l'image incohérente : {len(rgb)} octets pour {w}×{h}.")
            self._log(f"Envoi {w}×{h} ({len(rgb)} octets RGB), emplacement {slot or 'aperçu'}")
            lines = self._panel.send_rgb(rgb, slot)
            for line in lines:
                self._log(line)
            return lines
        return self._run("envoi de l'image", go)

    def send_animation(self, b64, durations, w, h, slot=1):
        """Reçoit toutes les frames du GIF, refait un GIF à la taille du panneau et l'envoie."""
        def go():
            self._need()
            n = len(durations)
            raw = base64.b64decode(b64)
            size = w * h * 3
            if n == 0 or len(raw) != n * size:
                raise RuntimeError(f"Animation incohérente : {len(raw)} octets pour {n} image(s) {w}×{h}.")
            # palette 256 couleurs, boucle infinie (comme pypixelcolor)
            frames = [Image.frombytes("RGB", (w, h), raw[i * size:(i + 1) * size])
                      .convert("P", palette=Image.Palette.ADAPTIVE, colors=256) for i in range(n)]
            buf = io.BytesIO()
            frames[0].save(buf, format="GIF", save_all=True, append_images=frames[1:],
                           duration=[int(d) for d in durations], loop=0, disposal=2)
            gif = buf.getvalue()
            self._log(f"Animation : {n} image(s) {w}×{h}, GIF de {len(gif)} octets")
            lines = self._panel.send_gif(gif, slot)
            for line in lines:
                self._log(line)
            return lines
        return self._run("envoi de l'animation", go)

    def save_png(self, b64):
        """Ouvre la fenêtre 'enregistrer sous' et écrit le PNG."""
        try:
            path = self._window.create_file_dialog(
                webview.SAVE_DIALOG, save_filename="dessin.png",
                file_types=("Image PNG (*.png)",))
            if not path:
                return {"ok": False, "error": "annulé"}
            target = path[0] if isinstance(path, (list, tuple)) else path
            with open(target, "wb") as f:
                f.write(base64.b64decode(b64.split(",", 1)[-1]))
            self._log(f"PNG sauvegardé : {target}")
            return {"ok": True, "path": target}
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "error": str(exc)}
