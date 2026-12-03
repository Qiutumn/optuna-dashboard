"""Backend for the redesigned UI (``ui_next``).

A purpose-built REST API (``/api/v2``) that ships trials as compact, pre-encoded rows and only
sends what changed since the client's last request. Run it with::

    python -m optuna_dashboard._next sqlite:///example.db --allow-trial-editing
"""

from ._app import create_next_app


__all__ = ["create_next_app"]
