"""
KANTOK Local Engine — Servidor local seguro y autorizado (127.0.0.1 únicamente).

Conecta la interfaz pública https://kantok.app (y el entorno local de desarrollo)
con la biblioteca privada en corpus/procesados/ y la cola GPU en music-engine/
sin copiar, duplicar ni reprocesar los paquetes .rockvox existentes.

Seguridad implementada (sin desactivar protecciones del navegador):
- Escucha EXCLUSIVAMENTE en loopback 127.0.0.1 (inaccesible desde LAN o Internet).
- Lista blanca estricta de orígenes CORS (https://kantok.app y localhost).
- Soporte estándar de Private Network Access (Access-Control-Allow-Private-Network: true).
- Autenticación obligatoria por Bearer Token / X-Kantok-Token (256 bits en .engine_token)
  en todos los endpoints de biblioteca, audio y subida.
- Emparejamiento seguro por código de 6 dígitos (POST /api/pair) o enlace con fragmento #local_token=.
- Despacho singleton de la cola GPU (evita procesos paralelos que saturen VRAM).
"""

from __future__ import annotations

import json
import mimetypes
import os
import re
import secrets
import subprocess
import sys
import threading
import time
import urllib.parse
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from .library_queue import SUPPORTED_AUDIO_EXTENSIONS, scan_and_sync_queue

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 47891
ENGINE_VERSION = "1.0.0"

ALLOWED_ORIGINS = {
    "https://kantok.app",
    "https://www.kantok.app",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
}

MIME_OVERRIDES = {
    ".json": "application/json; charset=utf-8",
    ".lrc": "text/plain; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".sha256": "text/plain; charset=utf-8",
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".flac": "audio/flac",
    ".ogg": "audio/ogg",
    ".m4a": "audio/mp4",
}


def _strip_ext_title(filename: str) -> str:
    stem = Path(filename).stem
    cleaned = re.sub(r"^\d+[\s._-]+", "", stem).strip()
    return cleaned or stem


def load_or_create_token(token_path: Path) -> str:
    token_path.parent.mkdir(parents=True, exist_ok=True)
    if token_path.exists():
        existing = token_path.read_text(encoding="utf-8").strip()
        if len(existing) >= 24:
            return existing
    token = secrets.token_urlsafe(32)
    token_path.write_text(token + "\n", encoding="utf-8")
    return token


def generate_pairing_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


