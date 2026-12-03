from __future__ import annotations

import argparse

from .._cli import auto_select_server
from .._cli import run_gunicorn
from .._cli import run_wsgiref
from .._storage_url import get_storage
from ._app import create_next_app


def main() -> None:
    p = argparse.ArgumentParser(description="Optuna Dashboard backend for the redesigned UI.")
    p.add_argument("storage", help="Storage URL (e.g. sqlite:///example.db)")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8080)
    p.add_argument("--allow-trial-editing", action="store_true", help="Enable editing of trials in place")
    p.add_argument("--ui-dir", default=None, help="Built UI (default: ui_next/dist)")
    p.add_argument("--server", choices=["auto", "gunicorn", "wsgiref"], default="auto")
    p.add_argument("--quiet", action="store_true")
    args = p.parse_args()

    storage = get_storage(args.storage)
    app = create_next_app(storage, allow_trial_editing=args.allow_trial_editing, ui_dir=args.ui_dir)
    server = auto_select_server(args.server)
    (run_gunicorn if server == "gunicorn" else run_wsgiref)(app, args.host, args.port, args.quiet)


if __name__ == "__main__":
    main()
