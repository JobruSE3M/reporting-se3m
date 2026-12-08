"""Construit la version web du studio dans docs/ (publiable sur GitHub Pages).
Usage : python outils/build_web.py   (à relancer après chaque mise à jour de web/)"""
import importlib.util, json, shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs"
cfg = json.loads((ROOT / "outils" / "sharepoint.json").read_text("utf-8"))
spec = importlib.util.spec_from_file_location("g", ROOT / "outils" / "gmao_vers_sharepoint.py")
g = importlib.util.module_from_spec(spec)
spec.loader.exec_module(g)
champs = {t["liste"]: [list(c) for c in t["champs"]] for t in g.TYPES.values()}
gmao = {t["liste"]: {"label": t["label"], "cle": t.get("cle", "id"), "signature": t["signature"]} for t in g.TYPES.values()}

if OUT.exists():
    shutil.rmtree(OUT)
shutil.copytree(ROOT / "web", OUT, ignore=shutil.ignore_patterns("envoi.*"))
shutil.copy(ROOT / "web_extra" / "webapi.js", OUT / "webapi.js")
conf = {"tenantId": cfg["tenantId"], "clientId": cfg["clientId"], "siteHost": cfg["siteHost"], "sitePath": cfg["sitePath"],
        "graphBase": cfg["graphBase"], "champs": champs, "gmao": gmao}
(OUT / "config.js").write_text("window.STUDIO_WEB_CONFIG = " + json.dumps(conf, ensure_ascii=False) + ";\n", "utf-8")
h = (OUT / "index.html").read_text("utf-8")
libs = ('<script src="https://cdn.jsdelivr.net/npm/@azure/msal-browser@3.28.1/lib/msal-browser.min.js"></script>'
        '<script src="https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"></script>'
        '<script src="config.js"></script><script src="webapi.js"></script>\n')
assert '<script src="app.js">' in h
h = h.replace('<script src="app.js">', libs + '<script src="app.js">', 1)
(OUT / "index.html").write_text(h, "utf-8")
(OUT / ".nojekyll").write_text("")
print("OK : docs/ prêt (", sum(1 for _ in OUT.rglob('*') if _.is_file()), "fichiers )")
