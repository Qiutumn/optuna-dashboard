from __future__ import annotations

import gzip
import json
from pathlib import Path
from typing import Any

import optuna
from optuna_dashboard._next import create_next_app
import pytest

from .wsgi_client import create_wsgi_env


optuna.logging.set_verbosity(optuna.logging.ERROR)


def objective(trial: optuna.Trial) -> float:
    x = trial.suggest_float("x", 0, 1)
    trial.suggest_categorical("c", ["a", "b"])
    trial.suggest_categorical("const", ["only"])
    trial.set_user_attr("metrics", {"loss": x, "sub": {"k": 1}})
    return x


@pytest.fixture
def storage(tmp_path: Path) -> optuna.storages.RDBStorage:
    return optuna.storages.RDBStorage(f"sqlite:///{tmp_path / 'db.sqlite3'}")


def get(app: Any, path: str) -> tuple[int, Any]:
    """Calls the app directly (send_request() would clear the cache between calls)."""
    path, _, qs = path.partition("?")
    queries = dict(kv.split("=") for kv in qs.split("&")) if qs else {}
    env = create_wsgi_env(path, "GET", "", b"", queries, {"Accept-Encoding": "gzip"})
    captured: dict[str, Any] = {}

    def start_response(status: str, headers: list[tuple[str, str]], exc_info: Any = None) -> None:
        captured["status"] = int(status.split()[0])
        captured["headers"] = dict(headers)

    body = b"".join(app(env, start_response))
    if captured["headers"].get("Content-Encoding") == "gzip":
        body = gzip.decompress(body)
    return captured["status"], json.loads(body)


def test_rows_are_compact_and_aligned(storage: optuna.storages.RDBStorage) -> None:
    study = optuna.create_study(storage=storage, study_name="s")
    study.optimize(objective, n_trials=5)
    study.enqueue_trial({"x": 0.25, "c": "b"})  # waiting: params only in system attrs
    app = create_next_app(storage)

    status, d = get(app, "/api/v2/studies/1")
    assert status == 200
    assert d["name"] == "s" and d["total"] == 6 and d["reset"] is True
    names = [p["name"] for p in d["params"]]
    assert names == ["x", "c", "const"]
    rows = d["rows"]
    # [trial_id, number, state, start, end, values, params, user_attrs, intermediate]
    assert rows[0][2] == "C" and len(rows[0][6]) == 3
    assert rows[0][7]["metrics"]["sub"] == {"k": 1}  # nested attrs are native JSON
    waiting = rows[5]
    assert waiting[2] == "W" and waiting[3] is None
    assert waiting[6][:2] == [0.25, "b"]  # enqueued values are shown


def test_delta_returns_only_changed_rows(storage: optuna.storages.RDBStorage) -> None:
    study = optuna.create_study(storage=storage, study_name="s")
    study.optimize(objective, n_trials=3)
    app = create_next_app(storage)
    _, first = get(app, "/api/v2/studies/1")

    _, same = get(app, f"/api/v2/studies/1?epoch={first['epoch']}&version={first['version']}")
    assert same["rows"] == [] and same["reset"] is False

    import time

    time.sleep(1.1)  # the trials cache is refreshed at most once per second
    study.optimize(objective, n_trials=2)
    _, more = get(app, f"/api/v2/studies/1?epoch={first['epoch']}&version={first['version']}")
    assert [r[1] for r in more["rows"]] == [3, 4]
    assert more["version"] > first["version"]


def test_unknown_epoch_resets(storage: optuna.storages.RDBStorage) -> None:
    optuna.create_study(storage=storage, study_name="s").optimize(objective, n_trials=2)
    app = create_next_app(storage)
    _, d = get(app, "/api/v2/studies/1?epoch=99&version=1")
    assert d["reset"] is True and len(d["rows"]) == 2


def test_study_list_is_newest_first(storage: optuna.storages.RDBStorage) -> None:
    for name in ("a", "b", "c"):
        optuna.create_study(storage=storage, study_name=name)
    app = create_next_app(storage)
    _, d = get(app, "/api/v2/studies")
    assert [s["name"] for s in d["studies"]] == ["c", "b", "a"]


def test_missing_study_is_404(storage: optuna.storages.RDBStorage) -> None:
    app = create_next_app(storage)
    status, _ = get(app, "/api/v2/studies/42")
    assert status == 404


