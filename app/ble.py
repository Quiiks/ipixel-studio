"""Gère la connexion Bluetooth avec le panneau.

Le protocole vient de l'APK iPixel Color et de pypixelcolor.
Le journal montre ce qui part et ce qui revient, utile si ça bugge.
"""
import asyncio
import datetime
import queue
import threading
import zlib

from bleak import BleakClient, BleakScanner

WRITE_UUID = "0000fa02-0000-1000-8000-00805f9b34fb"
NOTIFY_UUID = "0000fa03-0000-1000-8000-00805f9b34fb"
MFR_ID = 0x5452
CHUNK = 244
FRAME = 4096

# Octet de taille dans la pub BLE -> (largeur, hauteur). Trouvé dans NewConnectAdapter (APK).
ADV_SIZES = {
    128: (64, 64), 129: (32, 32), 130: (32, 16), 131: (64, 16), 132: (96, 16),
    133: (64, 20), 134: (128, 32), 135: (144, 16), 136: (192, 16), 137: (48, 24),
    138: (64, 32), 139: (96, 32), 140: (128, 32), 142: (160, 32), 143: (192, 32),
    144: (256, 32), 145: (320, 32), 146: (384, 32), 147: (448, 32), 148: (16, 16),
    149: (64, 64), 150: (96, 64), 151: (128, 64), 152: (160, 64), 153: (192, 64),
    154: (256, 64), 155: (320, 64), 156: (384, 64),
}

# Si l'octet de taille ne marche pas, on regarde cid/pid. Ces modèles font 64 × 16.
CIDPID_SIZES = {
    ("0007", "01"): (64, 16),
    ("0007", "04"): (64, 16),
    ("0038", "01"): (64, 16),
}

# Liste des formats proposés dans le menu (copiée depuis l'APK).
SIZES = [
    (16, 16), (24, 24), (32, 16), (32, 32), (48, 16), (48, 24), (64, 16), (64, 20),
    (64, 32), (64, 64), (96, 16), (96, 32), (128, 32), (128, 64), (144, 16), (160, 32),
    (192, 16), (192, 32), (192, 64), (256, 32), (256, 64), (320, 32), (320, 64),
    (384, 32), (384, 64), (448, 32), (448, 64), (512, 64), (576, 64), (640, 64),
]


def adv_info(adv):
    """Lit cid, pid et taille dans la pub BLE du panneau."""
    data = (getattr(adv, "manufacturer_data", None) or {}).get(MFR_ID)
    if not data:
        return {"raw": None, "size": None, "desc": "pas de donnée fabricant"}
    raw = data.hex(" ")
    if len(data) < 7 or data[1] != 0x72:
        return {"raw": raw, "size": None, "desc": "donnée fabricant non reconnue"}
    cid = ("0000" + str(data[2]) + str(data[3]))[-4:]
    pid = str(data[4]).zfill(2)
    code = data[6]
    size = ADV_SIZES.get(code) or CIDPID_SIZES.get((cid, pid))
    return {"raw": raw, "size": list(size) if size else None,
            "desc": f"cid {cid}, pid {pid}, octet taille {code}"}


WINDOW = 12 * 1024  # taille d'un bloc envoyé (12 Ko), le panneau accuse chaque bloc


def _windows(data, dtype, tail, slot):
    """Découpe l'image ou le GIF en blocs prêts à envoyer.

    Format copié de pypixelcolor :
    longueur (2) | type (2) | option (1) | taille (4) | CRC32 (4) | tail (1) | slot (1) | données
    """
    total = len(data)
    size = total.to_bytes(4, "little")
    crc = (zlib.crc32(data) & 0xFFFFFFFF).to_bytes(4, "little")
    blocks = []
    for i, start in enumerate(range(0, total, WINDOW)):
        option = 0x00 if i == 0 else 0x02
        chunk = data[start:start + WINDOW]
        frame = bytes([dtype[0], dtype[1], option]) + size + crc + bytes([tail, slot]) + chunk
        blocks.append((len(frame) + 2).to_bytes(2, "little") + frame)
    return blocks


def image_frames(rgb, slot=1):
    return _windows(rgb, (0x02, 0x00), 0x00, slot)


def gif_frames(gif, slot=1):
    return _windows(gif, (0x03, 0x00), 0x02, slot)


