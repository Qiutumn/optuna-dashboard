from __future__ import annotations

from collections.abc import Iterator
import json
from pathlib import Path
from typing import Any

import optuna
from optuna.trial import TrialState
from optuna_dashboard._app import create_app
from optuna_dashboard._storage import get_trials
import pytest

from .wsgi_client import create_wsgi_env
from .wsgi_client import send_request


optuna_trial_admin = pytest.importorskip("optuna_trial_admin")
optuna.logging.set_verbosity(optuna.logging.ERROR)


def objective(trial: optuna.Trial) -> float:
    c = trial.suggest_categorical("c", ["a", "b"])
    return {"a": 1.0, "b": 2.0}[c] + trial.suggest_float("x", 0, 1)


@pytest.fixture
def storage(tmp_path: Path) -> Iterator[optuna.storages.RDBStorage]:
    storage = optuna.storages.RDBStorage(f"sqlite:///{tmp_path / 'db.sqlite3'}")
    study = optuna.create_study(storage=storage, study_name="s")
    study.optimize(objective, n_trials=4)
    yield storage
    storage.remove_session()


def trials(storage: optuna.storages.RDBStorage) -> list[optuna.trial.FrozenTrial]:
    # A fresh RDBStorage has no cache, like a newly started worker.
    return optuna.load_study(study_name="s", storage=storage.url).trials


def call(app: Any, path: str, method: str, payload: Any = None) -> tuple[int, dict[str, Any]]:
    status, _, body = send_request(
        app,
        path,
        method,
        body=json.dumps(payload) if payload is not None else "",
        content_type="application/json",
    )
    return status, json.loads(body) if body else {}


def tid(storage: optuna.storages.RDBStorage, number: int) -> int:
    return trials(storage)[number]._trial_id


def test_disabled_by_default(storage: optuna.storages.RDBStorage) -> None:
    app = create_app(storage)
    status, body = call(app, f"/api/trials/{tid(storage, 0)}/reset", "POST", {})
    assert status == 403
    assert "--allow-trial-editing" in body["reason"]
    assert trials(storage)[0].state == TrialState.COMPLETE
    assert call(app, "/api/meta", "GET")[1]["trial_editing_is_available"] is False


def test_meta_reports_availability(storage: optuna.storages.RDBStorage) -> None:
    app = create_app(storage, allow_trial_editing=True)
    assert call(app, "/api/meta", "GET")[1]["trial_editing_is_available"] is True


def test_unsupported_storage_returns_501() -> None:
    storage = optuna.storages.InMemoryStorage()
    study = optuna.create_study(storage=storage)
    study.optimize(objective, n_trials=1)
    app = create_app(storage, allow_trial_editing=True)
    status, body = call(app, f"/api/trials/{study.trials[0]._trial_id}/reset", "POST", {})
    assert status == 501
    assert "RDBStorage" in body["reason"]


def test_reset_trial(storage: optuna.storages.RDBStorage) -> None:
    app = create_app(storage, allow_trial_editing=True)
    params = trials(storage)[1].params
    status, _ = call(app, f"/api/trials/{tid(storage, 1)}/reset", "POST", {})
    assert status == 204
    t = trials(storage)[1]
    assert t.state == TrialState.WAITING and t.values is None and t.params == params

    status, _ = call(app, f"/api/trials/{tid(storage, 2)}/reset", "POST", {"keep_params": False})
    assert status == 204
    assert trials(storage)[2].params == {}


def test_reset_validation(storage: optuna.storages.RDBStorage) -> None:
    app = create_app(storage, allow_trial_editing=True)
    status, _ = call(app, "/api/trials/9999/reset", "POST", {})
    assert status == 404
    status, body = call(app, f"/api/trials/{tid(storage, 0)}/reset", "POST", {"keep_params": 1})
    assert status == 400 and "keep_params" in body["reason"]


def test_patch_trial(storage: optuna.storages.RDBStorage) -> None:
    app = create_app(storage, allow_trial_editing=True)
    trial_id = tid(storage, 0)
    status, _ = call(
        app,
        f"/api/trials/{trial_id}",
        "PATCH",
        {
            "params": {"c": "b", "x": 0.5},
            "user_attrs": {"note": "fixed"},
            "state": "Complete",
            "values": [9.5],
        },
    )
    assert status == 204
    t = trials(storage)[0]
    assert t.params == {"c": "b", "x": 0.5}
    assert t.user_attrs == {"note": "fixed"}
    assert t.value == 9.5

    status, _ = call(app, f"/api/trials/{trial_id}", "PATCH", {"delete_user_attrs": ["note"]})
    assert status == 204
    assert trials(storage)[0].user_attrs == {}

    status, _ = call(app, f"/api/trials/{trial_id}", "PATCH", {"state": "fail"})
    assert status == 204
    assert trials(storage)[0].state == TrialState.FAIL


def test_patch_trial_reports_partial_application(storage: optuna.storages.RDBStorage) -> None:
    app = create_app(storage, allow_trial_editing=True)
    status, body = call(
        app,
        f"/api/trials/{tid(storage, 0)}",
        "PATCH",
        {"user_attrs": {"k": 1}, "params": {"c": "zzz"}},
    )
    assert status == 400
    assert body["reason"].startswith("params.c:")
    assert body["applied"] == []  # params are applied first, so nothing was written

    status, body = call(
        app,
        f"/api/trials/{tid(storage, 0)}",
        "PATCH",
        {"user_attrs": {"k": 1}, "state": "Complete", "values": [1.0, 2.0]},
    )
    assert status == 400
    assert body["applied"] == ["user_attrs.k"]
    assert trials(storage)[0].user_attrs == {"k": 1}


