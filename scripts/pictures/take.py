#!/usr/bin/env python3
"""Takes the pictures of the guides with a real Gambit, in a terminal nobody sees.

    python3 scripts/pictures/take.py GAMBIT [NAME...] [--out docs/images] [--all]

GAMBIT is the program for Linux. Without names, every picture of scenes.py is taken, several at once; that
takes about a minute. A scripted model answers, so it costs nothing. A picture is only replaced when it shows
something else than before: other times, numbers and stars do not count. `--all` replaces them anyway.

Needs Linux, Python 3.10 with Pillow, git and Node.js. The font and the language server are downloaded once.
Exit 1: a scene did not get to its end, because Gambit has changed. Its screen is printed: mend scenes.py.
Exit 2: a guide shows a picture that is neither in SCENES nor in BY_HAND.
"""
import argparse
import concurrent.futures
import contextlib
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import urllib.request
import zipfile

from PIL import Image, PngImagePlugin

import model
from scenes import BY_HAND, SCENES
from screen import Painter, Terminal

ROOT = pathlib.Path(__file__).resolve().parents[2]
CACHE = pathlib.Path(os.environ.get("XDG_CACHE_HOME", pathlib.Path.home() / ".cache")) / "gambit-pictures"
FONT = "https://github.com/microsoft/cascadia-code/releases/download/v2407.24/CascadiaCode-2407.24.zip"
FONT_SUM = "e67a68ee3386db63f48b9054bd196ea752bc6a4ebb4df35adce6733da50c8474"
FALLBACKS = ["/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf", "/usr/share/fonts/TTF/DejaVuSansMono.ttf"]
LANGUAGE_SERVER = ["typescript-language-server@5.0.0", "typescript@5.8.3"]
SIGNATURE = "gambit-shows"
TURN = threading.Lock()

SHOP = {
    "shop/package.json": '{ "name": "shop", "type": "commonjs", "scripts": { "test": "node --test" } }\n',
    "shop/src/cart.js": "// Prices are whole cents.\nfunction total(items, customer = {}) {\n  let sum = 0\n  for (const item of items) sum += item.price * item.count\n  return sum\n}\n\nmodule.exports = { total }\n",
    "shop/src/shipping.js": "const FREE_FROM = 5000\n\nmodule.exports = { cost: (cents) => (cents >= FREE_FROM ? 0 : 490) }\n",
    "shop/test/cart.test.js": 'const test = require("node:test")\nconst assert = require("node:assert")\nconst { total } = require("../src/cart.js")\n\ntest("adds up", () => {\n  assert.equal(total([{ price: 999, count: 2 }]), 1998)\n})\n',
    "shop/AGENTS.md": "Prices are whole cents. Round once, at the end.\n",
}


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


def make_home(home, scene):
    """A home folder with the shop in it, and Gambit set up as if it had been used for a while."""
    settings = {"theme": scene.get("theme", "dark-blood"), "updateCheck": False, **scene.get("config", {})}
    files = {
        **SHOP,
        ".gambit/config.json": json.dumps(settings),
        ".gambit/model-selection.json": '{ "modelId": "anthropic/claude-sonnet-5.6" }',
        **scene.get("files", {}),
    }
    if scene.get("trusted", True):
        files[".gambit/trusted-folders.json"] = json.dumps({"folders": [str(home / "shop")]})
    for path, text in files.items():
        file = home / path
        file.parent.mkdir(parents=True, exist_ok=True)
        if "LANGUAGE_SERVER" in text:
            text = text.replace("LANGUAGE_SERVER", str(language_server()))
        file.write_text(text, encoding="utf-8")
    shop = home / "shop"
    git = ["git", "-c", "user.name=Ana", "-c", "user.email=ana@example.com"]
    for command in (["init", "-q", "-b", "main"], ["config", "user.name", "Ana"], ["config", "user.email", "ana@example.com"], ["add", "-A"], ["commit", "-qm", "Shop"]):
        subprocess.run([*git, *command], cwd=shop, check=True, env={"PATH": os.environ["PATH"], "HOME": str(home), "GIT_CONFIG_NOSYSTEM": "1"})
    return shop


def crop(cells, scene, shown):
    """The part of the screen that the picture shows. `shown` is the last text that was waited for."""
    wanted = scene.get("crop")
    if not wanted:
        return cells
    rows = ["".join(char or " " for char, _ in row) for row in cells]
    if wanted == "panel":
        y = next(at for at, row in enumerate(rows) if shown in row)
        x = rows[y].index(shown)
        back = cells[y][x][1][1]
        # Everything around the text that has its background: the dialog, without what is behind it.
        seen, todo = {(y, x)}, [(y, x)]
        while todo:
            y, x = todo.pop()
            for at in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if at not in seen and 0 <= at[0] < len(cells) and 0 <= at[1] < len(cells[0]) and cells[at[0]][at[1]][1][1] == back:
                    seen.add(at)
                    todo.append(at)
        top, bottom = min(y for y, _ in seen), max(y for y, _ in seen)
        left, right = min(x for _, x in seen), max(x for _, x in seen)
        return [row[left:right + 1] for row in cells[top:bottom + 1]]
    first, last = wanted
    bottom = max(at for at, row in enumerate(rows) if last in row)
    top = max(at for at, row in enumerate(rows[:bottom + 1]) if first in row)
    part = [row[:scene.get("cols")] for row in cells[max(0, top - scene.get("above", 0)):bottom + scene.get("below", 0) + 1]]
    width = max(len("".join(char or " " for char, _ in row).rstrip()) for row in part)
    return [row[:width + 1] for row in part]