def test_meta_announces_api_version(storage: optuna.storages.RDBStorage) -> None:
    status, d = get(create_next_app(storage), "/api/meta")
    assert status == 200 and d["api"] == 2


def test_study_with_only_waiting_trials_shows_their_params(
    storage: optuna.storages.RDBStorage,
) -> None:
    study = optuna.create_study(storage=storage, study_name="queued")
    study.enqueue_trial({"lr": 0.01, "layers": 3, "opt": "adam"})
    study.enqueue_trial({"lr": 0.1, "layers": 4, "opt": "sgd", "dropout": True})
    _, d = get(create_next_app(storage), "/api/v2/studies/1")

    defs = {p["name"]: p for p in d["params"]}
    assert set(defs) == {"lr", "layers", "opt", "dropout"}
    assert defs["lr"]["type"] == "float" and (defs["lr"]["low"], defs["lr"]["high"]) == (0.01, 0.1)
    assert defs["layers"]["type"] == "int"
    assert defs["opt"]["choices"] == ["adam", "sgd"]
    order = [p["name"] for p in d["params"]]
    rows = {r[1]: dict(zip(order, r[6])) for r in d["rows"]}
    assert rows[0] == {"lr": 0.01, "layers": 3, "opt": "adam"}
    assert rows[1] == {"lr": 0.1, "layers": 4, "opt": "sgd", "dropout": True}


def test_real_distribution_replaces_guessed_definition(
    storage: optuna.storages.RDBStorage,
) -> None:
    study = optuna.create_study(storage=storage, study_name="mixed")
    study.enqueue_trial({"x": 0.5})
    study.optimize(lambda t: t.suggest_float("x", 0, 1), n_trials=1)  # runs the queued trial
    study.enqueue_trial({"x": 0.25})
    _, d = get(create_next_app(storage), "/api/v2/studies/1")
    (x,) = d["params"]
    assert (x["type"], x["low"], x["high"]) == ("float", 0, 1)
    assert [r[6][0] for r in d["rows"]] == [0.5, 0.25]


def test_study_rules_from_config_file(storage: optuna.storages.RDBStorage, tmp_path: Path) -> None:
    import os

    optuna.create_study(storage=storage, study_name="prod-a")
    optuna.create_study(storage=storage, study_name="smoke_test")
    cfg = tmp_path / "dash.toml"
    cfg.write_text(
        '[studies]\npin = ["prod-*", "#1"]\nhide = ["*test", "re:[unclosed"]\n'
        '[studies.highlight]\n"prod-*" = "green"\n"#2" = "pink"\n'
    )
    app = create_next_app(storage, config_path=cfg)
    status, body = get(app, "/api/v2/studies")
    assert status == 200
    rules = body["rules"]
    assert rules["pin"] == ["prod-*", "#1"]
    assert rules["hide"] == ["*test"]  # the bad regex is dropped ...
    assert rules["highlight"] == {"prod-*": "green"}  # ... and so is the unknown colour
    assert len(rules["errors"]) == 2
    assert rules["source"] == str(cfg)

    # Edits are picked up without a restart.
    cfg.write_text('[studies]\nhide = ["tmp_*"]\n')
    st = cfg.stat()
    os.utime(cfg, (st.st_atime, st.st_mtime + 5))
    _, body = get(app, "/api/v2/studies")
    assert body["rules"]["hide"] == ["tmp_*"] and body["rules"]["pin"] == [] and body["rules"]["errors"] == []

    # A broken file keeps the last good rules and reports the problem.
    cfg.write_text("[studies\n")
    os.utime(cfg, (st.st_atime, st.st_mtime + 10))
    _, body = get(app, "/api/v2/studies")
    assert body["rules"]["hide"] == ["tmp_*"] and len(body["rules"]["errors"]) == 1


def test_study_rules_without_config(storage: optuna.storages.RDBStorage) -> None:
    optuna.create_study(storage=storage)
    _, body = get(create_next_app(storage), "/api/v2/studies")
    assert body["rules"] == {"pin": [], "hide": [], "highlight": {}, "errors": [], "source": None}


def test_parse_study_rules_accepts_list_highlight() -> None:
    from optuna_dashboard._next._study_rules import parse_study_rules

    r = parse_study_rules({"studies": {"highlight": ["a*", "#3"], "hide": "*test", "colour": 1}})
    assert r["highlight"] == {"a*": "accent", "#3": "accent"}
    assert r["hide"] == ["*test"]
    assert r["errors"] and "unknown keys" in r["errors"][0]
