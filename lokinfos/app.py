"""LokInfos - local model locomotive database.

Serves the web interface on this computer only and opens it in an app window.
Every loco is one JSON file in data/loks, photos are in data/images,
3D models in data/models,
the switches and routes of the layout in data/anlage.json.
Deleted things are moved to data/trash, never erased.

    python app.py              open the app window
    python app.py --serve      only run the server (http://127.0.0.1:8765)
    python app.py --addon      run inside Home Assistant (see config.yaml)

As a Home Assistant add-on it is reached through Home Assistant's ingress,
which checks the login. Nothing else on the network is answered.
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import ecos

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
DATA = Path(os.environ.get("LOKINFOS_DATA") or ROOT.parent / "data")
LOKS, IMAGES, MODELS, TRASH = (DATA / name for name in ("loks", "images", "models", "trash"))

FIRST_PORT = 8765
ADDON_PORT = 8099
# Home Assistant's ingress always calls from this address; 127.0.0.1 is the health check.
INGRESS = {"172.30.32.2", "127.0.0.1"}
MAX_BODY = 25 * 1024 * 1024
MAX_MODEL = 300 * 1024 * 1024
ID_RE = re.compile(r"[0-9a-f]{12}")
HOST_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9.-]{0,99}")
IMAGE_RE = re.compile(r"[0-9a-f]{12}\.(jpg|png|webp)")
ANLAGE = DATA / "anlage.json"
MODEL_RE = re.compile(r"[0-9a-f]{12}\.(glb|stl|obj)")
IMAGE_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
MIME = {
    ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml",
    ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
    ".wasm": "application/wasm", ".glb": "model/gltf-binary", ".stl": "model/stl", ".obj": "text/plain",
}
PAGES = {"/" + p.relative_to(WEB).as_posix(): p for p in WEB.rglob("*") if p.is_file()}
PAGES["/"] = WEB / "index.html"
lock = threading.Lock()


def replace(src, dst):
    """os.replace, retried because OneDrive can briefly lock a file while syncing."""
    for attempt in range(10):
        try:
            return os.replace(src, dst)
        except PermissionError:
            if attempt == 9:
                raise
            time.sleep(0.2)


def write_file(path, content):
    # Write next to the target first, so a crash can never leave half a file.
    tmp = path.with_name(path.name + ".tmp")
    with tmp.open("wb") as out:
        out.write(content)
        out.flush()
        os.fsync(out.fileno())  # a Pi may lose power at any moment
    replace(tmp, path)


def to_trash(path):
    if path.exists():
        replace(path, TRASH / f"{time.strftime('%Y%m%d-%H%M%S')}-{path.name}")


def from_trash(path):
    """Bring back the newest deleted copy of a picture or model that is needed again."""
    if not path.exists():
        copies = sorted(TRASH.glob(f"*-{path.name}"))
        if copies:
            replace(copies[-1], path)


def as_bytes(data):
    return json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8")


def revision(content):
    """Changes with every edit. Sent as _rev, so that nobody overwrites an edit they have not seen."""
    return hashlib.sha256(content).hexdigest()[:16]


def read_json(path):
    """The object in a file with its _rev, or None if there is no such file."""
    try:
        content = path.read_bytes()
    except FileNotFoundError:
        return None
    data = json.loads(content)
    if not isinstance(data, dict):
        raise ValueError("not an object")
    data["_rev"] = revision(content)
    return data


def files_of(lok):
    """All picture and model files that belong to a loco."""
    pictures = [*(lok.get("photos") or []), *(lok.get("spin") or [])]
    files = {IMAGES / p for p in pictures if isinstance(p, str) and IMAGE_RE.fullmatch(p)}
    model = lok.get("model")
    if isinstance(model, str) and MODEL_RE.fullmatch(model):
        files.add(MODELS / model)
    return files


def load_all():
    loks, broken = [], []
    for path in sorted(LOKS.glob("*.json")):
        if not ID_RE.fullmatch(path.stem):
            broken.append(path.name)  # e.g. a OneDrive conflict copy
            continue
        try:
            lok = read_json(path)
            if lok is not None:
                lok["id"] = path.stem
                loks.append(lok)
        except (ValueError, OSError):
            broken.append(path.name)
    return {"loks": loks, "unreadable": broken}


class BadBody(Exception):
    """The request body is missing, too large or incomplete."""


class Handler(BaseHTTPRequestHandler):
    timeout = 120  # a phone that lost its connection must not keep a thread forever

    def log_message(self, *args):
        pass  # pythonw has no console to log to

    def send(self, status, body=b"", mime="application/json; charset=utf-8"):
        self.finish_body()
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def allowed(self, writing=False):
        """Keep other websites open in a browser away from this server."""
        port = self.server.server_address[1]
        if self.server.addon:
            ok = self.client_address[0] in INGRESS
        else:
            ok = self.headers.get("Host") in (f"127.0.0.1:{port}", f"localhost:{port}")
        if writing:
            ok = ok and self.headers.get("X-LokInfos") == "1"
        if not ok:
            self.close_connection = True
            self.send(403, {"error": "Nicht erlaubt"})
        return ok

    def pieces(self, limit):
        """Read the request body piece by piece. Home Assistant sends uploads chunked, without a length."""
        self.body_read = True
        total = 0
        if "chunked" in self.headers.get("Transfer-Encoding", "").lower():
            while True:
                try:
                    left = int(self.rfile.readline(100).split(b";")[0], 16)
                except ValueError:
                    raise BadBody from None
                if left < 0:
                    raise BadBody
                if left == 0:
                    while self.rfile.readline(1000).strip():
                        pass  # trailers
                    break
                total += left
                if total > limit:
                    raise BadBody
                yield from self.exactly(left)
                self.rfile.readline(10)
        else:
            try:
                total = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                raise BadBody from None
            if not 0 <= total <= limit:
                raise BadBody
            yield from self.exactly(total)
        if not total:
            raise BadBody

    def exactly(self, size):
        while size:
            piece = self.rfile.read(min(size, 1 << 20))
            if not piece:
                raise BadBody
            yield piece
            size -= len(piece)

    def body(self):
        try:
            return b"".join(self.pieces(MAX_BODY))
        except BadBody:
            self.close_connection = True
            return None

    body_read = False

    def finish_body(self):
        """Take in what was not read yet, otherwise closing can cut off the answer."""
        if not self.body_read:
            try:
                for _ in self.pieces(1 << 20):
                    pass
            except (BadBody, OSError):
                pass

    def send_file(self, path, keep=False):
        try:
            file = path.open("rb")
        except OSError:
            self.send(404, {"error": "Nicht gefunden"})
            return
        with file:
            self.send_response(200)
            self.send_header("Content-Type", MIME.get(path.suffix, "application/octet-stream"))
            self.send_header("Content-Length", str(os.fstat(file.fileno()).st_size))
            # Pictures and models get a new name when they change, so browsers may keep them.
            self.send_header("Cache-Control", "private, max-age=31536000, immutable" if keep else "no-cache")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            shutil.copyfileobj(file, self.wfile, 1 << 18)

    def do_GET(self):
        if not self.allowed():
            return
        path = self.path.split("?")[0]
        if path == "/api/ping":
            self.send(200, {"app": "LokInfos"})
        elif path == "/api/loks":
            with lock:
                result = load_all()
            self.send(200, result)
        elif path == "/api/anlage":
            try:
                with lock:
                    result = read_json(ANLAGE) or {}
                self.send(200, result)
            except (OSError, ValueError):
                self.send(500, {"error": "Die Datei data/anlage.json ist nicht lesbar."})
        elif path.startswith("/images/") and IMAGE_RE.fullmatch(path[8:]):
            self.send_file(IMAGES / path[8:], keep=True)
        elif path.startswith("/models/") and MODEL_RE.fullmatch(path[8:]):
            self.send_file(MODELS / path[8:], keep=True)
        elif path in PAGES:
            self.send_file(PAGES[path])
        else:
            self.send(404, {"error": "Nicht gefunden"})

    def do_POST(self):
        if not self.allowed(writing=True):
            return
        if self.path.startswith("/api/ecos/"):
            self.ask_ecos(self.path.removeprefix("/api/ecos/"))
            return
        if self.path.startswith("/api/models/"):
            self.store_model(self.path.removeprefix("/api/models/"))
            return
        if self.path.startswith("/api/restore/"):
            self.restore(self.path.removeprefix("/api/restore/"))
            return
        ext = IMAGE_TYPES.get(self.headers.get("Content-Type"))
        content = self.body()
        if self.path != "/api/images" or not ext or content is None:
            self.send(400, {"error": "Dieses Bild konnte nicht gespeichert werden."})
            return
        name = f"{uuid.uuid4().hex[:12]}.{ext}"
        write_file(IMAGES / name, content)
        self.send(201, {"name": name})

    def restore(self, name):
        """Take over one file of an existing data folder. Never replaces anything."""
        folder, _, file = name.partition("/")
        if name == "anlage.json":
            target = ANLAGE
        elif folder == "loks" and file.endswith(".json") and ID_RE.fullmatch(file[:-5]):
            target = LOKS / file
        elif folder == "images" and IMAGE_RE.fullmatch(file):
            target = IMAGES / file
        elif folder == "models" and MODEL_RE.fullmatch(file):
            target = MODELS / file
        else:
            self.send(400, {"error": "Diese Datei gehört nicht zu LokInfos."})
            return
        tmp = DATA / f"{uuid.uuid4().hex}.tmp"
        try:
            with tmp.open("wb") as out:
                for piece in self.pieces(MAX_MODEL if folder == "models" else MAX_BODY):
                    out.write(piece)
            if target.suffix == ".json" and not isinstance(json.loads(tmp.read_bytes()), dict):
                raise ValueError
            with lock:
                new = not target.exists()
                if new:
                    replace(tmp, target)
            self.send(201 if new else 200, {"new": new})
        except (BadBody, ValueError):
            self.send(400, {"error": f"Die Datei {name} ist beschädigt oder zu groß."})
        finally:
            tmp.unlink(missing_ok=True)

    def store_model(self, ext):
        name = f"{uuid.uuid4().hex[:12]}.{ext}"
        tmp = MODELS / (name + ".tmp")
        try:
            if not MODEL_RE.fullmatch(name):
                raise BadBody
            with tmp.open("wb") as out:  # in pieces, models can be large
                for piece in self.pieces(MAX_MODEL):
                    out.write(piece)
            replace(tmp, MODELS / name)
        except BadBody:
            tmp.unlink(missing_ok=True)
            self.close_connection = True
            self.send(400, {"error": "Das 3D-Modell muss eine GLB-, STL- oder OBJ-Datei bis 300 MB sein."})
            return
        except OSError:
            tmp.unlink(missing_ok=True)
            raise
        self.send(201, {"name": name})

    def ask_ecos(self, what):
        try:
            ask = json.loads(self.body() or b"")
            host = str(ask.get("host", "")).strip()
            if what == "find":
                self.send(200, {"hosts": ecos.find()})
            elif not HOST_RE.fullmatch(host):
                self.send(400, {"error": "Bitte gib die IP-Adresse der ECoS ein, zum Beispiel 192.168.1.50."})
            elif what == "loks":
                self.send(200, {"loks": ecos.read_loks(host)})
            elif what == "layout":
                self.send(200, ecos.read_layout(host))
            elif what == "functions":
                self.send(200, {"functions": ecos.read_functions(host, int(ask["id"]))})
            else:
                self.send(404, {"error": "Nicht gefunden"})
        except ecos.EcosError as error:
            self.send(502, {"error": str(error)})
        except (ValueError, KeyError, AttributeError):
            self.send(400, {"error": "Die Daten waren ungültig."})

    def lok_path(self):
        lok_id = self.path.removeprefix("/api/loks/")
        return LOKS / f"{lok_id}.json" if ID_RE.fullmatch(lok_id) else None

    def do_PUT(self):
        if not self.allowed(writing=True):
            return
        path, content = self.lok_path(), self.body()
        try:
            lok = json.loads(content or b"")
        except ValueError:
            lok = None
        if self.path == "/api/anlage" and isinstance(lok, dict) and isinstance(lok.get("items"), list):
            seen = lok.pop("_rev", None)
            with lock:
                try:
                    now = read_json(ANLAGE)
                except ValueError:
                    now = None
                    to_trash(ANLAGE)
                if now and now["_rev"] != seen:
                    self.conflict(now)
                    return
                content = as_bytes(lok)
                write_file(ANLAGE, content)
            self.send(200, {**lok, "_rev": revision(content)})
            return
        if path is None or not isinstance(lok, dict):
            self.send(400, {"error": "Die Daten waren ungültig."})
            return
        lok["id"] = path.stem
        seen = lok.pop("_rev", None)
        with lock:
            try:
                now = read_json(path)
            except ValueError:
                now = seen = None
                to_trash(path)
            if (now["_rev"] if now else None) != seen:
                self.conflict(now)
                return
            for file in files_of(lok):
                from_trash(file)
            content = as_bytes(lok)
            write_file(path, content)
            for file in (files_of(now) if now else set()) - files_of(lok):
                to_trash(file)
        self.send(200, {**lok, "_rev": revision(content)})

    def conflict(self, now):
        """Someone else was faster. The page gets the current state (null if deleted) and merges."""
        self.send(409, {"error": "Das wurde inzwischen von jemand anderem geändert.", "now": now})

    def do_DELETE(self):
        if not self.allowed(writing=True):
            return
        path = self.lok_path()
        seen = self.headers.get("X-Rev")
        with lock:
            try:
                now = read_json(path) if path else None
                if now is None:
                    self.send(404, {"error": "Diese Lok gibt es nicht mehr."})
                    return
                if now["_rev"] != seen:
                    self.conflict(now)
                    return
                files = files_of(now)
            except ValueError:
                files = set()
            to_trash(path)
            for file in files:
                to_trash(file)
        self.send(200, {"ok": True})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != "nt"  # on Windows, reuse would let two servers share a port
    addon = False


def already_running(port):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/ping", timeout=2) as reply:
            return json.load(reply).get("app") == "LokInfos"
    except (OSError, ValueError):
        return False


def start_server():
    """Return (server, port); server is None if LokInfos is already running there."""
    for port in range(FIRST_PORT, FIRST_PORT + 10):
        try:
            return Server(("127.0.0.1", port), Handler), port
        except OSError:
            if already_running(port):
                return None, port
    raise RuntimeError("Kein freier Port zwischen 8765 und 8774 gefunden.")


def open_window(url):
    """Open an app window and wait until it is closed. False if Edge is missing."""
    for base in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"):
        edge = Path(os.environ.get(base, "")) / "Microsoft/Edge/Application/msedge.exe"
        if os.environ.get(base) and edge.exists():
            profile = Path(os.environ.get("LOCALAPPDATA", str(DATA))) / "LokInfos" / "window"
            subprocess.run([str(edge), f"--app={url}", f"--user-data-dir={profile}",
                            "--no-first-run", "--no-default-browser-check",
                            "--disable-background-mode", "--window-size=1320,900"])
            return True
    return False


def main():
    for folder in (LOKS, IMAGES, MODELS, TRASH):
        folder.mkdir(parents=True, exist_ok=True)
    if "--addon" in sys.argv:
        server = Server(("0.0.0.0", ADDON_PORT), Handler)
        server.addon = True
        print(f"LokInfos läuft, {len(load_all()['loks'])} Loks in {DATA}", flush=True)
        server.serve_forever()
        return
    server, port = start_server()
    url = f"http://127.0.0.1:{port}/"
    if "--serve" in sys.argv:
        if server is None:
            print("LokInfos läuft bereits:", url)
            return
        print("LokInfos läuft:", url, flush=True)
        server.serve_forever()
        return
    if server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
    if not open_window(url):
        webbrowser.open(url)
        if server:
            threading.Event().wait()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except Exception as error:
        if sys.stderr is None:  # started without a console: show the problem in a box
            import ctypes
            ctypes.windll.user32.MessageBoxW(0, str(error), "LokInfos konnte nicht starten", 0x10)
        else:
            raise