def signature(cells, scene):
    """The same for two screens that only differ in what differs every time."""
    said = []
    for row in cells:
        parts, before = [], None
        for char, style in row:
            # Stars, the chess piece that turns, and whatever shows that something is going on.
            if 0x2800 <= ord(char or " ") <= 0x28FF or scene.get("sky") and char in ".·•∙*+":
                char = " "
            if char == " ":
                style = (None, style[1], style[2] & 16)
            if style != before:
                parts.append([style, ""])
                before = style
            parts[-1][1] += char
        for part in parts:
            text = "" if part[1].strip() in ("|", "/", "-", "\\") else part[1]
            text = re.sub(r"\b(?=[0-9a-f]*\d)[0-9a-f]{6,8}\b", "0", text)
            text = re.sub(r"\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b", "#", re.sub(r"\b[AP]M\b", "#", text))
            part[1] = re.sub(r"\s+", " ", re.sub(r"[\d.,]*\d[kM]?", "0", text))
        said.append([part for part in parts if part[1].strip() or part[0][1] is not None])
    return hashlib.sha256(json.dumps(said).encode()).hexdigest()[:32]


@contextlib.contextmanager
def home_of(name, folder):
    """A folder of its own for each scene. Scenes that show its path take turns with one that looks good."""
    shared = SCENES[name].get("home")
    if not shared:
        yield folder / name / "ana"
        return
    with TURN:
        home = pathlib.Path(shared)
        home.mkdir()  # Fails when it is there already, and then it is not ours.
        try:
            yield home
        finally:
            shutil.rmtree(home, ignore_errors=True)


def shoot(name, gambit, address, folder):
    with home_of(name, folder) as home:
        return play(name, gambit, address, home)


def play(name, gambit, address, home):
    """The cells that the picture shows, or the screen that is not what the scene expects."""
    scene = SCENES[name]
    shop = make_home(home, scene)
    env = {
        "PATH": os.environ["PATH"], "HOME": str(home), "USER": "ana", "LANG": "C.UTF-8", "TERM": "xterm-256color", "COLORTERM": "truecolor",
        "OPENROUTER_API_KEY": "test", "OPENROUTER_BASE_URL": address, "CLAUDE_CONFIG_DIR": str(home / "claude"), "GIT_CONFIG_NOSYSTEM": "1",
    }
    for prompt in scene.get("before", []):
        subprocess.run([gambit, "-p", prompt], cwd=shop, env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=60)
    terminal = Terminal([gambit, *scene.get("args", [])], shop, env, *scene["size"])
    try:
        terminal.wait(2)
        missing = terminal.play(scene["steps"])
        cells = [list(row) for row in terminal.screen.cells]
        text = terminal.screen.text()
    finally:
        terminal.close()
    if missing:
        return None, f'never showed "{missing}":\n{text}'
    shown = [step[1:] for step in scene["steps"] if isinstance(step, str) and step.startswith("@")]
    try:
        return crop(cells, scene, shown[-1] if shown else ""), None
    except (ValueError, StopIteration):
        return None, f"the part to show was not found:\n{text}"


def without_scene():
    """Pictures in the guides that nobody would take again."""
    used = set()
    for file in [ROOT / "README.md", ROOT / "INSTALL.md", ROOT / "DESIGN.md", *(ROOT / "docs").glob("*.md")]:
        if file.name != "blood-migration.md":
            used |= set(re.findall(r"images/([\w-]+)\.png", file.read_text(encoding="utf-8")))
    return sorted(used - SCENES.keys() - BY_HAND.keys())


def main():
    options = argparse.ArgumentParser()
    options.add_argument("gambit")
    options.add_argument("names", nargs="*")
    options.add_argument("--out", type=pathlib.Path, default=ROOT / "docs" / "images")
    options.add_argument("--all", action="store_true")
    given = options.parse_intermixed_args()
    unknown = [name for name in given.names if name not in SCENES]
    if unknown:
        raise SystemExit(f"No scene: {', '.join(unknown)}")
    names = given.names or list(SCENES)
    painter = Painter(*fonts())
    if "language-server" in names:
        language_server()
    given.out.mkdir(parents=True, exist_ok=True)
    folder = pathlib.Path(tempfile.mkdtemp(prefix="gambit-"))
    gambit = folder / "gambit"
    shutil.copy(given.gambit, gambit)
    gambit.chmod(0o755)
    address = model.start()
    failed = []
    with concurrent.futures.ThreadPoolExecutor(max(2, (os.cpu_count() or 2) * 3 // 2)) as pool:
        shots = {pool.submit(shoot, name, str(gambit), address, folder): name for name in names}
        for shot in concurrent.futures.as_completed(shots):
            name = shots[shot]
            try:
                cells, problem = shot.result()
            except FileExistsError as error:
                cells, problem = None, f"{error.filename} is there already, perhaps from a run that was stopped. Look at it, and delete it."
            if problem:
                failed.append(name)
                print(f"FAILED {name}: {problem}", flush=True)
                continue
            file = given.out / f"{name}.png"
            now = signature(cells, SCENES[name])
            if file.exists() and not given.all and Image.open(file).info.get(SIGNATURE) == now:
                print(f"same    {name}", flush=True)
                continue
            about = PngImagePlugin.PngInfo()
            about.add_text(SIGNATURE, now)
            picture = painter.draw(cells).quantize(160, Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
            picture.save(file, optimize=True, pnginfo=about)
            print(f"changed {name} {picture.width}x{picture.height}", flush=True)
    shutil.rmtree(folder, ignore_errors=True)
    if failed:
        raise SystemExit(1)
    unknown = without_scene()
    if unknown:
        print(f"No scene in scenes.py: {', '.join(unknown)}")
        raise SystemExit(2)


if __name__ == "__main__":
    main()
