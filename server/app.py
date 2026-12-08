import json
import mimetypes
import re
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from . import sources
from . import sharepoint as sp
from . import gmao_job

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
CONF = ROOT / "configs"
CONF.mkdir(exist_ok=True)
sources.DATA.mkdir(exist_ok=True)


def over(q):
    try:
        return json.loads(q.get("over") or "{}")
    except ValueError:
        return {}


def hdr(q):
    try:
        return json.loads(q.get("hdr") or "{}")
    except ValueError:
        return {}


def safe(name):
    return re.sub(r"[^\w\- .()]", "_", name).strip() or "sans_nom"


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False, allow_nan=False).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype + ("; charset=utf-8" if ctype.startswith("text") or "json" in ctype else ""))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def distant(self):
        """Vrai si la requête vient d'un autre PC (mode réseau) : lecture seule."""
        return self.client_address[0] not in ("127.0.0.1", "::1")

    def route(self, method):
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        path = unquote(u.path)
        try:
            if path.startswith("/api/"):
                if self.distant():
                    p = path[5:]
                    if p == "sp/status":
                        return self.send(200, {"connected": True, "pending": False, "login": None, "error": None, "user": "Lecture seule (réseau)", "role": "user"})
                    if method != "GET" or p.startswith("gmao") or p in ("diag",):
                        return self.send(403, {"error": "Lecture seule depuis le réseau : l'édition se fait sur le PC qui héberge le studio."})
                return self.api(method, path[5:], q)
            f = (WEB / ("index.html" if path == "/" else path.lstrip("/"))).resolve()
            if WEB.resolve() not in f.parents or not f.is_file():
                return self.send(404, {"error": "introuvable"})
            self.send(200, f.read_bytes(), mimetypes.guess_type(f.name)[0] or "application/octet-stream")
        except Exception as e:  # noqa
            traceback.print_exc()
            self.send(500, {"error": str(e)})

    def api(self, method, p, q):
        if p == "sources" and method == "GET":
            return self.send(200, {"sources": sources.list_sources(),
                                   "folders": [str(r) for r in sources.roots()]})
        if p == "tables" and method == "GET":
            return self.send(200, sources.meta(q["src"], over(q), hdr(q)))
        if p == "diag" and method == "GET":
            return self.send(200, sources.diag(q["src"]))
        if p == "table" and method == "GET":
            return self.send(200, sources.table(q["src"], q["table"], over(q), hdr(q)))
        if p == "upload" and method == "POST":
            n = int(self.headers.get("Content-Length", 0))
            name = safe(Path(q["name"]).name)
            (sources.DATA / name).write_bytes(self.rfile.read(n))
            return self.send(200, {"id": f"0:{name}"})
        if p.startswith("gmao/") and method == "POST" and sp.token() and sp.role() != "admin":
            return self.send(403, {"error": "Réservé aux administrateurs"})
        if p == "gmao/depot" and method == "POST":
            n = int(self.headers.get("Content-Length", 0))
            f = gmao_job.deposer(q.get("name", "export.xlsx"), self.rfile.read(n))
            return self.send(200, {"id": f.name, "job": gmao_job.lancer(f, True)})
        if p == "gmao/envoyer" and method == "POST":
            f = gmao_job.DEPOT / Path(q["id"]).name
            if not f.is_file():
                return self.send(404, {"error": "fichier introuvable (dépose-le à nouveau)"})
            return self.send(200, {"job": gmao_job.lancer(f, False)})
        if p == "gmao/job" and method == "GET":
            e = gmao_job.etat(q.get("id", ""))
            return self.send(200, e) if e else self.send(404, {"error": "job inconnu"})
        if p.startswith("sp/"):
            return self.sp(method, p[3:], q)
        if p == "comments":
            if method == "GET":
                return self.send(200, sp.comments_get(q.get("rapport", ""), q.get("periode", "")))
            if method == "PUT":
                d = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                return self.send(200, sp.comments_put(d["rapport"], d["periode"], d["bloc"], d.get("texte", ""), d.get("valide", False)))
        if p == "configs" and method == "GET":
            return self.send(200, sorted(f.stem for f in CONF.glob("*.json")))
        if p.startswith("configs/"):
            f = CONF / (safe(p[8:]) + ".json")
            if method == "GET":
                return self.send(200, f.read_text("utf-8")) if f.exists() else self.send(404, {"error": "inconnu"})
            if method == "PUT":
                n = int(self.headers.get("Content-Length", 0))
                body = self.rfile.read(n)
                json.loads(body)
                if sp.token() and sp.role() != "admin":
                    return self.send(403, {"error": "Seuls les administrateurs peuvent modifier les configs"})
                f.write_bytes(body)
                res = {"ok": True, "sp": "non connecté"}
                if sp.token():
                    try:
                        res["sp"] = "SharePoint : config " + sp.push_config(p[8:], body.decode("utf-8"))
                    except Exception as e:  # noqa
                        res["sp"] = "SharePoint : " + str(e)
                return self.send(200, res)
            if method == "DELETE":
                f.unlink(missing_ok=True)
                return self.send(200, {"ok": True})
        self.send(404, {"error": "route inconnue"})

    def sp(self, method, p, q):
        try:
            if p == "status":
                return self.send(200, sp.status())
            if p == "login" and method == "POST":
                return self.send(200, sp.login_start())
            if p == "logout" and method == "POST":
                sp.logout()
                return self.send(200, {"ok": True})
            if p == "sites":
                return self.send(200, sp.sites(q.get("fresh") == "1"))
            if p == "plannings":
                return self.send(200, sp.plannings(q.get("fresh") == "1"))
            if p == "lists":
                return self.send(200, sp.CATALOGUE)
            if p == "entries/info" and method == "GET":
                return self.send(200, sp.entries_info())
            if p == "entries/add" and method == "POST":
                if not sp.token():
                    return self.send(401, {"error": "Non connecté à SharePoint : clique sur « 🔌 SharePoint »."})
                if sp.role() != "admin":
                    return self.send(403, {"error": "Import réservé aux administrateurs (GS_Users)"})
                d = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                return self.send(200, sp.entries_add(d["rows"]))
            if p == "import" and method == "POST":
                return self.send(200, sp.importer(q["list"], sources.DATA))
            if p == "pull" and method == "POST":
                return self.send(200, sp.pull_configs(CONF, safe))
        except PermissionError as e:
            return self.send(401, {"error": str(e)})
        self.send(404, {"error": "route inconnue"})

    def do_GET(self): self.route("GET")
    def do_POST(self): self.route("POST")
    def do_PUT(self): self.route("PUT")
    def do_DELETE(self): self.route("DELETE")


def serve(port=8765, reseau=False):
    sp.prefetch()
    srv = ThreadingHTTPServer(("0.0.0.0" if reseau else "127.0.0.1", port), H)
    return srv
