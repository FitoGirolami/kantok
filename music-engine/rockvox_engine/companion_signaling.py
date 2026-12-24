"""
KANTOK Remote Monitor & Live Companion — Servidor de señalización WebRTC LAN.

Módulo experimental e independiente que:
- Opera exclusivamente en la red local Wi-Fi (rechaza IPs públicas fuera de RFC-1918 / loopback).
- Separa estrictamente la gestión del anfitrión PC (127.0.0.1 únicamente, con CORS/PNA para https://kantok.app)
  del acceso móvil (emparejamiento temporal por QR de 5 minutos + autorización explícita en la PC).
- Sirve únicamente el frontend estático público de dist/ (0 canciones privadas, 0 corpus/, 0 stems)
  para evitar bloqueos de contenido mixto HTTPS->HTTP en iOS Safari y Android Chrome.
- No transmite audio a servidores externos: el audio viaja 100% P2P por WebRTC dentro del Wi-Fi local.
"""

from __future__ import annotations

import ipaddress
import json
import mimetypes
import os
import secrets
import socket
import sys
import threading
import time
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

DEFAULT_BRIDGE_PORT = 47892
QR_TTL_SEC = 300
BRIDGE_VERSION = "0.1.0-experimental"

HOST_ALLOWED_ORIGINS = {
    "https://kantok.app",
    "https://www.kantok.app",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
}


