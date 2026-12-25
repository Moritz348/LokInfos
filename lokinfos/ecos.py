"""Read locos, switches and routes from an ESU ECoS command station.

Uses its text protocol on TCP port 15471. Only queryObjects and get are ever
sent, so nothing on the ECoS can be changed from here. The function numbers
are those of the ECoS icons, as also used by JMRI.
"""
import ipaddress
import json
import os
import re
import socket
import urllib.request
from concurrent.futures import ThreadPoolExecutor

PORT = 15471
TIMEOUT = 5
LAST_FUNCTION = 31

FUNCTIONS = {
    2: "Funktion", 3: "Spitzenlicht", 4: "Licht", 5: "Licht", 6: "Funktion", 7: "Fahrgeräusch", 8: "Musik", 9: "Ansage",
    10: "Rangiergang", 11: "Anfahr-/Bremsverzögerung aus", 32: "Kupplung", 33: "Rauchgenerator",
    34: "Stromabnehmer", 35: "Fernlicht", 36: "Glocke", 37: "Horn", 38: "Pfeife", 39: "Türgeräusch",
    40: "Lüfter", 42: "Kohleschaufeln", 44: "Schalten", 260: "Innenbeleuchtung", 261: "Schildbeleuchtung",
    263: "Bremsgeräusch", 299: "Kran heben/senken", 555: "Haken heben/senken", 773: "Triebwerksbeleuchtung",
    811: "Drehen", 1031: "Dampf ablassen", 1033: "Funkgeräusch", 1287: "Kupplungsgeräusch",
    1543: "Schienenstoß", 1607: "Fahrstufe höher", 1608: "Fahrstufe tiefer", 2055: "Pfeife",
    3847: "Puffergeräusch",
}


class EcosError(Exception):
    """A problem whose text can be shown to the user."""


def text(raw):
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("latin-1")


class Ecos:
    def __init__(self, host, port=PORT):
        try:
            self.sock = socket.create_connection((host, port), timeout=TIMEOUT)
        except (OSError, UnicodeError):
            raise EcosError(f"Unter {host} antwortet keine ECoS. Ist sie eingeschaltet, im selben Netzwerk "
                            "und stimmt die IP-Adresse?") from None
        self.buffer = b""

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.sock.close()

    def line(self):
        while b"\n" not in self.buffer:
            try:
                data = self.sock.recv(65536)
            except OSError:
                data = b""
            if not data:
                raise EcosError("Die Verbindung zur ECoS ist abgebrochen.")
            self.buffer += data
        line, self.buffer = self.buffer.split(b"\n", 1)
        return text(line.strip())

    def ask(self, command):
        """Send a command and return (error code, answer lines)."""
        try:
            self.sock.sendall(command.encode("ascii") + b"\n")
        except OSError:
            raise EcosError("Die Verbindung zur ECoS ist abgebrochen.") from None
        # Events the ECoS sends on its own can come in between; skip those.
        while not self.line().startswith("<REPLY"):
            pass
        lines = []
        while True:
            line = self.line()
            end = re.match(r"<END (\d+)", line)
            if end:
                return int(end[1]), lines
            lines.append(line)


def options(line):
    """'1000 addr[3] name["BR 103"]' -> ('1000', {'addr': '3', 'name': 'BR 103'})"""
    number, _, rest = line.partition(" ")
    found = {}
    for key, quoted, plain in re.findall(r'(\w+)\[(?:"((?:[^"]|"")*)"|([^\]]*))\]', rest):
        found[key] = quoted.replace('""', '"') if quoted else plain
    return number, found


def protocol(code):
    code = code.upper()
    if code == "MFX":
        return "mfx"
    match = re.fullmatch(r"(DCC|MM|SX)(\d+)", code)
    if not match:
        return code
    name = {"DCC": "DCC", "MM": "Motorola", "SX": "Selectrix"}[match[1]]
    return f"{name} ({match[2]} Fahrstufen)"


def read_loks(host, port=PORT):
    with Ecos(host, port) as ecos:
        code, lines = ecos.ask("queryObjects(10, addr, name, protocol)")
    if code:
        raise EcosError("Die ECoS hat die Lokliste nicht herausgegeben.")
    loks = []
    for line in lines:
        number, o = options(line)
        if not number.isdigit():
            continue
        kind = protocol(o.get("protocol", ""))
        # mfx locos register themselves; their number is internal, not an address.
        address = "" if kind == "mfx" else o.get("addr", "")
        name = o.get("name", "").strip() or (f"Lok {address}" if address else f"ECoS-Lok {number}")
        loks.append({"ecosId": number, "name": name, "address": address, "protocol": kind})
    return loks


