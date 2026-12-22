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
            if platform == "twitch":
                rows = []
                for c in json.loads(raw).get("comments", []):
                    rows.append({"time":float(c["content_offset_seconds"]), "author":c.get("commenter",{}).get("display_name",""), "body":c.get("message",{}).get("body",""),"donation":""})
                if not rows: raise RuntimeError("チャットがありません")
                raw = json.dumps(sorted(rows,key=lambda x:x["time"]),ensure_ascii=False)
            dest = CACHE / (key+".json")
            temp = dest.with_suffix(".tmp")
            temp.write_text(raw,encoding="utf-8")
            temp.replace(dest)
        with lock: jobs[key] = {"status":"ready"}
    except Exception as e:
        with lock: jobs[key] = {"status":"error","error":str(e)}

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
