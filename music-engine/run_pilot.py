"""Punto de entrada directo para ejecutar el procesamiento piloto desde la raíz del proyecto."""

import sys
from pathlib import Path

ENGINE_DIR = Path(__file__).resolve().parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from rockvox_engine.pipeline import main

if __name__ == "__main__":
    raise SystemExit(main())
