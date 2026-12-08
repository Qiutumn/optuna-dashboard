"""Incremental, columnar-ish encoding of a study for the UI.

Each trial becomes one JSON array::

    [trial_id, number, state, start, end, values, params, user_attrs, intermediate]

* ``state`` is one of ``C P F R W`` (complete, pruned, fail, running, waiting).
* ``params`` is aligned with the study's ``params`` list (``null`` = not set), so the client does
  no per-trial name lookups. Waiting (enqueued) trials get their values from ``fixed_params``.
* ``user_attrs`` is the native, possibly nested JSON value (not a stringified copy).

Rows are encoded to JSON text once and re-encoded only when the trial changes, so a response is
just a join of cached strings. A change log (``version`` -> row) lets a client that already holds
version *v* receive exactly the rows changed after it, including edits of old finished trials.
"""

from __future__ import annotations

from bisect import bisect_right
import json
import math
import threading
from typing import Any

from optuna.distributions import BaseDistribution
from optuna.distributions import CategoricalDistribution
from optuna.distributions import FloatDistribution
from optuna.distributions import IntDistribution
from optuna.trial import FrozenTrial
from optuna.trial import TrialState


STATE_CODE = {
    TrialState.COMPLETE: "C",
    TrialState.PRUNED: "P",
    TrialState.FAIL: "F",
    TrialState.RUNNING: "R",
    TrialState.WAITING: "W",
}
MAX_ATTR_STRING = 2000
MAX_ATTR_DEPTH = 8
# Compact the change log when it grows past this many entries per trial.
LOG_COMPACT_FACTOR = 4


def _num(v: Any) -> float | int | None:
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)):
        return v if math.isfinite(v) else None
    return None


