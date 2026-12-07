#!/usr/bin/env python3
"""Envoie les exports NouvelAtrium (Excel) vers des listes SharePoint.

- Détecte le type d'export (entretiens planifiés « O.E.P. » ou demandes d'intervention « DI »).
- Crée la liste et ses colonnes si elle n'existe pas (après confirmation).
- Met à jour par identifiant (id) : nouvelle ligne = création, ligne modifiée = mise à jour,
  ligne identique = rien. Ne supprime JAMAIS rien dans SharePoint.
Usage : python gmao_vers_sharepoint.py [--essai] [--oui] [fichier.xlsx ou dossier ...]
"""
import argparse, datetime as dt, json, os, shutil, sys, time
from pathlib import Path
from zoneinfo import ZoneInfo

import pandas as pd
import requests

HERE = Path(__file__).resolve().parent
PARIS = ZoneInfo("Europe/Paris")
SCOPES = ["Sites.ReadWrite.All"]

# (colonne de l'export, nom interne SharePoint, type) ; type : text | note | number | date
OEP = [
    ("id", "Title", "text"), ("Semaine \\ Année", "Semaine", "text"), ("Mainteneur(s)", "Mainteneurs", "note"),
    ("Etat", "Etat", "text"), ("Date de changement d'état éclaircie", "DateEclaircie", "date"),
    ("Date de changement d'état soleil", "DateSoleil", "date"), ("Famille d'équipements", "Famille", "text"),
    ("Ensembles fonctionnels", "EnsembleFonctionnel", "text"), ("Code équipement", "CodeEquipement", "text"),
    ("Libellé équipement", "LibelleEquipement", "text"), ("Ensemble immobilier", "EnsembleImmobilier", "text"),
    ("Localisation", "Localisation", "text"), ("Description équipement", "DescriptionEquipement", "note"),
    ("Liste des sous équipements", "SousEquipements", "note"), ("Temps standard prévu", "TempsStandard", "number"),
    ("Temps prévu", "TempsPrevu", "number"), ("Temps réel", "TempsReel", "number"),
    ("Date de réalisation", "DateRealisation", "date"), ("Code de la gamme", "CodeGamme", "text"),
    ("Nom de la gamme", "NomGamme", "text"), ("Corps de la gamme", "CorpsGamme", "note"),
    ("Commentaires", "Commentaires", "note"),
]
DI = [
    ("id", "Title", "text"), ("Ensemble immobilier", "EnsembleImmobilier", "text"), ("Identifiant", "Identifiant", "number"),
    ("Référence", "Reference", "text"), ("Etat", "Etat", "text"), ("Priorité", "Priorite", "text"),
    ("Créé le", "CreeLe", "date"), ("Société", "Societe", "text"), ("Demandeur", "Demandeur", "text"),
    ("Localisation", "Localisation", "text"), ("Catégorie de motif", "CategorieMotif", "text"), ("Motif", "Motif", "text"),
    ("Destinataires", "Destinataires", "note"), ("Société de l'assigné", "SocieteAssigne", "text"),
    ("Assigné à", "AssigneA", "text"), ("Description", "Description", "note"),
    ("Temps alloué (réaction, hh:mm)", "TempsAlloueReaction", "number"),
    ("Temps alloué (acheminement, hh:mm)", "TempsAlloueAcheminement", "number"),
    ("Temps alloué (intervention, hh:mm)", "TempsAlloueIntervention", "number"),
    ("Temps alloué (différé, en heures)", "TempsAlloueDiffere", "number"),
    ("Temps observé (reaction, hh:mm)", "TempsObserveReaction", "number"),
    ("Temps observé (acheminement, hh:mm)", "TempsObserveAcheminement", "number"),
    ("Temps observé (intervention, hh:mm)", "TempsObserveIntervention", "number"),
    ("Temps observé (différé, en heures)", "TempsObserveDiffere", "number"),
    ("Durée d'intervention effective (hh:mm)", "DureeInterventionEffective", "number"),
    ("Commentaires", "Commentaires", "note"), ("Commentaires utilisateurs", "CommentairesUtilisateurs", "note"),
    ("Dernier changement d'état orage", "DernierEtatOrage", "date"),
    ("Dernier changement d'état pluvieux", "DernierEtatPluvieux", "date"),
    ("Dernier changement d'état éclaircie", "DernierEtatEclaircie", "date"),
    ("Dernier changement d'état soleil", "DernierEtatSoleil", "date"),
    ("Dernier changement d'état différé", "DernierEtatDiffere", "date"),
    ("Équipement", "Equipement", "text"), ("Sous-équipement", "SousEquipement", "text"),
    ("Correctif", "Correctif", "number"), ("Régime astreinte", "RegimeAstreinte", "number"),
    ("Qualité de l’intervention", "QualiteIntervention", "number"),
]
DEVIS = [
    ("Id document", "Title", "text"), ("Numéro", "Numero", "text"), ("Id client/Id prospect", "IdClient", "text"),
    ("Objet", "Objet", "note"), ("Statut", "Statut", "text"), ("Client/Prospect", "Client", "text"),
    ("Date", "DateDevis", "date"), ("Montant HT", "MontantHT", "number"), ("Montant TTC", "MontantTTC", "number"),
    ("Montant TVA", "MontantTVA", "number"), ("Site", "Site", "text"), ("Type devis", "Typedevis", "text"),
]
TYPES = {
    "oep": {"label": "Entretiens planifiés (O.E.P.)", "liste": "GS_Gmao_Prev", "champs": OEP, "signature": ["Code de la gamme", "Code équipement"]},
    "devis": {"label": "Devis (Sellsy)", "liste": "GS_Devis", "champs": DEVIS, "cle": "Id document", "signature": ["Id document", "Montant HT"]},
    "di": {"label": "Demandes d'intervention (DI)", "liste": "GS_Gmao_Corr", "champs": DI, "signature": ["Catégorie de motif", "Créé le"]},
}
DUREES_AUTO = lambda nom: "Temps" in nom or "Durée" in nom  # colonnes durée (lues comme durées Excel)


