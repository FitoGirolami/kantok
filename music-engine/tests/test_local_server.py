"""Pruebas unitarias de seguridad, CORS/PNA y autorización para KANTOK Local Engine."""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

from rockvox_engine.local_server import create_local_engine_server


def _req(
    url: str,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    data: bytes | None = None,
) -> tuple[int, dict[str, str], bytes]:
    req = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.status, {k.lower(): v for k, v in resp.headers.items()}, resp.read()
    except urllib.error.HTTPError as err:
        return err.code, {k.lower(): v for k, v in err.headers.items()}, err.read()


def test_local_engine_rejects_public_bind(tmp_path: Path) -> None:
    with pytest.raises(ValueError):
        create_local_engine_server(tmp_path, host="0.0.0.0", port=0)


def test_local_engine_pna_cors_auth_and_pairing(tmp_path: Path) -> None:
    # Crear paquete .rockvox mínimo de prueba
    pkg = tmp_path / "corpus" / "procesados" / "demo-test.rockvox"
    pkg.mkdir(parents=True)
    (pkg / "manifest.json").write_text(
        json.dumps(
            {
                "schemaVersion": "1.0.0",
                "format": "ROCKVOX",
                "songId": "demo-test",
                "metadata": {"title": "Canción Demo", "artist": "Artista Test", "key": "E", "scale": "minor"},
                "source": {"durationSec": 120.0},
                "assets": {"instrumental": "stems/instrumental.wav", "vocals": "stems/vocals.wav"},
            }
        ),
        encoding="utf-8",
    )

    server, ctx = create_local_engine_server(
        project_root=tmp_path,
        host="127.0.0.1",
        port=0,
        token="test-secret-token-0123456789abcdef",
        pairing_code="482910",
    )
    port = server.server_address[1]
    base = f"http://127.0.0.1:{port}"
    th = threading.Thread(target=server.serve_forever, daemon=True)
    th.start()

    try:
        # 1. Preflight OPTIONS desde https://kantok.app incluye PNA + CORS exacto
        st, hdrs, _ = _req(
            f"{base}/api/library",
            method="OPTIONS",
            headers={
                "Origin": "https://kantok.app",
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Private-Network": "true",
            },
        )
        assert st == 204
        assert hdrs["access-control-allow-origin"] == "https://kantok.app"
        assert hdrs["access-control-allow-private-network"] == "true"

        # 2. Origen externo no autorizado -> 403 Forbidden
        st_evil, _, _ = _req(f"{base}/health", headers={"Origin": "https://evil.example"})
        assert st_evil == 403

        # 3. /health permitido desde https://kantok.app sin exponer títulos
        st_h, _, body_h = _req(f"{base}/health", headers={"Origin": "https://kantok.app"})
        assert st_h == 200
        h_json = json.loads(body_h)
        assert h_json["service"] == "kantok-local-engine"
        assert h_json["authRequired"] is True
        assert h_json["readyCount"] == 1
        assert "Canción Demo" not in body_h.decode("utf-8")

        # 4. /api/library sin token -> 401 Unauthorized
        st_unauth, _, _ = _req(f"{base}/api/library", headers={"Origin": "https://kantok.app"})
        assert st_unauth == 401

        # 5. Emparejamiento con código incorrecto -> 401; código correcto -> 200 + token
        st_bad, _, _ = _req(
            f"{base}/api/pair",
            method="POST",
            headers={"Origin": "https://kantok.app", "Content-Type": "application/json"},
            data=json.dumps({"code": "000000"}).encode("utf-8"),
        )
        assert st_bad == 401

        st_pair, _, body_pair = _req(
            f"{base}/api/pair",
            method="POST",
            headers={"Origin": "https://kantok.app", "Content-Type": "application/json"},
            data=json.dumps({"code": "482910"}).encode("utf-8"),
        )
        assert st_pair == 200
        tok = json.loads(body_pair)["token"]
        assert tok == ctx.token

        # 6. /api/library autorizado devuelve la canción
        st_lib, _, body_lib = _req(
            f"{base}/api/library",
            headers={"Origin": "https://kantok.app", "Authorization": f"Bearer {tok}"},
        )
        assert st_lib == 200
        lib_json = json.loads(body_lib)
        assert len(lib_json["songs"]) == 1
        assert lib_json["songs"][0]["title"] == "Canción Demo"

        # 7. Bloquear acceso a .engine_token incluso autenticado
        st_secret, _, _ = _req(
            f"{base}/api/packages/.engine_token",
            headers={"Origin": "https://kantok.app", "Authorization": f"Bearer {tok}"},
        )
        assert st_secret in (403, 404)
    finally:
        server.shutdown()
        server.server_close()
