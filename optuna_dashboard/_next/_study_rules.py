"""Shared study-list rules from a TOML file: pin, highlight and hide studies.

```toml
[studies]
pin = ["reactor-yield", "#12"]       # shown first, in this order
hide = ["*test", "tmp_*", "re:^scratch[-_]"]

[studies.highlight]                  # pattern = colour
"prod-*" = "green"
"#3" = "amber"
```

A pattern is a study name glob (`*`, `?`, `[abc]`; case-insensitive), `#<id>` for a study id,
or `re:<regex>` (Python syntax, searched anywhere in the name, case-insensitive).
`highlight` may also be a plain list, which uses the default colour.

The file is re-read when its modification time changes, so edits apply without a restart.
Matching is done by the UI, which applies the same rules to patterns added in the browser.
"""

from __future__ import annotations

from pathlib import Path
import re
import threading
from typing import Any


try:
    import tomllib
except ImportError:  # Python < 3.11
    import tomli as tomllib  # type: ignore[no-redef]


COLORS = ("accent", "green", "amber", "red", "violet", "cyan")
_ID_RE = re.compile(r"^#\d+$")


def _check_pattern(p: Any, where: str, errors: list[str]) -> str | None:
    if not isinstance(p, str) or not p.strip():
        errors.append(f"{where}: expected a non-empty string, got {p!r}")
        return None
    p = p.strip()
    if p.startswith("re:"):
        try:
            re.compile(p[3:])
        except re.error as e:
            errors.append(f"{where}: invalid regex {p[3:]!r}: {e}")
            return None
    return p


def _pattern_list(v: Any, key: str, errors: list[str]) -> list[str]:
    if v is None:
        return []
    if isinstance(v, str):
        v = [v]
    if not isinstance(v, list):
        errors.append(f"studies.{key}: expected a list of patterns")
        return []
    out = []
    for i, p in enumerate(v):
        q = _check_pattern(p, f"studies.{key}[{i}]", errors)
        if q is not None:
            out.append(q)
    return out


def parse_study_rules(doc: dict[str, Any]) -> dict[str, Any]:
    """Validate the `[studies]` table. Bad entries are dropped and reported in `errors`."""
    errors: list[str] = []
    sec = doc.get("studies", {})
    if not isinstance(sec, dict):
        return {"pin": [], "hide": [], "highlight": {}, "errors": ["[studies] must be a table"]}
    unknown = set(sec) - {"pin", "hide", "highlight"}
    if unknown:
        errors.append(f"[studies]: unknown keys {sorted(unknown)} (expected pin, hide, highlight)")

    highlight: dict[str, str] = {}
    h = sec.get("highlight")
    if isinstance(h, (list, str)):
        for p in _pattern_list(h, "highlight", errors):
            highlight[p] = "accent"
    elif isinstance(h, dict):
        for p, color in h.items():
            q = _check_pattern(p, f"studies.highlight[{p!r}]", errors)
            if q is None:
                continue
            if color is True:
                color = "accent"
            if color not in COLORS:
                errors.append(f"studies.highlight[{p!r}]: colour must be one of {', '.join(COLORS)}, got {color!r}")
                continue
            highlight[q] = color
    elif h is not None:
        errors.append("studies.highlight: expected a table of pattern = colour, or a list of patterns")

    return {
        "pin": _pattern_list(sec.get("pin"), "pin", errors),
        "hide": _pattern_list(sec.get("hide"), "hide", errors),
        "highlight": highlight,
        "errors": errors,
    }


class StudyRules:
    """Rules from a TOML file (or none), reloaded when the file changes."""

    def __init__(self, path: str | Path | None) -> None:
        self._path = Path(path) if path else None
        self._lock = threading.Lock()
        self._mtime: float | None = None
        self._rules: dict[str, Any] = {"pin": [], "hide": [], "highlight": {}, "errors": []}

    def get(self) -> dict[str, Any]:
        if self._path is None:
            return {**self._rules, "source": None}
        with self._lock:
            try:
                mtime = self._path.stat().st_mtime
            except OSError as e:
                self._mtime = None
                self._rules = {"pin": [], "hide": [], "highlight": {}, "errors": [f"cannot read {self._path}: {e.strerror}"]}
                return {**self._rules, "source": str(self._path)}
            if mtime != self._mtime:
                try:
                    with open(self._path, "rb") as f:
                        self._rules = parse_study_rules(tomllib.load(f))
                except (OSError, tomllib.TOMLDecodeError) as e:
                    # keep the last good rules; report the problem
                    self._rules = {**self._rules, "errors": [f"{self._path}: {e}"]}
                self._mtime = mtime
            return {**self._rules, "source": str(self._path)}
