"""Seed a SQLite storage with one study holding 10 trials in each state.

    python ui_next/scripts/seed_states_study.py sqlite:///states.db

Creates the study ``states-demo`` with 10 waiting (enqueued), 10 running, 10 completed and
10 pruned trials. Running trials have reported some intermediate values but are not finished.
"""

import random
import sys

import optuna


optuna.logging.set_verbosity(optuna.logging.ERROR)
random.seed(0)
study = optuna.create_study(
    study_name="states-demo",
    storage=sys.argv[1],
    direction="minimize",
    sampler=optuna.samplers.RandomSampler(seed=0),
    load_if_exists=True,
)
STEPS = 10


def suggest(t: optuna.Trial) -> tuple[float, float, str]:
    x = t.suggest_float("x", -5, 5)
    lr = t.suggest_float("lr", 1e-4, 1e-1, log=True)
    opt = t.suggest_categorical("optimizer", ["sgd", "adam", "rmsprop"])
    return x, lr, opt


def curve(x: float, lr: float, step: int) -> float:
    return x**2 + 1 / (1 + lr * 50 * (step + 1)) * 5 + random.gauss(0, 0.1)


# 10 completed
def complete(t: optuna.Trial) -> float:
    x, lr, _ = suggest(t)
    for s in range(STEPS):
        t.report(curve(x, lr, s), s)
    return curve(x, lr, STEPS)


study.optimize(complete, n_trials=10)


# 10 pruned
def pruned(t: optuna.Trial) -> float:
    x, lr, _ = suggest(t)
    stop = random.randint(2, 6)
    for s in range(stop):
        t.report(curve(x, lr, s) + 3, s)
    raise optuna.TrialPruned()


study.optimize(pruned, n_trials=10, catch=())

# 10 running: ask() leaves them RUNNING; give each a few intermediate values
for _ in range(10):
    t = study.ask()
    x, lr, _ = suggest(t)
    for s in range(random.randint(0, 5)):
        t.report(curve(x, lr, s), s)

# 10 waiting: enqueued trials whose parameters are not stored yet
for i in range(10):
    study.enqueue_trial({"x": round(random.uniform(-5, 5), 2), "lr": 10 ** random.uniform(-4, -1), "optimizer": random.choice(["sgd", "adam", "rmsprop"])})

from collections import Counter

print("seeded", dict(Counter(t.state.name for t in study.trials)))
