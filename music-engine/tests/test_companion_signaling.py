"""Pruebas unitarias para el puente de señalización WebRTC LAN (KANTOK Live Companion)."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

from rockvox_engine.companion_signaling import (
    create_companion_bridge_server,
    is_private_or_loopback_ip,
)


def _req(
    url: str,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    payload: dict | None = None,
) -> tuple[int, dict[str, str], dict]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    hdrs = {"Content-Type": "application/json", **(headers or {})}
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            body = json.loads(r.read().decode("utf-8"))
            return r.status, {k.lower(): v for k, v in r.headers.items()}, body
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8")
        return err.code, {k.lower(): v for k, v in err.headers.items()}, json.loads(raw)


def test_rfc1918_ip_filter() -> None:
    assert is_private_or_loopback_ip("127.0.0.1") is True
    assert is_private_or_loopback_ip("192.168.1.31") is True
    assert is_private_or_loopback_ip("10.0.0.5") is True
    assert is_private_or_loopback_ip("172.16.10.2") is True
    assert is_private_or_loopback_ip("8.8.8.8") is False
    assert is_private_or_loopback_ip("1.1.1.1") is False


def test_companion_qr_pairing_explicit_auth_and_sdp_exchange(tmp_path: Path) -> None:
    (tmp_path / "dist").mkdir()
    (tmp_path / "dist" / "index.html").write_text("<html><body>KANTOK</body></html>", encoding="utf-8")

    server, _store = create_companion_bridge_server(tmp_path, bind_host="127.0.0.1", port=0)
    port = server.server_address[1]
    base = f"http://127.0.0.1:{port}"
    th = threading.Thread(target=server.serve_forever, daemon=True)
    th.start()

    try:
        # 1. Host PC crea sesión temporal con QR y PIN
        st, hdrs, created = _req(
            f"{base}/signal/session/create",
            method="POST",
            headers={"Origin": "https://kantok.app"},
            payload={},
        )
        assert st == 200
        assert hdrs["access-control-allow-origin"] == "https://kantok.app"
        assert hdrs["access-control-allow-private-network"] == "true"

        sid = created["sessionId"]
        pin = created["pin"]
        invite = created["inviteToken"]
        host_secret = created["hostSecret"]
        assert f"sid={sid}&invite={invite}" in created["qrUrl"]

        # 2. Teléfono con PIN incorrecto -> 401
        st_bad, _, _ = _req(
            f"{base}/signal/join",
            method="POST",
            payload={"sessionId": sid, "pin": "000000", "deviceLabel": "Android"},
        )
        assert st_bad == 401

        # 3. Teléfono con PIN correcto -> pending_approval (sin SDP todavía)
        st_join, _, joined = _req(
            f"{base}/signal/join",
            method="POST",
            payload={"sessionId": sid, "pin": pin, "deviceLabel": "iPhone Safari"},
        )
        assert st_join == 200
        assert joined["status"] == "pending_approval"
        client_token = joined["clientToken"]

        # Sin autorización explícita del host, no puede enviar answer
        st_unauth, _, _ = _req(
            f"{base}/signal/client/answer",
            method="POST",
            headers={"X-Client-Token": client_token},
            payload={"sessionId": sid, "sdp": {"type": "answer", "sdp": "v=0"}},
        )
        assert st_unauth == 403

        # 4. Host PC autoriza explícitamente -> intercambio Offer/Answer/ICE + reconexión
        st_auth, _, auth_res = _req(
            f"{base}/signal/session/authorize",
            method="POST",
            headers={"X-Host-Secret": host_secret},
            payload={"sessionId": sid, "allow": True},
        )
        assert st_auth == 200
        assert auth_res["status"] == "authorized"

        st_off, _, _ = _req(
            f"{base}/signal/host/offer",
            method="POST",
            headers={"X-Host-Secret": host_secret},
            payload={"sessionId": sid, "sdp": {"type": "offer", "sdp": "v=0-offer"}},
        )
        assert st_off == 200

        st_cs, _, cstate = _req(
            f"{base}/signal/client/state?sessionId={sid}",
            headers={"X-Client-Token": client_token},
        )
        assert st_cs == 200
        assert cstate["offer"]["sdp"] == "v=0-offer"

        st_ans, _, _ = _req(
            f"{base}/signal/client/answer",
            method="POST",
            headers={"X-Client-Token": client_token},
            payload={"sessionId": sid, "sdp": {"type": "answer", "sdp": "v=0-answer"}},
        )
        assert st_ans == 200

        st_hs, _, hstate = _req(
            f"{base}/signal/host/state?sessionId={sid}",
            headers={"X-Host-Secret": host_secret},
        )
        assert st_hs == 200
        assert hstate["answer"]["sdp"] == "v=0-answer"

        # 5. Reconexión automática incrementa generation y limpia SDP
        st_rec, _, rec = _req(
            f"{base}/signal/client/reconnect",
            method="POST",
            headers={"X-Client-Token": client_token},
            payload={"sessionId": sid},
        )
        assert st_rec == 200
        assert rec["generation"] == 2
    finally:
        server.shutdown()
        server.server_close()