def detect_lan_ipv4() -> str:
    """Detecta la IP privada LAN (Wi-Fi/Ethernet) actual sin enviar tráfico real a Internet."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("192.168.1.1", 80))
            ip = s.getsockname()[0]
            if is_private_or_loopback_ip(ip) and not ip.startswith("127."):
                return ip
    except Exception:
        pass
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            ip = str(info[4][0])
            if is_private_or_loopback_ip(ip) and not ip.startswith("127."):
                return ip
    except Exception:
        pass
    return "127.0.0.1"


def is_private_or_loopback_ip(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
        return bool(ip.is_private or ip.is_loopback or ip.is_link_local)
    except ValueError:
        return False


def is_loopback_ip(ip_str: str) -> bool:
    try:
        return ipaddress.ip_address(ip_str).is_loopback
    except ValueError:
        return False


class CompanionSessionStore:
    """Almacén en memoria thread-safe para sesiones temporales de señalización WebRTC LAN."""

    def __init__(self, project_root: Path, port: int = DEFAULT_BRIDGE_PORT) -> None:
        self.project_root = project_root.resolve()
        self.dist_dir = self.project_root / "dist"
        self.port = port
        self._lock = threading.Lock()
        self._session: dict[str, Any] | None = None

    def create_session(self) -> dict[str, Any]:
        with self._lock:
            now = time.time()
            lan_ip = detect_lan_ipv4()
            sid = secrets.token_hex(8)
            pin = f"{secrets.randbelow(1_000_000):06d}"
            host_secret = secrets.token_urlsafe(24)
            qr_url = f"http://{lan_ip}:{self.port}/?companion=1&sid={sid}&pin={pin}"
            self._session = {
                "sessionId": sid,
                "pin": pin,
                "hostSecret": host_secret,
                "lanIp": lan_ip,
                "port": self.port,
                "qrUrl": qr_url,
                "createdAt": now,
                "expiresAt": now + QR_TTL_SEC,
                "status": "waiting_for_phone",  # waiting_for_phone | pending_approval | authorized | denied | closed
                "pendingClient": None,
                "clientToken": None,
                "offer": None,
                "answer": None,
                "hostIce": [],
                "clientIce": [],
                "generation": 1,
            }
            return {
                "sessionId": sid,
                "pin": pin,
                "hostSecret": host_secret,
                "lanIp": lan_ip,
                "port": self.port,
                "qrUrl": qr_url,
                "expiresAtEpochMs": int(self._session["expiresAt"] * 1000),
                "ttlSec": QR_TTL_SEC,
            }

    def _require_host(self, session_id: str, host_secret: str) -> dict[str, Any] | None:
        s = self._session
        if not s or s["sessionId"] != session_id:
            return None
        if not secrets.compare_digest(s["hostSecret"], host_secret):
            return None
        return s

    def join_from_phone(
        self, session_id: str, pin: str, device_label: str, client_ip: str
    ) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._session
            if not s or s["sessionId"] != session_id or s["status"] == "closed":
                return HTTPStatus.NOT_FOUND, {"ok": False, "error": "Sesión no encontrada o cerrada."}
            if time.time() > s["expiresAt"] and s["status"] == "waiting_for_phone":
                return HTTPStatus.GONE, {"ok": False, "error": "El código QR expiró. Genera uno nuevo en la PC."}
            if not secrets.compare_digest(s["pin"], pin.strip()):
                return HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "PIN temporal incorrecto."}
            if s["status"] not in ("waiting_for_phone", "pending_approval"):
                return HTTPStatus.CONFLICT, {"ok": False, "error": "Ya existe un teléfono conectado a esta sesión."}

            client_token = secrets.token_urlsafe(24)
            s["clientToken"] = client_token
            s["status"] = "pending_approval"
            s["pendingClient"] = {
                "deviceLabel": (device_label or "Teléfono móvil")[:80],
                "clientIp": client_ip,
                "requestedAtEpochMs": int(time.time() * 1000),
            }
            return HTTPStatus.OK, {
                "ok": True,
                "status": "pending_approval",
                "clientToken": client_token,
            }

    def authorize_phone(self, session_id: str, host_secret: str, allow: bool) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._require_host(session_id, host_secret)
            if not s:
                return HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "Credenciales de host inválidas."}
            if not allow:
                s["status"] = "denied"
                s["clientToken"] = None
                s["pendingClient"] = None
                return HTTPStatus.OK, {"ok": True, "status": "denied"}
            s["status"] = "authorized"
            s["offer"] = None
            s["answer"] = None
            s["hostIce"] = []
            s["clientIce"] = []
            return HTTPStatus.OK, {"ok": True, "status": "authorized", "generation": s["generation"]}

    def close_session(self, session_id: str, host_secret: str) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._require_host(session_id, host_secret)
            if not s:
                return HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "Credenciales de host inválidas."}
            s["status"] = "closed"
            self._session = None
            return HTTPStatus.OK, {"ok": True, "status": "closed"}

    def get_host_state(self, session_id: str, host_secret: str) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._require_host(session_id, host_secret)
            if not s:
                return HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "Sesión o credencial inválida."}
            return HTTPStatus.OK, {
                "ok": True,
                "sessionId": s["sessionId"],
                "status": s["status"],
                "generation": s["generation"],
                "expiresAtEpochMs": int(s["expiresAt"] * 1000),
                "pendingClient": s["pendingClient"],
                "answer": s["answer"],
                "clientIce": list(s["clientIce"]),
            }

    def set_host_offer(self, session_id: str, host_secret: str, sdp: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._require_host(session_id, host_secret)
            if not s or s["status"] != "authorized":
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Sesión no autorizada."}
            s["offer"] = sdp
            s["answer"] = None
            s["hostIce"] = []
            s["clientIce"] = []
            return HTTPStatus.OK, {"ok": True, "generation": s["generation"]}

    def add_host_ice(self, session_id: str, host_secret: str, candidate: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._require_host(session_id, host_secret)
            if not s or s["status"] != "authorized":
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Sesión no autorizada."}
            s["hostIce"].append(candidate)
            return HTTPStatus.OK, {"ok": True, "count": len(s["hostIce"])}

    def _require_client(self, session_id: str, client_token: str) -> dict[str, Any] | None:
        s = self._session
        if not s or s["sessionId"] != session_id:
            return None
        tok = s.get("clientToken")
        if not tok or not secrets.compare_digest(tok, client_token):
            return None
        return s

    def get_client_state(self, session_id: str, client_token: str) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._require_client(session_id, client_token)
            if not s:
                return HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "Sesión no autorizada o cerrada."}
            return HTTPStatus.OK, {
                "ok": True,
                "sessionId": s["sessionId"],
                "status": s["status"],
                "generation": s["generation"],
                "offer": s["offer"] if s["status"] == "authorized" else None,
                "hostIce": list(s["hostIce"]) if s["status"] == "authorized" else [],
            }

    def set_client_answer(
        self, session_id: str, client_token: str, sdp: dict[str, Any]
    ) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._require_client(session_id, client_token)
            if not s or s["status"] != "authorized":
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Sesión no autorizada."}
            s["answer"] = sdp
            return HTTPStatus.OK, {"ok": True}

    def add_client_ice(
        self, session_id: str, client_token: str, candidate: dict[str, Any]
    ) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._require_client(session_id, client_token)
            if not s or s["status"] != "authorized":
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Sesión no autorizada."}
            s["clientIce"].append(candidate)
            return HTTPStatus.OK, {"ok": True, "count": len(s["clientIce"])}

    def request_client_reconnect(self, session_id: str, client_token: str) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._require_client(session_id, client_token)
            if not s or s["status"] != "authorized":
                return HTTPStatus.FORBIDDEN, {"ok": False, "error": "Sesión no autorizada."}
            s["generation"] = int(s["generation"]) + 1
            s["offer"] = None
            s["answer"] = None
            s["hostIce"] = []
            s["clientIce"] = []
            return HTTPStatus.OK, {"ok": True, "generation": s["generation"]}


def make_companion_handler(store: CompanionSessionStore) -> type[BaseHTTPRequestHandler]:
    class CompanionBridgeHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            sys.stdout.write(f"[KANTOK COMPANION] {self.address_string()} - {format % args}\n")
            sys.stdout.flush()

        def _client_ip(self) -> str:
            return str(self.client_address[0])

        def _check_lan_only(self) -> bool:
            if not is_private_or_loopback_ip(self._client_ip()):
                self._send_json(
                    HTTPStatus.FORBIDDEN,
                    {"ok": False, "error": "Acceso restringido exclusivamente a red local Wi-Fi."},
                )
                return False
            return True

        def _send_cors_headers(self) -> None:
            origin = self.headers.get("Origin")
            if origin:
                allowed = origin in HOST_ALLOWED_ORIGINS or origin.startswith(
                    (f"http://{detect_lan_ipv4()}:", "http://192.168.", "http://10.", "http://172.")
                )
                if allowed:
                    self.send_header("Access-Control-Allow-Origin", origin)
                    self.send_header("Vary", "Origin")
                    self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                    self.send_header(
                        "Access-Control-Allow-Headers",
                        "Content-Type, X-Host-Secret, X-Client-Token",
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

        def _read_json_body(self) -> dict[str, Any] | None:
            length = int(self.headers.get("Content-Length") or "0")
            raw = self.rfile.read(min(max(0, length), 256 * 1024))
            if not raw:
                return {}
            try:
                return json.loads(raw.decode("utf-8"))
            except Exception:
                return None

        def do_OPTIONS(self) -> None:
            if not self._check_lan_only():
                return
            self.send_response(HTTPStatus.NO_CONTENT)
            self._send_cors_headers()
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:
            if not self._check_lan_only():
                return
            parsed = urllib.parse.urlparse(self.path)
            req_path = urllib.parse.unquote(parsed.path)
            qs = urllib.parse.parse_qs(parsed.query)

            if req_path in ("/signal/health", "/health"):
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "ok": True,
                        "service": "kantok-live-companion-bridge",
                        "version": BRIDGE_VERSION,
                        "lanIp": detect_lan_ipv4(),
                        "port": store.port,
                    },
                )
                return

            if req_path == "/signal/host/state":
                if not is_loopback_ip(self._client_ip()):
                    self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Solo loopback 127.0.0.1."})
                    return
                sid = (qs.get("sessionId") or [""])[0]
                secret = self.headers.get("X-Host-Secret") or ""
                st, data = store.get_host_state(sid, secret)
                self._send_json(st, data)
                return

            if req_path == "/signal/client/state":
                sid = (qs.get("sessionId") or [""])[0]
                tok = self.headers.get("X-Client-Token") or ""
                st, data = store.get_client_state(sid, tok)
                self._send_json(st, data)
                return

            # Servir el frontend estático público desde dist/ (0 canciones privadas, 0 corpus/)
            self._serve_public_dist(req_path)

        def do_POST(self) -> None:
            if not self._check_lan_only():
                return
            parsed = urllib.parse.urlparse(self.path)
            req_path = urllib.parse.unquote(parsed.path)
            body = self._read_json_body()
            if body is None:
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "JSON inválido."})
                return

            # Rutas exclusivas del anfitrión PC (127.0.0.1 únicamente)
            if req_path.startswith("/signal/session/") or req_path.startswith("/signal/host/"):
                if not is_loopback_ip(self._client_ip()):
                    self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Solo host PC (127.0.0.1)."})
                    return

                if req_path == "/signal/session/create":
                    self._send_json(HTTPStatus.OK, {"ok": True, **store.create_session()})
                    return

                sid = str(body.get("sessionId") or "")
                secret = self.headers.get("X-Host-Secret") or ""

                if req_path == "/signal/session/authorize":
                    st, data = store.authorize_phone(sid, secret, bool(body.get("allow", True)))
                    self._send_json(st, data)
                    return

                if req_path == "/signal/session/close":
                    st, data = store.close_session(sid, secret)
                    self._send_json(st, data)
                    return

                if req_path == "/signal/host/offer":
                    st, data = store.set_host_offer(sid, secret, body.get("sdp") or {})
                    self._send_json(st, data)
                    return

                if req_path == "/signal/host/ice":
                    st, data = store.add_host_ice(sid, secret, body.get("candidate") or {})
                    self._send_json(st, data)
                    return

            # Rutas del cliente móvil en la red Wi-Fi LAN
            if req_path == "/signal/join":
                st, data = store.join_from_phone(
                    session_id=str(body.get("sessionId") or ""),
                    pin=str(body.get("pin") or ""),
                    device_label=str(body.get("deviceLabel") or "Teléfono"),
                    client_ip=self._client_ip(),
                )
                self._send_json(st, data)
                return

            sid = str(body.get("sessionId") or "")
            tok = self.headers.get("X-Client-Token") or ""

            if req_path == "/signal/client/answer":
                st, data = store.set_client_answer(sid, tok, body.get("sdp") or {})
                self._send_json(st, data)
                return

            if req_path == "/signal/client/ice":
                st, data = store.add_client_ice(sid, tok, body.get("candidate") or {})
                self._send_json(st, data)
                return

            if req_path == "/signal/client/reconnect":
                st, data = store.request_client_reconnect(sid, tok)
                self._send_json(st, data)
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Ruta no encontrada."})

        def _serve_public_dist(self, req_path: str) -> None:
            if not store.dist_dir.exists():
                self._send_json(
                    HTTPStatus.SERVICE_UNAVAILABLE,
                    {"ok": False, "error": "Compila el frontend (npm run build) para servir el companion LAN."},
                )
                return
            rel = "index.html" if req_path in ("", "/") else req_path.lstrip("/")
            rel_norm = os.path.normpath(rel)
            if rel_norm.startswith("..") or os.path.isabs(rel_norm):
                self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "Ruta inválida."})
                return
            target = (store.dist_dir / rel_norm).resolve()
            if not str(target).startswith(str(store.dist_dir)) or not target.is_file():
                # Fallback SPA a index.html para rutas de navegador
                target = (store.dist_dir / "index.html").resolve()
                if not target.is_file():
                    self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "No encontrado."})
                    return

            data = target.read_bytes()
            mime = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
            if target.suffix == ".js":
                mime = "application/javascript; charset=utf-8"
            elif target.suffix == ".css":
                mime = "text/css; charset=utf-8"
            elif target.suffix == ".html":
                mime = "text/html; charset=utf-8"

            self.send_response(HTTPStatus.OK)
            self._send_cors_headers()
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    return CompanionBridgeHandler


def create_companion_bridge_server(
    project_root: Path,
    bind_host: str = "0.0.0.0",
    port: int = DEFAULT_BRIDGE_PORT,
) -> tuple[ThreadingHTTPServer, CompanionSessionStore]:
    """
    Crea el puente LAN de señalización WebRTC.
    Aunque escuche en interfaces locales para aceptar conexiones Wi-Fi del teléfono,
    el handler rechaza estrictamente cualquier IP externa fuera de RFC-1918 / loopback.
    """
    store = CompanionSessionStore(project_root=project_root, port=port)
    server = ThreadingHTTPServer((bind_host, port), make_companion_handler(store))
    server.daemon_threads = True
    return server, store
