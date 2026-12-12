# iPixel Studio

A small desktop app to control an iPixel Bluetooth LED panel from your PC.
The phone app works, but it's not very practical for pixel art, so I made this one.

Tested on a Funscreen ACT1033 (64 × 16).

## What it does

- Draw pixel by pixel (pencil, eraser, bucket, color picker)
- Put an image or a GIF on the panel, and adjust the placement (zoom, offset, rotation, mirror)
- Send an animated GIF
- Adjust the rendering: "Sharp" mode for pixel art, gamma
- Keep the image in the panel's memory (slot 1 to 9), so it stays after a power cut
- Power on / off, brightness, clear the screen, clock sync
- A built-in log to see what's going on when something breaks

## Download (easiest)

Go to the **Releases** tab of the repo and download the `.exe`. Double-click it, that's it.
You don't need to install Python.

The first time you open it, the app adds itself to the Start menu, so you can find it by searching "iPixel Studio".
Put the `.exe` where you want to keep it first. If you move it later, open it once from its new place to update the shortcut.

Windows may show "Windows protected your PC". Click "More info", then "Run anyway". This is normal, the exe is not signed.

## Run from source

You need Python 3.10 or newer.

```bash
pip install -r requirements.txt
python app/main.py
```

## Build the exe yourself

```bash
pip install pyinstaller
cd app
pyinstaller --noconfirm --onefile --windowed --name iPixelStudio --icon icon.ico ^
  --add-data "web;web" --collect-all webview --collect-all bleak ^
  --collect-submodules winrt --collect-all PIL main.py
```

The exe is created in `app/dist/`.

## Files

```
app/
  main.py      starts the window
  api.py       link between the interface and Bluetooth
  ble.py       panel protocol (connection, commands, block sending)
  store.py     saves your work
  shortcut.py  adds the app to the Start menu
  icon.ico     the app icon
  web/         the interface (HTML, CSS, JS)
docs/
  PROTOCOL.md  what we know about the protocol, and what still needs testing
```

## To do

- Check that still images are kept in the panel's memory
- Be able to delete a slot
- Choose which slot shows at startup
- Dithering and limited palette for better gradients

The protocol details are in [docs/PROTOCOL.md](docs/PROTOCOL.md).

## Credits

- The GIF sending format comes from [pypixelcolor](https://github.com/lucagoc/pypixelcolor) (lucagoc)
- Sizes and models come from the official iPixel Color app (APK analysis)

Unofficial project, not affiliated with the iPixel brand.
MIT license, see [LICENSE](LICENSE).