def log(*a):
    print(*a, flush=True)


PROGRESS = lambda phase, done=0, total=0: None  # remplacé par l'interface web
STATS = {}


def ask(question, auto):
    if auto:
        log(f"{question} -> oui (automatique)")
        return True
    if not sys.stdin or not sys.stdin.isatty():
        log(f"{question} -> non (pas de terminal : relance avec --oui)")
        return False
    return input(f"{question} (o/n) ").strip().lower() in ("o", "oui", "y", "yes")


# ---------------------------------------------------------------- lecture Excel
def to_hours(v):
    if v is None or (isinstance(v, float) and v != v) or v is pd.NaT:
        return None
    if isinstance(v, pd.Timedelta):
        return round(v.total_seconds() / 3600, 4)
    if isinstance(v, dt.timedelta):
        return round(v.total_seconds() / 3600, 4)
    if isinstance(v, dt.time):
        return round(v.hour + v.minute / 60 + v.second / 3600, 4)
    if isinstance(v, (dt.datetime, pd.Timestamp)):  # durée lue comme date 1899/1900
        base = dt.datetime(1899, 12, 30)
        d = pd.Timestamp(v).to_pydatetime().replace(tzinfo=None) - base
        return round(d.total_seconds() / 3600, 4)
    try:
        return round(float(v), 4)
    except (TypeError, ValueError):
        return None


def to_utc(v):
    if v is None or v is pd.NaT or (isinstance(v, float) and v != v):
        return None
    if isinstance(v, str):
        v = pd.to_datetime(v, errors="coerce")
        if v is pd.NaT:
            return None
    ts = pd.Timestamp(v).to_pydatetime()
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=PARIS)
    return ts.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def detect(cols):
    for k, t in TYPES.items():
        if all(c in cols for c in t["signature"]):
            return k
    return None