@pytest.mark.parametrize(
    "payload",
    [{}, {"state": "Unknown"}, {"values": "1"}, {"params": []}, {"delete_user_attrs": [1]}],
)
def test_patch_trial_validation(storage: optuna.storages.RDBStorage, payload: Any) -> None:
    app = create_app(storage, allow_trial_editing=True)
    status, _ = call(app, f"/api/trials/{tid(storage, 0)}", "PATCH", payload)
    assert status == 400


def test_migrate_categorical(storage: optuna.storages.RDBStorage) -> None:
    app = create_app(storage, allow_trial_editing=True)
    study_id = storage.get_study_id_from_name("s")
    old = [t.params["c"] for t in trials(storage)]
    payload = {
        "param_name": "c",
        "new_choices": ["b", "A", "z"],
        "mapping": [["a", "A"]],
        "dry_run": True,
    }
    status, report = call(app, f"/api/studies/{study_id}/migrate-categorical", "POST", payload)
    assert status == 200 and report["dry_run"] is True
    assert sorted(report["remapped"]) == [0, 1, 2, 3]
    assert [t.params["c"] for t in trials(storage)] == old

    payload["dry_run"] = False
    status, report = call(app, f"/api/studies/{study_id}/migrate-categorical", "POST", payload)
    assert status == 200
    assert [t.params["c"] for t in trials(storage)] == [{"a": "A"}.get(c, c) for c in old]


def test_migrate_categorical_errors(storage: optuna.storages.RDBStorage) -> None:
    app = create_app(storage, allow_trial_editing=True)
    url = f"/api/studies/{storage.get_study_id_from_name('s')}/migrate-categorical"
    status, body = call(app, url, "POST", {"param_name": "c", "new_choices": ["q"]})
    assert status == 400 and "Nothing was changed" in body["reason"]
    status, _ = call(app, url, "POST", {"param_name": "c", "new_choices": "q"})
    assert status == 400
    status, body = call(
        app, url, "POST", {"param_name": "c", "new_choices": ["b"], "mapping": {"a": "b"}}
    )
    assert status == 400 and "pairs" in body["reason"]
    status, _ = call(
        app, url, "POST", {"param_name": "c", "new_choices": ["a", "b"], "on_missing": "nope"}
    )
    assert status == 400
    status, _ = call(
        app, "/api/studies/99/migrate-categorical", "POST", {"param_name": "c", "new_choices": [1]}
    )
    assert status == 404


def test_history(storage: optuna.storages.RDBStorage) -> None:
    app = create_app(storage, allow_trial_editing=True)
    trial_id = tid(storage, 3)
    call(app, f"/api/trials/{trial_id}/reset", "POST", {})
    status, body = call(app, f"/api/trials/{trial_id}/history", "GET")
    assert status == 200
    assert [e["op"] for e in body["history"]] == ["reset_to_waiting"]
    assert body["history"][0]["before"]["state"] == "COMPLETE"


def test_edit_invalidates_dashboard_cache(storage: optuna.storages.RDBStorage) -> None:
    """The dashboard only re-reads unfinished trials incrementally, so edits must evict it."""
    app = create_app(storage, allow_trial_editing=True)
    study_id = storage.get_study_id_from_name("s")
    trial_id = tid(storage, 0)
    assert get_trials(app._inmemory_cache, storage, study_id)[0].state == TrialState.COMPLETE

    # Call the app without send_request(), which would clear the cache itself.
    body = b"{}"
    env = create_wsgi_env(
        f"/api/trials/{trial_id}/reset", "POST", "application/json", body, {}, {}
    )
    statuses: list[str] = []
    b"".join(app(env, lambda status, headers, exc_info=None: statuses.append(status)))
    assert statuses[0].startswith("204")

    assert get_trials(app._inmemory_cache, storage, study_id)[0].state == TrialState.WAITING


@pytest.mark.parametrize(
    "cli, toml, expected",
    [(None, None, False), (None, True, True), (True, None, True), (True, False, True)],
)
def test_allow_trial_editing_config(cli: bool | None, toml: bool | None, expected: bool) -> None:
    import argparse

    from optuna_dashboard._config import DashboardConfig

    args = argparse.Namespace(allow_trial_editing=cli)
    toml_config = {"optuna_dashboard": {"allow_trial_editing": toml}} if toml is not None else None
    assert DashboardConfig.build_from_sources(args, toml_config).allow_trial_editing is expected


def test_delete_last_trial(storage: optuna.storages.RDBStorage) -> None:
    app = create_app(storage, allow_trial_editing=True)
    status, body = call(app, f"/api/trials/{tid(storage, 1)}", "DELETE")
    assert status == 400 and "last" in body["reason"]
    assert len(trials(storage)) == 4

    status, _ = call(app, f"/api/trials/{tid(storage, 3)}", "DELETE")
    assert status == 204
    assert [t.number for t in trials(storage)] == [0, 1, 2]

    status, _ = call(app, "/api/trials/9999", "DELETE")
    assert status == 404


def test_delete_trial_disabled(storage: optuna.storages.RDBStorage) -> None:
    app = create_app(storage)
    status, _ = call(app, f"/api/trials/{tid(storage, 3)}", "DELETE")
    assert status == 403
    assert len(trials(storage)) == 4
