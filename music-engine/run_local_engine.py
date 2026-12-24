"""
CLI de arranque para KANTOK Local Engine (127.0.0.1:47891).

Expone de forma segura y autorizada la biblioteca privada local a https://kantok.app
y procesa automáticamente nuevas canciones agregadas desde la interfaz web.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ENGINE_ROOT = Path(__file__).resolve().parent
if str(ENGINE_ROOT) not in sys.path:
    sys.path.insert(0, str(ENGINE_ROOT))

from rockvox_engine.local_server import (  # noqa: E402
    DEFAULT_HOST,
    DEFAULT_PORT,
    create_local_engine_server,
)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="KANTOK Local Engine — Servicio local autorizado para kantok.app"
    )
    parser.add_argument("--host", default=DEFAULT_HOST, help="Solo 127.0.0.1 o localhost")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="Puerto local (default 47891)")
    args = parser.parse_args(argv)

    project_root = ENGINE_ROOT.parent
    server, ctx = create_local_engine_server(
        project_root=project_root,
        host=args.host,
        port=args.port,
    )
    lib = ctx.build_unified_library()
    q = lib["queue"]

    print("============================================================", flush=True)
    print("  KANTOK LOCAL ENGINE — ACTIVO (SOLO LOOPBACK LOCAL)", flush=True)
    print("============================================================", flush=True)
    print(f"  Endpoint local   : http://{ctx.host}:{ctx.port}", flush=True)
    print(f"  Biblioteca       : {q['completed']}/{q['totalDetected']} canciones listas", flush=True)
    print(f"  Código de enlace : {ctx.pairing_code}", flush=True)
    print(f"  Enlace directo   : https://kantok.app/#local_token={ctx.token}", flush=True)
    print("  Privacidad       : Solo 127.0.0.1 · Nunca expuesto a Internet", flush=True)
    print("============================================================", flush=True)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[KANTOK ENGINE] Deteniendo servidor local...", flush=True)
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