def lire_export(path):
    df = pd.read_excel(path)
    cols = list(df.columns)
    kind = detect(cols)
    if not kind:
        return None, None, [f"type d'export non reconnu (colonnes : {', '.join(map(str, cols[:6]))}…)"]
    t = TYPES[kind]
    warn, rows = [], []
    manque = [src for src, _, _ in t["champs"] if src not in cols]
    ck = t.get("cle", "id")
    if ck in manque:
        return None, None, [f"colonne « {ck} » absente"]
    if manque:
        warn.append("colonnes absentes (ignorées) : " + ", ".join(manque))
    trunc = 0
    for rec in df.to_dict("records"):
        if rec.get(ck) is None or rec[ck] != rec[ck]:
            continue
        f = {}
        for src, nom, typ in t["champs"]:
            if src not in rec:
                continue
            v = rec[src]
            vide = v is None or v is pd.NaT or (isinstance(v, float) and v != v)
            if nom == "Title":
                f[nom] = str(int(v)) if isinstance(v, (int, float)) else str(v)
            elif vide:
                f[nom] = None
            elif typ == "date":
                f[nom] = to_utc(v)
            elif typ == "number":
                f[nom] = to_hours(v) if (DUREES_AUTO(src) and not isinstance(v, (int, float))) else (round(float(v), 4) if not isinstance(v, (dt.timedelta, pd.Timedelta, dt.time)) else to_hours(v))
            else:
                s = str(v).strip()
                if typ == "text" and len(s) > 255:
                    s, trunc = s[:255], trunc + 1
                f[nom] = s or None
        rows.append(f)
    if trunc:
        warn.append(f"{trunc} texte(s) coupé(s) à 255 caractères")
    return kind, rows, warn


# ---------------------------------------------------------------- Graph
class Graph:
    def __init__(self, cfg, token_fn):
        self.base, self.token_fn, self.s = cfg["graphBase"].rstrip("/"), token_fn, requests.Session()

    def req(self, method, url, **kw):
        if url.startswith("/"):
            url = self.base + url
        for essai in range(6):
            r = self.s.request(method, url, headers={"Authorization": "Bearer " + self.token_fn(), "Accept": "application/json"}, timeout=120, **kw)
            if r.status_code in (429, 503, 504):
                time.sleep(min(60, float(r.headers.get("Retry-After", 2 ** essai))))
                continue
            if not r.ok:
                raise RuntimeError(f"Graph {r.status_code} sur {method} {url[:90]} : {r.text[:300]}")
            return r.json() if r.content else None
        raise RuntimeError("Graph : trop de tentatives (limitation de débit)")


def jeton_msal(cfg):
    if os.environ.get("GMAO_TEST_TOKEN"):
        return lambda: os.environ["GMAO_TEST_TOKEN"]
    import msal
    cache_file = HERE / ".token_cache.json"
    cache = msal.SerializableTokenCache()
    if cache_file.exists():
        cache.deserialize(cache_file.read_text("utf-8"))
    app = msal.PublicClientApplication(cfg["clientId"], authority="https://login.microsoftonline.com/" + cfg["tenantId"], token_cache=cache)

    def sauver():
        if cache.has_state_changed:
            cache_file.write_text(cache.serialize(), "utf-8")
            try:
                os.chmod(cache_file, 0o600)
            except OSError:
                pass

    def get():
        res = None
        acc = app.get_accounts()
        if acc:
            res = app.acquire_token_silent(SCOPES, account=acc[0])
        if not res or "access_token" not in res:
            flow = app.initiate_device_flow(scopes=SCOPES)
            if "user_code" not in flow:
                raise RuntimeError("Connexion Microsoft impossible : " + json.dumps(flow)[:300])
            log("\n=== Connexion Microsoft ===\n" + flow["message"] + "\n")
            res = app.acquire_token_by_device_flow(flow)
        if "access_token" not in res:
            raise RuntimeError("Connexion refusée : " + str(res.get("error_description", res))[:400])
        sauver()
        return res["access_token"]
    return get


def colonne_def(nom, typ):
    d = {"name": nom, "displayName": nom}
    if typ == "text":
        d["text"] = {}
    elif typ == "note":
        d["text"] = {"allowMultipleLines": True, "textType": "plain"}
    elif typ == "number":
        d["number"] = {}
    elif typ == "date":
        d["dateTime"] = {"format": "dateTime"}
    return d


def trouver_liste(g, sid, nom):
    r = g.req("GET", f"/sites/{sid}/lists", params={"$filter": f"displayName eq '{nom}'", "$select": "id,displayName"})
    v = r.get("value") or []
    return v[0]["id"] if v else None


def lire_items(g, sid, lid, noms):
    items, url = {}, f"/sites/{sid}/lists/{lid}/items"
    params = {"$expand": "fields($select=" + ",".join(noms) + ")", "$top": 500}
    while url:
        r = g.req("GET", url, params=params)
        params = None
        for it in r.get("value", []):
            items[str(it["fields"].get("Title"))] = (it["id"], it["fields"])
        url = r.get("@odata.nextLink")
    return items


