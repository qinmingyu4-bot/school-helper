"""Local bilingual speech service for the classroom preview on Apple silicon."""
import argparse
import base64
import json
import os
import re
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TOKENIZERS_PARALLELISM"] = "false"

import mlx_whisper
import numpy as np
from mlx_lm import generate, load
from opencc import OpenCC

ROOT = Path.home() / "Library/Caches/StudyBridge/classroom"
simplify = OpenCC("t2s").convert


def transcribe(data):
    audio = np.frombuffer(base64.b64decode(data, validate=True), dtype="<i2").astype(np.float32) / 32768
    if len(audio) > 16000 * 10:
        raise ValueError("too long")
    if len(audio) < 3200 or np.max(np.abs(audio)) < .005:
        return ""
    result = mlx_whisper.transcribe(
        audio, path_or_hf_repo=str(ROOT / "whisper"), verbose=None,
        condition_on_previous_text=False, temperature=0.0, task="transcribe",
        no_speech_threshold=.55, hallucination_silence_threshold=None,
    )
    text = " ".join(s["text"].strip() for s in result["segments"]
                    if s["avg_logprob"] > -1.25 and s["compression_ratio"] < 2.6)
    return simplify(text.strip())[:600]


def is_chinese(text):
    return len(re.findall(r"[\u3400-\u9fff]", text)) > len(re.findall(r"[A-Za-z]+", text))


def translate(text, data, refine):
    chinese = is_chinese(text)
    if chinese:
        system = ("Translate the last Chinese lecture fragment into natural English. "
                  "Return only its translation, retaining numbers and incomplete phrases.")
        if refine:
            system += " Polish for a precise written transcript. Keep terminology consistent."
    elif refine:
        system = "你是一名专业的翻译编辑。准确翻译当前的课堂发言，用流畅自然的简体中文呈现，保持术语一致。只输出当前句子的译文。"
    else:
        system = "将以下英文课堂录音片段准确、简洁地翻译成简体中文。只给出译文，保留原文的数字，不补写未说完的句子。"
    for pair in data.get("terms", "")[:350].split(", "):
        term, _, preferred = pair.partition("=")
        if preferred and (term.lower() in text.lower() or preferred in text):
            system += "\n" + pair
    messages = [{"role": "system", "content": system}]
    # A paired example keeps context without asking the model to translate it again.
    previous = data.get("previous", "")[-240:]
    translated = data.get("translated", "")[-240:]
    if previous and translated and is_chinese(previous) == chinese:
        messages.extend([{"role": "user", "content": previous},
                         {"role": "assistant", "content": translated}])
    messages.append({"role": "user", "content": text})
    prompt = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
    output = generate(model, tokenizer, prompt=prompt, max_tokens=min(240, 45+len(text)), verbose=False)
    return simplify(output.strip())


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def log_message(self, *args):
        pass  # Never log classroom data.

    def reply(self, status, payload=None):
        data = json.dumps(payload, ensure_ascii=False).encode() if payload else b""
        self.send_response(status)
        self.send_header("Access-Control-Allow-Origin", self.server.origin)
        self.send_header("Access-Control-Allow-Methods", "POST")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def allowed(self):
        return (self.headers.get("Origin") == self.server.origin and
                self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}" and
                self.path in ("/caption", "/refine"))

    def do_OPTIONS(self):
        self.reply(204 if self.allowed() else 403)

    def do_POST(self):
        if not self.allowed() or self.headers.get("Content-Type") != "application/json":
            return self.reply(403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 450000:
                return self.reply(413)
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict) or any(not isinstance(v, str) for v in data.values()):
                return self.reply(400)
            refine = self.path == "/refine"
            text = data["text"][:600] if refine else transcribe(data["pcm"])
            result = translate(text, data, refine) if text else ""
        except (KeyError, ValueError, TypeError):
            return self.reply(400)
        except Exception as exc:
            print("Caption inference failed:", type(exc).__name__, flush=True)
            return self.reply(503)
        self.reply(200, {"text": text, "translation": result})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--app-port", type=int, default=4390)
    port = parser.parse_args().app_port
    model, tokenizer = load(str(ROOT / "qwen"))
    with HTTPServer(("127.0.0.1", port+1), Handler) as server:
        server.origin = f"http://127.0.0.1:{port}"
        print(f"Listening for captions from {server.origin}", flush=True)
        server.serve_forever()
