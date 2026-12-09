"""HTTP API for editing finished (or dead) trials in place, backed by ``optuna-trial-admin``.

Disabled unless the dashboard is started with ``--allow-trial-editing`` (or
``allow_trial_editing=True``), because these endpoints can rewrite any trial.
"""

from __future__ import annotations

from functools import partial
import importlib.util
import logging
import threading
import typing
from typing import Any

from bottle import Bottle
from bottle import request
from bottle import response
from optuna.storages import BaseStorage
from optuna.trial import TrialState

from ._bottle_util import json_api_view
from ._inmemory_cache import InMemoryCache


if typing.TYPE_CHECKING:
    from collections.abc import Callable

    from optuna_trial_admin import TrialEditor


_logger = logging.getLogger(__name__)
PACKAGE = "optuna_trial_admin"
DISABLED_REASON = (
    "Trial editing is disabled. Start optuna-dashboard with --allow-trial-editing to enable it."
)
NOT_INSTALLED_REASON = "Trial editing requires the optuna-trial-admin package."


class _ApiError(Exception):
    def __init__(self, status: int, reason: str) -> None:
        super().__init__(reason)
        self.status = status
        self.reason = reason


def is_trial_editing_available(enabled: bool) -> bool:
    return enabled and importlib.util.find_spec(PACKAGE) is not None


