"""CLI ejecutable para inventariar y procesar secuencialmente la Biblioteca Local KANTOK."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ENGINE_ROOT = Path(__file__).resolve().parent
if str(ENGINE_ROOT) not in sys.path:
    sys.path.insert(0, str(ENGINE_ROOT))

from rockvox_engine.library_queue import run_sequential_queue, scan_and_sync_queue  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="KANTOK — Cola persistente secuencial de procesamiento de biblioteca local"
    )
    parser.add_argument(
        "--inventory-only",
        action="store_true",
        help="Solo inventariar, deduplicar, detectar ya procesadas y generar queue_state/report.",
    )
    parser.add_argument(
        "--mp3-only",
        action="store_true",
        help="Procesar únicamente archivos .mp3 (omitir .flac/.wav/.m4a).",
    )
    parser.add_argument(
        "--retry-failed",
        action="store_true",
        help="Reintentar canciones previamente marcadas como failed.",
    )
    parser.add_argument(
        "--max-songs",
        type=int,
        default=None,
        help="Límite máximo de canciones nuevas a procesar en esta ejecución.",
    )
    parser.add_argument("--language", type=str, default="es")
    parser.add_argument("--demucs-model", type=str, default="htdemucs")
    parser.add_argument("--whisper-model", type=str, default="medium")
    parser.add_argument("--cpu", action="store_true")
    args = parser.parse_args(argv)

    project_root = ENGINE_ROOT.parent
    originals_dir = project_root / "corpus" / "originales"
    processed_dir = project_root / "corpus" / "procesados"
    queue_path = processed_dir / "queue_state.json"
    library_index_path = processed_dir / "library_index.json"
    report_path = project_root / "KANTOK_LIBRARY_REPORT.json"

    if args.inventory_only:
        scan_and_sync_queue(
            originals_dir=originals_dir,
            processed_dir=processed_dir,
            queue_path=queue_path,
            report_path=report_path,
            library_index_path=library_index_path,
            include_non_mp3=not args.mp3_only,
        )
        report = json.loads(report_path.read_text(encoding="utf-8"))
        print(json.dumps(report["summary"], indent=2, ensure_ascii=False))
        return 0

    report = run_sequential_queue(
        project_root=project_root,
        language=args.language,
        demucs_model=args.demucs_model,
        whisper_model=args.whisper_model,
        force_cpu=args.cpu,
        retry_failed=args.retry_failed,
        max_songs=args.max_songs,
        include_non_mp3=not args.mp3_only,
    )
    print("\n=== RESUMEN BIBLIOTECA KANTOK ===")
    print(json.dumps(report["summary"], indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
