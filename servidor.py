"""
Mi Despensa - servidor local.

Sirve la app y guarda el inventario en una base de datos SQLite (datos/despensa.db).
Todo queda dentro de la red de la casa: nada se envía a internet.
Solo usa la biblioteca estándar de Python (no hay que instalar nada más).

Uso:  python servidor.py          (puerto 8080)
      python servidor.py 9000     (otro puerto)
"""
import json
import os
import re
import socket
import sqlite3
import sys
import threading
import time
import unicodedata
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

ROOT = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(ROOT, "public")
DATA_DIR = os.path.join(ROOT, "datos")
DB_PATH = os.path.join(DATA_DIR, "despensa.db")
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", 8080))

# Deben coincidir con public/categories.js y las unidades de la app
CATEGORIES = {
    "frutas", "lacteos", "carnes", "panaderia", "despensa", "bebidas", "congelados",
    "snacks", "condimentos", "limpieza", "higiene", "mascotas", "bebe", "otros",
}
UNITS = {"ud", "kg", "g", "L", "ml", "paq", "lata", "botella"}

os.makedirs(DATA_DIR, exist_ok=True)
lock = threading.Lock()
conn = sqlite3.connect(DB_PATH, check_same_thread=False)
conn.row_factory = sqlite3.Row
conn.executescript(
    """
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS items (
        id      TEXT PRIMARY KEY,
        name    TEXT NOT NULL,
        norm    TEXT NOT NULL UNIQUE,
        qty     REAL NOT NULL DEFAULT 0,
        unit    TEXT NOT NULL DEFAULT 'ud',
        min     REAL NOT NULL DEFAULT 0,
        cat     TEXT NOT NULL DEFAULT 'otros',
        created INTEGER NOT NULL,
        updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL);
    INSERT OR IGNORE INTO meta (k, v) VALUES ('version', 0);
    """
)
conn.commit()