def register_trial_admin_route(
    app: Bottle, storage: BaseStorage, cache: InMemoryCache, enabled: bool
) -> None:
    editor_lock = threading.Lock()
    editor_holder: list[TrialEditor] = []

    def get_editor() -> TrialEditor:
        if not enabled:
            raise _ApiError(403, DISABLED_REASON)
        with editor_lock:
            if editor_holder:
                return editor_holder[0]
            try:
                import optuna_trial_admin
            except ImportError:
                raise _ApiError(501, NOT_INSTALLED_REASON)
            try:
                editor = optuna_trial_admin.TrialEditor(storage)
            except (
                optuna_trial_admin.UnsupportedStorageError,
                optuna_trial_admin.UnsupportedSchemaError,
            ) as e:
                raise _ApiError(501, str(e))
            editor_holder.append(editor)
            return editor

    def study_id_of(editor: TrialEditor, trial_id: int) -> int:
        try:
            return editor.study_id(trial_id)
        except KeyError:
            raise _ApiError(404, f"trial_id={trial_id} is not found")

    def forget(study_id: int) -> None:
        # Drop both the trial list and the incrementally built search space / user attrs,
        # since edits can change already-finished trials.
        cache.forget_study(study_id)

    def handle(fn: Callable[[], dict[str, Any]]) -> dict[str, Any]:
        try:
            return fn()
        except _ApiError as e:
            response.status = e.status
            return {"reason": e.reason}
        except KeyError as e:
            response.status = 404
            return {"reason": str(e.args[0]) if e.args else "not found"}
        except (ValueError, TypeError) as e:
            response.status = 400
            return {"reason": str(e)}

    def body() -> dict[str, Any]:
        data = request.json
        if data is None:
            return {}
        if not isinstance(data, dict):
            raise _ApiError(400, "Request body must be a JSON object.")
        return data

    def parse_state(value: Any) -> TrialState:
        try:
            return TrialState[str(value).upper()]
        except KeyError:
            names = ", ".join(s.name.capitalize() for s in TrialState)
            raise _ApiError(400, f"state must be one of: {names}.")

    def parse_values(value: Any) -> list[float] | None:
        if value is None:
            return None
        if not isinstance(value, list):
            raise _ApiError(400, "values must be an array of numbers.")
        try:
            return [float(v) for v in value]
        except (ValueError, TypeError):
            raise _ApiError(400, "values must be an array of numbers.")

    def parse_bool(data: dict[str, Any], key: str, default: bool) -> bool:
        value = data.get(key, default)
        if not isinstance(value, bool):
            raise _ApiError(400, f"{key} must be a boolean.")
        return value

    def parse_dict(data: dict[str, Any], key: str) -> dict[str, Any]:
        value = data.get(key) or {}
        if not isinstance(value, dict):
            raise _ApiError(400, f"{key} must be an object.")
        return value

    @app.post("/api/trials/<trial_id:int>/reset")
    @json_api_view
    def reset_trial(trial_id: int) -> dict[str, Any]:
        def run() -> dict[str, Any]:
            editor = get_editor()
            data = body()
            study_id = study_id_of(editor, trial_id)
            editor.reset_to_waiting(
                trial_id,
                keep_params=parse_bool(data, "keep_params", True),
                keep_intermediate=parse_bool(data, "keep_intermediate", False),
            )
            forget(study_id)
            response.status = 204
            return {}

        return handle(run)

    @app.patch("/api/trials/<trial_id:int>")
    @json_api_view
    def patch_trial(trial_id: int) -> dict[str, Any]:
        """Applies, in this order: params, user_attrs, delete_user_attrs, state/values.

        Each step is its own transaction. If a step fails, the response lists the steps that
        were already applied in ``applied``.
        """

        def run() -> dict[str, Any]:
            editor = get_editor()
            data = body()
            study_id = study_id_of(editor, trial_id)

            params = parse_dict(data, "params")
            user_attrs = parse_dict(data, "user_attrs")
            delete_user_attrs = data.get("delete_user_attrs") or []
            if not isinstance(delete_user_attrs, list) or not all(
                isinstance(k, str) for k in delete_user_attrs
            ):
                raise _ApiError(400, "delete_user_attrs must be an array of strings.")
            state = parse_state(data["state"]) if data.get("state") is not None else None
            values = parse_values(data.get("values"))
            if not (params or user_attrs or delete_user_attrs or state or values is not None):
                raise _ApiError(400, "Nothing to update.")

            steps: list[tuple[str, Callable[[], None]]] = []
            for name, value in params.items():
                steps.append((f"params.{name}", partial(editor.set_param, trial_id, name, value)))
            for key, value in user_attrs.items():
                steps.append(
                    (f"user_attrs.{key}", partial(editor.set_user_attr, trial_id, key, value))
                )
            for key in delete_user_attrs:
                steps.append(
                    (f"delete_user_attrs.{key}", partial(editor.delete_user_attr, trial_id, key))
                )
            if state is not None:
                steps.append(("state", partial(editor.set_state, trial_id, state, values)))
            elif values is not None:
                steps.append(("values", partial(editor.set_values, trial_id, values)))

            applied: list[str] = []
            try:
                for label, step in steps:
                    step()
                    applied.append(label)
            except (KeyError, ValueError, TypeError) as e:
                response.status = 404 if isinstance(e, KeyError) else 400
                reason = str(e.args[0]) if isinstance(e, KeyError) and e.args else str(e)
                return {"reason": f"{label}: {reason}", "applied": applied}
            finally:
                if applied:
                    forget(study_id)

            response.status = 204
            return {}

        return handle(run)

    @app.delete("/api/trials/<trial_id:int>")
    @json_api_view
    def delete_trial(trial_id: int) -> dict[str, Any]:
        """Permanently deletes a trial. Only the last trial of a study can be deleted."""

        def run() -> dict[str, Any]:
            editor = get_editor()
            study_id = study_id_of(editor, trial_id)
            editor.delete_trial(trial_id)
            forget(study_id)
            response.status = 204
            return {}

        return handle(run)

    @app.post("/api/studies/<study_id:int>/migrate-categorical")
    @json_api_view
    def migrate_categorical(study_id: int) -> dict[str, Any]:
        """Body: ``{param_name, new_choices, mapping?: [[old, new], ...], on_missing?, dry_run?}``.

        ``mapping`` is a list of pairs rather than an object because choices may be numbers,
        booleans or null, which JSON object keys cannot represent.
        """

        def run() -> dict[str, Any]:
            editor = get_editor()
            data = body()
            name = data.get("param_name")
            if not isinstance(name, str) or not name:
                raise _ApiError(400, "param_name must be a non-empty string.")
            new_choices = data.get("new_choices")
            if not isinstance(new_choices, list) or not new_choices:
                raise _ApiError(400, "new_choices must be a non-empty array.")
            raw_mapping = data.get("mapping") or []
            if not isinstance(raw_mapping, list) or not all(
                isinstance(p, list) and len(p) == 2 for p in raw_mapping
            ):
                raise _ApiError(400, "mapping must be an array of [old, new] pairs.")
            on_missing = data.get("on_missing", "error")
            dry_run = parse_bool(data, "dry_run", False)
            try:
                storage.get_study_name_from_id(study_id)
            except KeyError:
                raise _ApiError(404, f"study_id={study_id} is not found")

            report = editor.migrate_categorical(
                study_id,
                name,
                new_choices,
                mapping={old: new for old, new in raw_mapping},
                on_missing=on_missing,
                dry_run=dry_run,
            )
            if not dry_run:
                forget(study_id)
            return {
                "param_name": report.param_name,
                "new_choices": list(report.new_choices),
                "dry_run": report.dry_run,
                "remapped": report.remapped,
                "unchanged": report.unchanged,
                "missing": [[number, label] for number, label in report.missing],
                "dropped": report.dropped,
                "failed": report.failed,
                "fixed_params_updated": report.fixed_params_updated,
            }

        return handle(run)

    @app.get("/api/trials/<trial_id:int>/history")
    @json_api_view
    def trial_history(trial_id: int) -> dict[str, Any]:
        def run() -> dict[str, Any]:
            editor = get_editor()
            study_id_of(editor, trial_id)
            return {"history": editor.history(trial_id)}

        return handle(run)