class Panel:
    """Connexion BLE. La boucle asyncio tourne dans un thread à part, pour ne pas bloquer la fenêtre."""

    def __init__(self, log):
        self.log = log
        self.loop = asyncio.new_event_loop()
        threading.Thread(target=self.loop.run_forever, daemon=True).start()
        self.client = None
        self.acks = None
        self.write_uuid = None
        self.notify_uuid = None
        self.name = None

    # appelé depuis le thread principal (l'interface)
    def call(self, coro, timeout=60):
        return asyncio.run_coroutine_threadsafe(coro, self.loop).result(timeout)

    @property
    def connected(self):
        return bool(self.client and self.client.is_connected)

    # les vraies fonctions BLE (async)
    def _on_notify(self, _sender, data):
        self.acks.put_nowait(bytes(data))

    async def _scan(self):
        found = await BleakScanner.discover(timeout=8.0, return_adv=True)
        self.log(f"Bluetooth : {len(found)} appareil(s) vu(s)")
        leds = [(dev, adv) for dev, adv in found.values()
                if (adv.local_name or dev.name or "").startswith("LED_BLE")]
        leds.sort(key=lambda p: p[1].rssi, reverse=True)
        return leds

    async def _connect(self, dev):
        self.acks = asyncio.Queue()
        self.client = BleakClient(dev)
        await self.client.connect()
        chars = [ch for s in self.client.services for ch in s.characteristics]
        self.write_uuid = self._pick(chars, WRITE_UUID, "write")
        self.notify_uuid = self._pick(chars, NOTIFY_UUID, "notify")
        if self.write_uuid is None:
            listing = ", ".join(ch.uuid for ch in chars) or "aucune"
            raise RuntimeError(f"Pas de caractéristique d'écriture. Présentes : {listing}")
        if self.notify_uuid:
            await self.client.start_notify(self.notify_uuid, self._on_notify)
        self.name = dev.name
        return dev.name

    @staticmethod
    def _pick(chars, wanted, prop):
        for ch in chars:
            if ch.uuid.lower() == wanted:
                return ch.uuid
        for ch in chars:
            if "fa" in ch.uuid[:8].lower() and (
                    prop in ch.properties
                    or ("write-without-response" in ch.properties and prop == "write")):
                return ch.uuid
        return None

    async def _disconnect(self):
        if self.client:
            await self.client.disconnect()
        self.client = None
        self.name = None

    async def _write(self, data):
        if not self.connected:
            raise RuntimeError("Pas connecté au panneau")
        for k in range(0, len(data), CHUNK):
            await self.client.write_gatt_char(self.write_uuid, data[k:k + CHUNK], response=True)

    async def _query(self, data, wait=2.0):
        while not self.acks.empty():
            self.acks.get_nowait()
        await self._write(data)
        replies = []
        try:
            while True:
                replies.append(await asyncio.wait_for(self.acks.get(), wait))
        except asyncio.TimeoutError:
            pass
        return replies

    async def _send_frames(self, frames, label):
        lines = [f"{label} : {len(frames)} bloc(s) de {WINDOW // 1024} Ko max"]
        for i, fr in enumerate(frames):
            while not self.acks.empty():
                self.acks.get_nowait()
            await self._write(fr)
            try:
                ack = await asyncio.wait_for(self.acks.get(), 3.0)
                lines.append(f"trame {i + 1}/{len(frames)} envoyée, accusé {ack.hex(' ')}")
            except asyncio.TimeoutError:
                lines.append(f"trame {i + 1}/{len(frames)} envoyée, pas d'accusé en 3 s")
            await asyncio.sleep(0.05)
        return lines

    # fonctions appelées par api.py
    def connect(self):
        """Cherche le panneau, se connecte, et renvoie un dict pour l'interface."""
        try:
            leds = self.call(self._scan(), timeout=30)
        except TimeoutError:
            raise RuntimeError("Le Bluetooth ne répond pas après 30 s (voir Journal)") from None
        if not leds:
            raise RuntimeError("Aucun panneau LED_BLE trouvé. Vérifie qu'il est allumé "
                               "et que l'appli du téléphone est fermée.")
        dev, adv = leds[0]
        info = adv_info(adv)
        self.log(f"Publicité : {info['raw']}")
        self.log(f"Lu : {info['desc']}")
        self.log(f"Connexion à {dev.name or dev.address}…")
        try:
            name = self.call(self._connect(dev), timeout=30)
        except TimeoutError:
            raise RuntimeError("La connexion ne répond pas après 30 s (voir Journal)") from None
        self.log("Connexion établie")
        return {"name": name, "size": info["size"], "desc": info["desc"], "raw": info["raw"]}

    def disconnect(self):
        self.call(self._disconnect())

    def power(self, on):
        self.call(self._write(bytes([5, 0, 7, 1, 1 if on else 0])))

    def brightness(self, level):
        self.call(self._write(bytes([5, 0, 4, 0x80, max(0, min(100, int(level)))])))

    def clear(self):
        self.call(self._write(bytes([4, 0, 3, 0x80])))

    def sync_clock(self):
        now = datetime.datetime.now()
        return self.call(self._query(bytes([8, 0, 1, 0x80, now.hour, now.minute, now.second, 0])))

    def show_clock(self, style, format_24, show_date):
        """Met le panneau à l'heure puis affiche l'horloge dans le style choisi (1 à 8)."""
        style = int(style)
        if not 1 <= style <= 8:
            raise ValueError("Style d'horloge inconnu")
        self.sync_clock()
        now = datetime.datetime.now()
        frame = bytes([11, 0, 6, 1, style, 1 if format_24 else 0, 1 if show_date else 0,
                       now.year % 100, now.month, now.day, now.isoweekday()])
        replies = self.call(self._query(frame))
        if any(r == bytes([5, 0, 6, 1, 0]) for r in replies):
            raise RuntimeError("Le panneau a refusé ce style d'horloge")
        return replies

    def hw_info(self):
        return self.call(self._query(bytes([4, 0, 5, 0x80])))

    def send_rgb(self, rgb, slot=1):
        label = f"image (emplacement {slot})"
        return self.call(self._send_frames(image_frames(rgb, slot), label), timeout=180)

    def send_gif(self, gif, slot=1):
        label = f"animation GIF (emplacement {slot})"
        return self.call(self._send_frames(gif_frames(gif, slot), label), timeout=300)

    def gatt_report(self):
        if not self.connected:
            return ["Pas connecté."]
        lines = []
        for s in self.client.services:
            lines.append(f"service {s.uuid}")
            for ch in s.characteristics:
                lines.append(f"  char {ch.uuid}  [{', '.join(ch.properties)}]")
        lines.append(f"écriture choisie : {self.write_uuid}")
        lines.append(f"notification choisie : {self.notify_uuid}")
        return lines
