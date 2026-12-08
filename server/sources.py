"""Lecture des fichiers Excel/CSV + détection automatique des tableaux et types de colonnes."""
import csv
import warnings
import datetime as dt
import io
import json
import math
import re
from pathlib import Path

import numpy as np
import openpyxl
import pandas as pd
from openpyxl.utils import get_column_letter, range_boundaries

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
EXT = {".xlsx", ".xlsm", ".xls", ".csv"}
MAX_ROWS = 100_000
_cache = {}
warnings.filterwarnings("ignore", message="Parsing dates")
warnings.filterwarnings("ignore", message=".*dayfirst.*")


def settings():
    p = ROOT / "settings.json"
    return json.loads(p.read_text("utf-8")) if p.exists() else {"folders": []}


def roots():
    return [DATA] + [Path(f).expanduser() for f in settings().get("folders", [])]


SP_PREFIX = "0:SharePoint/"


def _virt(sid):
    """Nom de la liste SharePoint si l'identifiant désigne une liste lue en direct (sans fichier), sinon None."""
    if sid.startswith(SP_PREFIX) and sid.lower().endswith(".xlsx"):
        nom = sid[len(SP_PREFIX):-5]
        try:
            from . import sharepoint as sp
            if nom in sp.CATALOGUE:
                return nom
        except Exception:  # noqa
            pass
    return None


def _virt_stamp(nom):
    from . import sharepoint as sp
    return sp.lue(nom)[0]


def _virt_sheets(nom):
    from . import sharepoint as sp
    df = sp.lue(nom)[1]
    rows = [list(df.columns)] + [[None if _isnull(v) else v for v in r] for r in df.itertuples(index=False, name=None)]
    return {"Sheet1": pd.DataFrame(rows, dtype=object)}


def list_sources():
    out = []
    try:
        from . import sharepoint as sp
        if sp.token():
            out += [{"id": f"{SP_PREFIX}{n}.xlsx", "name": n, "group": "Listes SharePoint"} for n in sp.CATALOGUE]
    except Exception:  # noqa
        pass
    for i, r in enumerate(roots()):
        if not r.exists():
            continue
        n = 0
        for p in sorted(r.rglob("*")):
            if p.is_file() and p.suffix.lower() in EXT and not p.name.startswith("~$"):
                if i == 0 and p.relative_to(r).parts[0] == "SharePoint":
                    continue  # anciennes copies de listes : remplacées par la lecture directe
                out.append({"id": f"{i}:{p.relative_to(r).as_posix()}", "name": p.name,
                            "group": "Importés" if i == 0 else str(r)})
                n += 1
                if n >= 500:
                    break
    return out


def resolve(sid):
    i, rel = sid.split(":", 1)
    r = roots()[int(i)].resolve()
    p = (r / rel).resolve()
    if r not in p.parents:
        raise ValueError("chemin interdit")
    return p


def _isnull(v):
    if v is None:
        return True
    if isinstance(v, str):
        return not v.strip()
    try:
        return bool(pd.isna(v))
    except (TypeError, ValueError):
        return False


def _num(v):
    if isinstance(v, bool):
        raise ValueError
    if isinstance(v, (int, float, np.number)):
        return float(v)
    s = str(v).replace("\u202f", "").replace("\xa0", "").replace(" ", "").replace(",", ".").rstrip("%")
    return float(s)


DATE_RE = re.compile(r"^\d{1,4}[/\-.]\d{1,2}[/\-.]\d{1,4}")
DUR_RE = re.compile(r"^\s*(\d+)\s*:\s*(\d{1,2})(?::(\d{1,2}))?\s*$")
DUR2_RE = re.compile(r"^\s*(?:(\d+)\s*h\s*(\d{1,2})?\s*(?:min|mn|m)?|(\d+)\s*(?:min|mn))\s*$", re.I)
PCT_RE = re.compile(r"^\s*-?\d+([.,]\d+)?\s*%\s*$")
MONTHS = {"janv": 1, "janvier": 1, "jan": 1, "january": 1, "fev": 2, "fév": 2, "févr": 2, "fevr": 2, "février": 2, "fevrier": 2,
          "feb": 2, "february": 2, "mars": 3, "mar": 3, "march": 3, "avr": 4, "avril": 4, "apr": 4, "april": 4, "mai": 5,
          "may": 5, "juin": 6, "jun": 6, "june": 6, "juil": 7, "juillet": 7, "jul": 7, "july": 7, "août": 8, "aout": 8,
          "aug": 8, "august": 8, "sept": 9, "sep": 9, "septembre": 9, "september": 9, "oct": 10, "octobre": 10,
          "october": 10, "nov": 11, "novembre": 11, "november": 11, "déc": 12, "dec": 12, "décembre": 12,
          "decembre": 12, "december": 12}
