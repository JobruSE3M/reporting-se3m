"""Tampon logo SE3M sur des PDF et des images.

Usage :  python tampon_se3m.py fichier1.pdf photo.jpg ...  [--coin hd|hg|bd|bg] [--taille 12] [--opacite 100]
Glisser-déposer des fichiers sur tampon_se3m.bat marche aussi. Les originaux ne sont jamais modifiés :
les copies sont écrites à côté, avec le suffixe « _SE3M ».
--taille = largeur du logo en % de la largeur de la page/image.
"""
import argparse, io, sys
from pathlib import Path
from PIL import Image

LOGO = Path(__file__).resolve().parent.parent / "web" / "logo_se3m.png"
IMG = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"}


def logo(largeur, opacite):
    im = Image.open(LOGO).convert("RGBA")
    h = max(1, round(im.height * largeur / im.width))
    im = im.resize((max(1, round(largeur)), h), Image.LANCZOS)
    if opacite < 100:
        a = im.getchannel("A").point(lambda v: int(v * opacite / 100))
        im.putalpha(a)
    return im


def pos(coin, W, H, w, h, marge):
    x = marge if coin in ("hg", "bg") else W - w - marge
    y = marge if coin in ("hg", "hd") else H - h - marge
    return round(x), round(y)


def tamponner_image(src, args):
    im = Image.open(src)
    base = im.convert("RGBA")
    lg = logo(base.width * args.taille / 100, args.opacite)
    x, y = pos(args.coin, base.width, base.height, lg.width, lg.height, base.width * 0.02)
    base.alpha_composite(lg, (x, y))
    out = src.with_name(src.stem + "_SE3M" + src.suffix)
    if src.suffix.lower() in (".jpg", ".jpeg"):
        base.convert("RGB").save(out, quality=95)
    else:
        base.save(out)
    return out


def tamponner_pdf(src, args):
    from pypdf import PdfReader, PdfWriter
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen import canvas
    rd, wr = PdfReader(str(src)), PdfWriter()
    cache = {}
    for page in rd.pages:
        W, H = float(page.mediabox.width), float(page.mediabox.height)
        rot = (page.get("/Rotate") or 0) % 360
        vw, vh = (H, W) if rot in (90, 270) else (W, H)
        lw = vw * args.taille / 100
        key = round(lw)
        if key not in cache:
            cache[key] = logo(max(lw * 4, 200), args.opacite)  # définition suffisante pour l'impression
        lg = cache[key]
        lh = lg.height * lw / lg.width
        x, y = pos(args.coin, vw, vh, lw, lh, vw * 0.02)
        buf = io.BytesIO()
        c = canvas.Canvas(buf, pagesize=(vw, vh))
        c.drawImage(ImageReader(lg), x, vh - y - lh, lw, lh, mask="auto")  # pos() part du haut ; reportlab du bas
        c.save()
        buf.seek(0)
        ov = PdfReader(buf).pages[0]
        if rot:
            page.transfer_rotation_to_content()
        page.merge_page(ov)
        wr.add_page(page)
    out = src.with_name(src.stem + "_SE3M.pdf")
    with open(out, "wb") as f:
        wr.write(f)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("fichiers", nargs="*")
    ap.add_argument("--coin", default="hd", choices=["hd", "hg", "bd", "bg"], help="hd = haut droite (défaut)")
    ap.add_argument("--taille", type=float, default=12, help="largeur du logo en %% de la page")
    ap.add_argument("--opacite", type=int, default=100)
    a = ap.parse_args()
    if not a.fichiers:
        ap.print_help()
        return 1
    ok = 0
    for f in a.fichiers:
        p = Path(f)
        try:
            if p.suffix.lower() == ".pdf":
                out = tamponner_pdf(p, a)
            elif p.suffix.lower() in IMG:
                out = tamponner_image(p, a)
            else:
                print(f"  ignoré (type non géré) : {p.name}")
                continue
            print(f"  OK : {out.name}")
            ok += 1
        except Exception as e:
            print(f"  ERREUR {p.name} : {e}")
    print(f"Terminé : {ok}/{len(a.fichiers)} fichier(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
