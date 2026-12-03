"""Seed a SQLite storage with a general (non-ML) optimisation study for trying the UI.

    python ui_next/scripts/seed_general_study.py sqlite:////tmp/reactor.db

It has no intermediate values and includes the awkward cases the UI must handle: a parameter
that never changes, nested ``user_attrs``, failed trials, a running trial with only some
parameters sampled, and enqueued (waiting) trials whose parameters are not stored yet.
"""

import math
import random
import sys

import optuna


optuna.logging.set_verbosity(optuna.logging.ERROR)
random.seed(0)
study = optuna.create_study(
    study_name="reactor-yield",
    storage=sys.argv[1],
    direction="maximize",
    sampler=optuna.samplers.TPESampler(seed=1),
    load_if_exists=True,
)


def objective(t: optuna.Trial) -> float:
    T = t.suggest_float("temperature", 300, 500)
    P = t.suggest_float("pressure", 1, 50, log=True)
    cat = t.suggest_categorical("catalyst", ["Pt", "Pd", "Ni", "Cu"])
    n = t.suggest_int("stages", 1, 8)
    flow = t.suggest_float("flow_rate", 0.1, 5.0, step=0.1)
    t.suggest_categorical("solvent_ratio", [0.1, 0.25, 0.5, 1.0])
    t.suggest_categorical("reactor_model", ["R-200"])  # constant across all trials
    t.suggest_int("agitator_rpm", 120, 120)  # constant too
    y = (
        90 - ((T - 410) / 12) ** 2 - (math.log(P) - math.log(12)) ** 2 * 6 - (n - 5) ** 2 * 1.5
        - (flow - 2.2) ** 2 * 4 + {"Pt": 8, "Pd": 5, "Ni": 2, "Cu": 0}[cat] + random.gauss(0, 1.2)
    )
    purity = min(99.9, 80 + y / 6 + random.gauss(0, 0.8))
    t.set_user_attr("operator", random.choice(["alice", "bob", "carol"]))
    t.set_user_attr(
        "metrics",
        {
            "purity": round(purity, 3),
            "energy": {"kwh": round(T * 0.4 + P * 2 + n * 15, 2), "peak_kw": round(3 + n * 0.7, 2)},
            "by_product": {"co2": round(random.uniform(0.1, 2), 3), "water": round(random.uniform(1, 5), 3)},
        },
    )
    t.set_user_attr("notes", ["ok", "retry"][random.random() < 0.1])
    if random.random() < 0.02:
        raise RuntimeError("reactor trip")
    return y


study.optimize(objective, n_trials=600, catch=(RuntimeError,))

# a trial that is running right now, with only part of its parameters sampled
running = study.ask()
running.suggest_float("temperature", 300, 500)
running.suggest_categorical("catalyst", ["Pt", "Pd", "Ni", "Cu"])
# trials queued by hand: parameters live in system attrs until a worker picks them up
for temp, cat in [(420, "Pt"), (455, "Pd")]:
    study.enqueue_trial({"temperature": temp, "pressure": 10, "catalyst": cat, "stages": 5, "flow_rate": 2.0})
print("seeded", len(study.trials), "trials")
