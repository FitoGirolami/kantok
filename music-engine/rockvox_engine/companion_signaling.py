"""
KANTOK Unified QR Session Hub — Modo Karaoke Compartido + Remote Monitor & Live Companion.

Módulo 100% local en la red Wi-Fi privada (RFC-1918 / loopback):
- Un ÚNICO QR temporal (`http://<LAN_IP>:47892/?companion=1&sid=<sid>&invite=<inviteToken>`)
  autoriza automáticamente al dispositivo móvil invitado sin introducir códigos manuales de 6 dígitos
  y sin crear cuentas ni instalar apps.
- Recuerda dispositivos invitados autorizados (`.shared_session_devices.json`) y permite al anfitrión
  revocar cualquier dispositivo o finalizar la sesión con un clic.
- Comparte únicamente metadatos de la biblioteca local dentro de la sesión activa (título, artista,
  duración) + cola colaborativa de karaoke + letras sincronizadas en vivo + monitor personal WebRTC P2P.
- Nunca expone archivos WAV/MP3/stems ni publica canciones privadas en GitHub o kantok.app.
- Mantiene compatibilidad total con las rutas /signal/* de Remote Monitor experimental.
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
QR_TTL_SEC = 900  # 15 minutos para QR temporal de sesión compartida
BRIDGE_VERSION = "1.0.0-qr-session"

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
    """Almacén thread-safe para la sesión única QR de karaoke compartido y señalización WebRTC."""

    def __init__(self, project_root: Path, port: int = DEFAULT_BRIDGE_PORT) -> None:
        self.project_root = project_root.resolve()
        self.dist_dir = self.project_root / "dist"
        self.processed_dir = self.project_root / "corpus" / "procesados"
        self.guests_path = self.processed_dir / ".shared_session_devices.json"
        self.port = port
        self._lock = threading.Lock()
        self._session: dict[str, Any] | None = None
        self._guests: dict[str, dict[str, Any]] = self._load_guests()

    def _load_guests(self) -> dict[str, dict[str, Any]]:
        if not self.guests_path.exists():
            return {}
        try:
            raw = json.loads(self.guests_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                return raw
        except Exception:
            pass
        return {}

    def _save_guests(self) -> None:
        try:
            self.processed_dir.mkdir(parents=True, exist_ok=True)
            tmp = self.guests_path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(self._guests, indent=2, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, self.guests_path)
        except Exception:
            pass

    def _scan_session_library(self) -> list[dict[str, Any]]:
        """Lee metadatos mínimos (título, artista, duración) de paquetes .rockvox locales listos."""
        songs: list[dict[str, Any]] = []
        if not self.processed_dir.exists():
            return songs
        for pkg_dir in sorted(self.processed_dir.glob("*.rockvox")):
            m_path = pkg_dir / "manifest.json"
            if not m_path.is_file():
                continue
            try:
                m = json.loads(m_path.read_text(encoding="utf-8"))
                song_id = str(m.get("songId") or pkg_dir.name.removesuffix(".rockvox"))
                meta = m.get("metadata") or {}
                src = m.get("source") or {}
                songs.append(
                    {
                        "songId": song_id,
                        "packageFolder": pkg_dir.name,
                        "title": str(meta.get("title") or pkg_dir.stem),
                        "artist": str(meta.get("artist") or "Artista local"),
                        "durationSec": float(src.get("durationSec") or 0.0),
                    }
                )
            except Exception:
                continue
        songs.sort(key=lambda s: str(s["title"]).lower())
        return songs

    def create_session(self) -> dict[str, Any]:
        with self._lock:
            now = time.time()
            lan_ip = detect_lan_ipv4()
            sid = secrets.token_hex(8)
            pin = f"{secrets.randbelow(1_000_000):06d}"
            invite_token = secrets.token_urlsafe(18)
            host_secret = secrets.token_urlsafe(24)
            # QR único: incorpora autorización criptográfica temporal (sin códigos manuales)
            qr_url = f"http://{lan_ip}:{self.port}/?companion=1&sid={sid}&invite={invite_token}"
            self._session = {
                "sessionId": sid,
                "pin": pin,
                "inviteToken": invite_token,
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
                "queue": [],
                "nowPlaying": None,
                "pendingPlayRequest": None,
            }
            return {
                "sessionId": sid,
                "pin": pin,
                "inviteToken": invite_token,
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

    def _find_guest_by_token(self, guest_token: str) -> dict[str, Any] | None:
        if not guest_token:
            return None
        for g in self._guests.values():
            tok = g.get("guestToken")
            if isinstance(tok, str) and secrets.compare_digest(tok, guest_token):
                if g.get("revoked"):
                    return None
                return g
        return None

    # --- Sesión compartida de karaoke mediante QR único ---

    def join_shared_session(
        self,
        session_id: str,
        invite_token: str,
        guest_token: str,
        device_label: str,
        client_ip: str,
    ) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._session
            if not s or s["status"] == "closed":
                return HTTPStatus.NOT_FOUND, {
                    "ok": False,
                    "error": "No hay una sesión de karaoke activa en este momento.",
                }
            if session_id and s["sessionId"] != session_id:
                return HTTPStatus.NOT_FOUND, {
                    "ok": False,
                    "error": "La sesión QR anterior finalizó. Escanea el QR actual en la PC.",
                }

            now_ms = int(time.time() * 1000)
            # 1. Recordar dispositivo previamente autorizado (no solicitar autorización en cada visita válida)
            remembered = self._find_guest_by_token(guest_token)
            if remembered is not None:
                remembered["lastSeenEpochMs"] = now_ms
                remembered["clientIp"] = client_ip
                self._save_guests()
                return HTTPStatus.OK, {
                    "ok": True,
                    "sessionId": s["sessionId"],
                    "guestId": remembered["guestId"],
                    "guestToken": remembered["guestToken"],
                    "deviceLabel": remembered["deviceLabel"],
                    "remembered": True,
                    "role": "guest",
                }

            # 2. Autorización segura embebida en el escaneo del QR temporal
            if time.time() > s["expiresAt"]:
                return HTTPStatus.GONE, {
                    "ok": False,
                    "error": "El QR temporal expiró. Pide al anfitrión generar uno nuevo.",
                }
            valid_invite = bool(
                invite_token
                and (
                    secrets.compare_digest(s["inviteToken"], invite_token.strip())
                    or secrets.compare_digest(s["pin"], invite_token.strip())
                )
            )
            if not valid_invite:
                return HTTPStatus.UNAUTHORIZED, {
                    "ok": False,
                    "error": "Invitación QR no válida. Escanea el código QR mostrado en la PC.",
                }

            guest_id = f"guest_{secrets.token_hex(6)}"
            new_tok = secrets.token_urlsafe(24)
            rec = {
                "guestId": guest_id,
                "guestToken": new_tok,
                "deviceLabel": (device_label or "Invitado móvil")[:80],
                "clientIp": client_ip,
                "createdAtEpochMs": now_ms,
                "lastSeenEpochMs": now_ms,
                "revoked": False,
            }
            self._guests[guest_id] = rec
            self._save_guests()
            return HTTPStatus.OK, {
                "ok": True,
                "sessionId": s["sessionId"],
                "guestId": guest_id,
                "guestToken": new_tok,
                "deviceLabel": rec["deviceLabel"],
                "remembered": False,
                "role": "guest",
            }

    def get_karaoke_state(
        self, session_id: str, guest_token: str, host_secret: str
    ) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._session
            if not s or s["status"] == "closed":
                return HTTPStatus.OK, {"ok": True, "sessionActive": False}
            if session_id and s["sessionId"] != session_id:
                return HTTPStatus.NOT_FOUND, {"ok": False, "error": "Sesión no activa."}

            is_host = bool(host_secret and secrets.compare_digest(s["hostSecret"], host_secret))
            guest = None if is_host else self._find_guest_by_token(guest_token)
            if not is_host and guest is None:
                return HTTPStatus.UNAUTHORIZED, {
                    "ok": False,
                    "error": "Dispositivo no autorizado o revocado por el anfitrión.",
                }

            if guest is not None:
                guest["lastSeenEpochMs"] = int(time.time() * 1000)

            library = self._scan_session_library()
            payload: dict[str, Any] = {
                "ok": True,
                "sessionActive": True,
                "sessionId": s["sessionId"],
                "library": library,
                "queue": list(s["queue"]),
                "nowPlaying": s["nowPlaying"],
                "monitorStatus": s["status"],
            }
            if is_host:
                payload["pendingPlayRequest"] = s["pendingPlayRequest"]
                payload["guests"] = [
                    {
                        "guestId": g["guestId"],
                        "deviceLabel": g["deviceLabel"],
                        "clientIp": g["clientIp"],
                        "lastSeenEpochMs": g["lastSeenEpochMs"],
                        "revoked": bool(g.get("revoked")),
                    }
                    for g in sorted(
                        self._guests.values(),
                        key=lambda x: int(x.get("lastSeenEpochMs") or 0),
                        reverse=True,
                    )
                ]
            return HTTPStatus.OK, payload

    def add_to_queue(
        self,
        session_id: str,
        guest_token: str,
        host_secret: str,
        song_id: str,
        play_now: bool = False,
        requested_by: str | None = None,
    ) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._session
            if not s or s["status"] == "closed" or (session_id and s["sessionId"] != session_id):
                return HTTPStatus.NOT_FOUND, {"ok": False, "error": "Sesión no activa."}

            is_host = bool(host_secret and secrets.compare_digest(s["hostSecret"], host_secret))
            guest = None if is_host else self._find_guest_by_token(guest_token)
            if not is_host and guest is None:
                return HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "Acceso no autorizado."}

            library = self._scan_session_library()
            song = next(
                (item for item in library if item["songId"] == song_id or item["packageFolder"] == song_id),
                None,
            )
            if not song:
                return HTTPStatus.NOT_FOUND, {
                    "ok": False,
                    "error": "Canción no disponible en la biblioteca de esta sesión.",
                }

            requester = (
                (requested_by or ("Anfitrión" if is_host else guest["deviceLabel"]))[:60]
            )
            item = {
                "queueItemId": f"q_{secrets.token_hex(5)}",
                "songId": song["songId"],
                "packageFolder": song["packageFolder"],
                "title": song["title"],
                "artist": song["artist"],
                "durationSec": song["durationSec"],
                "requestedBy": requester,
                "addedAtEpochMs": int(time.time() * 1000),
            }
            s["queue"].append(item)

            # Si el invitado elige "Cantar ahora" y no hay nada reproduciéndose, notificar al anfitrión
            now_playing = s.get("nowPlaying") or {}
            if play_now and not now_playing.get("isPlaying"):
                s["pendingPlayRequest"] = item

            return HTTPStatus.OK, {"ok": True, "item": item, "queue": list(s["queue"])}

    def host_sync_now_playing(
        self, session_id: str, host_secret: str, payload: dict[str, Any]
    ) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._require_host(session_id, host_secret)
            if not s:
                return HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "Credenciales de host inválidas."}
            s["nowPlaying"] = {
                "songId": payload.get("songId"),
                "title": str(payload.get("title") or ""),
                "artist": str(payload.get("artist") or ""),
                "isPlaying": bool(payload.get("isPlaying")),
                "currentTimeSec": float(payload.get("currentTimeSec") or 0.0),
                "durationSec": float(payload.get("durationSec") or 0.0),
                "lines": payload.get("lines") if isinstance(payload.get("lines"), list) else [],
                "updatedAtEpochMs": int(time.time() * 1000),
            }
            return HTTPStatus.OK, {"ok": True}

    def host_queue_action(
        self, session_id: str, host_secret: str, action: str, queue_item_id: str = ""
    ) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._require_host(session_id, host_secret)
            if not s:
                return HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "Credenciales de host inválidas."}
            popped = None
            if action == "pop":
                if s["queue"]:
                    popped = s["queue"].pop(0)
                s["pendingPlayRequest"] = None
            elif action == "remove" and queue_item_id:
                s["queue"] = [q for q in s["queue"] if q["queueItemId"] != queue_item_id]
                if s.get("pendingPlayRequest") and s["pendingPlayRequest"]["queueItemId"] == queue_item_id:
                    s["pendingPlayRequest"] = None
            elif action == "clear":
                s["queue"] = []
                s["pendingPlayRequest"] = None
            elif action == "consume_play_request":
                req = s.get("pendingPlayRequest")
                if req:
                    s["queue"] = [q for q in s["queue"] if q["queueItemId"] != req["queueItemId"]]
                popped = req
                s["pendingPlayRequest"] = None
            return HTTPStatus.OK, {"ok": True, "item": popped, "queue": list(s["queue"])}

    def host_revoke_guest(
        self, session_id: str, host_secret: str, guest_id: str | None, revoke_all: bool
    ) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._require_host(session_id, host_secret)
            if not s:
                return HTTPStatus.UNAUTHORIZED, {"ok": False, "error": "Credenciales de host inválidas."}
            revoked_tokens: set[str] = set()
            count = 0
            if revoke_all:
                for g in self._guests.values():
                    if not g.get("revoked"):
                        g["revoked"] = True
                        count += 1
                    if isinstance(g.get("guestToken"), str):
                        revoked_tokens.add(g["guestToken"])
            elif guest_id and guest_id in self._guests:
                g = self._guests[guest_id]
                if not g.get("revoked"):
                    g["revoked"] = True
                    count = 1
                if isinstance(g.get("guestToken"), str):
                    revoked_tokens.add(g["guestToken"])

            if s.get("clientToken") in revoked_tokens:
                s["clientToken"] = None
                s["status"] = "waiting_for_phone"
                s["offer"] = None
                s["answer"] = None
                s["hostIce"] = []
                s["clientIce"] = []
            self._save_guests()
            return HTTPStatus.OK, {"ok": True, "revokedCount": count}

    def activate_guest_monitor(self, session_id: str, guest_token: str) -> tuple[int, dict[str, Any]]:
        """Permite a un invitado ya autorizado por QR activar el monitor personal WebRTC en 1 toque."""
        with self._lock:
            s = self._session
            if not s or s["status"] == "closed" or s["sessionId"] != session_id:
                return HTTPStatus.NOT_FOUND, {"ok": False, "error": "Sesión no activa."}
            guest = self._find_guest_by_token(guest_token)
            if guest is None:
                return HTTPStatus.UNAUTHORIZED, {
                    "ok": False,
                    "error": "Dispositivo no autorizado o revocado.",
                }
            s["clientToken"] = guest["guestToken"]
            s["pendingClient"] = {
                "deviceLabel": guest["deviceLabel"],
                "clientIp": guest["clientIp"],
                "requestedAtEpochMs": int(time.time() * 1000),
            }
            s["status"] = "authorized"
            s["generation"] = int(s["generation"]) + 1
            s["offer"] = None
            s["answer"] = None
            s["hostIce"] = []
            s["clientIce"] = []
            return HTTPStatus.OK, {
                "ok": True,
                "status": "authorized",
                "clientToken": guest["guestToken"],
                "generation": s["generation"],
            }

    # --- Rutas heredadas /signal/* de Remote Monitor WebRTC (100% preservadas) ---

    def join_from_phone(
        self, session_id: str, pin: str, device_label: str, client_ip: str
    ) -> tuple[int, dict[str, Any]]:
        with self._lock:
            s = self._session
            if not s or s["sessionId"] != session_id or s["status"] == "closed":
                return HTTPStatus.NOT_FOUND, {"ok": False, "error": "Sesión no encontrada o cerrada."}
            if time.time() > s["expiresAt"] and s["status"] == "waiting_for_phone":
                return HTTPStatus.GONE, {"ok": False, "error": "El código QR expiró. Genera uno nuevo en la PC."}
            valid = secrets.compare_digest(s["pin"], pin.strip()) or secrets.compare_digest(
                s["inviteToken"], pin.strip()
            )
            if not valid:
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
                        "Content-Type, X-Host-Secret, X-Client-Token, X-Guest-Token",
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
            raw = self.rfile.read(min(max(0, length), 512 * 1024))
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

            if req_path == "/api/karaoke/state":
                sid = (qs.get("sessionId") or [""])[0]
                guest_tok = self.headers.get("X-Guest-Token") or ""
                host_sec = self.headers.get("X-Host-Secret") or ""
                if host_sec and not is_loopback_ip(self._client_ip()):
                    host_sec = ""
                st, data = store.get_karaoke_state(sid, guest_tok, host_sec)
                self._send_json(st, data)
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

            # --- Endpoints de sesión compartida de karaoke ---
            if req_path == "/api/karaoke/join":
                st, data = store.join_shared_session(
                    session_id=str(body.get("sessionId") or ""),
                    invite_token=str(body.get("inviteToken") or ""),
                    guest_token=str(body.get("guestToken") or self.headers.get("X-Guest-Token") or ""),
                    device_label=str(body.get("deviceLabel") or "Invitado móvil"),
                    client_ip=self._client_ip(),
                )
                self._send_json(st, data)
                return

            if req_path == "/api/karaoke/queue/add":
                host_sec = self.headers.get("X-Host-Secret") or ""
                if host_sec and not is_loopback_ip(self._client_ip()):
                    host_sec = ""
                st, data = store.add_to_queue(
                    session_id=str(body.get("sessionId") or ""),
                    guest_token=self.headers.get("X-Guest-Token") or "",
                    host_secret=host_sec,
                    song_id=str(body.get("songId") or body.get("packageFolder") or ""),
                    play_now=bool(body.get("playNow", False)),
                    requested_by=body.get("requestedBy"),
                )
                self._send_json(st, data)
                return

            if req_path == "/api/karaoke/monitor/activate":
                st, data = store.activate_guest_monitor(
                    session_id=str(body.get("sessionId") or ""),
                    guest_token=self.headers.get("X-Guest-Token") or "",
                )
                self._send_json(st, data)
                return

            if req_path.startswith("/api/karaoke/host/"):
                if not is_loopback_ip(self._client_ip()):
                    self._send_json(HTTPStatus.FORBIDDEN, {"ok": False, "error": "Solo host PC (127.0.0.1)."})
                    return
                sid = str(body.get("sessionId") or "")
                secret = self.headers.get("X-Host-Secret") or ""
                if req_path == "/api/karaoke/host/sync":
                    st, data = store.host_sync_now_playing(sid, secret, body)
                    self._send_json(st, data)
                    return
                if req_path == "/api/karaoke/host/queue/action":
                    st, data = store.host_queue_action(
                        sid,
                        secret,
                        str(body.get("action") or ""),
                        str(body.get("queueItemId") or ""),
                    )
                    self._send_json(st, data)
                    return
                if req_path == "/api/karaoke/host/revoke":
                    st, data = store.host_revoke_guest(
                        sid,
                        secret,
                        body.get("guestId"),
                        bool(body.get("all", False)),
                    )
                    self._send_json(st, data)
                    return

            # --- Rutas exclusivas del anfitrión PC (/signal/session/* y /signal/host/*) ---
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

            # --- Rutas del cliente móvil WebRTC (/signal/*) ---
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
    Crea el puente LAN unificado de karaoke compartido y señalización WebRTC.
    Rechaza estrictamente cualquier IP externa fuera de RFC-1918 / loopback.
    """
    store = CompanionSessionStore(project_root=project_root, port=port)
    server = ThreadingHTTPServer((bind_host, port), make_companion_handler(store))
    server.daemon_threads = True
    return server, store