MONTH_RE = re.compile(r"^([a-zéûèô]+)\.?[\s\-/]*(\d{2}|\d{4})$", re.I)
MY_RE = re.compile(r"^(\d{1,2})[/\-.](\d{4})$")
KIND_TYPE = {"number": "numeric", "duration": "numeric", "percent": "numeric",
             "date": "date", "date_mdy": "date", "month": "date", "text": "text"}


def _dur(v):
    """Durée -> heures décimales (heure Excel 0:30, 1h30, 45 min, timedelta...)."""
    if isinstance(v, dt.time):
        return v.hour + v.minute / 60 + v.second / 3600
    if isinstance(v, dt.timedelta):
        return v.total_seconds() / 3600
    if isinstance(v, (dt.datetime, pd.Timestamp)):
        t = pd.Timestamp(v)
        if t.year <= 1900:  # durée > 24 h lue comme une date par Excel
            return (t - pd.Timestamp("1899-12-31")).total_seconds() / 3600
        raise ValueError
    if isinstance(v, (int, float, np.number)) and not isinstance(v, bool):
        return float(v) * 24 if 0 <= float(v) < 1 else float(v)  # fraction de jour
    s = str(v)
    m = DUR_RE.match(s)
    if m:
        return int(m.group(1)) + int(m.group(2)) / 60 + int(m.group(3) or 0) / 3600
    m = DUR2_RE.match(s)
    if m:
        return int(m.group(1) or 0) + int(m.group(2) or 0) / 60 + int(m.group(3) or 0) / 60
    return float(s.replace(",", "."))


def _pct(v):
    if isinstance(v, str):
        return float(v.strip().rstrip("%").replace(",", ".")) / 100 if v.strip().endswith("%") else _num(v)
    return _num(v)


def _month(v):
    s = str(v).strip().lower()
    m = MONTH_RE.match(s)
    if m and m.group(1) in MONTHS:
        y = int(m.group(2))
        return pd.Timestamp(y + 2000 if y < 100 else y, MONTHS[m.group(1)], 1)
    m = MY_RE.match(s)
    if m and 1 <= int(m.group(1)) <= 12:
        return pd.Timestamp(int(m.group(2)), int(m.group(1)), 1)
    raise ValueError


def _date(v, dayfirst=True):
    if isinstance(v, (dt.datetime, dt.date, pd.Timestamp)):
        return pd.Timestamp(v)
    if isinstance(v, (int, float, np.number)) and not isinstance(v, bool):
        return pd.Timestamp("1899-12-30") + pd.to_timedelta(float(v), "D")
    try:
        return _month(v)
    except ValueError:
        pass
    t = pd.to_datetime(str(v), dayfirst=dayfirst, errors="raise")
    if pd.isna(t):
        raise ValueError
    return t


CONV = {"number": _num, "duration": _dur, "percent": _pct, "month": _month,
        "date": lambda v: _date(v, True), "date_mdy": lambda v: _date(v, False)}


def _fmt_dates(ts):
    has_time = any(t is not None and (t.hour or t.minute) for t in ts)
    f = "%Y-%m-%dT%H:%M" if has_time else "%Y-%m-%d"
    return [None if t is None else t.strftime(f) for t in ts]


def _convert_dates(values, dayfirst):
    out = [None] * len(values)
    idx, strs = [], []
    for i, v in enumerate(values):
        if _isnull(v):
            continue
        if isinstance(v, (dt.datetime, dt.date, pd.Timestamp)):
            out[i] = pd.Timestamp(v)
        elif isinstance(v, (int, float, np.number)) and not isinstance(v, bool):
            try:
                out[i] = _date(v)
            except Exception:  # noqa
                pass
        else:
            idx.append(i)
            strs.append(str(v).strip())
    if strs:
        try:
            parsed = pd.to_datetime(pd.Series(strs), dayfirst=dayfirst, errors="coerce", format="mixed")
        except (TypeError, ValueError):
            parsed = pd.to_datetime(pd.Series(strs), dayfirst=dayfirst, errors="coerce")
        for i, t in zip(idx, parsed):
            out[i] = None if pd.isna(t) else t
    return out