def norm(v, typ):
    if v is None or v == "":
        return None
    if typ == "number":
        try:
            return round(float(v), 4)
        except (TypeError, ValueError):
            return None
    if typ == "date":
        return str(v)[:19].replace("Z", "")
    return str(v).strip()


def lots(liste, n=20):
    for i in range(0, len(liste), n):
        yield liste[i:i + n]


def envoyer(g, sid, lid, reqs, label):
    """Envoie par lots ; les sous-requêtes refusées pour limitation de débit (429/503/504) sont renvoyées après une pause."""
    ok, ko = 0, []
    attente = list(reqs)
    pause = 0.25
    PROGRESS("envoi", 0, len(reqs))
    for tour in range(8):
        if not attente:
            break
        retard = []
        for lot in lots(attente, 15):
            body = {"requests": [{"id": str(i), "method": r["method"], "url": r["url"], "headers": {"Content-Type": "application/json"}, "body": r["body"]} for i, r in enumerate(lot)]}
            res = g.req("POST", "/$batch", json=body)
            attente_s = 0
            for sub in res.get("responses", []):
                st = int(sub["status"])
                r = lot[int(sub["id"])]
                if 200 <= st < 300:
                    ok += 1
                elif st in (429, 503, 504):
                    retard.append(r)
                    try:
                        attente_s = max(attente_s, float((sub.get("headers") or {}).get("Retry-After", 0)))
                    except (TypeError, ValueError):
                        pass
                else:
                    ko.append(f"{r['cle']} : {st} {str(sub.get('body'))[:150]}")
            PROGRESS("envoi", ok + len(ko), len(reqs))
            if attente_s:
                time.sleep(min(60, attente_s))
            time.sleep(pause)
        if retard:
            log(f"  ... limitation SharePoint : {len(retard)} ligne(s) à renvoyer après une pause")
            time.sleep(min(60, 5 * (tour + 1)))
            pause = min(3, pause * 2)
        attente = retard
    for r in attente:
        ko.append(f"{r['cle']} : limitation de débit persistante (relance le script, il reprendra là où il s'est arrêté)")
    return ok, ko


