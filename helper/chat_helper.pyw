import json, os, re, shutil, subprocess, threading, tempfile
from pathlib import Path
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlsplit
from concurrent.futures import ThreadPoolExecutor

ROOT = Path(__file__).resolve().parent
CACHE = Path(os.environ.get("LOCALAPPDATA", str(ROOT))) / "VCRMultiViewer" / "chat"
CACHE.mkdir(parents=True, exist_ok=True)
ORIGIN = "https://ray845-jp.github.io"
jobs = {}
lock = threading.Lock()
pool = ThreadPoolExecutor(max_workers=2)
metadata_pool = ThreadPoolExecutor(max_workers=2)
metadata_jobs = {}

def executable(name):
    for p in (ROOT / name, ROOT.parent / name):
        if p.is_file(): return str(p)
    found = shutil.which(name)
    if found: return found
    raise RuntimeError(name + " が見つかりません。helper フォルダに配置してください。")

def run(platform, vid, key):
    try:
        with tempfile.TemporaryDirectory() as tmp:
            if platform == "youtube":
                cmd = [executable("yt-dlp.exe"), "--ignore-config", "--skip-download", "--write-subs", "--sub-langs", "live_chat", "-o", "chat.%(ext)s", "https://www.youtube.com/watch?v="+vid]
            else:
                cmd = [executable("TwitchDownloaderCLI.exe"), "chatdownload", "--id", vid, "-o", "chat.json"]
            p = subprocess.run(cmd, cwd=tmp, capture_output=True, timeout=3600, creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
            if p.returncode: raise RuntimeError("取得失敗: "+p.stderr.decode("utf-8",errors="replace")[-600:])
            files = list(Path(tmp).glob("*.json"))
            if not files: raise RuntimeError("チャットデータがありません")
            raw = files[0].read_text(encoding="utf-8-sig")
            if platform == "twitch" and not json.loads(raw).get("comments"):
                raise RuntimeError("チャットがありません")
            # Preserve original fragments and emote IDs, not just flattened text.
            dest = CACHE / (key+".json")
            temp = dest.with_suffix(".tmp")
            temp.write_text(raw,encoding="utf-8")
            temp.replace(dest)
        with lock: jobs[key] = {"status":"ready"}
    except Exception as e:
        with lock: jobs[key] = {"status":"error","error":str(e)}

def fetch_metadata(platform, vid, key):
    try:
        url = ("https://www.youtube.com/watch?v=" if platform == "youtube" else "https://www.twitch.tv/videos/") + vid
        cmd = [executable("yt-dlp.exe"), "--ignore-config", "--no-playlist", "--skip-download", "--ignore-no-formats-error", "--encoding", "utf-8", "--print", "%(uploader,channel)j", url]
        p = subprocess.run(cmd, capture_output=True, timeout=75, creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        name = ""
        for line in p.stdout.decode("utf-8", errors="replace").splitlines():
            try:
                value = json.loads(line)
                if isinstance(value, str) and value.strip() and value not in ("NA", "None"):
                    name = value.strip()[:160]
                    break
            except ValueError:
                pass
        if not name:
            raise RuntimeError("配信者名を取得できません")
        with lock:
            metadata_jobs[key] = {"status":"ready","name":name}
    except Exception:
        with lock:
            metadata_jobs[key] = {"status":"error"}

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def reply(self, data, code=200):
        body=json.dumps(data,ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Access-Control-Allow-Origin",ORIGIN)
        self.send_header("Vary","Origin")
        self.send_header("Content-Type","application/json; charset=utf-8")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def allowed(self):
        return self.headers.get("Origin")==ORIGIN and self.headers.get("Host")=="127.0.0.1:18765"
    def do_OPTIONS(self):
        if not self.allowed(): return self.reply({},403)
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin",ORIGIN)
        self.send_header("Access-Control-Allow-Methods","GET, OPTIONS")
        self.send_header("Access-Control-Allow-Private-Network","true")
        self.end_headers()
    def do_GET(self):
        if not self.allowed(): return self.reply({},403)
        path=urlsplit(self.path).path
        if path=="/health": return self.reply({"status":"ok"})
        meta = re.fullmatch(r"/metadata/(youtube|twitch)/([A-Za-z0-9_-]+)", path)
        if meta:
            platform,vid = meta.groups()
            if not re.fullmatch(r"[A-Za-z0-9_-]{11}" if platform=="youtube" else r"[0-9]{1,20}",vid): return self.reply({},400)
            key=platform+"-"+vid
            with lock:
                if key not in metadata_jobs:
                    metadata_jobs[key]={"status":"loading"}
                    metadata_pool.submit(fetch_metadata,platform,vid,key)
                result=metadata_jobs[key].copy()
            return self.reply(result)
        cached = re.fullmatch(r"/cached-chat/(youtube|twitch)/([A-Za-z0-9_-]+)",path)
        if cached:
            platform,vid=cached.groups()
            if not re.fullmatch(r"[A-Za-z0-9_-]{11}" if platform=="youtube" else r"[0-9]{1,20}",vid): return self.reply({},400)
            dest=CACHE/(platform+"-"+vid+".json")
            if not dest.exists(): return self.reply({"status":"missing"},404)
            return self.reply({"status":"ready","raw":dest.read_text(encoding="utf-8")})
        m=re.fullmatch(r"/chat/(youtube|twitch)/([A-Za-z0-9_-]+)",path)
        if not m: return self.reply({},404)
        platform,vid=m.groups()
        if not re.fullmatch(r"[A-Za-z0-9_-]{11}" if platform=="youtube" else r"[0-9]{1,20}",vid): return self.reply({},400)
        key=platform+"-"+vid
        dest=CACHE/(key+".json")
        if dest.exists(): return self.reply({"status":"ready","raw":dest.read_text(encoding="utf-8")})
        with lock:
            if key not in jobs:
                jobs[key]={"status":"loading"}
                pool.submit(run,platform,vid,key)
            result=jobs[key].copy()
            if result["status"]=="error": jobs.pop(key,None)
        self.reply(result)

if __name__=="__main__":
    import tkinter as tk
    from tkinter import messagebox
    root=tk.Tk()
    root.title("VCR コメント自動取得")
    root.geometry("420x150")
    try: server=ThreadingHTTPServer(("127.0.0.1",18765),Handler)
    except OSError:
        messagebox.showerror("起動エラー","既に起動中か、ポートが使用されています。")
        root.destroy()
    else:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        tk.Label(root,text="コメント自動取得：待機中",fg="green",font=("Segoe UI",14)).pack(pady=18)
        tk.Label(root,text="このウィンドウを開いたままWebアプリを使用してください。").pack()
        tk.Button(root,text="終了",command=root.destroy).pack(pady=8)
        root.mainloop()
        server.shutdown()
        pool.shutdown(wait=False,cancel_futures=True)
        metadata_pool.shutdown(wait=False,cancel_futures=True)
