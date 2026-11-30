from __future__ import annotations

import math
from typing import Literal

import optuna
from optuna.storages import RDBStorage
from optuna.trial import TrialState
from optuna_dashboard._inmemory_cache import InMemoryCache
from optuna_dashboard._storage import get_best_trials_from_cache
from optuna_dashboard._storage import get_study
from optuna_dashboard._storage import get_study_summaries_lightweight
from optuna_dashboard._storage import get_trials
from optuna_dashboard.preferential._study import _SYSTEM_ATTR_PREFERENTIAL_STUDY
import pytest


def _expire(cache: InMemoryCache, study_id: int) -> None:
    cache.get_trials_entry(study_id).last_fetched_at = -math.inf


def _set_user_attr_bypassing_checks(
    storage: RDBStorage, trial_id: int, key: str, value: str
) -> None:
    # Simulates another process modifying an already finished trial.
    from optuna.storages._rdb import models

    session = storage.scoped_session()
    session.add(
        models.TrialUserAttributeModel(trial_id=trial_id, key=key, value_json=f'"{value}"')
    )
    session.commit()


def _snapshot(trials: list[optuna.trial.FrozenTrial]) -> list[tuple]:
    return [
        (t.number, t.state, t.values, t.params, t.user_attrs, t.intermediate_values)
        for t in trials
    ]


@pytest.fixture
def storage() -> RDBStorage:
    return RDBStorage("sqlite:///:memory:")


def test_incremental_fetch_matches_storage(storage: RDBStorage) -> None:
    study = optuna.create_study(storage=storage)
    study.optimize(lambda t: t.suggest_float("x", -1, 1) ** 2, n_trials=5)
    running = study.ask({"x": optuna.distributions.FloatDistribution(-1, 1)})
    study.enqueue_trial({"x": 0.5})

    cache = InMemoryCache()
    trials = get_trials(cache, storage, study._study_id)
    assert _snapshot(trials) == _snapshot(storage.get_all_trials(study._study_id))
    entry = cache.get_trials_entry(study._study_id)
    assert len(entry.unfinished_trial_ids) == 2

    # Update the running trial and add new trials.
    running.report(0.3, step=1)
    study.tell(running, 0.1)
    study.optimize(lambda t: t.suggest_float("x", -1, 1) ** 2, n_trials=3)

    _expire(cache, study._study_id)
    updated = get_trials(cache, storage, study._study_id)
    assert updated is not trials, "cached list must not be mutated in place"
    assert _snapshot(updated) == _snapshot(storage.get_all_trials(study._study_id))
    assert [t.number for t in updated] == sorted(t.number for t in updated)
    assert entry.unfinished_trial_ids == set()


def test_cached_within_ttl(storage: RDBStorage) -> None:
    study = optuna.create_study(storage=storage)
    study.optimize(lambda t: t.suggest_float("x", -1, 1), n_trials=2)
    cache = InMemoryCache()
    first = get_trials(cache, storage, study._study_id)
    study.optimize(lambda t: t.suggest_float("x", -1, 1), n_trials=2)
    assert get_trials(cache, storage, study._study_id) is first


def test_full_sync_picks_up_changes_to_finished_trials(storage: RDBStorage) -> None:
    study = optuna.create_study(storage=storage)
    study.optimize(lambda t: t.suggest_float("x", -1, 1), n_trials=2)
    cache = InMemoryCache()
    get_trials(cache, storage, study._study_id)

    _set_user_attr_bypassing_checks(storage, study.trials[0]._trial_id, "foo", "bar")
    _expire(cache, study._study_id)
    # Incremental fetch does not see changes to finished trials...
    assert get_trials(cache, storage, study._study_id)[0].user_attrs == {}
    # ... but a full sync does.
    trials = get_trials(cache, storage, study._study_id, full_sync_if_older_than=0.0)
    assert trials[0].user_attrs == {"foo": "bar"}

    _set_user_attr_bypassing_checks(storage, study.trials[1]._trial_id, "foo", "baz")
    cache.invalidate_trials(study._study_id)
    assert get_trials(cache, storage, study._study_id)[1].user_attrs == {"foo": "baz"}


def test_distributions_are_interned(storage: RDBStorage) -> None:
    study = optuna.create_study(storage=storage)
    study.optimize(lambda t: t.suggest_float("x", -1, 1), n_trials=3)
    trials = get_trials(InMemoryCache(), storage, study._study_id)
    assert trials[0].distributions["x"] is trials[2].distributions["x"]


def test_lru_eviction(storage: RDBStorage) -> None:
    cache = InMemoryCache(max_cached_studies=2)
    ids = []
    for i in range(3):
        study = optuna.create_study(storage=storage, study_name=f"s{i}")
        study.optimize(lambda t: t.suggest_float("x", -1, 1), n_trials=1)
        ids.append(study._study_id)
        get_trials(cache, storage, study._study_id)
    assert list(cache._trials_entries.keys()) == ids[1:]


def test_get_study_not_found(storage: RDBStorage) -> None:
    assert get_study(storage, 12345) is None