def traiter(g, cfg, path, essai, auto):
    log(f"\n--- {path.name}")
    STATS.clear()
    PROGRESS("lecture")
    kind, rows, warn = lire_export(path)
    for w in warn:
        log("  ! " + w)
    if not kind:
        return False
    t = TYPES[kind]
    log(f"  Type : {t['label']} - {len(rows)} lignes -> liste {t['liste']}")
    STATS.update(type=t['label'], liste=t['liste'], lignes=len(rows), avert=warn)
    PROGRESS("sharepoint")
    sid = g.req("GET", f"/sites/{cfg['siteHost']}:{cfg['sitePath']}")["id"]
    lid = trouver_liste(g, sid, t["liste"])
    typ = {nom: ty for _, nom, ty in t["champs"]}
    interne = {n: n for n in typ}
    src_de = {nom: src for src, nom, _ in t["champs"]}
    if not lid:
        log(f"  La liste {t['liste']} n'existe pas.")
        STATS.update(liste_absente=True)
        if essai:
            log(f"  [essai] elle serait créée avec {len(typ) - 1} colonnes ; {len(rows)} lignes seraient ajoutées.")
            return True
        if not ask(f"  Créer la liste {t['liste']} avec {len(typ) - 1} colonnes ?", auto):
            return False
        body = {"displayName": t["liste"], "columns": [colonne_def(n, ty) for n, ty in typ.items() if n != "Title"], "list": {"template": "genericList"}}
        lid = g.req("POST", f"/sites/{sid}/lists", json=body)["id"]
        log("  Liste créée.")
    else:
        cols = g.req("GET", f"/sites/{sid}/lists/{lid}/columns", params={"$top": 500}).get("value", [])
        par_nom = {c["name"] for c in cols}
        par_aff = {str(c.get("displayName", "")).strip().lower(): c["name"] for c in cols}
        for n in typ:
            if n in par_nom:
                interne[n] = n
            elif n.lower() in par_aff:
                interne[n] = par_aff[n.lower()]
            elif src_de.get(n, "").lower() in par_aff:  # colonne créée par import Excel : nom affiché = en-tête de l'export
                interne[n] = par_aff[src_de[n].lower()]
        manque = [n for n in typ if n not in interne]
        if manque:
            log("  Colonnes absentes de la liste : " + ", ".join(manque))
            log("  Colonnes présentes : " + ", ".join(sorted(par_nom | set(par_aff)))[:600])
            if essai:
                log("  [essai] elles seraient ajoutées.")
            elif ask(f"  Essayer d'ajouter ces {len(manque)} colonnes ?", auto):
                for n in manque:
                    g.req("POST", f"/sites/{sid}/lists/{lid}/columns", json=colonne_def(n, typ[n]))
                    interne[n] = n
            if not essai:
                typ = {n: ty for n, ty in typ.items() if n in interne}
                if len(typ) <= 1:
                    log("  Aucune colonne utilisable : arrêt.")
                    return False
    PROGRESS("comparaison")
    existant = lire_items(g, sid, lid, [interne[n] for n in typ]) if lid else {}
    nouveaux, modifies, identiques = [], [], 0
    vus = set()
    for f in rows:
        cle = f["Title"]
        if cle in vus:
            continue
        vus.add(cle)
        f = {n: v for n, v in f.items() if n in typ}
        if cle not in existant:
            nouveaux.append({"cle": cle, "method": "POST", "url": f"/sites/{sid}/lists/{lid}/items", "body": {"fields": {interne[n]: v for n, v in f.items() if v is not None}}})
            continue
        iid, sp = existant[cle]
        diff = {n: v for n, v in f.items() if norm(v, typ[n]) != norm(sp.get(interne[n]), typ[n])}
        if diff:
            modifies.append({"cle": cle, "method": "PATCH", "url": f"/sites/{sid}/lists/{lid}/items/{iid}/fields", "body": {interne[n]: v for n, v in diff.items()}})
        else:
            identiques += 1
    STATS.update(nouvelles=len(nouveaux), modifiees=len(modifies), identiques=identiques)
    log(f"  Bilan : {len(nouveaux)} nouvelles, {len(modifies)} modifiées, {identiques} identiques (rien n'est supprimé).")
    if essai:
        log("  [essai] rien n'a été écrit.")
        return True
    if not (nouveaux or modifies):
        return True
    if not ask(f"  Envoyer {len(nouveaux)} créations et {len(modifies)} mises à jour ?", auto):
        return False
    ok, ko = envoyer(g, sid, lid, nouveaux + modifies, t["liste"])
    log(f"  Envoyé : {ok} OK, {len(ko)} erreur(s).")
    for e in ko[:10]:
        log("   - " + e)
    return not ko


def collecter(args, cfg):
    cibles = [Path(a) for a in args] or [HERE.parent / cfg["exportsFolder"]]
    fichiers = []
    for c in cibles:
        if c.is_dir():
            fichiers += sorted(p for p in c.glob("*.xlsx") if not p.name.startswith("~$"))
        elif c.exists():
            fichiers.append(c)
        else:
            log(f"Introuvable : {c}")
    return fichiers


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("fichiers", nargs="*")
    ap.add_argument("--essai", action="store_true", help="n'écrit rien, affiche seulement le bilan")
    ap.add_argument("--oui", action="store_true", help="répond oui à toutes les confirmations")
    ap.add_argument("--config", default=str(HERE / "sharepoint.json"))
    a = ap.parse_args()
    cfg = json.loads(Path(a.config).read_text("utf-8"))
    fichiers = collecter(a.fichiers, cfg)
    if not fichiers:
        dossier = HERE.parent / cfg["exportsFolder"]
        dossier.mkdir(exist_ok=True)
        log(f"Aucun export .xlsx trouvé. Dépose tes exports NouvelAtrium dans : {dossier}")
        return 1
    g = Graph(cfg, jeton_msal(cfg))
    bons = 0
    for p in fichiers:
        try:
            if traiter(g, cfg, p, a.essai, a.oui):
                bons += 1
                if not a.essai and p.parent.name == cfg["exportsFolder"]:
                    dest = p.parent / "traites"
                    dest.mkdir(exist_ok=True)
                    shutil.move(str(p), dest / (dt.datetime.now().strftime("%Y%m%d_%H%M%S_") + p.name))
        except Exception as e:  # on continue avec le fichier suivant
            log(f"  ERREUR : {e}")
    log(f"\nTerminé : {bons}/{len(fichiers)} fichier(s) traité(s).")
    return 0 if bons == len(fichiers) else 2


if __name__ == "__main__":
    sys.exit(main())
