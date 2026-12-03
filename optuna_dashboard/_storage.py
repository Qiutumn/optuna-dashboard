from __future__ import annotations

import logging
import time
from typing import Any
from typing import TYPE_CHECKING

from optuna.storages import BaseStorage
from optuna.storages import RDBStorage
from optuna.study import StudyDirection
from optuna.study._frozen import FrozenStudy
from optuna.trial import FrozenTrial
from optuna.trial import TrialState

from ._inmemory_cache import InMemoryCache
from ._rdb_fast_fetch import fetch_study
from ._rdb_fast_fetch import fetch_study_stats
from ._rdb_fast_fetch import fetch_trials
from ._rdb_fast_fetch import MAX_IN_CLAUSE_IDS


if TYPE_CHECKING:
    from ._inmemory_cache import TrialsCacheEntry


_logger = logging.getLogger(__name__)

# A full re-synchronization (instead of the incremental one) is performed at most once in this
# interval. It picks up modifications of already finished trials made by other processes, e.g.
# artifacts uploaded or user attributes set after `study.tell()`.
FULL_SYNC_INTERVAL_SECONDS = 300.0
# Trials are considered fresh within this period and are not re-fetched from the storage.
INCREMENTAL_TTL_SECONDS = 1.0


def _ttl_seconds(storage: BaseStorage, n_trials: int) -> float:
    if _supports_incremental_fetch(storage):
        return INCREMENTAL_TTL_SECONDS
    # Full fetching is expensive for large studies.
    if n_trials < 100:
        return 2.0
    elif n_trials < 500:
        return 5.0
    return 10.0


def _supports_incremental_fetch(storage: BaseStorage) -> bool:
    return isinstance(storage, RDBStorage)


def _is_finished(trial: FrozenTrial) -> bool:
    return trial.state.is_finished()


def _full_fetch(storage: BaseStorage, study_id: int, entry: TrialsCacheEntry) -> None:
    trials: list[FrozenTrial] | None = None
    if isinstance(storage, RDBStorage):
        entry.distribution_cache.clear()
        try:
            trials = fetch_trials(storage, study_id, distribution_cache=entry.distribution_cache)
        except KeyError:
            raise
        except Exception:
            _logger.warning(
                "Failed to fetch trials with the fast loader. Falling back.", exc_info=True
            )
    if trials is None:
        trials = storage.get_all_trials(study_id, deepcopy=False)
    entry.set_trials(trials)
    entry.last_full_sync_at = time.monotonic()


def _incremental_fetch(storage: RDBStorage, study_id: int, entry: TrialsCacheEntry) -> None:
    assert entry.trials is not None
    updated = fetch_trials(
        storage,
        study_id,
        included_trial_ids=entry.unfinished_trial_ids,
        trial_id_greater_than=entry.max_trial_id,
        distribution_cache=entry.distribution_cache,
    )
    if updated:
        entry.merge_trials(updated)


def get_trials(
    in_memory_cache: InMemoryCache,
    storage: BaseStorage,
    study_id: int,
    force_full_sync: bool = False,
    full_sync_if_older_than: float | None = None,
) -> list[FrozenTrial]:
    """Returns all trials of the study, re-using cached trials as much as possible.

    For RDBStorage, only the trials which are created or still unfinished since the last fetch
    are retrieved from the database. This drastically reduces the amount of transferred data
    when the database is located on a remote host.

    Concurrent requests for the same study share a single fetch (single-flight), so slow
    database round-trips never pile up.
    """
    entry = in_memory_cache.get_trials_entry(study_id)
    with entry.lock:
        now = time.monotonic()
        trials = entry.trials
        if (
            full_sync_if_older_than is not None
            and _supports_incremental_fetch(storage)
            and now - entry.last_full_sync_at > full_sync_if_older_than
        ):
            force_full_sync = True
        if (
            trials is not None
            and not force_full_sync
            and now - entry.last_fetched_at < _ttl_seconds(storage, len(trials))
        ):
            return trials

        need_full_sync = (
            trials is None
            or force_full_sync
            or not _supports_incremental_fetch(storage)
            or now - entry.last_full_sync_at > FULL_SYNC_INTERVAL_SECONDS
            or len(entry.unfinished_trial_ids) > MAX_IN_CLAUSE_IDS
        )
        if need_full_sync:
            _full_fetch(storage, study_id, entry)
        else:
            try:
                _incremental_fetch(storage, study_id, entry)  # type: ignore[arg-type]
            except Exception:
                _logger.warning(
                    "Failed to fetch trials incrementally. Falling back to a full fetch.",
                    exc_info=True,
                )
                _full_fetch(storage, study_id, entry)
        entry.last_fetched_at = time.monotonic()
        assert entry.trials is not None
        return entry.trials


def invalidate_trials(in_memory_cache: InMemoryCache, study_id: int | None = None) -> None:
    """Forces the next `get_trials()` call to perform a full fetch.

    This should be called after the dashboard itself modified trials, so that changes made to
    already finished trials (e.g. user attributes, artifacts) become visible immediately.
    """
    in_memory_cache.invalidate_trials(study_id)


def get_best_trials_from_cache(
    trials: list[FrozenTrial], directions: list[StudyDirection]
) -> list[FrozenTrial]:
    """Equivalent of `storage.get_best_trial()` computed from in-memory trials.

    This avoids two extra database round-trips per request.
    """
    assert len(directions) == 1
    maximize = directions[0] == StudyDirection.MAXIMIZE
    best: FrozenTrial | None = None
    best_value = 0.0
    for t in trials:
        if t.state != TrialState.COMPLETE or not t.values:
            continue
        v = t.values[0]
        if best is None or (v > best_value if maximize else v < best_value):
            best = t
            best_value = v
    return [] if best is None else [best]