def function_name(number):
    if number in FUNCTIONS:
        return FUNCTIONS[number]
    # The low byte is the general kind, e.g. 7 = sound.
    kind = {4: "Licht", 5: "Licht", 7: "Geräusch", 8: "Musik", 9: "Ansage"}.get(number % 256, "Funktion")
    return f"{kind} (ECoS-Symbol {number})"


def read_functions(host, lok, port=PORT):
    functions = []
    with Ecos(host, port) as ecos:
        for key in range(LAST_FUNCTION + 1):
            code, lines = ecos.ask(f"get({int(lok)}, funcdesc[{key}])")
            if code:
                break  # this loco has no more functions
            parts = options(lines[0])[1].get("funcdesc", "").split(",") if lines else []
            number = parts[1].strip() if len(parts) > 1 else ""
            if number.isdigit() and int(number) > 0:
                functions.append({"key": f"F{key}", "what": function_name(int(number)), "output": "", "wire": "",
                                  "note": "Momenttaste" if "moment" in parts[2:] or " moment" in parts[2:] else ""})
    return functions


def read_layout(host, port=PORT):
    """Switches, signals and routes, and where they sit on the ECoS panel."""
    with Ecos(host, port) as ecos:
        code, lines = ecos.ask("queryObjects(11, name1, name2, name3, addr, addrext, protocol, symbol, type)")
        if code:
            raise EcosError("Die ECoS hat die Liste der Weichen nicht herausgegeben.")
        items = []
        for line in lines:
            number, o = options(line)
            if not number.isdigit():
                continue
            route = o.get("type") == "ROUTE"
            item = {"id": number, "route": route, "name": o.get("name1", "").strip() or f"Artikel {number}",
                    "name2": o.get("name2", "").strip(), "name3": o.get("name3", "").strip()}
            if route:
                # The answer lists the members, one per line.
                members = ecos.ask(f"queryObjects({number})")[1]
                item["members"] = [m.split(" ")[0] for m in members if m.split(" ")[0].isdigit()]
            else:
                ports = [o.get("addr", ""), *re.findall(r"\d+", o.get("addrext", ""))]
                item.update(address=list(dict.fromkeys(p for p in ports if p)), protocol=o.get("protocol", ""),
                            symbol=int(o["symbol"]) if o.get("symbol", "").isdigit() else -1)
            items.append(item)
        pages = []
        for page in range(100):
            code, lines = ecos.ask(f"get(31, link[{page}])")
            links = [re.search(r"link\[\d+,\s*(\d+),\s*(\d+)(?:,\s*R(\d+))?", line) for line in lines]
            links = [(int(m[1]), m[2], int(m[3] or 0)) for m in links if m]
            if code or not links:
                break  # no more pages, or an ECoS too old to know this
            used = [{"pos": pos, "id": number, "turn": turn} for pos, number, turn in links if number != "0"]
            if used:
                pages.append({"page": page, "links": used})
    return {"items": items, "pages": pages}


def home_assistant_addresses():
    """The Pi's addresses at home. An add-on itself only sees Home Assistant's internal network."""
    request = urllib.request.Request("http://supervisor/network/info",
                                     headers={"Authorization": f"Bearer {os.environ['SUPERVISOR_TOKEN']}"})
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as reply:
            interfaces = json.load(reply)["data"]["interfaces"]
        return [address.split("/")[0] for i in interfaces for address in (i.get("ipv4") or {}).get("address") or []]
    except (OSError, ValueError, KeyError, TypeError):
        return []


def own_addresses():
    if os.environ.get("SUPERVISOR_TOKEN"):
        return home_assistant_addresses()
    found = set()
    try:
        found.update(socket.gethostbyname_ex(socket.gethostname())[2])
    except OSError:
        pass
    return [a for a in found if ipaddress.ip_address(a).is_private and not a.startswith(("127.", "169.254."))]


def find(addresses=None, port=PORT):
    """Look for an ECoS in the home networks of this computer (a.b.c.1 to 254)."""
    def answers(host):
        try:
            with socket.create_connection((host, port), timeout=1):
                return host
        except OSError:
            return None
    networks = {a.rsplit(".", 1)[0] for a in (own_addresses() if addresses is None else addresses)}
    hosts = [f"{net}.{i}" for net in sorted(networks) for i in range(1, 255)]
    with ThreadPoolExecutor(64) as pool:
        return [h for h in pool.map(answers, hosts) if h]