def test_get_study(storage: RDBStorage) -> None:
    study = optuna.create_study(storage=storage, directions=["minimize", "maximize"])
    study.set_user_attr("a", 1)
    frozen = get_study(storage, study._study_id)
    assert frozen is not None
    assert frozen.study_name == study.study_name
    assert frozen.directions == study.directions
    assert frozen.user_attrs == {"a": 1}


def test_study_summaries_lightweight(storage: RDBStorage) -> None:
    s1 = optuna.create_study(storage=storage, directions=["maximize", "minimize"])
    s1.set_user_attr("k", "v")
    storage.set_study_system_attr(s1._study_id, "huge", "x" * 10000)
    s2 = optuna.create_study(storage=storage)
    storage.set_study_system_attr(s2._study_id, _SYSTEM_ATTR_PREFERENTIAL_STUDY, True)

    summaries = get_study_summaries_lightweight(storage, _SYSTEM_ATTR_PREFERENTIAL_STUDY)
    assert [s._study_id for s in summaries] == [s1._study_id, s2._study_id]
    assert summaries[0].directions == s1.directions
    assert summaries[0].user_attrs == {"k": "v"}
    assert summaries[0].system_attrs == {}
    assert summaries[1].system_attrs == {_SYSTEM_ATTR_PREFERENTIAL_STUDY: True}


@pytest.mark.parametrize("direction", ["minimize", "maximize"])
def test_best_trials_from_cache(
    storage: RDBStorage, direction: Literal["minimize", "maximize"]
) -> None:
    study = optuna.create_study(storage=storage, direction=direction)
    assert get_best_trials_from_cache(study.trials, study.directions) == []
    study.optimize(lambda t: t.suggest_float("x", -1, 1), n_trials=10)
    study.ask()  # running trial must be ignored
    best = get_best_trials_from_cache(study.trials, study.directions)
    assert [t.number for t in best] == [study.best_trial.number]
    assert all(t.state == TrialState.COMPLETE for t in best)


def _full_snapshot(trials: list[optuna.trial.FrozenTrial]) -> list[tuple]:
    def norm(v: object) -> object:
        return "nan" if isinstance(v, float) and math.isnan(v) else v

    return [
        (
            t._trial_id,
            t.number,
            t.state,
            t.values,
            t.params,
            t.distributions,
            t.user_attrs,
            t.system_attrs,
            {k: norm(v) for k, v in t.intermediate_values.items()},
            t.datetime_start,
            t.datetime_complete,
        )
        for t in trials
    ]


def test_fast_fetch_matches_optuna(storage: RDBStorage) -> None:
    from optuna_dashboard._rdb_fast_fetch import fetch_trials

    study = optuna.create_study(storage=storage, directions=["minimize", "maximize"])

    def objective(t: optuna.Trial) -> tuple[float, float]:
        x = t.suggest_float("x", -1, 1)
        y = t.suggest_int("y", 0, 10, log=False)
        c = t.suggest_categorical("c", [None, "a", 1.5, True])
        for step, v in enumerate([float("nan"), float("inf"), x]):
            storage.set_trial_intermediate_value(t._trial_id, step, v)
        t.set_user_attr("obj", {"c": str(c)})
        storage.set_trial_system_attr(t._trial_id, "constraints", [1.0])
        if y == 3:
            return float("inf"), float("-inf")
        return x, y

    study.optimize(objective, n_trials=20)
    study.enqueue_trial({"x": 0.1})
    study.ask()
    optuna.create_study(storage=storage).optimize(lambda t: 0.0, n_trials=3)  # other study

    expected = storage.get_all_trials(study._study_id)
    actual = fetch_trials(storage, study._study_id)
    assert _full_snapshot(actual) == _full_snapshot(expected)

    ids = [t._trial_id for t in expected]
    partial = fetch_trials(
        storage,
        study._study_id,
        included_trial_ids={ids[0], ids[3]},
        trial_id_greater_than=ids[-3],
    )
    assert [t._trial_id for t in partial] == [ids[0], ids[3], ids[-2], ids[-1]]

    with pytest.raises(KeyError):
        fetch_trials(storage, 99999)


def test_study_stats(storage: RDBStorage) -> None:
    from optuna_dashboard._storage import get_study_stats

    s1 = optuna.create_study(storage=storage, direction="maximize")
    s1.optimize(lambda t: t.suggest_float("x", 0, 1), n_trials=5)
    s1.ask()
    s2 = optuna.create_study(storage=storage)
    stats = get_study_stats(storage)
    assert stats[s1._study_id]["n_trials"] == 6
    assert stats[s1._study_id]["state_counts"] == {"Complete": 5, "Running": 1}
    assert stats[s1._study_id]["best_value"] == s1.best_value
    assert stats[s1._study_id]["last_activity"] is not None
    assert s2._study_id not in stats


def test_study_stats_api(storage: RDBStorage) -> None:
    import json

    from optuna_dashboard._app import create_app

    from .wsgi_client import send_request

    s1 = optuna.create_study(storage=storage)
    s1.optimize(lambda t: t.suggest_float("x", 0, 1), n_trials=3)
    app = create_app(storage)
    status, _, body = send_request(app, "/api/studies/stats", "GET")
    assert status == 200
    data = json.loads(body)["study_stats"]
    assert data[0]["study_id"] == s1._study_id
    assert data[0]["n_trials"] == 3