class KantokLocalEngineContext:
    """Estado compartido thread-safe del servidor local KANTOK."""

    def __init__(
        self,
        project_root: Path,
        host: str = DEFAULT_HOST,
        port: int = DEFAULT_PORT,
        token: str | None = None,
        pairing_code: str | None = None,
    ) -> None:
        self.project_root = project_root.resolve()
        self.originals_dir = self.project_root / "corpus" / "originales"
        self.processed_dir = self.project_root / "corpus" / "procesados"
        self.queue_path = self.processed_dir / "queue_state.json"
        self.library_index_path = self.processed_dir / "library_index.json"
        self.report_path = self.project_root / "KANTOK_LIBRARY_REPORT.json"
        self.token_path = self.processed_dir / ".engine_token"
        self.devices_path = self.processed_dir / ".authorized_devices.json"

        self.originals_dir.mkdir(parents=True, exist_ok=True)
        self.processed_dir.mkdir(parents=True, exist_ok=True)

        self.host = host
        self.port = port
        self.token = token or load_or_create_token(self.token_path)
        self.pairing_code = pairing_code or generate_pairing_code()

        self._worker_lock = threading.Lock()
        self._worker_proc: subprocess.Popen[str] | None = None
        self._auth_lock = threading.Lock()
        self._devices: dict[str, dict[str, Any]] = self._load_devices()
        self._qr_invites: dict[str, float] = {}  # qr_token -> expires_epoch_s

    def _load_devices(self) -> dict[str, dict[str, Any]]:
        if not self.devices_path.exists():
            return {}
        try:
            raw = json.loads(self.devices_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                return raw
        except Exception:
            pass
        return {}

    def _save_devices(self) -> None:
        try:
            tmp = self.devices_path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(self._devices, indent=2, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, self.devices_path)
        except Exception:
            pass

    def register_device(self, label: str, role: str = "host") -> dict[str, Any]:
        with self._auth_lock:
            now_iso = datetime.now(timezone.utc).isoformat()
            device_id = f"dev_{secrets.token_hex(8)}"
            rec = {
                "deviceId": device_id,
                "label": (label or "Navegador local")[:80],
                "role": role,
                "createdAt": now_iso,
                "lastSeenAt": now_iso,
                "revoked": False,
            }
            self._devices[device_id] = rec
            self._save_devices()
            return dict(rec)

    def is_device_revoked(self, device_id: str | None) -> bool:
        if not device_id:
            return False
        with self._auth_lock:
            rec = self._devices.get(device_id)
            return bool(rec and rec.get("revoked"))

    def touch_device(self, device_id: str | None) -> None:
        if not device_id:
            return
        with self._auth_lock:
            rec = self._devices.get(device_id)
            if rec and not rec.get("revoked"):
                rec["lastSeenAt"] = datetime.now(timezone.utc).isoformat()

    def list_devices(self) -> list[dict[str, Any]]:
        with self._auth_lock:
            items = list(self._devices.values())
            items.sort(key=lambda d: str(d.get("lastSeenAt") or ""), reverse=True)
            return items

    def revoke_devices(self, device_id: str | None = None, revoke_all: bool = False) -> int:
        with self._auth_lock:
            count = 0
            if revoke_all:
                for rec in self._devices.values():
                    if not rec.get("revoked"):
                        rec["revoked"] = True
                        count += 1
                self._qr_invites.clear()
            elif device_id and device_id in self._devices:
                if not self._devices[device_id].get("revoked"):
                    self._devices[device_id]["revoked"] = True
                    count = 1
            self._save_devices()
            return count

    def create_qr_invite(self, ttl_sec: int = 600) -> dict[str, Any]:
        with self._auth_lock:
            now = time.time()
            # Limpiar expirados
            self._qr_invites = {k: exp for k, exp in self._qr_invites.items() if exp > now}
            qr_token = secrets.token_urlsafe(18)
            exp = now + max(60, min(ttl_sec, 1800))
            self._qr_invites[qr_token] = exp
            return {
                "qrToken": qr_token,
                "qrUrl": f"https://kantok.app/#qr_pair={qr_token}",
                "expiresAtEpochMs": int(exp * 1000),
                "ttlSec": int(exp - now),
            }

    def redeem_qr_invite(self, qr_token: str, label: str) -> dict[str, Any] | None:
        with self._auth_lock:
            now = time.time()
            exp = self._qr_invites.get(qr_token)
            if exp is None or exp < now:
                self._qr_invites.pop(qr_token, None)
                return None
        dev = self.register_device(label or "Navegador vinculado por QR", role="host")
        return {
            "ok": True,
            "token": self.token,
            "deviceId": dev["deviceId"],
            "device": dev,
            "version": ENGINE_VERSION,
        }

    def is_worker_running(self) -> bool:
        with self._worker_lock:
            if self._worker_proc is not None and self._worker_proc.poll() is None:
                return True
            self._worker_proc = None
            return False

    def trigger_batch_worker_if_idle(self) -> bool:
        """
        Inicia el procesador secuencial GPU en segundo plano si no existe otro corriendo.
        Evita duplicar procesos que puedan saturar la VRAM.
        """
        with self._worker_lock:
            if self._worker_proc is not None and self._worker_proc.poll() is None:
                return False

            # Respetar también una cola externa que ya esté en estado running
            if self.queue_path.exists():
                try:
                    q_state = json.loads(self.queue_path.read_text(encoding="utf-8"))
                    if q_state.get("status") == "running" and any(
                        i.get("status") == "in_progress" for i in q_state.get("items", [])
                    ):
                        return False
                except Exception:
                    pass

            batch_script = self.project_root / "music-engine" / "run_library_batch.py"
            if not batch_script.exists():
                return False

            env = os.environ.copy()
            env["PYTHONUNBUFFERED"] = "1"
            self._worker_proc = subprocess.Popen(
                [sys.executable, "-u", str(batch_script)],
                cwd=str(self.project_root),
                env=env,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                text=True,
            )
            return True

    def build_unified_library(self) -> dict[str, Any]:
        """Fusiona queue_state.json + *.rockvox + corpus/originales/ en tiempo real."""
        by_key: dict[str, dict[str, Any]] = {}
        seen_filenames: set[str] = set()
        queue_status = "idle"
        active_song_title: str | None = None
        duplicates_skipped = 0

        if self.queue_path.exists():
            try:
                q_data = json.loads(self.queue_path.read_text(encoding="utf-8"))
                queue_status = str(q_data.get("status") or "idle")
                for item in q_data.get("items") or []:
                    raw_status = str(item.get("status") or "pending")
                    if raw_status == "duplicate_skipped":
                        duplicates_skipped += 1
                        continue
                    filename = item.get("filename")
                    if isinstance(filename, str):
                        seen_filenames.add(filename.lower())

                    folder = item.get("packageFolder")
                    folder_ok = isinstance(folder, str) and (
                        self.processed_dir / folder / "manifest.json"
                    ).exists()

                    if raw_status == "completed" and folder_ok:
                        status = "ready"
                    elif raw_status == "in_progress":
                        status = "preparing"
                        active_song_title = str(item.get("title") or filename or "")
                    elif raw_status == "failed":
                        status = "error"
                    else:
                        status = "pending"

                    verif = item.get("verification") or {}
                    quality = verif.get("quality") or {}
                    song_id = str(item.get("songId") or filename or "song")

                    by_key[song_id] = {
                        "songId": song_id,
                        "packageFolder": folder if status == "ready" else None,
                        "filename": filename,
                        "title": str(
                            item.get("title")
                            or (_strip_ext_title(filename) if filename else song_id)
                        ),
                        "artist": str(item.get("artist") or "Artista local"),
                        "album": item.get("album"),
                        "durationSec": float(item.get("durationSec") or 0.0),
                        "key": str(quality.get("key") or "E"),
                        "scale": str(quality.get("scale") or "minor"),
                        "bpm": quality.get("bpm"),
                        "language": str(quality.get("language") or "es"),
                        "status": status,
                        "vocalMatchReady": bool(verif.get("vocalMatchPresent")),
                        "integrityVerified": bool(verif.get("valid")),
                        "packageSizeMb": float(verif.get("packageSizeMb") or 0.0),
                        "completedAt": item.get("completedAt"),
                    }
            except Exception:
                pass

        # Incluir cualquier paquete *.rockvox en corpus/procesados/ no presente todavía
        if self.processed_dir.exists():
            for pkg_dir in sorted(self.processed_dir.glob("*.rockvox")):
                m_path = pkg_dir / "manifest.json"
                if not m_path.exists():
                    continue
                try:
                    m = json.loads(m_path.read_text(encoding="utf-8"))
                    song_id = str(m.get("songId") or pkg_dir.name.removesuffix(".rockvox"))
                    existing = by_key.get(song_id)
                    if existing and existing.get("status") == "ready":
                        continue
                    src = m.get("source") or {}
                    meta = m.get("metadata") or {}
                    orig_name = src.get("originalFilename")
                    if isinstance(orig_name, str):
                        seen_filenames.add(orig_name.lower())
                    by_key[song_id] = {
                        "songId": song_id,
                        "packageFolder": pkg_dir.name,
                        "filename": orig_name,
                        "title": str(meta.get("title") or pkg_dir.stem),
                        "artist": str(meta.get("artist") or "Artista local"),
                        "album": meta.get("album"),
                        "durationSec": float(src.get("durationSec") or 0.0),
                        "key": str(meta.get("key") or "E"),
                        "scale": str(meta.get("scale") or "minor"),
                        "bpm": meta.get("bpm"),
                        "language": str(meta.get("language") or "es"),
                        "status": "ready",
                        "vocalMatchReady": (pkg_dir / "vocal_match.json").exists(),
                        "integrityVerified": True,
                        "packageSizeMb": float((existing or {}).get("packageSizeMb") or 0.0),
                        "completedAt": m.get("createdAt"),
                    }
                except Exception:
                    continue

        # Incluir archivos recién subidos a corpus/originales/ aún no inventariados en queue_state
        if self.originals_dir.exists():
            for f in sorted(self.originals_dir.iterdir()):
                if not f.is_file() or f.name == ".gitkeep":
                    continue
                if f.suffix.lower() not in SUPPORTED_AUDIO_EXTENSIONS:
                    continue
                if f.name.lower() in seen_filenames:
                    continue
                slug = re.sub(r"[^a-z0-9]+", "-", f.stem.lower()).strip("-") or f.name
                by_key[slug] = {
                    "songId": slug,
                    "packageFolder": None,
                    "filename": f.name,
                    "title": _strip_ext_title(f.name),
                    "artist": "En cola local",
                    "album": None,
                    "durationSec": 0.0,
                    "key": "E",
                    "scale": "minor",
                    "bpm": None,
                    "language": "es",
                    "status": "pending",
                    "vocalMatchReady": False,
                    "integrityVerified": False,
                    "packageSizeMb": 0.0,
                    "completedAt": None,
                }

        rank = {"ready": 0, "preparing": 1, "pending": 2, "error": 3}
        songs = sorted(
            by_key.values(),
            key=lambda s: (rank.get(str(s["status"]), 9), str(s["title"]).lower()),
        )

        now_iso = datetime.now(timezone.utc).isoformat()
        completed_count = sum(1 for s in songs if s["status"] == "ready")
        preparing_count = sum(1 for s in songs if s["status"] == "preparing")
        pending_count = sum(1 for s in songs if s["status"] == "pending")
        failed_count = sum(1 for s in songs if s["status"] == "error")

        if self.is_worker_running() and queue_status != "running":
            queue_status = "running"

        return {
            "schemaVersion": "1.2.0",
            "updatedAt": now_iso,
            "localUploadSupported": True,
            "engine": {
                "name": "KANTOK Local Engine",
                "version": ENGINE_VERSION,
                "url": f"http://{self.host}:{self.port}",
            },
            "queue": {
                "status": queue_status,
                "totalDetected": len(songs),
                "completed": completed_count,
                "pending": pending_count,
                "inProgress": preparing_count,
                "failed": failed_count,
                "duplicatesSkipped": duplicates_skipped,
                "activeSongTitle": active_song_title,
                "updatedAt": now_iso,
            },
            "songs": songs,
        }


def make_handler_class(ctx: KantokLocalEngineContext) -> type[BaseHTTPRequestHandler]:
    class KantokLocalEngineHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            # Registro conciso en stdout para diagnóstico sin ruido excesivo
            sys.stdout.write(f"[KANTOK ENGINE] {self.address_string()} - {format % args}\n")
            sys.stdout.flush()

        def _get_allowed_origin(self) -> str | None:
            origin = self.headers.get("Origin")
            if not origin:
                return None
            return origin if origin in ALLOWED_ORIGINS else None

        def _send_cors_headers(self) -> None:
            allowed_origin = self._get_allowed_origin()
            if allowed_origin:
                self.send_header("Access-Control-Allow-Origin", allowed_origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header(
                    "Access-Control-Allow-Headers",
                    "Content-Type, Authorization, X-Kantok-Token, X-Kantok-Device-Id, X-Filename",
                )
                self.send_header("Access-Control-Allow-Private-Network", "true")
                self.send_header("Access-Control-Max-Age", "600")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")

        def _send_json(self, status: int, payload: dict[str, Any]) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _check_origin_allowed_if_present(self) -> bool:
            origin = self.headers.get("Origin")
            if origin and origin not in ALLOWED_ORIGINS:
                self._send_json(
                    HTTPStatus.FORBIDDEN,
                    {"ok": False, "error": f"Origen no autorizado: {origin}"},
                )
                return False
            return True

        def _extract_token(self) -> str | None:
            auth = self.headers.get("Authorization", "")
            if auth.lower().startswith("bearer "):
                return auth[7:].strip()
            header_tok = self.headers.get("X-Kantok-Token")
            if header_tok:
                return header_tok.strip()
            return None

        def _require_auth(self) -> bool:
            if not self._check_origin_allowed_if_present():
                return False
            provided = self._extract_token()
            device_id = (self.headers.get("X-Kantok-Device-Id") or "").strip() or None
            if device_id and ctx.is_device_revoked(device_id):
                self._send_json(
                    HTTPStatus.UNAUTHORIZED,
                    {
                        "ok": False,
                        "error": "Este dispositivo fue revocado. Vuelve a vincularlo.",
                    },
                )
                return False
            if not provided or not secrets.compare_digest(provided, ctx.token):
                self._send_json(
                    HTTPStatus.UNAUTHORIZED,
                    {
                        "ok": False,
                        "error": "Autorización requerida para acceder a KANTOK Local Engine.",
                    },
                )
                return False
            if device_id:
                ctx.touch_device(device_id)
            return True

        def do_OPTIONS(self) -> None:
            origin = self.headers.get("Origin")
            if origin and origin not in ALLOWED_ORIGINS:
                self.send_response(HTTPStatus.FORBIDDEN)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            self.send_response(HTTPStatus.NO_CONTENT)
            self._send_cors_headers()
            self.send_header("Content-Length", "0")
            self.end_headers()

        def _send_html(self, status: int, html: str) -> None:
            body = html.encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            req_path = urllib.parse.unquote(parsed.path)

            # 0. Interfaz gráfica local accesible (http://127.0.0.1:47891/) para abrir KANTOK sin códigos manuales
            if req_path in ("/", "/qr"):
                lib = ctx.build_unified_library()
                ready_n = lib["queue"]["completed"]
                total_n = lib["queue"]["totalDetected"]
                open_url = f"https://kantok.app/#local_token={ctx.token}"
                active_devs = sum(1 for d in ctx.list_devices() if not d.get("revoked"))
                html = f"""<!doctype html>
<html lang="es"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>KANTOK Local Engine</title>
<style>
body{{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#101113;color:#f5f6f8;font-family:system-ui,-apple-system,sans-serif;padding:24px}}
.card{{max-width:440px;width:100%;background:#1c1d20;border:1px solid #2b2d33;border-radius:18px;padding:28px;text-align:center}}
h1{{margin:0 0 8px;font-size:1.5rem;letter-spacing:.08em}}
p{{color:#a1a5b0;font-size:.92rem;line-height:1.5;margin:8px 0 20px}}
.btn{{display:inline-block;background:#ffb343;color:#101113;text-decoration:none;font-weight:700;padding:13px 22px;border-radius:12px;font-size:.98rem}}
.meta{{margin-top:18px;font-size:.8rem;color:#7e828d}}
</style></head><body><div class="card">
<h1>KANTOK</h1>
<p>Motor local activo en este equipo.<br/><strong>{ready_n}/{total_n}</strong> canciones listas en tu biblioteca privada.</p>
<a class="btn" href="{open_url}">Abrir KANTOK ahora</a>
<div class="meta">Dispositivos recordados: {active_devs} · 100% local (127.0.0.1:{ctx.port})</div>
</div></body></html>"""
                self._send_html(HTTPStatus.OK, html)
                return

            # 1. Descubrimiento seguro sin exponer canciones privadas ni archivos
            if req_path in ("/health", "/api/health"):
                if not self._check_origin_allowed_if_present():
                    return
                lib = ctx.build_unified_library()
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "ok": True,
                        "service": "kantok-local-engine",
                        "version": ENGINE_VERSION,
                        "authRequired": True,
                        "localAutoPairSupported": True,
                        "readyCount": lib["queue"]["completed"],
                        "totalCount": lib["queue"]["totalDetected"],
                        "queueStatus": lib["queue"]["status"],
                    },
                )
                return

            # 1b. Lista de dispositivos autorizados recordados (requiere autorización)
            if req_path == "/api/devices":
                if not self._require_auth():
                    return
                self._send_json(HTTPStatus.OK, {"ok": True, "devices": ctx.list_devices()})
                return

            # 2. Verificación de token guardado
            if req_path == "/api/auth/verify":
                if not self._require_auth():
                    return
                self._send_json(
                    HTTPStatus.OK,
                    {"ok": True, "authorized": True, "version": ENGINE_VERSION},
                )
                return

            # 3. Biblioteca unificada (requiere autorización)
            if req_path in ("/api/library", "/api/library/"):
                if not self._require_auth():
                    return
                self._send_json(HTTPStatus.OK, ctx.build_unified_library())
                return

            # 4. Listado de carpetas *.rockvox (requiere autorización)
            if req_path in ("/api/list", "/api/list/"):
                if not self._require_auth():
                    return
                pkgs = (
                    sorted(d.name for d in ctx.processed_dir.glob("*.rockvox") if d.is_dir())
                    if ctx.processed_dir.exists()
                    else []
                )
                self._send_json(HTTPStatus.OK, {"packages": pkgs})
                return

            # 5. Activos de un paquete *.rockvox servido directamente desde corpus/procesados/
            if req_path.startswith("/api/packages/"):
                if not self._require_auth():
                    return
                rel_raw = req_path[len("/api/packages/") :].lstrip("/")
                rel_norm = os.path.normpath(rel_raw)
                if rel_norm.startswith("..") or os.path.isabs(rel_norm):
                    self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Ruta inválida."})
                    return
                target = (ctx.processed_dir / rel_norm).resolve()
                if not str(target).startswith(str(ctx.processed_dir)) or not target.is_file():
                    self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Archivo no encontrado."})
                    return
                # Bloquear acceso al archivo interno .engine_token
                if target.name.startswith("."):
                    self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Acceso denegado."})
                    return
                self._serve_file_with_range(target)
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Endpoint no encontrado."})

        def do_POST(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            req_path = urllib.parse.unquote(parsed.path)

            # 1a. Autorización local inmediata para la propia PC (sin códigos manuales de 6 dígitos)
            if req_path == "/api/pair/local-auto":
                if not self._check_origin_allowed_if_present():
                    return
                length = int(self.headers.get("Content-Length") or "0")
                raw = self.rfile.read(min(length, 4096)) if length > 0 else b"{}"
                try:
                    body = json.loads(raw.decode("utf-8")) if raw else {}
                except Exception:
                    body = {}
                label = str(body.get("deviceLabel") or "Esta computadora")
                dev = ctx.register_device(label=label, role="host")
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "ok": True,
                        "token": ctx.token,
                        "deviceId": dev["deviceId"],
                        "device": dev,
                        "version": ENGINE_VERSION,
                    },
                )
                return

            # 1b. Crear invitación QR temporal desde el motor local (requiere auth)
            if req_path == "/api/qr/create":
                if not self._require_auth():
                    return
                invite = ctx.create_qr_invite(ttl_sec=600)
                self._send_json(HTTPStatus.OK, {"ok": True, **invite})
                return

            # 1c. Canjear QR temporal sin código manual
            if req_path == "/api/pair/qr":
                if not self._check_origin_allowed_if_present():
                    return
                length = int(self.headers.get("Content-Length") or "0")
                raw = self.rfile.read(min(length, 4096))
                try:
                    body = json.loads(raw.decode("utf-8"))
                except Exception:
                    self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "JSON inválido."})
                    return
                qr_tok = str(body.get("qrToken") or "").strip()
                label = str(body.get("deviceLabel") or "Dispositivo autorizado por QR")
                res = ctx.redeem_qr_invite(qr_tok, label)
                if not res:
                    self._send_json(
                        HTTPStatus.UNAUTHORIZED,
                        {"ok": False, "error": "El código QR expiró o no es válido."},
                    )
                    return
                self._send_json(HTTPStatus.OK, res)
                return

            # 1d. Revocar uno o todos los dispositivos autorizados
            if req_path == "/api/devices/revoke":
                if not self._require_auth():
                    return
                length = int(self.headers.get("Content-Length") or "0")
                raw = self.rfile.read(min(length, 4096)) if length > 0 else b"{}"
                try:
                    body = json.loads(raw.decode("utf-8")) if raw else {}
                except Exception:
                    body = {}
                dev_id = body.get("deviceId")
                revoke_all = bool(body.get("all", False))
                revoked_count = ctx.revoke_devices(
                    device_id=str(dev_id) if dev_id else None,
                    revoke_all=revoke_all,
                )
                self._send_json(
                    HTTPStatus.OK,
                    {"ok": True, "revokedCount": revoked_count, "devices": ctx.list_devices()},
                )
                return

            # 1. Emparejamiento heredado por código o token (compatibilidad hacia atrás)
            if req_path == "/api/pair":
                if not self._check_origin_allowed_if_present():
                    return
                length = int(self.headers.get("Content-Length") or "0")
                raw = self.rfile.read(min(length, 4096))
                try:
                    body = json.loads(raw.decode("utf-8"))
                except Exception:
                    self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "JSON inválido."})
                    return
                code = str(body.get("code") or "").strip()
                if not code or not (
                    secrets.compare_digest(code, ctx.pairing_code)
                    or secrets.compare_digest(code, ctx.token)
                ):
                    self._send_json(
                        HTTPStatus.UNAUTHORIZED,
                        {"ok": False, "error": "Código de vinculación incorrecto."},
                    )
                    return
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "ok": True,
                        "token": ctx.token,
                        "version": ENGINE_VERSION,
                    },
                )
                return

            # 2. Subida segura de nuevas canciones hacia corpus/originales/ + disparo automático de cola
            if req_path in ("/api/upload", "/api/upload/"):
                if not self._require_auth():
                    return
                raw_header = self.headers.get("X-Filename") or ""
                decoded_name = urllib.parse.unquote(raw_header)
                safe_name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", Path(decoded_name).name).strip()
                ext = Path(safe_name).suffix.lower()

                if not safe_name or ext not in SUPPORTED_AUDIO_EXTENSIONS:
                    self._send_json(
                        HTTPStatus.BAD_REQUEST,
                        {
                            "ok": False,
                            "error": "Formato no compatible. Usa MP3, WAV, FLAC, OGG o M4A.",
                        },
                    )
                    return

                content_len = int(self.headers.get("Content-Length") or "0")
                if content_len <= 0 or content_len > 300 * 1024 * 1024:
                    self._send_json(
                        HTTPStatus.BAD_REQUEST,
                        {"ok": False, "error": "Tamaño de archivo inválido (máx. 300 MB)."},
                    )
                    return

                dest = (ctx.originals_dir / safe_name).resolve()
                if not str(dest).startswith(str(ctx.originals_dir)):
                    self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Nombre inválido."})
                    return

                already_exists = dest.exists()
                if not already_exists:
                    tmp_dest = dest.with_suffix(dest.suffix + ".uploading")
                    remaining = content_len
                    try:
                        with tmp_dest.open("wb") as out_f:
                            while remaining > 0:
                                chunk = self.rfile.read(min(remaining, 1024 * 1024))
                                if not chunk:
                                    break
                                out_f.write(chunk)
                                remaining -= len(chunk)
                        os.replace(tmp_dest, dest)
                    except Exception as exc:
                        tmp_dest.unlink(missing_ok=True)
                        self._send_json(
                            HTTPStatus.INTERNAL_SERVER_ERROR,
                            {"ok": False, "error": f"Error al guardar archivo: {exc}"},
                        )
                        return
                else:
                    # Drenar el cuerpo HTTP para mantener la conexión HTTP/1.1 limpia
                    remaining = content_len
                    while remaining > 0:
                        chunk = self.rfile.read(min(remaining, 1024 * 1024))
                        if not chunk:
                            break
                        remaining -= len(chunk)

                # Iniciar automáticamente la cola secuencial si está inactiva
                worker_started = ctx.trigger_batch_worker_if_idle()
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "ok": True,
                        "filename": safe_name,
                        "alreadyExists": already_exists,
                        "processingStarted": worker_started,
                    },
                )
                return

            # 3. Disparar cola manualmente si existen pendientes
            if req_path == "/api/queue/start":
                if not self._require_auth():
                    return
                started = ctx.trigger_batch_worker_if_idle()
                self._send_json(
                    HTTPStatus.OK,
                    {"ok": True, "started": started, "running": ctx.is_worker_running()},
                )
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Endpoint no encontrado."})

        def _serve_file_with_range(self, file_path: Path) -> None:
            file_size = file_path.stat().st_size
            ext = file_path.suffix.lower()
            content_type = (
                MIME_OVERRIDES.get(ext)
                or mimetypes.guess_type(str(file_path))[0]
                or "application/octet-stream"
            )

            range_header = self.headers.get("Range")
            start = 0
            end = file_size - 1
            status = HTTPStatus.OK

            if range_header and range_header.startswith("bytes="):
                spec = range_header[6:].split(",")[0].strip()
                parts = spec.split("-", 1)
                if len(parts) == 2:
                    try:
                        if parts[0]:
                            start = int(parts[0])
                        if parts[1]:
                            end = int(parts[1])
                        if start < 0 or end >= file_size or start > end:
                            self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                            self._send_cors_headers()
                            self.send_header("Content-Range", f"bytes */{file_size}")
                            self.send_header("Content-Length", "0")
                            self.end_headers()
                            return
                        status = HTTPStatus.PARTIAL_CONTENT
                    except ValueError:
                        start, end, status = 0, file_size - 1, HTTPStatus.OK

            length = max(0, end - start + 1)
            self.send_response(status)
            self._send_cors_headers()
            self.send_header("Content-Type", content_type)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(length))
            if status == HTTPStatus.PARTIAL_CONTENT:
                self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
            self.end_headers()

            with file_path.open("rb") as f:
                f.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = f.read(min(remaining, 256 * 1024))
                    if not chunk:
                        break
                    try:
                        self.wfile.write(chunk)
                    except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                        break
                    remaining -= len(chunk)

    return KantokLocalEngineHandler


def create_local_engine_server(
    project_root: Path,
    host: str = DEFAULT_HOST,
    port: int = DEFAULT_PORT,
    token: str | None = None,
    pairing_code: str | None = None,
) -> tuple[ThreadingHTTPServer, KantokLocalEngineContext]:
    if host not in ("127.0.0.1", "localhost"):
        raise ValueError(
            "Por seguridad, KANTOK Local Engine solo puede escuchar en 127.0.0.1 o localhost."
        )
    ctx = KantokLocalEngineContext(
        project_root=project_root,
        host=host,
        port=port,
        token=token,
        pairing_code=pairing_code,
    )
    server = ThreadingHTTPServer((host, port), make_handler_class(ctx))
    server.daemon_threads = True
    return server, ctx
