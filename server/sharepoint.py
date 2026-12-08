"""SharePoint (Microsoft Graph) pour le studio : connexion, lecture des listes, configs partagées,
commentaires. Tout passe par le serveur local (connexion « code appareil », jeton gardé dans
outils/.token_cache.json, partagé avec le script gmao_vers_sharepoint.py)."""
import base64
import datetime as dt
import importlib.util
import json
import os
import threading
import time
import zlib
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
OUTILS = ROOT / "outils"
SCOPES = ["Sites.ReadWrite.All"]
LISTE_CONFIGS, LISTE_COMMENTAIRES, LISTE_USERS = "GS_StudioConfigs", "GS_StudioComments", "GS_Users"
CATALOGUE = ["GS_Gmao_Prev", "GS_Gmao_Corr", "GS_Devis", "GS_Entries", "GS_Planning", "GS_PlanningSst", "GS_Clients", "GS_Meters", "GS_Readings"]
LOCAL_COMM = ROOT / "commentaires_locaux.json"
SYSTEM = {"ContentType", "Edit", "LinkTitle", "LinkTitleNoMenu", "ItemChildCount", "FolderChildCount", "_UIVersionString", "Attachments",
          "AuthorLookupId", "EditorLookupId", "AppAuthorLookupId", "AppEditorLookupId", "Created", "Modified", "id", "ContentTypeId", "_ComplianceFlags"}

_lock = threading.Lock()
_state = {"flow": None, "msg": None, "err": None, "role": None, "user": None, "site": None, "lists": {}, "t_role": 0}


def cfg():
    c = json.loads((OUTILS / "sharepoint.json").read_text("utf-8"))
    if os.environ.get("STUDIO_GRAPH_BASE"):
        c["graphBase"] = os.environ["STUDIO_GRAPH_BASE"]
    return c