def _clean(v: Any, depth: int = 0) -> Any:
    """Makes a user attribute JSON-safe (no NaN/Inf, bounded size/depth)."""
    if isinstance(v, float):
        return v if math.isfinite(v) else None
    if isinstance(v, str):
        return v if len(v) <= MAX_ATTR_STRING else v[:MAX_ATTR_STRING] + f"… (+{len(v) - MAX_ATTR_STRING} chars)"
    if isinstance(v, dict):
        if depth >= MAX_ATTR_DEPTH:
            return "{…}"
        return {str(k): _clean(x, depth + 1) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        if depth >= MAX_ATTR_DEPTH:
            return "[…]"
        return [_clean(x, depth + 1) for x in v[:500]]
    if v is None or isinstance(v, (bool, int)):
        return v
    return str(v)


class _ParamDef:
    __slots__ = ("name", "type", "low", "high", "log", "step", "choices", "inferred")

    def __init__(self, name: str, d: BaseDistribution) -> None:
        self.name = name
        self.inferred = False
        self.choices: list[Any] = []
        self.low = self.high = 0.0
        self.log = False
        self.step: float | None = None
        if isinstance(d, CategoricalDistribution):
            self.type = "categorical"
            self.choices = list(d.choices)
        elif isinstance(d, IntDistribution):
            self.type = "int"
        else:
            self.type = "float"
        if isinstance(d, (FloatDistribution, IntDistribution)):
            self.low, self.high, self.log, self.step = d.low, d.high, d.log, d.step
        self.merge(d)

    @classmethod
    def from_value(cls, name: str, v: Any) -> "_ParamDef":
        """A provisional definition for a parameter only seen in an enqueued trial.

        Enqueued values live in the trial's ``fixed_params`` system attribute and carry no
        distribution until a worker samples them, so the type and range are guessed from the
        values; the first real distribution replaces the guess.
        """
        d = cls.__new__(cls)
        d.name, d.inferred, d.choices, d.log, d.step = name, True, [], False, None
        d.low = d.high = 0.0
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            d.type = "categorical"
        else:
            d.type = "int" if isinstance(v, int) else "float"
            d.low = d.high = v
            d.step = 1 if d.type == "int" else None
        d.merge_value(v)
        return d

    def merge_value(self, v: Any) -> None:
        if self.type == "categorical":
            if v not in self.choices:
                self.choices.append(v)
        elif isinstance(v, (int, float)) and not isinstance(v, bool):
            if self.type == "int" and not float(v).is_integer():
                self.type, self.step = "float", None
            self.low, self.high = min(self.low, v), max(self.high, v)

    def merge(self, d: BaseDistribution) -> bool:
        """Widens the definition to cover ``d``. Returns True if it changed."""
        changed = False
        if isinstance(d, CategoricalDistribution):
            for c in d.choices:
                if c not in self.choices:
                    self.choices.append(c)
                    changed = True
        elif isinstance(d, (FloatDistribution, IntDistribution)):
            if d.low < self.low:
                self.low, changed = d.low, True
            if d.high > self.high:
                self.high, changed = d.high, True
        return changed

    def to_json(self) -> dict[str, Any]:
        if self.type == "categorical":
            return {"name": self.name, "type": "categorical", "choices": [_clean(c) for c in self.choices]}
        return {
            "name": self.name,
            "type": self.type,
            "low": self.low,
            "high": self.high,
            "log": bool(self.log),
            "step": self.step,
        }


class StudyEncoder:
    """Holds the encoded rows of one study. All methods are thread-safe."""

    def __init__(self, source_token: object) -> None:
        self.lock = threading.Lock()
        self.epoch = 0
        self._reset(source_token)

    def _reset(self, source_token: object) -> None:
        self.source_token = source_token  # identity of the cache entry rows were built from
        self.version = 0
        self.rows: list[str] = []
        self._seen: list[FrozenTrial] = []
        self._last_list: list[FrozenTrial] | None = None
        self._params: dict[str, int] = {}
        self._defs: list[_ParamDef] = []
        self._log: list[tuple[int, int]] = []  # (version, position), ascending by version
        self.has_intermediate = False
        self.attr_keys_changed = False

    # ---- encoding -------------------------------------------------------------

    def _slot(self, name: str, d: BaseDistribution) -> int:
        i = self._params.get(name)
        if i is None:
            i = len(self._defs)
            self._params[name] = i
            self._defs.append(_ParamDef(name, d))
        elif self._defs[i].inferred:
            guess, real = self._defs[i], _ParamDef(name, d)
            for c in guess.choices if real.type == "categorical" else ():
                real.merge_value(c)
            self._defs[i] = real
        else:
            self._defs[i].merge(d)
        return i

    def _slot_for_value(self, name: str, v: Any) -> int:
        i = self._params.get(name)
        if i is None:
            i = len(self._defs)
            self._params[name] = i
            self._defs.append(_ParamDef.from_value(name, v))
        elif self._defs[i].inferred:
            self._defs[i].merge_value(v)
        return i

    def _encode(self, t: FrozenTrial) -> str:
        # Register parameters first so the aligned array is as long as the schema needs.
        for name, d in t.distributions.items():
            self._slot(name, d)
        # Enqueued trials: the values are known before any distribution is stored.
        fixed = (t.system_attrs.get("fixed_params") or {}) if not t.state.is_finished() else {}
        for name, v in fixed.items():
            if name not in t.distributions:
                self._slot_for_value(name, v)
        params: list[Any] = [None] * len(self._defs)
        for name, v in t.params.items():
            params[self._params[name]] = _clean(v)
        for name, v in fixed.items():
            i = self._params[name]
            if params[i] is None:
                params[i] = _clean(v)
        while params and params[-1] is None:
            params.pop()
        inter = None
        if t.intermediate_values:
            self.has_intermediate = True
            inter = [[s, _num(v)] for s, v in sorted(t.intermediate_values.items())]
        row = [
            t._trial_id,
            t.number,
            STATE_CODE[t.state],
            t.datetime_start.timestamp() if t.datetime_start else None,
            t.datetime_complete.timestamp() if t.datetime_complete else None,
            [_num(v) for v in t.values] if t.values is not None else None,
            params,
            _clean(t.user_attrs) if t.user_attrs else None,
            inter,
        ]
        return json.dumps(row, separators=(",", ":"), allow_nan=False)

    def sync(self, trials: list[FrozenTrial], source_token: object) -> None:
        with self.lock:
            if source_token is not self.source_token:
                # The cache entry was dropped (trials were edited, study evicted): start over and
                # tell clients to refetch everything.
                self._reset(source_token)
                self.epoch += 1
            if trials is self._last_list:
                return
            self._last_list = trials
            n_old = len(self.rows)
            if len(trials) < n_old:  # trials were deleted: cannot patch, restart
                self._reset(source_token)
                self.epoch += 1
                n_old = 0
            for i, t in enumerate(trials):
                if i < n_old and self._seen[i] is t:
                    continue
                row = self._encode(t)
                if i < n_old:
                    self._seen[i] = t
                    if self.rows[i] == row:
                        continue
                    self.rows[i] = row
                else:
                    self._seen.append(t)
                    self.rows.append(row)
                self.version += 1
                self._log.append((self.version, i))
            if len(self._log) > LOG_COMPACT_FACTOR * max(64, len(self.rows)):
                self.epoch += 1  # clients refetch; log restarts from the current rows
                self._log = [(self.version, i) for i in range(len(self.rows))]

    # ---- reading --------------------------------------------------------------

    def params_json(self) -> list[dict[str, Any]]:
        return [d.to_json() for d in self._defs]

    def delta(self, epoch: int, version: int) -> dict[str, Any]:
        """Everything a client holding (epoch, version) needs to catch up, taken atomically."""
        with self.lock:
            reset = epoch != self.epoch or version <= 0 or version > self.version
            if reset:
                rows = list(self.rows)
            else:
                k = bisect_right(self._log, (version, math.inf))
                positions = sorted({pos for _, pos in self._log[k:]})
                rows = [self.rows[p] for p in positions]
            return {
                "epoch": self.epoch,
                "version": self.version,
                "total": len(self.rows),
                "reset": reset,
                "params": self.params_json(),
                "has_intermediate": self.has_intermediate,
                "rows": rows,
            }
