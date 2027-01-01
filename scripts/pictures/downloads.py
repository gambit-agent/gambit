"""What the pictures need from the internet: a font, and the language server of one scene. Kept in the cache.

    python3 -I scripts/pictures/downloads.py

fetches both, so that take.py can work without internet later. CI runs this outside of the fence around Claude. So
it must not load scenes.py or model.py, which Claude may change.
"""
import hashlib
import os
import pathlib
import subprocess
import urllib.request
import zipfile

CACHE = pathlib.Path(os.environ.get("XDG_CACHE_HOME", pathlib.Path.home() / ".cache")) / "gambit-pictures"
FONT = "https://github.com/microsoft/cascadia-code/releases/download/v2407.24/CascadiaCode-2407.24.zip"
FONT_SUM = "e67a68ee3386db63f48b9054bd196ea752bc6a4ebb4df35adce6733da50c8474"
FALLBACKS = ["/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", "/usr/share/fonts/TTF/DejaVuSansMono.ttf"]
LANGUAGE_SERVER = ["typescript-language-server@5.0.0", "typescript@5.8.3"]


def fonts():
    folder = CACHE / "font"
    files = [folder / f"CascadiaMono-{weight}.ttf" for weight in ("Regular", "Bold")]
    if not all(file.exists() for file in files):
        folder.mkdir(parents=True, exist_ok=True)
        archive = folder / "font.zip"
        urllib.request.urlretrieve(FONT, archive)
        if hashlib.sha256(archive.read_bytes()).hexdigest() != FONT_SUM:
            raise SystemExit("The font is not the one that was expected.")
        with zipfile.ZipFile(archive) as content:
            for file in files:
                file.write_bytes(content.read(f"ttf/static/{file.name}"))
    fallback = next((path for path in FALLBACKS if os.path.exists(path)), None)
    if not fallback:
        raise SystemExit("DejaVu Sans Mono is missing (apt install fonts-dejavu-core).")
    return [str(file) for file in files], fallback


def language_server():
    folder = CACHE / "language-server"
    if not (folder / "node_modules" / "typescript").exists():
        folder.mkdir(parents=True, exist_ok=True)
        subprocess.run(["npm", "install", "--silent", "--no-fund", "--no-audit", "--ignore-scripts", "--prefix", str(folder), *LANGUAGE_SERVER], check=True)
    return folder / "node_modules"


if __name__ == "__main__":
    fonts()
    language_server()
