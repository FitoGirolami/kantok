"""
CLI de arranque para KANTOK Remote Monitor & Live Companion Bridge (LAN Wi-Fi, puerto 47892).

Módulo experimental e independiente para monitorización inalámbrica P2P por WebRTC.
Rechaza IPs públicas fuera de la red local y exige autorización explícita en la PC.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ENGINE_ROOT = Path(__file__).resolve().parent
if str(ENGINE_ROOT) not in sys.path:
    sys.path.insert(0, str(ENGINE_ROOT))

from rockvox_engine.companion_signaling import (  # noqa: E402
    DEFAULT_BRIDGE_PORT,
    create_companion_bridge_server,
    detect_lan_ipv4,
)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="KANTOK Live Companion — Puente local WebRTC Wi-Fi (Experimental)"
    )
    parser.add_argument("--port", type=int, default=DEFAULT_BRIDGE_PORT)
    args = parser.parse_args(argv)

    project_root = ENGINE_ROOT.parent
    lan_ip = detect_lan_ipv4()
    server, _store = create_companion_bridge_server(
        project_root=project_root,
        bind_host="0.0.0.0",
        port=args.port,
    )

    print("============================================================", flush=True)
    print("  KANTOK LIVE COMPANION BRIDGE — EXPERIMENTAL (SOLO LAN)", flush=True)
    print("============================================================", flush=True)
    print(f"  Host PC (loopback) : http://127.0.0.1:{args.port}", flush=True)
    print(f"  Red Wi-Fi local    : http://{lan_ip}:{args.port}", flush=True)
    print("  Seguridad          : Solo IPs RFC-1918 + QR 5 min + Autorización PC", flush=True)
    print("  Privacidad         : 0 archivos de corpus/ expuestos · Audio P2P LAN", flush=True)
    print("============================================================", flush=True)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[KANTOK COMPANION] Deteniendo puente LAN...", flush=True)
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
