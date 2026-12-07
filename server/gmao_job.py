"""Envoi des exports NouvelAtrium vers SharePoint depuis l'interface web (barre de progression)."""
import datetime as dt
import shutil
import threading
import uuid
from pathlib import Path

from . import sharepoint as sp

ROOT = Path(__file__).resolve().parent.parent
DEPOT = ROOT / "exports_gmao" / "_envoi"
TRAITES = ROOT / "exports_gmao" / "traites"
JOBS = {}


def deposer(name, data):
    DEPOT.mkdir(parents=True, exist_ok=True)
    safe = "".join(c if c.isalnum() or c in "-_. ()" else "_" for c in Path(name).name) or "export.xlsx"
    p = DEPOT / f"{uuid.uuid4().hex[:6]}_{safe}"
    p.write_bytes(data)
    return p


def lancer(path, essai):
    """Démarre un traitement en arrière-plan ; renvoie l'id du job à interroger."""
    jid = uuid.uuid4().hex[:10]
    job = {"id": jid, "file": Path(path).name, "essai": essai, "phase": "attente", "done": 0, "total": 0, "log": [], "stats": {}, "state": "run", "error": None}
    JOBS[jid] = job
    threading.Thread(target=_run, args=(job, Path(path)), daemon=True).start()
    return jid


def _run(job, path):
    try:
        if not sp.token():
            raise PermissionError("Non connecté à SharePoint : clique sur « Se connecter ».")
        m = sp.gmao()
        m.log = lambda *a: job["log"].append(" ".join(str(x) for x in a))

        def prog(phase, done=0, total=0):
            job.update(phase=phase, done=done, total=total)
        m.PROGRESS = prog
        cfg = sp.cfg()
        g = m.Graph(cfg, lambda: sp.token() or (_ for _ in ()).throw(PermissionError("Connexion expirée")))
        if not job["essai"]:
            # le bilan de l'essai est refait ici : on refuse d'écrire dans une liste absente
            m.traiter(g, cfg, path, True, True)
            if m.STATS.get("liste_absente"):
                raise RuntimeError(f"La liste {m.STATS.get('liste', '')} n'existe pas dans SharePoint : crée-la à partir du modèle (dossier modeles_listes).")
        ok = m.traiter(g, cfg, path, job["essai"], True)
        job["stats"] = dict(m.STATS)
        if not ok:
            raise RuntimeError("Fichier non reconnu ou envoi incomplet : " + (job["log"][-1].strip() if job["log"] else ""))
        if not job["essai"]:
            TRAITES.mkdir(parents=True, exist_ok=True)
            shutil.move(str(path), TRAITES / (dt.datetime.now().strftime("%Y%m%d_%H%M%S_") + path.name))
        job["phase"] = "fin"
        job["state"] = "ok"
    except Exception as e:  # noqa
        job["state"] = "erreur"
        job["error"] = str(e)
        try:
            job["stats"] = dict(m.STATS)
        except Exception:
            pass


def etat(jid):
    j = JOBS.get(jid)
    return j and {k: v for k, v in j.items() if k != "log"} | {"log": j["log"][-25:]}