def convert(values, kind):
    """Convertit une colonne brute vers le type demandé (échec -> None)."""
    if kind == "text":
        return [None if _isnull(v) else str(v).strip() for v in values]
    if kind in ("date", "date_mdy"):
        return _fmt_dates(_convert_dates(values, kind != "date_mdy"))
    f = CONV[kind]
    out = []
    for v in values:
        if _isnull(v):
            out.append(None)
            continue
        try:
            x = f(v)
            if KIND_TYPE[kind] == "numeric" and (math.isnan(x) or math.isinf(x)):
                x = None
            out.append(x)
        except (ValueError, TypeError, OverflowError):
            out.append(None)
    if KIND_TYPE[kind] == "date":
        return _fmt_dates(out)
    return out


def detect(values):
    """Format d'une colonne : number | duration | percent | date | month | text.
    Règle : le type est retenu si la MAJORITÉ (> 50 %) des cellules non vides le respecte (vides ignorées)."""
    nn = [v for v in values if not _isnull(v)]
    if not nn:
        return "text"
    if len(nn) > 400:  # échantillon : suffisant pour décider, et rapide
        step = len(nn) / 400
        nn = [nn[int(i * step)] for i in range(400)]
    n = len(nn)
    sc = {"duration": 0, "percent": 0, "number": 0, "month": 0, "date": 0}
    for v in nn:
        if isinstance(v, (dt.time, dt.timedelta)):
            sc["duration"] += 1
            continue
        if isinstance(v, (dt.datetime, dt.date, pd.Timestamp)):
            sc["duration" if pd.Timestamp(v).year <= 1900 else "date"] += 1
            continue
        if isinstance(v, bool):
            continue
        if isinstance(v, (int, float, np.number)):
            sc["number"] += 1
            continue
        t = str(v).strip()
        if PCT_RE.match(t):
            sc["percent"] += 1
            continue
        if DUR_RE.match(t) or DUR2_RE.match(t):
            sc["duration"] += 1
            continue
        try:
            _num(t)
            sc["number"] += 1
            continue
        except (ValueError, TypeError):
            pass
        try:
            _month(t)
            sc["month"] += 1
            continue
        except ValueError:
            pass
        if DATE_RE.match(t):
            try:
                _date(t, True)
                sc["date"] += 1
            except Exception:  # noqa
                pass
    best = max(("duration", "percent", "number", "month", "date"), key=lambda k: (sc[k], -("duration percent number month date".split().index(k))))
    return best if sc[best] > n / 2 else "text"


def _bands(df):
    """Découpe une feuille brute en tableaux séparés par des lignes vides."""
    mask = df.notna().any(axis=1).tolist()
    res, start = [], None
    for i, m in enumerate(mask + [False]):
        if m and start is None:
            start = i
        if not m and start is not None:
            res.append(df.iloc[start:i])
            start = None
    return res


def _unique(names):
    out, seen = [], {}
    for n in names:
        if n in seen:
            seen[n] += 1
            n = f"{n}_{seen[n]}"
        else:
            seen[n] = 1
        out.append(n)
    return out


def _build(sheetdf, cols, hdr0, end0):
    """Tableau lu à partir de la ligne d'en-têtes hdr0 (0-based) jusqu'à end0, colonnes cols."""
    if hdr0 < 0 or hdr0 > end0:
        return None
    sub = sheetdf.loc[hdr0:end0, cols]
    if len(sub) < 2:
        return None
    above = sheetdf.loc[hdr0 - 1] if hdr0 > 0 else None
    names = []
    for c in cols:
        h = sub.iloc[0][c]
        if not _isnull(h):
            names.append(str(h).strip())
        elif above is not None and isinstance(above[c], str) and above[c].strip():
            names.append(above[c].strip())
        else:
            names.append(f"Colonne {get_column_letter(int(c) + 1)}")
    names = _unique(names)
    body = sub.iloc[1:].head(MAX_ROWS)
    raw = {n: body[c].tolist() for n, c in zip(names, cols)}
    return {"raw": raw, "auto": {n: detect(v) for n, v in raw.items()}, "n": len(body), "conv": {}}


