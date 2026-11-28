#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""共享城市素材工坊：本机排队，经现有中转站调用内网 ComfyUI，连续生成并收回 GLB。"""

from __future__ import annotations

import json
import mimetypes
import os
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib import error as urlerror
from urllib import request as urlrequest
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "public"
STATE_PATH = ROOT / ".queue-state.json"


def _load_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def load_settings() -> dict[str, Any]:
    cfg = _load_json(ROOT / "config.example.json")
    cfg.update(_load_json(ROOT / "config.local.json"))
    if os.environ.get("RELAY_URL"):
        cfg["relayUrl"] = os.environ["RELAY_URL"].rstrip("/")
    if os.environ.get("RELAY_TOKEN_FILE"):
        cfg["tokenFile"] = os.environ["RELAY_TOKEN_FILE"]
    if os.environ.get("OUTPUT_DIR"):
        cfg["outputDir"] = os.environ["OUTPUT_DIR"]
    cfg["relayUrl"] = str(cfg.get("relayUrl") or "http://47.108.145.73:8080").rstrip("/")
    cfg["host"] = str(cfg.get("host") or "127.0.0.1")
    cfg["port"] = int(cfg.get("port") or 8787)
    cfg["workerId"] = str(cfg.get("workerId") or "gpu-48g")
    cfg["comfyUrl"] = str(cfg.get("comfyUrl") or "http://127.0.0.1:8188").rstrip("/")
    cfg["timeoutSec"] = int(cfg.get("timeoutSec") or 3600)
    cfg["pollIntervalMs"] = int(cfg.get("pollIntervalMs") or 4000)
    cfg["ckptName"] = str(cfg.get("ckptName") or "hunyuan_3d_v2.1.safetensors")
    cfg["steps"] = int(cfg.get("steps") or 20)
    cfg["resolution"] = int(cfg.get("resolution") or 3072)
    cfg["octreeResolution"] = int(cfg.get("octreeResolution") or 256)
    cfg["outputDir"] = str(cfg.get("outputDir") or r"D:\游戏\shared-city-assets")
    cfg["tokenFile"] = str(cfg.get("tokenFile") or r"D:\github\comfy-relay-bundle\RELAY_TOKEN.txt")
    return cfg


def read_token(cfg: dict[str, Any]) -> str:
    if os.environ.get("RELAY_TOKEN"):
        return os.environ["RELAY_TOKEN"].strip()
    path = Path(str(cfg.get("tokenFile") or ""))
    if path.is_file():
        return path.read_text(encoding="utf-8").strip()
    return ""


def public_config(cfg: dict[str, Any], token_ok: bool) -> dict[str, Any]:
    return {
        "relayUrl": cfg["relayUrl"],
        "workerId": cfg["workerId"],
        "outputDir": str(cfg.get("outputDir") or ""),
        "ckptName": cfg.get("ckptName"),
        "steps": int(cfg.get("steps") or 20),
        "resolution": int(cfg.get("resolution") or 3072),
        "octreeResolution": int(cfg.get("octreeResolution") or 256),
        "tokenReady": token_ok,
        "tokenFile": str(cfg.get("tokenFile") or ""),
    }


