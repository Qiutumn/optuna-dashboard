from __future__ import annotations

import gzip
import json
import logging
import math
import os
from pathlib import Path
import threading
import time
from typing import Any
from typing import TYPE_CHECKING

from bottle import Bottle
from bottle import HTTPResponse
from bottle import request
from bottle import response
from bottle import static_file

from .. import _note as note
from .._bottle_util import json_api_view
from .._importance import get_param_importance_from_trials_cache
from .._inmemory_cache import InMemoryCache
from .._named_objectives import get_objective_names
from .._storage import get_storage_stats_cached
from .._storage import get_study
from .._storage import get_study_summaries_lightweight
from .._storage import get_trials
from .._trial_admin import is_trial_editing_available
from .._trial_admin import register_trial_admin_route
from ._encode import StudyEncoder
from ._study_rules import StudyRules


if TYPE_CHECKING:
    from optuna.storages import BaseStorage


_logger = logging.getLogger(__name__)
GZIP_MIN_SIZE = 4 * 1024
STUDY_META_TTL = 5.0
# Initial loads make sure edits done by other processes to finished trials are picked up.
INITIAL_LOAD_FULL_SYNC_SECONDS = 30.0
_PREFERENTIAL_KEY = "preference:is_preferential"


def _default_ui_dir() -> Path | None:
    env = os.environ.get("OPTUNA_DASHBOARD_UI_DIR")
    candidates = [Path(env)] if env else []
    candidates.append(Path(__file__).resolve().parents[2] / "ui_next" / "dist")
    for c in candidates:
        if (c / "index.html").is_file():
            return c
    return None


def _send(body: bytes | str, content_type: str = "application/json") -> HTTPResponse:
    data = body.encode() if isinstance(body, str) else body
    headers = {"Content-Type": content_type, "Cache-Control": "no-store"}
    if len(data) >= GZIP_MIN_SIZE and "gzip" in request.headers.get("Accept-Encoding", ""):
        # Level 1: several times faster than the default and still ~10x on this JSON.
        data = gzip.compress(data, compresslevel=1)
        headers["Content-Encoding"] = "gzip"
        headers["Vary"] = "Accept-Encoding"
    return HTTPResponse(data, status=200, headers=headers)


