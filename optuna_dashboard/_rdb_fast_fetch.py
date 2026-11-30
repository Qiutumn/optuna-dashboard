"""Fast trial loader for RDBStorage.

`RDBStorage.get_all_trials()` goes through the SQLAlchemy ORM: every row of every child table
becomes an ORM instance tracked in the session's identity map, which is slow and memory hungry
for large studies (e.g. 100k+ rows for a few thousand trials). This module issues the same
queries with SQLAlchemy Core and builds `FrozenTrial` objects directly from plain tuples.

Distribution JSON strings are parsed only once per distinct value, which also makes all trials
share identical distribution objects.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from datetime import timezone
import json
from typing import Any
from typing import TYPE_CHECKING

from optuna.distributions import BaseDistribution
from optuna.distributions import json_to_distribution
from optuna.study import StudyDirection
from optuna.study._frozen import FrozenStudy
from optuna.trial import FrozenTrial
from optuna.trial import TrialState


if TYPE_CHECKING:
    from optuna.storages import RDBStorage


# Upper bound of the number of trial IDs passed via an `IN` clause.
MAX_IN_CLAUSE_IDS = 500


class _TrialBuilder:
    __slots__ = (
        "trial_id",
        "number",
        "state",
        "datetime_start",
        "datetime_complete",
        "params",
        "distributions",
        "values",
        "user_attrs",
        "system_attrs",
        "intermediate_values",
    )

    def __init__(
        self,
        trial_id: int,
        number: int,
        state: TrialState,
        datetime_start: datetime | None,
        datetime_complete: datetime | None,
    ) -> None:
        self.trial_id = trial_id
        self.number = number
        self.state = state
        self.datetime_start = datetime_start
        self.datetime_complete = datetime_complete
        self.params: dict[str, Any] = {}
        self.distributions: dict[str, BaseDistribution] = {}
        self.values: dict[int, float] = {}
        self.user_attrs: dict[str, Any] = {}
        self.system_attrs: dict[str, Any] = {}
        self.intermediate_values: dict[int, float] = {}

    def build(self) -> FrozenTrial:
        values: list[float] | None = None
        if self.values:
            values = [0.0] * (max(self.values) + 1)
            for objective, v in self.values.items():
                values[objective] = v
        return FrozenTrial(
            number=self.number,
            state=self.state,
            value=None,
            values=values,
            datetime_start=self.datetime_start,
            datetime_complete=self.datetime_complete,
            params=self.params,
            distributions=self.distributions,
            user_attrs=self.user_attrs,
            system_attrs=self.system_attrs,
            intermediate_values=self.intermediate_values,
            trial_id=self.trial_id,
        )


def _make_datetime_converter(models: Any) -> Callable[[datetime | None], datetime | None]:
    # Newer Optuna versions store datetimes in UTC and convert them to the local time zone when
    # they are loaded (see `TrialModel.datetime_start`). Older versions store local datetimes.
    if not hasattr(models.TrialModel, "_datetime_start_utc"):
        return lambda d: d

    def convert(d: datetime | None) -> datetime | None:
        if d is None:
            return None
        return d.replace(tzinfo=timezone.utc).astimezone().replace(tzinfo=None)

    return convert


def _to_trial_state(state: Any) -> TrialState:
    if isinstance(state, TrialState):
        return state
    return TrialState[str(state)]


def fetch_trials(
    storage: RDBStorage,
    study_id: int,
    included_trial_ids: set[int] | None = None,
    trial_id_greater_than: int = -1,
    distribution_cache: dict[str, BaseDistribution] | None = None,
) -> list[FrozenTrial]:
    """Fetches trials of the study sorted by trial_id.

    If `included_trial_ids` or `trial_id_greater_than` are given, only the trials whose IDs are
    in `included_trial_ids` or greater than `trial_id_greater_than` are fetched.

    Raises:
        KeyError: if the study does not exist.
    """
    import sqlalchemy as sa
    from optuna.storages._rdb import models

    trials_t = models.TrialModel.__table__
    params_t = models.TrialParamModel.__table__
    values_t = models.TrialValueModel.__table__
    user_attrs_t = models.TrialUserAttributeModel.__table__
    system_attrs_t = models.TrialSystemAttributeModel.__table__
    intermediate_t = models.TrialIntermediateValueModel.__table__

    cond = trials_t.c.study_id == study_id
    ids = sorted(included_trial_ids or ())
    if trial_id_greater_than > -1 or ids:
        filters = [trials_t.c.trial_id > trial_id_greater_than]
        if ids:
            filters.append(trials_t.c.trial_id.in_(ids))
        cond = sa.and_(cond, sa.or_(*filters))

    if distribution_cache is None:
        distribution_cache = {}

    def parse_distribution(distribution_json: str) -> BaseDistribution:
        d = distribution_cache.get(distribution_json)
        if d is None:
            d = json_to_distribution(distribution_json)
            distribution_cache[distribution_json] = d
        return d

    with storage.engine.connect() as conn:
        trial_rows = conn.execute(
            sa.select(
                trials_t.c.trial_id,
                trials_t.c.number,
                trials_t.c.state,
                trials_t.c.datetime_start,
                trials_t.c.datetime_complete,
            )
            .where(cond)
            .order_by(trials_t.c.trial_id)
        ).all()

        if len(trial_rows) == 0:
            exists = conn.execute(
                sa.select(models.StudyModel.__table__.c.study_id).where(
                    models.StudyModel.__table__.c.study_id == study_id
                )
            ).first()
            if exists is None:
                raise KeyError(f"No study with study_id {study_id} exists.")
            return []

        to_local = _make_datetime_converter(models)
        builders: dict[int, _TrialBuilder] = {
            row[0]: _TrialBuilder(
                row[0], row[1], _to_trial_state(row[2]), to_local(row[3]), to_local(row[4])
            )
            for row in trial_rows
        }
        # Use a sub-query so that the number of bound parameters does not depend on the number
        # of trials.
        trial_ids_subquery = sa.select(trials_t.c.trial_id).where(cond).scalar_subquery()

        def children(table: sa.Table, *columns: Any, order_by: Any = None) -> Any:
            stmt = sa.select(table.c.trial_id, *columns).where(
                table.c.trial_id.in_(trial_ids_subquery)
            )
            if order_by is not None:
                stmt = stmt.order_by(order_by)
            return conn.execute(stmt)

        for trial_id, name, value, dist_json in children(
            params_t,
            params_t.c.param_name,
            params_t.c.param_value,
            params_t.c.distribution_json,
            order_by=params_t.c.param_id,
        ):
            b = builders.get(trial_id)
            if b is None:
                continue
            dist = parse_distribution(dist_json)
            b.distributions[name] = dist
            b.params[name] = dist.to_external_repr(value)

        stored_repr_to_value = models.TrialValueModel.stored_repr_to_value
        for trial_id, objective, value, value_type in children(
            values_t, values_t.c.objective, values_t.c.value, values_t.c.value_type
        ):
            b = builders.get(trial_id)
            if b is not None:
                b.values[objective] = stored_repr_to_value(value, value_type)

        for trial_id, key, value_json in children(
            user_attrs_t, user_attrs_t.c.key, user_attrs_t.c.value_json
        ):
            b = builders.get(trial_id)
            if b is not None:
                b.user_attrs[key] = json.loads(value_json)

        for trial_id, key, value_json in children(
            system_attrs_t, system_attrs_t.c.key, system_attrs_t.c.value_json
        ):
            b = builders.get(trial_id)
            if b is not None:
                b.system_attrs[key] = json.loads(value_json)

        to_intermediate = models.TrialIntermediateValueModel.stored_repr_to_intermediate_value
        for trial_id, step, value, value_type in children(
            intermediate_t,
            intermediate_t.c.step,
            intermediate_t.c.intermediate_value,
            intermediate_t.c.intermediate_value_type,
        ):
            b = builders.get(trial_id)
            if b is not None:
                b.intermediate_values[step] = to_intermediate(value, value_type)

    return [b.build() for b in builders.values()]


def fetch_study(storage: RDBStorage, study_id: int) -> FrozenStudy | None:
    """Loads a single study using one connection (4 queries)."""
    import sqlalchemy as sa
    from optuna.storages._rdb import models

    studies_t = models.StudyModel.__table__
    directions_t = models.StudyDirectionModel.__table__
    user_attrs_t = models.StudyUserAttributeModel.__table__
    system_attrs_t = models.StudySystemAttributeModel.__table__

    with storage.engine.connect() as conn:
        row = conn.execute(
            sa.select(studies_t.c.study_name).where(studies_t.c.study_id == study_id)
        ).first()
        if row is None:
            return None
        directions = [
            d if isinstance(d, StudyDirection) else StudyDirection[str(d)]
            for (d,) in conn.execute(
                sa.select(directions_t.c.direction)
                .where(directions_t.c.study_id == study_id)
                .order_by(directions_t.c.objective)
            )
        ]
        user_attrs = {
            k: json.loads(v)
            for k, v in conn.execute(
                sa.select(user_attrs_t.c.key, user_attrs_t.c.value_json).where(
                    user_attrs_t.c.study_id == study_id
                )
            )
        }
        system_attrs = {
            k: json.loads(v)
            for k, v in conn.execute(
                sa.select(system_attrs_t.c.key, system_attrs_t.c.value_json).where(
                    system_attrs_t.c.study_id == study_id
                )
            )
        }
    return FrozenStudy(
        study_name=row[0],
        direction=None,
        directions=directions,
        user_attrs=user_attrs,
        system_attrs=system_attrs,
        study_id=study_id,
    )


def fetch_study_stats(storage: RDBStorage) -> dict[int, dict[str, Any]]:
    """Aggregates per-study trial statistics with two `GROUP BY` queries."""
    import sqlalchemy as sa
    from optuna.storages._rdb import models

    trials_t = models.TrialModel.__table__
    values_t = models.TrialValueModel.__table__
    directions_t = models.StudyDirectionModel.__table__
    to_local = _make_datetime_converter(models)

    stats: dict[int, dict[str, Any]] = {}
    with storage.engine.connect() as conn:
        for study_id, state, n, last_start, last_complete in conn.execute(
            sa.select(
                trials_t.c.study_id,
                trials_t.c.state,
                sa.func.count(),
                sa.func.max(trials_t.c.datetime_start),
                sa.func.max(trials_t.c.datetime_complete),
            ).group_by(trials_t.c.study_id, trials_t.c.state)
        ):
            s = stats.setdefault(study_id, _empty_stats())
            s["n_trials"] += n
            s["state_counts"][_to_trial_state(state).name.capitalize()] = n
            for dt in (to_local(last_start), to_local(last_complete)):
                if dt is not None and (s["last_activity"] is None or dt > s["last_activity"]):
                    s["last_activity"] = dt

        maximize = {
            study_id
            for study_id, direction in conn.execute(
                sa.select(directions_t.c.study_id, directions_t.c.direction).where(
                    directions_t.c.objective == 0
                )
            )
            if (direction.name if hasattr(direction, "name") else str(direction)) == "MAXIMIZE"
        }
        for study_id, min_v, max_v in conn.execute(
            sa.select(
                trials_t.c.study_id,
                sa.func.min(values_t.c.value),
                sa.func.max(values_t.c.value),
            )
            .select_from(values_t.join(trials_t, values_t.c.trial_id == trials_t.c.trial_id))
            .where(
                values_t.c.objective == 0,
                trials_t.c.state == TrialState.COMPLETE,
                values_t.c.value_type == models.TrialValueModel.TrialValueType.FINITE,
            )
            .group_by(trials_t.c.study_id)
        ):
            s = stats.setdefault(study_id, _empty_stats())
            s["best_value"] = max_v if study_id in maximize else min_v
    return stats


def _empty_stats() -> dict[str, Any]:
    return {"n_trials": 0, "state_counts": {}, "last_activity": None, "best_value": None}
