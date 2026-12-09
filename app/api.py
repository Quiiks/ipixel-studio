"""Pont entre l'interface (JavaScript) et le Bluetooth (Python)."""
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
        self.window = None
        self.journal = collections.deque(maxlen=500)
        self.panel = ble.Panel(self._log)
        self.name = None

    # ----- journal -----
    def _log(self, text):
        ts = datetime.datetime.now().strftime("%H:%M:%S")
        self.journal.append(f"[{ts}] {text}")

    def get_log(self):
        return list(self.journal)

    def _run(self, what, fn):
        """Exécute une action BLE et renvoie un dict {ok, lines|result|error}."""
        try:
            out = fn()
            return {"ok": True, "lines": out if isinstance(out, list) else None}
        except Exception as exc:  # noqa: BLE001 : toute erreur BLE part vers l'interface
            msg = str(exc) or exc.__class__.__name__
            self._log(f"ERREUR {what} : {msg}")
            return {"ok": False, "error": msg}

    # ----- démarrage -----
    def get_init(self):
        return {
            "sizes": [list(s) for s in ble.SIZES],
            "state": store.load(),
            "connected": self.panel.connected,
            "name": self.name,
        }

    def save_state(self, text):
        try:
            store.save(text)
            return {"ok": True}
        except OSError as exc:
            return {"ok": False, "error": str(exc)}

    # ----- connexion -----
    def scan_connect(self):
        def go():
            res = self.panel.connect()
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
            self.panel.disconnect()
            self.name = None
            self._log("Panneau déconnecté.")
        return self._run("déconnexion", go)

    # ----- télécommande -----
    def _need(self):
        if not self.panel.connected:
            raise RuntimeError("Connecte d'abord le panneau.")

    def power(self, on):
        def go():
            self._need()
            self.panel.power(bool(on))
            self._log("Panneau allumé." if on else "Panneau éteint.")
        return self._run("commande power", go)

    def brightness(self, level):
        def go():
            self._need()
            self.panel.brightness(level)
            self._log(f"Luminosité : {int(level)} %")
        return self._run("luminosité", go)

    def clear(self):
        def go():
            self._need()
            self.panel.clear()
            self._log("Écran du panneau vidé.")
        return self._run("vidage", go)

    def sync_clock(self):
        def go():
            self._need()
            replies = self.panel.sync_clock()
            for r in replies:
                self._log(f"Réponse horloge : {r.hex(' ')}")
            return [r.hex(" ") for r in replies]
        return self._run("synchro de l'horloge", go)

    def hw_info(self):
        def go():
            self._need()
            replies = self.panel.hw_info()
            for r in replies:
                self._log(f"Réponse infos : {r.hex(' ')}")
            return [r.hex(" ") for r in replies]
        return self._run("infos matériel", go)

    def gatt(self):
        def go():
            self._need()
            lines = self.panel.gatt_report()
            for line in lines:
                self._log(line)
            return lines
        return self._run("diagnostic GATT", go)

    # ----- envoi d'image -----
    def send_frame(self, b64, w, h, slot=1):
        """Reçoit les pixels RGB (base64) du cadre final, aux dimensions du panneau."""
        def go():
            self._need()
            rgb = base64.b64decode(b64)
            if len(rgb) != w * h * 3:
                raise RuntimeError(f"Taille de l'image incohérente : {len(rgb)} octets pour {w}×{h}.")
            self._log(f"Envoi {w}×{h} ({len(rgb)} octets RGB), emplacement {slot or 'aperçu'}")
            lines = self.panel.send_rgb(rgb, slot)
            for line in lines:
                self._log(line)
            return lines
        return self._run("envoi de l'image", go)

    def send_animation(self, b64, durations, w, h, slot=1):
        """Reçoit toutes les images du GIF (RGB, base64), les assemble en GIF au format du panneau et l'envoie."""
        def go():
            self._need()
            n = len(durations)
            raw = base64.b64decode(b64)
            size = w * h * 3
            if n == 0 or len(raw) != n * size:
                raise RuntimeError(f"Animation incohérente : {len(raw)} octets pour {n} image(s) {w}×{h}.")
            # pypixelcolor : palette adaptative 256 couleurs, boucle infinie, disposition 2
            frames = [Image.frombytes("RGB", (w, h), raw[i * size:(i + 1) * size])
                      .convert("P", palette=Image.Palette.ADAPTIVE, colors=256) for i in range(n)]
            buf = io.BytesIO()
            frames[0].save(buf, format="GIF", save_all=True, append_images=frames[1:],
                           duration=[int(d) for d in durations], loop=0, disposal=2)
            gif = buf.getvalue()
            self._log(f"Animation : {n} image(s) {w}×{h}, GIF de {len(gif)} octets")
            lines = self.panel.send_gif(gif, slot)
            for line in lines:
                self._log(line)
            return lines
        return self._run("envoi de l'animation", go)

    def save_png(self, b64):
        """Ouvre la fenêtre d'enregistrement et écrit le PNG du cadre."""
        try:
            path = self.window.create_file_dialog(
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