def _auto_hdr(band):
    """Ligne d'en-têtes automatique : 1re ligne bien remplie du bloc (les lignes de titre au-dessus sont ignorées)."""
    nn = band.notna().sum(axis=1).tolist()
    mx = max(nn) if nn else 0
    h = next((i for i, v in enumerate(nn) if v >= max(2, 0.5 * mx)), 0) if mx >= 2 else 0
    return int(band.index[h])


def _read_csv(p):
    """CSV tolérant : encodage et séparateur détectés, lignes de longueurs différentes acceptées."""
    text = None
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            text = p.read_text(encoding=enc)
            break
        except UnicodeDecodeError:
            continue
    sample = text[:20000]
    delim = max(";,\t|", key=sample.count)
    rows = list(csv.reader(io.StringIO(text), delimiter=delim))
    w = max((len(r) for r in rows), default=0)
    df = pd.DataFrame([r + [""] * (w - len(r)) for r in rows], dtype=object)
    return df.replace("", np.nan)


def _read_xlsx(p):
    """xlsx/xlsm via openpyxl : feuilles + tableaux Excel natifs (nom et plage)."""
    wb = openpyxl.load_workbook(p, data_only=True)
    sheets, natives = {}, {}
    for ws in wb.worksheets:
        rows = []
        for i, r in enumerate(ws.iter_rows(values_only=True)):
            if i >= 200000:
                break
            rows.append(list(r))
        sheets[ws.title] = pd.DataFrame(rows, dtype=object) if rows else pd.DataFrame()
        natives[ws.title] = [(t.displayName, t.ref) for t in ws.tables.values()]
    wb.close()
    return sheets, natives


_diag = {}


def _key(sid):
    v = _virt(sid)
    if v:
        return ("sp", v, _virt_stamp(v))
    p = resolve(sid)
    return (str(p), p.stat().st_mtime)


def load(sid):
    v = _virt(sid)
    key = _key(sid)
    if key in _cache:
        return _cache[key]
    natives = {}
    try:
        if v:
            sheets = _virt_sheets(v)
        elif (p := resolve(sid)).suffix.lower() == ".csv":
            sheets = {"CSV": _read_csv(p)}
        elif p.suffix.lower() in (".xlsx", ".xlsm"):
            sheets, natives = _read_xlsx(p)
        else:
            sheets = pd.read_excel(p, sheet_name=None, header=None)
    except ImportError as e:
        raise ValueError("Lecture impossible : module manquant (" + str(e) + "). Lance : pip install -r requirements.txt")
    except Exception as e:  # fichier abîmé, protégé par mot de passe, mauvais format...
        raise ValueError(f"Fichier illisible ({type(e).__name__}) : {e}")
    tables, diag = {}, []
    for sh, df in sheets.items():
        if df is None or df.empty:
            diag.append(f"Feuille « {sh} » : vide")
            continue
        orig = df.copy()
        found = []  # (role, n, label, cols, hdr0, end0)
        for name, ref in natives.get(sh, []):  # 1) tableaux Excel natifs : plage exacte, nom Excel
            try:
                c0, r0, c1, r1 = range_boundaries(ref)
            except Exception:  # noqa
                continue
            cols = list(range(c0 - 1, c1))
            cols = [c for c in cols if c in df.columns]
            b = _build(df, cols, r0 - 1, r1 - 1)
            if b:
                found.append(("native", b["n"], name, cols, r0 - 1, r1 - 1, b))
                df.loc[r0 - 1:r1 - 1, cols] = np.nan
        bands = []
        for band in _bands(df):  # 2) blocs de cellules séparés par des lignes vides
            band = band.dropna(axis=1, how="all")
            if len(band) < 2:
                continue
            cols, hdr0, end0 = list(band.columns), _auto_hdr(band), int(band.index[-1])
            body = df.loc[hdr0:end0, cols]
            cols = [c for c in cols if body[c].notna().any()]  # colonnes vides sous l'en-tête : écartées
            b = _build(df, cols, hdr0, end0) if cols else None
            if b:
                bands.append((b["n"], cols, hdr0, end0, b))
        bands.sort(key=lambda x: -x[0])
        big = bands[0][0] if bands else 0
        for n, cols, hdr0, end0, b in bands:
            main = not natives.get(sh) and n >= max(3, 0.25 * big)
            title = None  # titre = cellule seule, 1re colonne du bloc, juste au-dessus de l'en-tête
            for r in (hdr0 - 1, hdr0 - 2):
                if r >= 0:
                    row = orig.loc[r].dropna()
                    if len(row) == 1 and isinstance(row.iloc[0], str) and row.index[0] == cols[0]:
                        title = row.iloc[0].strip()
                        break
            found.append(("main" if main else "zone", n, title, cols, hdr0, end0, b))
        k_main = sum(1 for f in found if f[0] == "main")
        k = 0
        for role, n, label, cols, hdr0, end0, b0 in found:
            if role != "native" and not label:
                k += 1
                label = sh if (role == "main" and k_main == 1 and not natives.get(sh)) else f"{sh} – {'zone' if role == 'zone' else 'tableau'} {k}"
            base, i = label, 1
            while label in tables:
                i += 1
                label = f"{base} ({i})"
            tables[label] = {"id": label, "sheet": sh, "role": role, "sheetdf": orig, "cols": cols, "end": end0,
                             "auto_hdr0": hdr0, "builds": {hdr0: b0}}
        diag.append(f"Feuille « {sh} » : {len(orig)} lignes, " + (f"{len(found)} tableau(x) détecté(s)" if found else "aucun tableau (il faut au moins une ligne d'en-tête + une ligne de données)"))
    # ordre : tableaux Excel, tableaux principaux, zones secondaires
    order = {"native": 0, "main": 1, "zone": 2}
    tables = dict(sorted(tables.items(), key=lambda kv: order[kv[1]["role"]]))
    while len(_cache) >= 4:
        _cache.pop(next(iter(_cache)))
    _cache[key] = tables
    _diag[key] = diag
    return tables


