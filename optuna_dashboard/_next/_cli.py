from __future__ import annotations

import argparse
import sys

from .._cli import auto_select_server
from .._cli import run_gunicorn
from .._cli import run_wsgiref
from .._storage_url import get_storage
from ._app import create_next_app
from ._study_rules import parse_study_rules
from ._study_rules import tomllib


def main() -> None:
    p = argparse.ArgumentParser(description="Optuna Dashboard backend for the redesigned UI.")
    p.add_argument("storage", nargs="?", help="Storage URL (e.g. sqlite:///example.db)")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8080)
    p.add_argument("--allow-trial-editing", action="store_true", help="Enable editing of trials in place")
    p.add_argument("--ui-dir", default=None, help="Built UI (default: ui_next/dist)")
    p.add_argument("--server", choices=["auto", "gunicorn", "wsgiref"], default="auto")
    p.add_argument("--quiet", action="store_true")
    p.add_argument(
        "--config",
        default=None,
        help="TOML file; its [studies] table pins, highlights and hides studies (re-read on change). "
        "`storage` may also come from its [optuna_dashboard] table.",
    )
    args = p.parse_args()

    storage_url = args.storage
    if args.config:
        try:
            with open(args.config, "rb") as f:
                doc = tomllib.load(f)
        except (OSError, tomllib.TOMLDecodeError) as e:
            p.error(f"cannot read --config {args.config}: {e}")
        for msg in parse_study_rules(doc)["errors"]:
            print(f"warning: {args.config}: {msg}", file=sys.stderr)
        storage_url = storage_url or doc.get("optuna_dashboard", {}).get("storage")
    if not storage_url:
        p.error("a storage URL is required (argument or [optuna_dashboard] storage in --config)")

    storage = get_storage(storage_url)
    app = create_next_app(
        storage, allow_trial_editing=args.allow_trial_editing, ui_dir=args.ui_dir, config_path=args.config
    )
    server = auto_select_server(args.server)
    (run_gunicorn if server == "gunicorn" else run_wsgiref)(app, args.host, args.port, args.quiet)


if __name__ == "__main__":
    main()