def build_hunyuan_prompt(opts: dict[str, Any]) -> dict[str, Any]:
    image_name = opts.get("imageName") or "portal_ref.png"
    ckpt = opts.get("ckptName") or "hunyuan_3d_v2.1.safetensors"
    seed = opts.get("seed")
    if not isinstance(seed, int):
        seed = int(time.time() * 1000) % 1_000_000_000
    steps = int(opts.get("steps") or 20)
    resolution = int(opts.get("resolution") or 3072)
    octree = int(opts.get("octreeResolution") or 256)
    return {
        "1": {"class_type": "LoadImage", "inputs": {"image": image_name}},
        "2": {"class_type": "ImageOnlyCheckpointLoader", "inputs": {"ckpt_name": ckpt}},
        "3": {
            "class_type": "CLIPVisionEncode",
            "inputs": {"clip_vision": ["2", 1], "image": ["1", 0], "crop": "center"},
        },
        "4": {
            "class_type": "Hunyuan3Dv2Conditioning",
            "inputs": {"clip_vision_output": ["3", 0]},
        },
        "5": {
            "class_type": "EmptyLatentHunyuan3Dv2",
            "inputs": {"resolution": resolution, "batch_size": 1},
        },
        "6": {"class_type": "ModelSamplingAuraFlow", "inputs": {"model": ["2", 0], "shift": 1.73}},
        "7": {
            "class_type": "KSampler",
            "inputs": {
                "model": ["6", 0],
                "seed": seed,
                "steps": steps,
                "cfg": 1.0,
                "sampler_name": "euler",
                "scheduler": "sgm_uniform",
                "positive": ["4", 0],
                "negative": ["4", 1],
                "latent_image": ["5", 0],
                "denoise": 1.0,
            },
        },
        "8": {
            "class_type": "VAEDecodeHunyuan3D",
            "inputs": {
                "samples": ["7", 0],
                "vae": ["2", 2],
                "num_chunks": 8000,
                "octree_resolution": octree,
            },
        },
        "9": {
            "class_type": "VoxelToMesh",
            "inputs": {"voxel": ["8", 0], "algorithm": "surface net", "threshold": 0.6},
        },
        "10": {
            "class_type": "SaveGLB",
            "inputs": {"mesh": ["9", 0], "filename_prefix": "sharedcity/hunyuan3d"},
        },
    }


class RelayError(RuntimeError):
    pass


def relay_request(
    cfg: dict[str, Any],
    method: str,
    path: str,
    *,
    data: bytes | None = None,
    headers: dict[str, str] | None = None,
    timeout: float = 60,
) -> tuple[int, bytes, str]:
    token = read_token(cfg)
    url = cfg["relayUrl"] + (path if path.startswith("/") else "/" + path)
    hdrs = dict(headers or {})
    if token:
        hdrs["Authorization"] = f"Bearer {token}"
    req = urlrequest.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urlrequest.urlopen(req, timeout=timeout) as res:
            ctype = res.headers.get_content_type() if res.headers else "application/octet-stream"
            return res.status, res.read(), ctype
    except urlerror.HTTPError as e:
        body = e.read()
        raise RelayError(f"中转站 HTTP {e.code}: {body[:300].decode('utf-8', 'replace')}") from e
    except urlerror.URLError as e:
        raise RelayError(f"连不上中转站: {e.reason}") from e


def relay_json(cfg: dict[str, Any], method: str, path: str, **kw: Any) -> Any:
    status, body, _ = relay_request(cfg, method, path, **kw)
    if not body:
        return None
    try:
        return json.loads(body.decode("utf-8"))
    except json.JSONDecodeError as e:
        raise RelayError(f"中转站返回不是 JSON (HTTP {status})") from e


def encode_multipart(
    fields: dict[str, str],
    files: list[tuple[str, str, bytes, str]],
) -> tuple[bytes, str]:
    boundary = f"----SharedCity{uuid.uuid4().hex}"
    chunks: list[bytes] = []
    for name, value in fields.items():
        chunks.append(f"--{boundary}\r\n".encode())
        chunks.append(f'Content-Disposition: form-data; name="{name}"\r\n\r\n'.encode())
        chunks.append(value.encode("utf-8") + b"\r\n")
    for field, filename, content, ctype in files:
        chunks.append(f"--{boundary}\r\n".encode())
        chunks.append(
            f'Content-Disposition: form-data; name="{field}"; filename="{filename}"\r\n'.encode()
        )
        chunks.append(f"Content-Type: {ctype}\r\n\r\n".encode())
        chunks.append(content)
        chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode())
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


