"""로컬 웹 프로그램. python -m handfont 로 실행."""
import base64
import io
import json
import secrets
import threading
from pathlib import Path
from urllib.parse import quote

import cv2
import numpy as np
from flask import Flask, Response, abort, jsonify, redirect, request, send_file, send_from_directory

from . import charset, fontbuild, scan, template
from .store import CHARS, LINES, Store

HERE = Path(__file__).parent


def create_app(data_dir, lan=(), port=5177):
    app = Flask(__name__, static_folder=None)
    app.config["MAX_CONTENT_LENGTH"] = 300 * 1024 * 1024
    store = Store(data_dir)
    job = dict(state="idle", progress=0., error="", name="", rev=-1)
    keyfile = store.root / "key.txt"
    if not keyfile.exists():
        keyfile.write_text(secrets.token_urlsafe(9), "utf8")
    key = keyfile.read_text("utf8").strip()
    gate = threading.Lock()

    def local():
        return request.remote_addr in ("127.0.0.1", "::1")

    @app.before_request
    def guard():
        # 다른 웹사이트가 몰래 조작하지 못하게 주소를 확인하고, 다른 기기는 열쇠가 있어야 들어온다.
        host = request.host.rsplit(":", 1)[0]
        if host not in ("127.0.0.1", "localhost", *lan):
            abort(403)
        origin = request.headers.get("Origin")
        if request.method != "GET" and origin and origin.split("//")[-1] != request.host:
            abort(403)
        if local():
            return None
        given = request.args.get("k") or ""
        if given and secrets.compare_digest(given.encode(), key.encode()):
            res = redirect(request.path)
            res.set_cookie("k", key, max_age=180 * 86400, httponly=True, samesite="Strict")
            return res
        if not secrets.compare_digest(request.cookies.get("k", "").encode(), key.encode()):
            return Response("PC 화면에 나온 주소나 QR 코드로 들어와 주세요.", 403, mimetype="text/plain; charset=utf-8")
        return None

    @app.errorhandler(ValueError)
    def bad(e):
        return jsonify(error=str(e)), 400

    def cell(cid):
        if cid not in store.meta["cells"]:
            abort(404)
        return cid

    @app.get("/")
    def index():
        return send_from_directory(HERE / "static", "index.html")

    @app.get("/template.pdf")
    def tpl():
        return send_file(io.BytesIO(template.build()), "application/pdf", download_name="손글씨_양식.pdf")

    @app.get("/api/state")
    def state():
        fresh = job["state"] == "done" and job["rev"] == store.rev
        return jsonify(**store.state(), font=dict(job, fresh=fresh), w=scan.W, h=scan.H)

    @app.post("/api/upload")
    def upload():
        res = []
        for f in request.files.getlist("files"):
            try:
                res += store.add_scan(f.read(), f.filename or "")
            except scan.ScanError as e:
                res.append(dict(ok=False, message=f"{f.filename}: {e}"))
        return jsonify(results=res)

    @app.get("/cell/<cid>.png")
    def cell_png(cid):
        ink, lab = store.get(cell(cid))
        col = np.array([[0, 0, 0], [40, 60, 214], [196, 108, 24], [70, 138, 34]], np.uint8)      # BGR
        if not charset.split(CHARS[cid]):
            col[1] = (51, 36, 29)
        a = np.dstack([col[lab], (np.where(lab > 0, np.maximum(ink, .5), ink * .25) * 255).astype(np.uint8)])
        r = Response(cv2.imencode(".png", a)[1].tobytes(), mimetype="image/png")
        r.headers["Cache-Control"] = "no-store"
        return r

    @app.get("/api/cell/<cid>")
    def cell_get(cid):
        ink, lab = store.get(cell(cid))
        b = lambda a: base64.b64encode(a.astype(np.uint8).tobytes()).decode()
        return jsonify(ink=b(ink * 255), lab=b(lab), w=lab.shape[1], h=lab.shape[0])

    @app.post("/api/cell/<cid>")
    def cell_post(cid):
        cell(cid)
        d = request.get_json()
        act = d.get("action")
        if act == "labels":
            raw = np.frombuffer(base64.b64decode(d["lab"]), np.uint8)
            if raw.size != scan.W * scan.H:
                raise ValueError("이름표 크기가 맞지 않습니다.")
            store.set_labels(cid, raw.reshape(scan.H, scan.W).copy())
        elif act == "auto":
            store.resegment(cid)
        elif act in ("off", "on"):
            store.flag(cid, off=act == "off")
        elif act == "ok":
            store.flag(cid, ok=True, doubt=0)
        else:
            raise ValueError("알 수 없는 동작입니다.")
        return jsonify(ok=True)

    @app.post("/api/build")
    def build():
        info = fontbuild.clean_info(request.get_json())
        store.set_info(info)
        name = info["name"]
        with gate:
            if job["state"] == "running":
                return jsonify(ok=True)
            if not store.meta["cells"] and not any(ln["ok"] for ln in store.lines.values()):
                raise ValueError("먼저 글씨를 써 주세요.")
            job.update(state="running", progress=0., error="", name=name, rev=store.rev)

        def run():
            try:
                data, n = fontbuild.build(store.kit(), info, lambda p: job.update(progress=round(p, 3)))
                (store.root / "font.ttf").write_bytes(data)
                job.update(state="done", count=n, size=len(data))
            except Exception as e:
                app.logger.exception("폰트 만들기 실패")
                job.update(state="error", error=str(e))
        threading.Thread(target=run, daemon=True).start()
        return jsonify(ok=True)

    @app.get("/font.ttf")
    def font():
        p = store.root / "font.ttf"
        if not p.exists():
            abort(404)
        r = send_file(p.resolve(), "font/ttf", download_name=f"{job['name'] or '내 손글씨'}.ttf",
                      as_attachment="dl" in request.args)
        r.headers["Cache-Control"] = "no-store"
        return r

    # ---- 화면에 쓰기 ----
    def line(lid, saved=True):
        if lid not in LINES or (saved and lid not in store.lines):
            abort(404)
        return lid

    def pen_data(d):
        """브라우저가 보낸 획을 검사해서 배열로 바꾼다."""
        st = d.get("strokes")
        if not isinstance(st, list) or not 0 < len(st) <= 800 or sum(map(len, st)) > 200000:
            raise ValueError("쓴 글씨가 없습니다.")
        out = [np.array(q, float) for q in st if q]
        if any(q.ndim != 2 or q.shape[1] != 3 or not np.isfinite(q).all() for q in out):
            raise ValueError("획 자료가 잘못되었습니다.")
        return out

    @app.get("/export.json")
    def export():
        body = json.dumps(store.export(), ensure_ascii=False)
        return Response(body, mimetype="application/json", headers={"Content-Disposition": "attachment; filename*=UTF-8''" + quote("내손글씨.json")})

    @app.get("/api/lines")
    def line_list():
        return jsonify(**store.line_list(), font=dict(job, fresh=job["state"] == "done" and job["rev"] == store.rev))

    @app.get("/api/line/<lid>")
    def line_get(lid):
        return jsonify(store.lines[line(lid)])

    @app.post("/api/line/<lid>")
    def line_post(lid):
        d = request.get_json()
        act = d.get("action")
        if act == "write":
            return jsonify(store.write_line(line(lid, False), pen_data(d), float(d["w"]), float(d["h"]), d.get("cells")))
        if act == "edit":
            return jsonify(store.edit_line(line(lid), d["atoms"], d["src"], d["lab"], d.get("ok")))
        if act == "rewrite":
            return jsonify(store.rewrite(line(lid), int(d["k"]), pen_data(d)))
        if act == "clear":
            store.clear_line(line(lid, False))
            return jsonify(ok=True)
        raise ValueError("알 수 없는 동작입니다.")

    @app.post("/api/opts")
    def opts():
        d = request.get_json()
        store.set_opts(float(d.get("width", 46)), d.get("paper", True))
        return jsonify(ok=True)

    @app.get("/api/where")
    def where():
        """태블릿에서 열 주소. 이 PC에서 볼 때만 알려 준다."""
        if not local() or not lan:
            return jsonify(urls=[])
        return jsonify(urls=[f"http://{ip}:{port}/?k={key}" for ip in lan])

    @app.get("/qr/<int:n>.png")
    def qr(n):
        if not local() or n >= len(lan):
            abort(404)
        im = cv2.QRCodeEncoder.create().encode(f"http://{lan[n]}:{port}/?k={key}")
        im = cv2.resize(cv2.copyMakeBorder(im, 3, 3, 3, 3, cv2.BORDER_CONSTANT, value=255), None, fx=6, fy=6, interpolation=cv2.INTER_NEAREST)
        return Response(cv2.imencode(".png", im)[1].tobytes(), mimetype="image/png")

    return app