class ApiError(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status, self.msg = status, msg


def norm(s):
    s = unicodedata.normalize("NFD", s.lower())
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", " ", s).strip()


def now_ms():
    return int(time.time() * 1000)


def version():
    return conn.execute("SELECT v FROM meta WHERE k='version'").fetchone()[0]


def bump():
    conn.execute("UPDATE meta SET v = v + 1 WHERE k='version'")


def row(r):
    return {k: r[k] for k in ("id", "name", "qty", "unit", "min", "cat", "created", "updated")}


def get_item(item_id):
    r = conn.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone()
    if not r:
        raise ApiError(404, "Producto no encontrado")
    return r


# ---------- Validación ----------
def v_name(x):
    if not isinstance(x, str) or not x.strip():
        raise ApiError(400, "Falta el nombre")
    x = re.sub(r"\s+", " ", x.strip())[:60]
    return x[0].upper() + x[1:]


def v_num(x, field):
    try:
        x = float(x)
    except (TypeError, ValueError):
        raise ApiError(400, f"'{field}' debe ser un número")
    if x != x or x < 0 or x > 1_000_000:
        raise ApiError(400, f"'{field}' fuera de rango")
    return round(x, 3)


def v_unit(x):
    return x if x in UNITS else "ud"


def v_cat(x):
    return x if x in CATEGORIES else "otros"


# ---------- Operaciones ----------
def list_items():
    rows = conn.execute("SELECT * FROM items ORDER BY created").fetchall()
    return {"version": version(), "items": [row(r) for r in rows]}


def add_item(body):
    name = v_name(body.get("name"))
    qty = v_num(body.get("qty", 1), "qty")
    n = norm(name)
    existing = conn.execute("SELECT * FROM items WHERE norm=?", (n,)).fetchone()
    t = now_ms()
    if existing:  # mismo producto: se suma la cantidad
        conn.execute("UPDATE items SET qty=ROUND(qty+?,3), updated=? WHERE id=?", (qty, t, existing["id"]))
        item_id, merged = existing["id"], True
    else:
        item_id, merged = uuid.uuid4().hex[:12], False
        conn.execute(
            "INSERT INTO items (id,name,norm,qty,unit,min,cat,created,updated) VALUES (?,?,?,?,?,?,?,?,?)",
            (item_id, name, n, qty, v_unit(body.get("unit")), v_num(body.get("min", 0), "min"),
             v_cat(body.get("cat")), t, t),
        )
    bump()
    conn.commit()
    return {"version": version(), "item": row(get_item(item_id)), "merged": merged}


def patch_item(item_id, body):
    cur = get_item(item_id)
    t = now_ms()
    if "delta" in body:  # +1 / -1 desde los botones: se aplica sobre el valor actual
        try:
            d = float(body["delta"])
        except (TypeError, ValueError):
            raise ApiError(400, "'delta' debe ser un número")
        conn.execute("UPDATE items SET qty=MAX(0, ROUND(qty+?,3)), updated=? WHERE id=?", (d, t, item_id))
    else:
        name = v_name(body.get("name", cur["name"]))
        n = norm(name)
        clash = conn.execute("SELECT id FROM items WHERE norm=? AND id<>?", (n, item_id)).fetchone()
        if clash:
            raise ApiError(409, "Ya existe un producto con ese nombre")
        conn.execute(
            "UPDATE items SET name=?, norm=?, qty=?, unit=?, min=?, cat=?, updated=? WHERE id=?",
            (name, n, v_num(body.get("qty", cur["qty"]), "qty"), v_unit(body.get("unit", cur["unit"])),
             v_num(body.get("min", cur["min"]), "min"), v_cat(body.get("cat", cur["cat"])), t, item_id),
        )
    bump()
    conn.commit()
    return {"version": version(), "item": row(get_item(item_id))}


def delete_item(item_id):
    get_item(item_id)
    conn.execute("DELETE FROM items WHERE id=?", (item_id,))
    bump()
    conn.commit()
    return {"version": version()}


# ---------- HTTP ----------
ITEM_RE = re.compile(r"^/api/items/([0-9a-f]{1,32})$")


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=PUBLIC, **kw)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def log_message(self, fmt, *args):
        pass  # silencioso

    def send_json(self, status, payload):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def read_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length > 10_000:
            raise ApiError(413, "Petición demasiado grande")
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
        except ValueError:  # JSON mal formado o texto que no es UTF-8
            raise ApiError(400, "JSON inválido")
        if not isinstance(body, dict):
            raise ApiError(400, "JSON inválido")
        return body

    def api(self, method):
        path = urlparse(self.path).path
        try:
            with lock:
                if path == "/api/version" and method == "GET":
                    return self.send_json(200, {"version": version()})
                if path == "/api/items":
                    if method == "GET":
                        return self.send_json(200, list_items())
                    if method == "POST":
                        return self.send_json(200, add_item(self.read_body()))
                m = ITEM_RE.match(path)
                if m:
                    if method == "PATCH":
                        return self.send_json(200, patch_item(m.group(1), self.read_body()))
                    if method == "DELETE":
                        return self.send_json(200, delete_item(m.group(1)))
            raise ApiError(404, "Ruta no encontrada")
        except ApiError as e:
            self.send_json(e.status, {"error": e.msg})
        except Exception as e:  # noqa: BLE001
            print("Error:", e)
            self.send_json(500, {"error": "Error interno"})

    def do_GET(self):
        if self.path.startswith("/api/"):
            return self.api("GET")
        return super().do_GET()

    def do_POST(self):
        self.api("POST")

    def do_PATCH(self):
        self.api("PATCH")

    def do_DELETE(self):
        self.api("DELETE")


def lan_ip():
    """IP de esta PC en la red de la casa (no envía datos a ningún lado)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    ip = lan_ip()
    print("=" * 56)
    print("  🛒  Mi Despensa está funcionando")
    print()
    print(f"  En esta PC:          http://localhost:{PORT}")
    print(f"  En los celulares:    http://{ip}:{PORT}")
    print("     (conectados al mismo WiFi de la casa)")
    print()
    print(f"  Base de datos: {DB_PATH}")
    print("  Para apagarlo cierra esta ventana o pulsa Ctrl+C")
    print("=" * 56)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor detenido.")
