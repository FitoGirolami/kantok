"""Pruebas automatizadas del flujo de vinculación QR temporal, memoria/revocación de dispositivos y modo karaoke compartido."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

from rockvox_engine.companion_signaling import create_companion_bridge_server
from rockvox_engine.local_server import create_local_engine_server


def _req(url: str, method: str = "GET", headers: dict[str, str] | None = None, body: dict | None = None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    hdrs = {"Origin": "https://kantok.app"}
    if body is not None:
        hdrs["Content-Type"] = "application/json"
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="ignore")
        return e.code, (json.loads(raw) if raw.startswith("{") else {"raw": raw})


def test_local_engine_zero_code_auto_pair_qr_and_revocation(tmp_path: Path) -> None:
    server, ctx = create_local_engine_server(project_root=tmp_path, host="127.0.0.1", port=0)
    port = server.server_address[1]
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    try:
        base = f"http://127.0.0.1:{port}"
        # 1. Auto-vinculación local sin código de 6 dígitos
        st, auto = _req(f"{base}/api/pair/local-auto", "POST", body={"deviceLabel": "PC Chrome"})
        assert st == 200 and auto["ok"] is True
        tok = auto["token"]
        dev_id = auto["deviceId"]

        # 2. Acceso inmediato a biblioteca y lista de dispositivos recordados
        auth_h = {"Authorization": f"Bearer {tok}", "X-Kantok-Device-Id": dev_id}
        st_lib, _ = _req(f"{base}/api/library", "GET", headers=auth_h)
        assert st_lib == 200
        st_devs, devs = _req(f"{base}/api/devices", "GET", headers=auth_h)
        assert st_devs == 200 and len(devs["devices"]) == 1

        # 3. Crear invitación QR temporal y canjearla en segundo navegador
        st_qr, qr = _req(f"{base}/api/qr/create", "POST", headers=auth_h, body={})
        assert st_qr == 200 and qr["qrToken"]
        st_redeem, red = _req(
            f"{base}/api/pair/qr",
            "POST",
            body={"qrToken": qr["qrToken"], "deviceLabel": "Edge Local"},
        )
        assert st_redeem == 200 and red["ok"] is True
        dev2_id = red["deviceId"]

        # 4. Revocar el segundo dispositivo y confirmar bloqueo inmediato (401)
        st_rev, rev = _req(
            f"{base}/api/devices/revoke",
            "POST",
            headers=auth_h,
            body={"deviceId": dev2_id},
        )
        assert st_rev == 200 and rev["revokedCount"] == 1
        st_blocked, _ = _req(
            f"{base}/api/library",
            "GET",
            headers={"Authorization": f"Bearer {red['token']}", "X-Kantok-Device-Id": dev2_id},
        )
        assert st_blocked == 401
    finally:
        server.shutdown()
        server.server_close()


def test_shared_karaoke_single_qr_queue_memory_and_revoke(tmp_path: Path) -> None:
    # Crear un paquete .rockvox de prueba en corpus/procesados/
    pkg_dir = tmp_path / "corpus" / "procesados" / "demo-rock.rockvox"
    pkg_dir.mkdir(parents=True, exist_ok=True)
    (pkg_dir / "manifest.json").write_text(
        json.dumps(
            {
                "songId": "demo-rock",
                "metadata": {"title": "Canción Demo Local", "artist": "Banda Local"},
                "source": {"durationSec": 210.5},
            }
        ),
        encoding="utf-8",
    )

    server, _store = create_companion_bridge_server(project_root=tmp_path, bind_host="127.0.0.1", port=0)
    port = server.server_address[1]
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    try:
        base = f"http://127.0.0.1:{port}"
        # 1. Host inicia sesión QR única
        st_cr, sess = _req(f"{base}/signal/session/create", "POST", body={})
        assert st_cr == 200 and sess["ok"] is True
        sid = sess["sessionId"]
        invite = sess["inviteToken"]
        host_sec = sess["hostSecret"]
        assert f"invite={invite}" in sess["qrUrl"]

        # 2. Invitado escanea QR -> autorización automática + token recordado
        st_j, joined = _req(
            f"{base}/api/karaoke/join",
            "POST",
            body={"sessionId": sid, "inviteToken": invite, "deviceLabel": "iPhone Safari"},
        )
        assert st_j == 200 and joined["ok"] is True
        guest_tok = joined["guestToken"]
        guest_id = joined["guestId"]

        # 3. Reingreso del mismo dispositivo sin volver a escanear QR (recordado)
        st_j2, joined2 = _req(
            f"{base}/api/karaoke/join",
            "POST",
            body={"sessionId": sid, "guestToken": guest_tok, "deviceLabel": "iPhone Safari"},
        )
        assert st_j2 == 200 and joined2["remembered"] is True

        # 4. Invitado consulta biblioteca compartida y agrega canción a la cola
        st_state, g_state = _req(
            f"{base}/api/karaoke/state?sessionId={sid}",
            "GET",
            headers={"X-Guest-Token": guest_tok},
        )
        assert st_state == 200 and len(g_state["library"]) == 1
        assert g_state["library"][0]["title"] == "Canción Demo Local"

        st_add, added = _req(
            f"{base}/api/karaoke/queue/add",
            "POST",
            headers={"X-Guest-Token": guest_tok},
            body={"sessionId": sid, "songId": "demo-rock", "playNow": True},
        )
        assert st_add == 200 and len(added["queue"]) == 1

        # 5. Host sincroniza letras en vivo y extrae siguiente canción de la cola
        st_sync, _ = _req(
            f"{base}/api/karaoke/host/sync",
            "POST",
            headers={"X-Host-Secret": host_sec},
            body={
                "sessionId": sid,
                "songId": "demo-rock",
                "title": "Canción Demo Local",
                "artist": "Banda Local",
                "isPlaying": True,
                "currentTimeSec": 12.4,
                "durationSec": 210.5,
                "lines": [{"id": "l1", "startSec": 10.0, "endSec": 15.0, "text": "Cantando en vivo"}],
            },
        )
        assert st_sync == 200

        st_pop, popped = _req(
            f"{base}/api/karaoke/host/queue/action",
            "POST",
            headers={"X-Host-Secret": host_sec},
            body={"sessionId": sid, "action": "pop"},
        )
        assert st_pop == 200 and popped["item"]["songId"] == "demo-rock"

        # 6. Invitado activa monitor personal WebRTC en 1 toque sin PIN manual
        st_mon, mon = _req(
            f"{base}/api/karaoke/monitor/activate",
            "POST",
            headers={"X-Guest-Token": guest_tok},
            body={"sessionId": sid},
        )
        assert st_mon == 200 and mon["status"] == "authorized"

        # 7. Host revoca al invitado -> bloqueo inmediato (401)
        st_rv, _ = _req(
            f"{base}/api/karaoke/host/revoke",
            "POST",
            headers={"X-Host-Secret": host_sec},
            body={"sessionId": sid, "guestId": guest_id},
        )
        assert st_rv == 200
        st_denied, _ = _req(
            f"{base}/api/karaoke/state?sessionId={sid}",
            "GET",
            headers={"X-Guest-Token": guest_tok},
        )
        assert st_denied == 401
    finally:
        server.shutdown()
        server.server_close()