def gmao():
    spec = importlib.util.spec_from_file_location("gmao_vers_sharepoint", OUTILS / "gmao_vers_sharepoint.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


# ------------------------------------------------------------------ connexion
def _app():
    import msal
    cache = msal.SerializableTokenCache()
    f = OUTILS / ".token_cache.json"
    if f.exists():
        cache.deserialize(f.read_text("utf-8"))
    c = cfg()
    app = msal.PublicClientApplication(c["clientId"], authority="https://login.microsoftonline.com/" + c["tenantId"], token_cache=cache)

    def save():
        if cache.has_state_changed:
            f.write_text(cache.serialize(), "utf-8")
            try:
                os.chmod(f, 0o600)
            except OSError:
                pass
    return app, save


def token():
    """Jeton silencieux ou None si l'utilisateur doit se connecter."""
    if os.environ.get("GMAO_TEST_TOKEN"):
        return os.environ["GMAO_TEST_TOKEN"]
    try:
        app, save = _app()
    except Exception:  # msal absent
        return None
    acc = app.get_accounts()
    if not acc:
        return None
    r = app.acquire_token_silent(SCOPES, account=acc[0])
    save()
    return r["access_token"] if r and "access_token" in r else None


def utilisateur():
    if os.environ.get("GMAO_TEST_TOKEN"):
        return os.environ.get("GMAO_TEST_USER", "test@se3m.fr")
    try:
        app, _ = _app()
        acc = app.get_accounts()
        return acc[0]["username"] if acc else None
    except Exception:
        return None


def login_start():
    """Démarre la connexion par code ; renvoie le message à afficher. La suite se fait en arrière-plan."""
    import msal
    app, save = _app()
    flow = app.initiate_device_flow(scopes=SCOPES)
    if "user_code" not in flow:
        raise RuntimeError("Connexion Microsoft impossible : " + json.dumps(flow)[:300])
    _state.update(flow=flow, err=None, msg={"code": flow["user_code"], "url": flow.get("verification_uri", "https://microsoft.com/devicelogin")})

    def wait():
        try:
            r = app.acquire_token_by_device_flow(flow)
            if "access_token" not in r:
                _state["err"] = str(r.get("error_description", r))[:300]
            save()
            if "access_token" in r:
                prefetch()
        except Exception as e:  # noqa
            _state["err"] = str(e)
        finally:
            _state["flow"] = None
            _state["role"] = None
    threading.Thread(target=wait, daemon=True).start()
    return _state["msg"]


def logout():
    f = OUTILS / ".token_cache.json"
    f.unlink(missing_ok=True)
    _state.update(role=None, user=None, site=None, flow=None, msg=None)


# ------------------------------------------------------------------ Graph
def req(method, url, **kw):
    tk = token()
    if not tk:
        raise PermissionError("Non connecté à SharePoint")
    base = cfg()["graphBase"].rstrip("/")
    if url.startswith("/"):
        url = base + url
    for essai in range(5):
        r = requests.request(method, url, headers={"Authorization": "Bearer " + tk, "Accept": "application/json"}, timeout=30, **kw)
        if r.status_code in (429, 503, 504):
            time.sleep(min(30, float(r.headers.get("Retry-After", 2 ** essai))))
            continue
        if not r.ok:
            raise RuntimeError(f"SharePoint {r.status_code} : {r.text[:200]}")
        return r.json() if r.content else None
    raise RuntimeError("SharePoint : trop de tentatives")


def site_id():
    if not _state["site"]:
        c = cfg()
        _state["site"] = req("GET", f"/sites/{c['siteHost']}:{c['sitePath']}")["id"]
    return _state["site"]


def list_id(nom):
    if nom not in _state["lists"]:
        r = req("GET", f"/sites/{site_id()}/lists", params={"$filter": f"displayName eq '{nom}'", "$select": "id,displayName"})
        v = r.get("value") or []
        _state["lists"][nom] = v[0]["id"] if v else None
    return _state["lists"][nom]


def items(nom, select=None):
    lid = list_id(nom)
    if not lid:
        raise LookupError(f"Liste « {nom} » introuvable sur le site SharePoint")
    out, url = [], f"/sites/{site_id()}/lists/{lid}/items"
    params = {"$expand": "fields($select=" + select + ")" if select else "fields", "$top": 999}
    while url:
        r = req("GET", url, params=params)
        params = None
        out += [(it["id"], it.get("fields", {})) for it in r.get("value", [])]
        url = r.get("@odata.nextLink")
    return out


def role():
    """admin / user / None (non connecté = utilisation locale, donc admin côté interface)."""
    if not token():
        return None
    if _state["role"] and time.time() - _state["t_role"] < 300:
        return _state["role"]
    me = (utilisateur() or "").lower()
    r = "user"
    try:
        for _, f in items(LISTE_USERS):
            if str(f.get("Title", "")).strip().lower() == me and str(f.get("Role", "")).strip().lower() == "admin":
                r = "admin"
    except Exception:  # liste illisible : on reste prudent
        r = "user"
    _state.update(role=r, t_role=time.time(), user=me)
    return r


def status():
    tk = token()
    out = {"connected": bool(tk), "pending": _state["flow"] is not None, "login": _state["msg"] if _state["flow"] else None, "error": _state["err"]}
    if tk:
        out.update(user=utilisateur(), role=role())
    else:
        out.update(user=None, role="admin")  # hors connexion : usage local = tout est permis
    return out


def resolve(nom, wanted):
    """Nom interne réel de chaque colonne voulue (l'import Excel peut avoir changé les noms internes)."""
    lid = list_id(nom)
    cols = req("GET", f"/sites/{site_id()}/lists/{lid}/columns", params={"$top": 500}).get("value", [])
    par_nom = {c["name"] for c in cols}
    par_aff = {str(c.get("displayName", "")).strip().lower(): c["name"] for c in cols}
    out = {}
    for w in wanted:
        if w in par_nom:
            out[w] = w
        elif w.lower() in par_aff:
            out[w] = par_aff[w.lower()]
        else:
            norm = w.lower().replace("_", "").replace(" ", "")
            hit = [n for n in par_nom if n.lower().replace("_", "").replace(" ", "").replace("x0020", "") == norm]
            if hit:
                out[w] = hit[0]
    return out


SITES_FILE = OUTILS / ".sites_cache.json"


def sites_compute():
    """Sites (Ensemble immobilier) présents dans GS_Gmao_Prev et GS_Gmao_Corr, avec le nombre de lignes de chacune."""
    import re
    acc = {}
    for nom, k in (("GS_Gmao_Prev", "prev"), ("GS_Gmao_Corr", "corr")):
        real = resolve(nom, ["EnsembleImmobilier"]).get("EnsembleImmobilier")
        if not real:
            raise LookupError(f"Colonne « EnsembleImmobilier » introuvable dans {nom}")
        for _, f in items(nom, real):
            v = str(f.get(real) or "").strip()
            if not v:
                continue
            m = re.search(r"(\d{3,6})\s*$", v)
            code = m.group(1) if m else v
            o = acc.setdefault(code, {"code": code, "label": v, "prev": 0, "corr": 0})
            o[k] += 1
    out = sorted(acc.values(), key=lambda o: o["label"])
    _state["sites"] = (time.time(), out)
    try:
        SITES_FILE.write_text(json.dumps(out, ensure_ascii=False), "utf-8")
    except OSError:
        pass
    return out


def sites(fresh=False):
    """Réponse immédiate : mémoire, sinon copie sur disque (puis rafraîchie en arrière-plan) ; fresh = relire SharePoint."""
    if fresh:
        return sites_compute()
    mem = _state.get("sites")
    if mem and time.time() - mem[0] < 300:
        return mem[1]
    old = mem[1] if mem else None
    if old is None and SITES_FILE.exists():
        try:
            old = json.loads(SITES_FILE.read_text("utf-8"))
        except (OSError, ValueError):
            old = None
    if old is not None:
        _state["sites"] = (time.time() - 240, old)  # servi tout de suite ; relecture lancée en arrière-plan
        threading.Thread(target=_safe, args=(sites_compute,), daemon=True).start()
        return old
    return sites_compute()


def _safe(fn):
    try:
        fn()
    except Exception:  # noqa
        pass


def prefetch():
    """Au démarrage / après connexion : rôle et sites sont préchargés pour que l'outil soit prêt dès l'ouverture."""
    def run():
        if token():
            _safe(role)
            _safe(sites_compute)
    threading.Thread(target=run, daemon=True).start()


# ------------------------------------------------------------------ listes -> tableau
def to_local(v):
    """ISO UTC SharePoint -> heure de Paris, sans fuseau."""
    try:
        from zoneinfo import ZoneInfo
        d = dt.datetime.fromisoformat(str(v).replace("Z", "+00:00"))
        return d.astimezone(ZoneInfo("Europe/Paris")).replace(tzinfo=None)
    except Exception:
        return None


def frame(nom):
    """Liste SharePoint -> DataFrame (colonnes dans l'ordre de l'export GMAO), sans aucun fichier."""
    import pandas as pd
    rows = items(nom)
    lid = list_id(nom)
    cols = req("GET", f"/sites/{site_id()}/lists/{lid}/columns", params={"$top": 500}).get("value", [])
    meta = {c["name"]: c for c in cols}
    g = gmao()
    export = {}
    typ = {}
    for t in g.TYPES.values():
        if t["liste"] == nom:
            for exp, interne, ty in t["champs"]:
                export[interne] = exp
                typ[interne] = ty
    real = resolve(nom, list(export)) if export else {}
    for interne, exp in export.items():  # liste créée par import Excel : nom affiché = en-tête de l'export
        if interne not in real:
            real.update({interne: v for v in resolve(nom, [exp]).values()})
    order = [n for n in export] if export else [n for n, c in meta.items() if (not c.get("hidden") and not c.get("readOnly") and n not in SYSTEM) or n == "Title"]
    data = {}
    for n in order:
        ty = typ.get(n)
        c = meta.get(n, {})
        if ty is None:
            ty = "date" if "dateTime" in c else "number" if ("number" in c or "currency" in c) else "text"
        vals = []
        for _, f in rows:
            v = f.get(real.get(n, n))
            if v is None or v == "":
                vals.append(None)
            elif ty == "date":
                vals.append(to_local(v))
            elif ty == "number":
                try:
                    vals.append(float(v))
                except (TypeError, ValueError):
                    vals.append(None)
            else:
                vals.append(v)
        label = export.get(n) or c.get("displayName") or n
        if n == "Title" and not export:
            label = c.get("displayName") or "Titre"
        data[label] = vals
    return pd.DataFrame(data)


_frames = {}  # liste -> (heure, DataFrame) : copie en mémoire, jamais écrite sur disque
FRAME_TTL = 300


def lue(nom, force=False):
    t = _frames.get(nom)
    if force or not t or time.time() - t[0] > FRAME_TTL:
        _frames[nom] = (time.time(), frame(nom))
    return _frames[nom]


def importer(nom, dest_dir=None):
    """Relit la liste (en mémoire) ; aucun fichier créé. Même réponse qu'avant pour l'interface."""
    t, df = lue(nom, True)
    return {"file": nom + ".xlsx", "rows": len(df), "cols": len(df.columns), "stamp": t}


# ------------------------------------------------------------------ configs partagées
def _pack(txt):
    return "z:" + base64.b64encode(zlib.compress(txt.encode("utf-8"), 9)).decode("ascii")


def _unpack(s):
    return zlib.decompress(base64.b64decode(s[2:])).decode("utf-8") if str(s).startswith("z:") else s


def push_config(name, body_text):
    lid = list_id(LISTE_CONFIGS)
    if not lid:
        raise LookupError(f"Liste « {LISTE_CONFIGS} » introuvable : crée-la (voir TUTO)")
    packed = _pack(body_text)
    if len(packed) > 60000:
        raise ValueError("Config trop volumineuse pour SharePoint (> 60 000 caractères compressés)")
    fields = {"Json": packed, "DateMaj": dt.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"), "Auteur": utilisateur() or ""}
    for iid, f in items(LISTE_CONFIGS):
        if f.get("Title") == name:
            req("PATCH", f"/sites/{site_id()}/lists/{lid}/items/{iid}/fields", json=fields)
            return "mise à jour"
    req("POST", f"/sites/{site_id()}/lists/{lid}/items", json={"fields": {"Title": name, **fields}})
    return "créée"


def pull_configs(dest_dir, safe):
    out = []
    for _, f in items(LISTE_CONFIGS):
        name, js = f.get("Title"), f.get("Json")
        if not name or not js:
            continue
        txt = _unpack(js)
        json.loads(txt)
        (Path(dest_dir) / (safe(name) + ".json")).write_text(txt, "utf-8")
        out.append(name)
    return out


# ------------------------------------------------------------------ commentaires
def _cle(rapport, periode, bloc):
    return f"{rapport}|{periode}|{bloc}"


def _local_read():
    try:
        return json.loads(LOCAL_COMM.read_text("utf-8"))
    except (OSError, ValueError):
        return {}


def comments_get(rapport, periode):
    if token():
        out = {}
        for _, f in items(LISTE_COMMENTAIRES):
            if f.get("Rapport") == rapport and f.get("Periode") == periode:
                out[f.get("Bloc")] = {"texte": f.get("Texte") or "", "valide": bool(f.get("Valide")), "auteur": f.get("Auteur") or "", "date": f.get("DateMaj") or ""}
        return out
    d = _local_read()
    pre = _cle(rapport, periode, "")
    return {k[len(pre):]: v for k, v in d.items() if k.startswith(pre)}


def comments_put(rapport, periode, bloc, texte, valide):
    now = dt.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ")
    key = _cle(rapport, periode, bloc)
    if token():
        lid = list_id(LISTE_COMMENTAIRES)
        if not lid:
            raise LookupError(f"Liste « {LISTE_COMMENTAIRES} » introuvable : crée-la (voir TUTO)")
        fields = {"Rapport": rapport, "Periode": periode, "Bloc": bloc, "Texte": texte, "Auteur": utilisateur() or "", "Valide": bool(valide), "DateMaj": now}
        for iid, f in items(LISTE_COMMENTAIRES):
            if f.get("Title") == key:
                req("PATCH", f"/sites/{site_id()}/lists/{lid}/items/{iid}/fields", json=fields)
                return {"ok": True}
        req("POST", f"/sites/{site_id()}/lists/{lid}/items", json={"fields": {"Title": key, **fields}})
        return {"ok": True}
    d = _local_read()
    d[key] = {"texte": texte, "valide": bool(valide), "auteur": "local", "date": now}
    LOCAL_COMM.write_text(json.dumps(d, ensure_ascii=False, indent=1), "utf-8")
    return {"ok": True}


_plans = {"t": 0, "v": None}


def plannings(fresh=False):
    """Plannings de présence et sous-traitants de GSite : {plan: {site: {employees, cells}}, sst: {site: {ssts, cells}}}."""
    import json as _j
    if not fresh and _plans["v"] is not None and time.time() - _plans["t"] < 300:
        return _plans["v"]
    out = {"plan": {}, "sst": {}}
    for cle, nom in (("plan", "GS_Planning"), ("sst", "GS_PlanningSst")):
        try:
            for _id, f in items(nom, "Title,DataJSON"):
                try:
                    out[cle][f.get("Title") or ""] = _j.loads(f.get("DataJSON") or "{}")
                except ValueError:
                    pass
        except LookupError:
            pass
    _plans.update(t=time.time(), v=out)
    return out


# ------------------------------------------------------------------ import d'historique -> GS_Entries
LISTE_ENTRIES = "GS_Entries"
CHAMPS_ENTRIES = ["Title", "DateDebut", "DateFin", "Client", "Localisation", "EntryType", "Operations", "Actions", "Commentaire",
                  "Impact", "CRI", "Intervenant", "LotTechnique", "HeureAppel", "HeureArrivee", "HeureDepart", "Societe", "Lot", "UserId"]
CLES_ENTRIES = ["Title", "DateDebut", "Client", "EntryType", "Operations"]  # pour repérer les doublons


def _cols_entries():
    lid = list_id(LISTE_ENTRIES)
    if not lid:
        raise LookupError(f"Liste « {LISTE_ENTRIES} » introuvable sur le site SharePoint")
    cols = req("GET", f"/sites/{site_id()}/lists/{lid}/columns", params={"$top": 500}).get("value", [])
    real = resolve(LISTE_ENTRIES, CHAMPS_ENTRIES)
    dates = {w for w, n in real.items() for c in cols if c["name"] == n and "dateTime" in c}
    return lid, real, dates


def entries_info():
    """Clients connus (GS_Clients), lignes déjà présentes (clés de doublon) et colonnes manquantes de GS_Entries."""
    _lid, real, dates = _cols_entries()
    sel = ",".join(real[w] for w in CLES_ENTRIES if w in real)
    existing = [{w: f.get(real[w]) for w in CLES_ENTRIES if w in real} for _, f in items(LISTE_ENTRIES, sel)]
    try:
        clients = sorted({str(f.get("Title") or "").strip() for _, f in items("GS_Clients", "Title")} - {""})
    except LookupError:
        clients = []
    return {"clients": clients, "existing": existing, "missing": [w for w in CHAMPS_ENTRIES if w not in real],
            "dateCols": sorted(dates), "user": utilisateur()}


def entries_add(rows):
    """AJOUTE des lignes dans GS_Entries (jamais de modification ni de suppression). rows = [{champ: valeur}]."""
    lid, real, dates = _cols_entries()
    base = f"/sites/{site_id()}/lists/{lid}/items"
    reqs = []
    for r in rows:
        f = {}
        for w, v in r.items():
            if w not in real or v in (None, ""):
                continue
            if w in dates and len(str(v)) == 10:
                v = str(v) + "T12:00:00Z"  # midi UTC : pas de décalage de jour avec le fuseau
            f[real[w]] = v
        reqs.append({"cle": str(r.get("Title", "")), "body": {"fields": f}})
    ok, ko, attente = 0, [], reqs
    for tour in range(6):
        retard = []
        for i in range(0, len(attente), 20):
            lot = attente[i:i + 20]
            body = {"requests": [{"id": str(k), "method": "POST", "url": base, "headers": {"Content-Type": "application/json"}, "body": x["body"]}
                                 for k, x in enumerate(lot)]}
            res = req("POST", "/$batch", json=body) or {}
            for sub in res.get("responses", []):
                stt, x = int(sub["status"]), lot[int(sub["id"])]
                if 200 <= stt < 300:
                    ok += 1
                elif stt in (429, 503, 504):
                    retard.append(x)
                else:
                    ko.append(f"{x['cle']} : {stt} {str((sub.get('body') or {}).get('error', {}).get('message', ''))[:150]}")
        if not retard:
            break
        time.sleep(min(30, 3 * (tour + 1)))
        attente = retard
    else:
        ko += [f"{x['cle']} : limitation SharePoint, relance l'import (les lignes déjà envoyées seront reconnues)" for x in retard]
    return {"ok": ok, "ko": ko, "missing": [w for w in CHAMPS_ENTRIES if w not in real]}