def diag(sid):
    load(sid)
    return _diag.get(_key(sid), [])


def _B(t, hdr):
    """Contenu du tableau (ligne d'en-têtes automatique ou forcée, numérotée comme dans Excel)."""
    try:
        h0 = int(hdr) - 1 if hdr else t["auto_hdr0"]
    except (TypeError, ValueError):
        h0 = t["auto_hdr0"]
    if h0 not in t["builds"]:
        b = _build(t["sheetdf"], t["cols"], h0, t["end"])
        if b is None:
            raise ValueError(f"Ligne d'en-têtes {h0 + 1} invalide pour « {t['id']} » (il faut au moins une ligne de données dessous)")
        t["builds"][h0] = b
    return t["builds"][h0], h0


def _kind(t, c, over):
    k = (over or {}).get(c)
    return k if k in KIND_TYPE else t["auto"][c]


def meta(sid, over=None, hdr=None):
    out = []
    for t in load(sid).values():
        o = (over or {}).get(t["id"], {})
        b, h0 = _B(t, (hdr or {}).get(t["id"]))
        cols = []
        for c in b["raw"]:
            k = _kind(b, c, o)
            cols.append({"name": c, "type": KIND_TYPE[k], "kind": k, "auto": b["auto"][c]})
        out.append({"id": t["id"], "sheet": t["sheet"], "role": t["role"], "n": b["n"], "cols": cols,
                    "hdr": h0 + 1, "autoHdr": t["auto_hdr0"] + 1})
    return out


def table(sid, tid, over=None, hdr=None):
    t = load(sid).get(tid)
    if t is None:
        raise ValueError(f"Tableau introuvable : « {tid} ». Rechoisis le tableau du bloc (la détection a pu changer).")
    b, _ = _B(t, (hdr or {}).get(tid))
    o = (over or {}).get(tid, {})
    columns, types = {}, {}
    for c, raw in b["raw"].items():
        k = _kind(b, c, o)
        if (c, k) not in b["conv"]:
            b["conv"][(c, k)] = convert(raw, k)
        columns[c], types[c] = b["conv"][(c, k)], KIND_TYPE[k]
    return {"columns": columns, "types": types, "n": b["n"]}
