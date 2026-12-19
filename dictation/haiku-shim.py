#!/usr/bin/env python3
"""OpenAI-compatible /v1/chat/completions shim over `claude -p --model haiku`.
Point OpenWhispr's custom reasoning endpoint at http://127.0.0.1:8788/v1.
"""
import json, subprocess, tempfile, time, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import note_maker

PORT = 8788
MODEL = "haiku"
CWD = tempfile.mkdtemp(prefix="haiku-shim-")  # empty cwd: no project context loaded


RULE = ("The speaker mixes Hindi, Bangla and English. Do the cleanup: DELETE fillers (um, uh, like, you know, "
        "basically), fix punctuation and capitalization. Keep every Hindi/Hinglish/Bangla word exactly as "
        "transcribed, in its original script; never translate, transliterate, rephrase, or drop real words. "
        "Reply with ONLY the final cleaned text on the first attempt: no commentary, no corrections, no preface.\n"
        "Example in: um so यार we should uh finish the report by Friday\n"
        "Example out: So यार, we should finish the report by Friday.\n"
        "Example in: मैंने बोला ना uh meeting कल है okay\n"
        "Example out: मैंने बोला ना, meeting कल है, okay?")


def ask(messages):
    system = "\n\n".join(m["content"] for m in messages if m["role"] == "system")
    user = "\n\n".join(
        m["content"] if isinstance(m["content"], str) else "".join(p.get("text", "") for p in m["content"])
        for m in messages if m["role"] != "system"
    )
    cmd = ["claude", "-p", "--model", MODEL, "--tools", "", "--no-session-persistence",
           "--disable-slash-commands", "--strict-mcp-config", "--setting-sources", ""]
    cmd += ["--system-prompt", (system + "\n\n" if system else "") + RULE]
    r = subprocess.run(cmd, input=user, capture_output=True, text=True, cwd=CWD, timeout=60)
    if r.returncode:
        raise RuntimeError(r.stderr.strip() or "claude failed")
    return r.stdout.strip()


class H(BaseHTTPRequestHandler):
    def _json(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):  # /v1/models, used by connection tests
        self._json(200, {"object": "list", "data": [{"id": MODEL, "object": "model"}]})

    def do_POST(self):
        # a web page can POST plain text to localhost without asking; requiring JSON blocks that
        if not self.headers.get("Content-Type", "").startswith("application/json"):
            return self._json(415, {"error": {"message": "send application/json"}})
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
        try:  # saved before cleanup, so a Haiku failure loses nothing; never allowed to break typing
            last = body["messages"][-1]["content"]
            note_maker.enqueue(last if isinstance(last, str) else "".join(p.get("text", "") for p in last))
        except Exception as e:
            print("note enqueue failed:", e, flush=True)
        try:
            text = ask(body["messages"])
            print("IN:", body["messages"][-1]["content"], "\nOUT:", text, flush=True)
        except Exception as e:
            return self._json(500, {"error": {"message": str(e)}})
        cid, now = "chatcmpl-" + uuid.uuid4().hex, int(time.time())
        base = {"id": cid, "created": now, "model": body.get("model", MODEL)}
        if body.get("stream"):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            for delta, fin in (({"role": "assistant", "content": text}, None), ({}, "stop")):
                chunk = {**base, "object": "chat.completion.chunk",
                         "choices": [{"index": 0, "delta": delta, "finish_reason": fin}]}
                self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
            self.wfile.write(b"data: [DONE]\n\n")
        else:
            self._json(200, {**base, "object": "chat.completion",
                             "choices": [{"index": 0, "finish_reason": "stop",
                                          "message": {"role": "assistant", "content": text}}],
                             "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}})

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    note_maker.start()
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