class Studio:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.cfg = load_settings()
        self.items: list[dict[str, Any]] = []
        self.running = False
        self.cancel_requested = False
        self.current_id: str | None = None
        self.logs: list[dict[str, Any]] = []
        self._load_state()
        Path(self.cfg["outputDir"]).mkdir(parents=True, exist_ok=True)
        (ROOT / "inbox").mkdir(parents=True, exist_ok=True)

    def log(self, message: str) -> None:
        self.logs.append({"t": time.time(), "m": message})
        self.logs = self.logs[-300:]
        print(f"[studio] {message}", flush=True)

    def snapshot(self) -> dict[str, Any]:
        return {
            "config": public_config(self.cfg, bool(read_token(self.cfg))),
            "running": self.running,
            "cancelRequested": self.cancel_requested,
            "currentId": self.current_id,
            "items": list(self.items),
            "logs": self.logs[-80:],
        }

    def _save_state(self) -> None:
        payload = {"items": self.items, "logs": self.logs[-80:]}
        STATE_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    def _load_state(self) -> None:
        if not STATE_PATH.exists():
            return
        try:
            data = json.loads(STATE_PATH.read_text(encoding="utf-8"))
            self.items = list(data.get("items") or [])
            self.logs = list(data.get("logs") or [])
            for it in self.items:
                if it.get("status") == "running":
                    it["status"] = "queued"
                    it["error"] = "上次关闭时未完成，已重新排队"
                    it["relayJobId"] = None
        except Exception as e:
            self.log(f"读取队列状态失败：{e}")

    def add_items(self, files: list[tuple[str, bytes]], params: dict[str, Any]) -> list[str]:
        ids: list[str] = []
        inbox = ROOT / "inbox"
        inbox.mkdir(parents=True, exist_ok=True)
        for filename, content in files:
            if not content:
                continue
            item_id = uuid.uuid4().hex
            stem = Path(filename).stem or "item"
            safe = "".join(c for c in stem if c.isalnum() or c in "-_ " or "\u4e00" <= c <= "\u9fff")[:80].strip() or "item"
            ext = Path(filename).suffix.lower() or ".png"
            if ext not in {".png", ".jpg", ".jpeg", ".webp", ".bmp"}:
                ext = ".png"
            img_path = inbox / f"{item_id}{ext}"
            img_path.write_bytes(content)
            item = {
                "id": item_id,
                "name": safe,
                "status": "queued",
                "imageFile": str(img_path),
                "imageName": filename,
                "ckptName": params.get("ckptName") or self.cfg.get("ckptName"),
                "steps": int(params.get("steps") or self.cfg.get("steps") or 20),
                "resolution": int(params.get("resolution") or self.cfg.get("resolution") or 3072),
                "octreeResolution": int(params.get("octreeResolution") or self.cfg.get("octreeResolution") or 256),
                "seed": params.get("seed"),
                "relayJobId": None,
                "outputs": [],
                "error": None,
                "createdAt": time.time(),
                "updatedAt": time.time(),
            }
            self.items.append(item)
            ids.append(item_id)
            self.log(f"已加入队列：{safe}")
        if not ids:
            raise RuntimeError("没有有效的参考图")
        self._save_state()
        return ids

    def start(self) -> None:
        if self.running:
            return
        if not read_token(self.cfg):
            raise RuntimeError("找不到中转口令。请确认 token 文件存在，或设置环境变量 RELAY_TOKEN。")
        has_queued = any(x["status"] == "queued" for x in self.items)
        if not has_queued:
            raise RuntimeError("队列里没有待生成的条目")
        self.cancel_requested = False
        self.running = True
        thread = threading.Thread(target=self._run_loop, name="gen-loop", daemon=True)
        thread.start()
        self.log("开始连续生成")

    def cancel(self) -> None:
        self.cancel_requested = True
        current = next((x for x in self.items if x["id"] == self.current_id), None)
        for it in self.items:
            if it["status"] == "queued":
                it["status"] = "cancelled"
                it["updatedAt"] = time.time()
                it["error"] = "已中途打断，未开始生成"
        self._save_state()
        self.log("已请求打断：未开始的条目已取消，正在尝试中断当前任务")
        if current and current.get("relayJobId") and current.get("status") == "running":
            threading.Thread(target=self._interrupt_current, args=(current,), daemon=True).start()

    def _interrupt_current(self, item: dict[str, Any]) -> None:
        try:
            payload = json.dumps(
                {
                    "method": "POST",
                    "url": f"{self.cfg['comfyUrl']}/interrupt",
                    "timeout_sec": 30,
                    "worker_id": self.cfg["workerId"],
                }
            ).encode("utf-8")
            relay_json(
                self.cfg,
                "POST",
                "/api/http",
                data=payload,
                headers={"Content-Type": "application/json"},
                timeout=45,
            )
            self.log("已向 GPU 上的 ComfyUI 发送中断")
        except Exception as e:
            self.log(f"发送中断失败（队列已停止，当前任务可能仍会跑完）：{e}")

    def _run_loop(self) -> None:
        try:
            while True:
                with self.lock:
                    if self.cancel_requested:
                        break
                    item = next((x for x in self.items if x["status"] == "queued"), None)
                    if not item:
                        break
                    item["status"] = "running"
                    item["updatedAt"] = time.time()
                    item["error"] = None
                    self.current_id = item["id"]
                    self._save_state()
                try:
                    self._process_item(item)
                except Exception as e:
                    with self.lock:
                        if item["status"] == "running":
                            item["status"] = "cancelled" if self.cancel_requested else "failed"
                            item["error"] = str(e)
                            item["updatedAt"] = time.time()
                            self._save_state()
                    self.log(f"{item['name']} 失败：{e}")
        finally:
            with self.lock:
                self.running = False
                self.current_id = None
                self._save_state()
            self.log("连续生成已打断" if self.cancel_requested else "连续生成已结束")

    def _process_item(self, item: dict[str, Any]) -> None:
        self.log(f"开始生成：{item['name']}")
        content = Path(item["imageFile"]).read_bytes()
        prompt = build_hunyuan_prompt(
            {
                "imageName": "portal_ref.png",
                "ckptName": item.get("ckptName"),
                "steps": item.get("steps"),
                "resolution": item.get("resolution"),
                "octreeResolution": item.get("octreeResolution"),
                "seed": item.get("seed"),
            }
        )
        body, ctype = encode_multipart(
            {
                "prompt": json.dumps(prompt, ensure_ascii=False),
                "client_id": "shared-city-asset-studio",
                "extra": json.dumps(
                    {"kind": "hunyuan3d", "source": "shared-city-asset-studio", "name": item["name"]},
                    ensure_ascii=False,
                ),
                "timeout_sec": str(self.cfg["timeoutSec"]),
            },
            [("files", "portal_ref.png", content, "image/png")],
        )
        created = relay_json(self.cfg, "POST", "/api/jobs", data=body, headers={"Content-Type": ctype}, timeout=120)
        job_id = created["id"]
        with self.lock:
            item["relayJobId"] = job_id
            item["updatedAt"] = time.time()
            self._save_state()
        self.log(f"{item['name']} 已提交中转任务 {job_id}")

        interval = max(1.0, self.cfg["pollIntervalMs"] / 1000)
        deadline = time.time() + int(self.cfg["timeoutSec"])
        meta = None
        interrupted = False
        while time.time() < deadline:
            if self.cancel_requested and not interrupted:
                self._interrupt_current(item)
                interrupted = True
                deadline = min(deadline, time.time() + 90)
            meta = relay_json(self.cfg, "GET", f"/api/jobs/{job_id}", timeout=30)
            logs = (meta or {}).get("logs") or []
            if logs:
                last = logs[-1].get("m") if isinstance(logs[-1], dict) else str(logs[-1])
                if last:
                    self.log(f"{item['name']}: {last}")
            if (meta or {}).get("status") in {"done", "failed"}:
                break
            time.sleep(interval)
        else:
            raise TimeoutError("等待中转站超时")

        if not meta:
            raise RuntimeError("没有收到任务状态")

        if self.cancel_requested and meta.get("status") != "done":
            with self.lock:
                item["status"] = "cancelled"
                item["error"] = meta.get("error") or "已中途打断"
                item["updatedAt"] = time.time()
                self._save_state()
            self.log(f"{item['name']} 已打断")
            return

        if meta.get("status") == "failed":
            raise RuntimeError(meta.get("error") or "中转任务失败")

        outs = meta.get("outputs") or []
        if not outs:
            raise RuntimeError("生成完成但没有回传文件（检查 SaveGLB / Worker 是否收集 3d）")

        dest_dir = Path(self.cfg["outputDir"]) / item["id"]
        dest_dir.mkdir(parents=True, exist_ok=True)
        saved = []
        for name in outs:
            _, raw, _ = relay_request(self.cfg, "GET", f"/api/jobs/{job_id}/outputs/{name}", timeout=600)
            suffix = Path(name).suffix or ".bin"
            dest = dest_dir / f"{item['name']}{suffix}"
            if dest.exists():
                dest = dest_dir / f"{item['name']}_{Path(name).name}"
            dest.write_bytes(raw)
            saved.append(
                {
                    "name": dest.name,
                    "path": str(dest),
                    "url": f"/api/files/{item['id']}/{dest.name}",
                    "bytes": len(raw),
                }
            )
            self.log(f"{item['name']} 已保存 {dest}")
        with self.lock:
            item["status"] = "done"
            item["outputs"] = saved
            item["updatedAt"] = time.time()
            item["error"] = None
            self._save_state()
        self.log(f"{item['name']} 完成")

    def health(self) -> dict[str, Any]:
        data: dict[str, Any] = {
            "tokenReady": bool(read_token(self.cfg)),
            "relayUrl": self.cfg["relayUrl"],
        }
        try:
            url = self.cfg["relayUrl"] + "/api/health"
            with urlrequest.urlopen(url, timeout=12) as res:
                payload = json.loads(res.read().decode("utf-8"))
            data["relay"] = payload
            online = ((payload.get("workers") or {}).get("online") or [])
            data["workerOnline"] = self.cfg["workerId"] in online
        except Exception as e:
            data["relayError"] = str(e)
            data["workerOnline"] = False
        return data

    def update_settings(self, patch: dict[str, Any]) -> None:
        allowed = {
            "relayUrl",
            "tokenFile",
            "outputDir",
            "workerId",
            "comfyUrl",
            "ckptName",
            "steps",
            "resolution",
            "octreeResolution",
            "timeoutSec",
            "pollIntervalMs",
        }
        local = _load_json(ROOT / "config.local.json")
        for key, value in patch.items():
            if key in allowed and value is not None and value != "":
                if key in {"steps", "resolution", "octreeResolution", "timeoutSec", "pollIntervalMs"}:
                    value = int(value)
                local[key] = value
                self.cfg[key] = value
        self.cfg["relayUrl"] = str(self.cfg["relayUrl"]).rstrip("/")
        (ROOT / "config.local.json").write_text(
            json.dumps(local, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        Path(self.cfg["outputDir"]).mkdir(parents=True, exist_ok=True)

    def clear_finished(self) -> None:
        self.items = [x for x in self.items if x["status"] in {"queued", "running"}]
        self._save_state()


studio = Studio()


def parse_multipart(content_type: str, body: bytes) -> tuple[dict[str, str], list[tuple[str, bytes]]]:
    if "boundary=" not in content_type:
        raise ValueError("缺少 multipart boundary")
    boundary = content_type.split("boundary=", 1)[1].strip().strip('"').encode()
    fields: dict[str, str] = {}
    files: list[tuple[str, bytes]] = []
    for part in body.split(b"--" + boundary):
        if not part or part.startswith(b"--"):
            continue
        if part.startswith(b"\r\n"):
            part = part[2:]
        header_blob, sep, data = part.partition(b"\r\n\r\n")
        if not sep:
            continue
        if data.endswith(b"\r\n"):
            data = data[:-2]
        headers: dict[str, str] = {}
        for line in header_blob.decode("utf-8", "replace").split("\r\n"):
            if ":" in line:
                key, value = line.split(":", 1)
                headers[key.strip().lower()] = value.strip()
        disp = headers.get("content-disposition", "")
        name = ""
        filename = None
        for item in disp.split(";"):
            item = item.strip()
            if item.startswith("name="):
                name = item[5:].strip().strip('"')
            elif item.startswith("filename*="):
                # RFC 5987
                raw = item.split("=", 1)[1]
                if "''" in raw:
                    filename = unquote(raw.split("''", 1)[1].strip('"'))
            elif item.startswith("filename="):
                filename = item[9:].strip().strip('"')
        if filename is not None:
            files.append((filename, data))
        elif name:
            fields[name] = data.decode("utf-8", "replace")
    return fields, files


class Handler(BaseHTTPRequestHandler):
    server_version = "SharedCityAssetStudio/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        print("[http] " + (fmt % args), flush=True)

    def _send(self, code: int, body: bytes, content_type: str, headers: dict[str, str] | None = None) -> None:
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, code: int, obj: Any) -> None:
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self._send(code, raw, "application/json; charset=utf-8")

    def _read_body(self) -> bytes:
        length = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(length) if length else b""

    def do_GET(self) -> None:  # noqa: N802
        path = unquote(urlparse(self.path).path)
        if path == "/":
            path = "/index.html"
        if path.startswith("/api/"):
            self._api_get(path)
            return
        fs_path = (PUBLIC / path.lstrip("/")).resolve()
        if PUBLIC.resolve() not in fs_path.parents and fs_path != PUBLIC.resolve():
            self._json(403, {"error": "forbidden"})
            return
        if not fs_path.is_file():
            self._json(404, {"error": "not found"})
            return
        ctype = mimetypes.guess_type(str(fs_path))[0] or "application/octet-stream"
        data = fs_path.read_bytes()
        if ctype.startswith("text/") or ctype in {"application/javascript", "application/json"}:
            ctype = ctype + "; charset=utf-8"
        self._send(200, data, ctype)

    def _api_get(self, path: str) -> None:
        if path == "/api/state":
            with studio.lock:
                self._json(200, studio.snapshot())
            return
        if path == "/api/health":
            self._json(200, studio.health())
            return
        if path.startswith("/api/inbox/"):
            item_id = path.rsplit("/", 1)[-1]
            with studio.lock:
                item = next((x for x in studio.items if x["id"] == item_id), None)
            if not item:
                self._json(404, {"error": "item not found"})
                return
            src = Path(item["imageFile"])
            if not src.is_file():
                self._json(404, {"error": "image not found"})
                return
            ctype = mimetypes.guess_type(str(src))[0] or "application/octet-stream"
            self._send(200, src.read_bytes(), ctype)
            return
        if path.startswith("/api/files/"):
            parts = path[len("/api/files/") :].split("/", 1)
            if len(parts) != 2:
                self._json(400, {"error": "bad path"})
                return
            item_id, name = parts
            dest = Path(studio.cfg["outputDir"]) / item_id / Path(name).name
            if not dest.is_file():
                self._json(404, {"error": "file not found"})
                return
            ctype = mimetypes.guess_type(str(dest))[0] or "application/octet-stream"
            disposition = f'attachment; filename="{dest.name}"'
            self._send(200, dest.read_bytes(), ctype, {"Content-Disposition": disposition})
            return
        if path.startswith("/api/items/"):
            item_id = path.rsplit("/", 1)[-1]
            with studio.lock:
                item = next((x for x in studio.items if x["id"] == item_id), None)
            if not item:
                self._json(404, {"error": "item not found"})
                return
            self._json(200, item)
            return
        self._json(404, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        try:
            if path == "/api/queue/add":
                self._queue_add()
                return
            if path == "/api/queue/start":
                with studio.lock:
                    studio.start()
                    self._json(200, studio.snapshot())
                return
            if path == "/api/queue/cancel":
                with studio.lock:
                    studio.cancel()
                    self._json(200, studio.snapshot())
                return
            if path == "/api/queue/clear-finished":
                with studio.lock:
                    studio.clear_finished()
                    self._json(200, studio.snapshot())
                return
            if path == "/api/generate":
                self._generate_one()
                return
            if path == "/api/settings":
                body = json.loads(self._read_body().decode("utf-8") or "{}")
                with studio.lock:
                    studio.update_settings(body)
                    self._json(200, studio.snapshot())
                return
            self._json(404, {"error": "not found"})
        except Exception as e:
            self._json(400, {"error": str(e)})

    def _queue_add(self) -> None:
        content_type = self.headers.get("Content-Type") or ""
        fields, files = parse_multipart(content_type, self._read_body())
        params = {
            "ckptName": fields.get("ckptName"),
            "steps": fields.get("steps"),
            "resolution": fields.get("resolution"),
            "octreeResolution": fields.get("octreeResolution"),
        }
        auto_start = (fields.get("autoStart") or "1") not in {"0", "false", "no"}
        with studio.lock:
            ids = studio.add_items(files, params)
            if auto_start:
                studio.start()
            snap = studio.snapshot()
        snap["addedIds"] = ids
        self._json(200, snap)

    def _generate_one(self) -> None:
        content_type = self.headers.get("Content-Type") or ""
        fields, files = parse_multipart(content_type, self._read_body())
        if not files:
            self._json(400, {"error": "缺少参考图"})
            return
        params = {
            "ckptName": fields.get("ckptName"),
            "steps": fields.get("steps"),
            "resolution": fields.get("resolution"),
            "octreeResolution": fields.get("octreeResolution"),
            "seed": int(fields["seed"]) if fields.get("seed") else None,
        }
        wait = (fields.get("wait") or "0") in {"1", "true", "yes"}
        with studio.lock:
            ids = studio.add_items(files[:1], params)
            studio.start()
            item_id = ids[0]
        if not wait:
            with studio.lock:
                item = next(x for x in studio.items if x["id"] == item_id)
                self._json(202, item)
            return
        deadline = time.time() + int(studio.cfg["timeoutSec"]) + 60
        while time.time() < deadline:
            with studio.lock:
                item = next(x for x in studio.items if x["id"] == item_id)
                if item["status"] in {"done", "failed", "cancelled"}:
                    self._json(200 if item["status"] == "done" else 500, item)
                    return
            time.sleep(1.5)
        self._json(504, {"error": "等待生成超时", "id": item_id})


def main() -> None:
    host = studio.cfg["host"]
    port = int(studio.cfg["port"])
    if host not in {"127.0.0.1", "localhost"}:
        host = "127.0.0.1"
    httpd = ThreadingHTTPServer((host, port), Handler)
    url = f"http://{host}:{port}/"
    print(f"共享城市素材工坊已启动：{url}", flush=True)
    print(f"中转站：{studio.cfg['relayUrl']}", flush=True)
    print(f"成品目录：{studio.cfg['outputDir']}", flush=True)
    if not read_token(studio.cfg):
        print("警告：还没有读到中转口令。请检查 token 文件路径。", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止", flush=True)
        httpd.server_close()


if __name__ == "__main__":
    main()