def create_next_app(
    storage: BaseStorage,
    *,
    allow_trial_editing: bool = False,
    ui_dir: str | os.PathLike[str] | None = None,
    config_path: str | os.PathLike[str] | None = None,
) -> Bottle:
    app = Bottle()
    cache = InMemoryCache()
    app._inmemory_cache = cache  # type: ignore[attr-defined]  # used by the trial-admin routes
    encoders: dict[int, StudyEncoder] = {}
    encoders_lock = threading.Lock()
    meta_cache: dict[int, tuple[float, dict[str, Any]]] = {}
    ui_path = Path(ui_dir) if ui_dir else _default_ui_dir()
    study_rules = StudyRules(config_path)

    def study_meta(study_id: int) -> dict[str, Any] | None:
        now = time.monotonic()
        hit = meta_cache.get(study_id)
        if hit and now - hit[0] < STUDY_META_TTL:
            return hit[1]
        study = get_study(storage, study_id)
        if study is None:
            return None
        sys_attrs = getattr(study, "system_attrs", {})
        names = get_objective_names(sys_attrs)
        n = len(study.directions)
        if not names or len(names) != n:
            names = ["value"] if n == 1 else [f"objective {i}" for i in range(n)]
        body = note.get_note_from_system_attrs(sys_attrs, None)["body"]
        meta = {
            "id": study_id,
            "name": study.study_name,
            "directions": [d.name.lower() for d in study.directions],
            "objectiveNames": names,
            "userAttrs": study.user_attrs,
            "description": next((ln.strip().lstrip("# ") for ln in body.splitlines() if ln.strip()), ""),
        }
        meta_cache[study_id] = (now, meta)
        return meta

    def encoder_for(study_id: int, full_sync: bool) -> StudyEncoder:
        trials = get_trials(
            cache,
            storage,
            study_id,
            full_sync_if_older_than=INITIAL_LOAD_FULL_SYNC_SECONDS if full_sync else None,
        )
        token = cache.get_trials_entry(study_id)
        with encoders_lock:
            enc = encoders.get(study_id)
            if enc is None:
                enc = encoders[study_id] = StudyEncoder(token)
        enc.sync(trials, token)
        return enc

    @app.get("/api/meta")
    @json_api_view
    def api_meta() -> dict[str, Any]:
        return {
            "api": 2,
            "allow_unsafe": False,
            "trial_editing_is_available": is_trial_editing_available(allow_trial_editing),
        }

    @app.get("/api/v2/studies")
    def list_studies() -> HTTPResponse:
        studies = get_study_summaries_lightweight(storage, _PREFERENTIAL_KEY)
        stats = get_storage_stats_cached(storage)
        out = []
        for s in studies:
            st = stats.get(s._study_id, {})
            la = st.get("last_activity")
            best = st.get("best_value")
            out.append(
                {
                    "id": s._study_id,
                    "name": s.study_name,
                    "directions": [d.name.lower() for d in s.directions],
                    "userAttrs": s.user_attrs,
                    "nTrials": st.get("n_trials", 0),
                    "stateCounts": st.get("state_counts", {}),
                    "best": best if best is not None and math.isfinite(best) else None,
                    "lastActivity": la.timestamp() if la is not None else 0,
                }
            )
        out.sort(key=lambda s: s["id"], reverse=True)  # newest study first
        return _send(json.dumps({"studies": out, "rules": study_rules.get(), "now": time.time()}, separators=(",", ":"), default=str))

    @app.get("/api/v2/studies/<study_id:int>")
    def study_delta(study_id: int) -> HTTPResponse:
        try:
            epoch = int(request.query.get("epoch", -1))
            version = int(request.query.get("version", 0))
        except ValueError:
            return HTTPResponse(json.dumps({"reason": "epoch/version must be integers"}), status=400)
        meta = study_meta(study_id)
        if meta is None:
            return HTTPResponse(
                json.dumps({"reason": f"study_id={study_id} is not found"}),
                status=404,
                headers={"Content-Type": "application/json"},
            )
        try:
            enc = encoder_for(study_id, full_sync=version <= 0)
        except KeyError:
            return HTTPResponse(
                json.dumps({"reason": f"study_id={study_id} is not found"}),
                status=404,
                headers={"Content-Type": "application/json"},
            )
        d = enc.delta(epoch, version)
        rows = d.pop("rows")
        head = json.dumps({**meta, **d, "now": time.time()}, separators=(",", ":"), default=str)
        # The rows are already JSON text: join them instead of re-encoding thousands of trials.
        return _send(head[:-1] + ',"rows":[' + ",".join(rows) + "]}")

    @app.get("/api/v2/studies/<study_id:int>/importance")
    @json_api_view
    def importance(study_id: int) -> dict[str, Any]:
        meta = study_meta(study_id)
        if meta is None:
            response.status = 404
            return {"reason": f"study_id={study_id} is not found"}
        trials = get_trials(cache, storage, study_id)
        out = []
        for obj in range(len(meta["directions"])):
            try:
                items = get_param_importance_from_trials_cache(cache, storage, study_id, obj, trials)
            except ValueError as e:
                _logger.warning("Failed to calculate parameter importances: %s", e)
                items = []
            out.append(sorted(([i["name"], i["importance"]] for i in items), key=lambda x: -x[1]))
        return {"importance": out}

    register_trial_admin_route(app, storage, cache, allow_trial_editing)

    @app.get("/")
    @app.get("/<filename:path>")
    def static(filename: str = "index.html") -> Any:
        if ui_path is None:
            response.status = 503
            response.content_type = "text/plain"
            return "ui_next is not built. Run `pnpm build` in ui_next/ or pass --ui-dir."
        if filename.startswith("api/"):
            response.status = 404
            return ""
        target = ui_path / filename
        if not target.is_file():
            filename = "index.html"
        r = static_file(filename, str(ui_path))
        if filename.startswith("assets/"):
            r.set_header("Cache-Control", "public, max-age=31536000, immutable")
        else:
            # index.html names the hashed bundles: always revalidate it, or a browser may keep
            # running an old build after an update.
            r.set_header("Cache-Control", "no-cache")
        return r

    return app
