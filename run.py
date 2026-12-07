"""Lance le studio de reporting : python run.py  (puis http://127.0.0.1:8765)"""
import sys
import threading
import webbrowser

from server.app import serve

PORT = 8765

if __name__ == "__main__":
    reseau = "--reseau" in sys.argv
    srv = serve(PORT, reseau)
    page = sys.argv[sys.argv.index("--page") + 1] if "--page" in sys.argv else ""
    url = f"http://127.0.0.1:{PORT}/{page}"
    print(f"Studio de reporting lancé : {url}   (Ctrl+C pour arrêter)")
    if reseau:
        import socket
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(("10.255.255.255", 1)); ip = s.getsockname()[0]; s.close()
        except OSError:
            ip = socket.gethostbyname(socket.gethostname())
        print(f"MODE RÉSEAU : les collègues ouvrent  http://{ip}:{PORT}  (lecture seule ; l'édition reste sur ce PC)")
    if "--no-browser" not in sys.argv:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("Arrêt.")