def get_studies(storage: BaseStorage) -> list[FrozenStudy]:
    frozen_studies = storage.get_all_studies()
    if isinstance(storage, RDBStorage):
        frozen_studies = sorted(frozen_studies, key=lambda s: s._study_id)
    return frozen_studies


def get_study_summaries_lightweight(
    storage: BaseStorage, preferential_attr_key: str
) -> list[FrozenStudy]:
    """Returns studies for the study list page.

    `storage.get_all_studies()` loads every study system attribute of every study. They contain
    notes, artifacts metadata, preference histories, etc. and can be very large. For RDBStorage,
    this function only loads the attributes that are actually needed by the study list.
    """
    if not isinstance(storage, RDBStorage):
        return get_studies(storage)
    try:
        return _get_rdb_study_summaries(storage, preferential_attr_key)
    except Exception:
        _logger.warning(
            "Failed to fetch study summaries with an optimized query. Falling back.",
            exc_info=True,
        )
        return get_studies(storage)


def _get_rdb_study_summaries(storage: RDBStorage, preferential_attr_key: str) -> list[FrozenStudy]:
    import json

    from optuna.storages._rdb import models
    from optuna.storages._rdb.storage import _create_scoped_session

    with _create_scoped_session(storage.scoped_session) as session:
        studies = (
            session.query(models.StudyModel.study_id, models.StudyModel.study_name)
            .order_by(models.StudyModel.study_id)
            .all()
        )
        directions: dict[int, list[tuple[int, StudyDirection]]] = {}
        for sid, objective, direction in session.query(
            models.StudyDirectionModel.study_id,
            models.StudyDirectionModel.objective,
            models.StudyDirectionModel.direction,
        ).all():
            directions.setdefault(sid, []).append((objective, direction))
        user_attrs: dict[int | None, dict[str, Any]] = {}
        for u_sid, key, value_json in session.query(
            models.StudyUserAttributeModel.study_id,
            models.StudyUserAttributeModel.key,
            models.StudyUserAttributeModel.value_json,
        ).all():
            user_attrs.setdefault(u_sid, {})[key] = json.loads(value_json)
        system_attrs: dict[int | None, dict[str, Any]] = {}
        for s_sid, key, value_json in (
            session.query(
                models.StudySystemAttributeModel.study_id,
                models.StudySystemAttributeModel.key,
                models.StudySystemAttributeModel.value_json,
            )
            .filter(models.StudySystemAttributeModel.key == preferential_attr_key)
            .all()
        ):
            system_attrs.setdefault(s_sid, {})[key] = json.loads(value_json)

    return [
        FrozenStudy(
            study_name=study_name,
            direction=None,
            directions=[d for _, d in sorted(directions.get(study_id, []))],
            user_attrs=user_attrs.get(study_id, {}),
            system_attrs=system_attrs.get(study_id, {}),
            study_id=study_id,
        )
        for study_id, study_name in studies
    ]


def get_study(storage: BaseStorage, study_id: int) -> FrozenStudy | None:
    """Loads a single study without loading every study in the storage."""
    if isinstance(storage, RDBStorage):
        try:
            return fetch_study(storage, study_id)
        except Exception:
            _logger.warning("Failed to fetch the study with Core queries.", exc_info=True)
    try:
        study_name = storage.get_study_name_from_id(study_id)
    except KeyError:
        return None
    return FrozenStudy(
        study_name=study_name,
        direction=None,
        directions=storage.get_study_directions(study_id),
        user_attrs=storage.get_study_user_attrs(study_id),
        system_attrs=storage.get_study_system_attrs(study_id),
        study_id=study_id,
    )


def create_new_study(
    storage: BaseStorage, study_name: str, directions: list[StudyDirection]
) -> int:
    study_id = storage.create_new_study(directions, study_name=study_name)
    return study_id


def get_study_stats(storage: BaseStorage) -> dict[int, dict[str, Any]]:
    """Returns {study_id: {n_trials, state_counts, last_activity, best_value}}."""
    if isinstance(storage, RDBStorage):
        try:
            return fetch_study_stats(storage)
        except Exception:
            _logger.warning("Failed to aggregate study statistics.", exc_info=True)
            return {}

    stats: dict[int, dict[str, Any]] = {}
    for study in storage.get_all_studies():
        trials = storage.get_all_trials(study._study_id, deepcopy=False)
        state_counts: dict[str, int] = {}
        last_activity = None
        for t in trials:
            name = t.state.name.capitalize()
            state_counts[name] = state_counts.get(name, 0) + 1
            for dt in (t.datetime_start, t.datetime_complete):
                if dt is not None and (last_activity is None or dt > last_activity):
                    last_activity = dt
        best = get_best_trials_from_cache(trials, study.directions[:1])
        stats[study._study_id] = {
            "n_trials": len(trials),
            "state_counts": state_counts,
            "last_activity": last_activity,
            "best_value": best[0].values[0] if best else None,
        }
    return stats


_stats_cache: dict[int, tuple[float, dict[int, dict[str, Any]]]] = {}
_stats_lock = __import__("threading").Lock()
STATS_TTL_SECONDS = 5.0


def get_storage_stats_cached(storage: BaseStorage) -> dict[int, dict[str, Any]]:
    """`get_study_stats` shared between requests for a few seconds (one query for all studies)."""
    with _stats_lock:
        hit = _stats_cache.get(id(storage))
        if hit is not None and time.monotonic() - hit[0] < STATS_TTL_SECONDS:
            return hit[1]
        stats = get_study_stats(storage)
        _stats_cache[id(storage)] = (time.monotonic(), stats)
        return stats
