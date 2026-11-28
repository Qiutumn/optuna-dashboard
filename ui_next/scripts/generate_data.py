"""Generate the embedded demo data for the ui_next prototype.

Runs real Optuna studies (TPE / NSGA-II samplers, median pruning) on synthetic
objectives and exports them as compact JSON files in ``src/data``. The UI never
talks to an Optuna backend; everything it shows comes from these files.

Usage:  python scripts/generate_data.py
"""

from __future__ import annotations

import datetime as dt
import json
import math
from pathlib import Path
import random
from typing import Any
from typing import Callable

import numpy as np
import optuna
from optuna.distributions import CategoricalDistribution
from optuna.distributions import FloatDistribution
from optuna.distributions import IntDistribution
from optuna.trial import TrialState


optuna.logging.set_verbosity(optuna.logging.ERROR)
OUT = Path(__file__).resolve().parent.parent / "src" / "data"
BASE_TIME = dt.datetime(2026, 11, 20, 9, 0, 0, tzinfo=dt.timezone.utc)


def r(x: float | None, digits: int = 6) -> float | None:
    if x is None or (isinstance(x, float) and (math.isnan(x) or math.isinf(x))):
        return None
    if x == 0:
        return 0.0
    return float(f"{x:.{digits}g}")


# ---------------------------------------------------------------------------
# Objectives
# ---------------------------------------------------------------------------


def llm_finetune(t: optuna.Trial) -> float:
    lr = t.suggest_float("learning_rate", 1e-6, 1e-2, log=True)
    bs = t.suggest_categorical("batch_size", [8, 16, 32, 64, 128])
    warm = t.suggest_float("warmup_ratio", 0.0, 0.2)
    wd = t.suggest_float("weight_decay", 1e-5, 0.3, log=True)
    drop = t.suggest_float("dropout", 0.0, 0.4)
    rank = t.suggest_int("lora_rank", 4, 128, log=True)
    alpha = t.suggest_int("lora_alpha", 8, 256, step=8)
    opt = t.suggest_categorical("optimizer", ["adamw", "lion", "sophia", "adafactor"])
    sched = t.suggest_categorical("scheduler", ["cosine", "linear", "constant", "wsd"])
    clip = t.suggest_float("grad_clip", 0.1, 5.0, log=True)
    ls = t.suggest_float("label_smoothing", 0.0, 0.2)
    seq = t.suggest_categorical("seq_len", [512, 1024, 2048, 4096])
    beta2 = t.suggest_float("adam_beta2", 0.9, 0.999)
    eps = t.suggest_float("adam_eps", 1e-10, 1e-6, log=True)
    acc = t.suggest_int("grad_accum_steps", 1, 16, log=True)
    ema = t.suggest_categorical("use_ema", [True, False])
    t.suggest_float("rope_scaling", 1.0, 8.0)
    t.suggest_int("seed", 0, 9999)

    x = math.log10(lr)
    base = 1.55 + 0.32 * (x + 3.7) ** 2
    base += 0.9 * (math.log10(wd) + 1.6) ** 2 * 0.08
    base += 0.55 * (drop - 0.08) ** 2
    base += 0.08 * abs(math.log2(rank) - 5)
    base += 0.0004 * abs(alpha - 2 * rank)
    base += {"adamw": 0.0, "lion": 0.03, "sophia": -0.02, "adafactor": 0.09}[opt]
    base += {"cosine": 0.0, "linear": 0.015, "constant": 0.07, "wsd": -0.01}[sched]
    base += 0.03 * abs(math.log10(clip))
    base += 0.4 * (ls - 0.05) ** 2
    base += 0.02 * abs(math.log2(bs * acc) - 7)
    base += {512: 0.06, 1024: 0.02, 2048: 0.0, 4096: 0.01}[seq]
    base += 2.0 * (beta2 - 0.98) ** 2
    base += 0.3 * warm * (warm < 0.02)
    base -= 0.01 * ema
    base += 0.002 * abs(math.log10(eps) + 8)
    if lr > 4e-3 and opt != "adafactor" and random.random() < 0.5:
        raise RuntimeError("loss diverged (NaN)")
    noise = random.gauss(0, 0.015)
    final = base + noise
    t.set_user_attr("gpu", random.choice(["H100", "H100", "A100", "B200"]))
    t.set_user_attr("tokens_per_sec", int(random.gauss(5200, 600) * (32 / bs) ** 0.1))
    t.set_user_attr("git_sha", f"{random.getrandbits(28):07x}")
    for step in range(1, 21):
        v = final + (3.2 - final) * math.exp(-step / (3.0 + 6 * (abs(x + 3.7)))) + random.gauss(0, 0.01)
        t.report(v, step)
        if t.should_prune():
            raise optuna.TrialPruned()
    return final


def xgboost(t: optuna.Trial) -> float:
    eta = t.suggest_float("eta", 1e-3, 0.5, log=True)
    depth = t.suggest_int("max_depth", 2, 14)
    mcw = t.suggest_float("min_child_weight", 1e-2, 50, log=True)
    sub = t.suggest_float("subsample", 0.4, 1.0)
    col = t.suggest_float("colsample_bytree", 0.3, 1.0)
    lam = t.suggest_float("lambda", 1e-4, 10, log=True)
    alpha = t.suggest_float("alpha", 1e-4, 10, log=True)
    gamma = t.suggest_float("gamma", 0, 5)
    booster = t.suggest_categorical("booster", ["gbtree", "dart"])
    grow = t.suggest_categorical("grow_policy", ["depthwise", "lossguide"])
    auc = 0.93
    auc -= 0.012 * (math.log10(eta) + 1.3) ** 2
    auc -= 0.0009 * (depth - 7) ** 2
    auc -= 0.004 * (math.log10(mcw) - 0.3) ** 2
    auc -= 0.03 * (sub - 0.82) ** 2
    auc -= 0.025 * (col - 0.6) ** 2
    auc -= 0.0015 * abs(math.log10(lam))
    auc -= 0.001 * abs(math.log10(alpha) + 2)
    auc -= 0.0012 * gamma
    auc += 0.002 if booster == "dart" else 0
    auc += 0.001 if grow == "lossguide" and depth > 8 else 0
    auc += random.gauss(0, 0.0015)
    t.set_user_attr("n_estimators_used", random.randint(120, 1800))
    for step in range(0, 10):
        t.report(auc - 0.08 * math.exp(-step / 2.5) + random.gauss(0, 0.002), step * 100)
    return auc


def drug_design(t: optuna.Trial) -> tuple[float, float, float]:
    xs = [t.suggest_float(f"z{i}", -3, 3) for i in range(6)]
    scaffold = t.suggest_categorical("scaffold", ["indole", "quinoline", "pyrimidine", "benzimidazole"])
    hbd = t.suggest_int("h_bond_donors", 0, 5)
    mw_target = t.suggest_float("mw_target", 250, 600)
    s = {"indole": 0.2, "quinoline": 0.0, "pyrimidine": 0.35, "benzimidazole": 0.1}[scaffold]
    a = sum(x * x for x in xs[:3]) / 3
    b = sum((x - 1.2) ** 2 for x in xs[3:]) / 3
    potency = 9.0 - 1.4 * a - 0.4 * b + s + 0.1 * hbd + random.gauss(0, 0.08)
    toxicity = 0.15 + 0.12 * b + 0.06 * (2.5 - a) ** 2 / 3 + 0.02 * hbd + random.gauss(0, 0.01)
    cost = 40 + 0.08 * mw_target + 18 * s + 6 * abs(xs[0]) + random.gauss(0, 2)
    t.set_user_attr("smiles_len", random.randint(20, 80))
    return potency, max(0.0, toxicity), cost


def ppo(t: optuna.Trial) -> float:
    lr = t.suggest_float("lr", 1e-5, 3e-3, log=True)
    clip = t.suggest_float("clip_range", 0.05, 0.4)
    gae = t.suggest_float("gae_lambda", 0.8, 0.99)
    gamma = t.suggest_float("gamma", 0.95, 0.9999)
    ent = t.suggest_float("ent_coef", 1e-5, 0.05, log=True)
    n_steps = t.suggest_categorical("n_steps", [256, 512, 1024, 2048, 4096])
    net = t.suggest_categorical("net_arch", ["small", "medium", "large"])
    act = t.suggest_categorical("activation", ["tanh", "relu", "gelu"])
    if net == "large":
        t.suggest_int("n_layers", 3, 6)
    if act != "tanh":
        t.suggest_float("ortho_init_gain", 0.5, 2.0)
    ret = 2800 - 380 * (math.log10(lr) + 3.6) ** 2 - 4000 * (clip - 0.2) ** 2
    ret -= 9000 * (gae - 0.95) ** 2 + 1e5 * (gamma - 0.995) ** 2
    ret -= 60 * abs(math.log10(ent) + 2.5)
    ret += {"small": -120, "medium": 60, "large": 20}[net]
    ret += {"tanh": 40, "relu": 0, "gelu": 25}[act]
    ret += 0.02 * n_steps
    ret += random.gauss(0, 60)
    for step in range(1, 31):
        t.report(ret * (1 - math.exp(-step / 7)) + random.gauss(0, 40), step * 10000)
        if t.should_prune():
            raise optuna.TrialPruned()
    return ret


def resnet(t: optuna.Trial) -> float:
    lr = t.suggest_float("lr", 1e-4, 1.0, log=True)
    mom = t.suggest_float("momentum", 0.8, 0.99)
    wd = t.suggest_float("weight_decay", 1e-6, 1e-2, log=True)
    aug = t.suggest_categorical("augment", ["none", "autoaugment", "randaugment", "trivialaugment"])
    mix = t.suggest_float("mixup_alpha", 0.0, 1.0)
    err = 0.05 + 0.02 * (math.log10(lr) + 1) ** 2 + 0.3 * (mom - 0.9) ** 2
    err += 0.004 * abs(math.log10(wd) + 3.3)
    err -= {"none": -0.012, "autoaugment": 0.004, "randaugment": 0.006, "trivialaugment": 0.007}[aug]
    err += 0.01 * (mix - 0.3) ** 2 + random.gauss(0, 0.002)
    for ep in range(1, 31):
        t.report(err + 0.6 * math.exp(-ep / 6) + random.gauss(0, 0.004), ep)
        if t.should_prune():
            raise optuna.TrialPruned()
    return err


# ---------------------------------------------------------------------------
# Export
# ---------------------------------------------------------------------------


def dist_def(name: str, d: Any) -> dict[str, Any]:
    if isinstance(d, FloatDistribution):
        return {"name": name, "type": "float", "low": d.low, "high": d.high, "log": d.log, "step": d.step}
    if isinstance(d, IntDistribution):
        return {"name": name, "type": "int", "low": d.low, "high": d.high, "log": d.log, "step": d.step}
    assert isinstance(d, CategoricalDistribution)
    return {"name": name, "type": "categorical", "choices": list(d.choices)}


def run_and_export(
    study_id: int,
    name: str,
    objective: Callable[[optuna.Trial], Any],
    n_trials: int,
    directions: list[str],
    objective_names: list[str],
    sampler: optuna.samplers.BaseSampler,
    pruner: optuna.pruners.BasePruner | None = None,
    user_attrs: dict[str, Any] | None = None,
    n_running: int = 0,
    mean_duration_s: float = 60.0,
    n_workers: int = 4,
    tags: list[str] | None = None,
    description: str = "",
) -> dict[str, Any]:
    random.seed(study_id)
    np.random.seed(study_id)
    study = optuna.create_study(directions=directions, sampler=sampler, pruner=pruner or optuna.pruners.NopPruner())
    study.optimize(objective, n_trials=n_trials, catch=(RuntimeError,))
    for _ in range(n_running):
        study.ask()
    trials = study.get_trials(deepcopy=False)

    # Union of distributions, in first-seen order.
    dists: dict[str, Any] = {}
    for tr in trials:
        for k, d in tr.distributions.items():
            if k not in dists:
                dists[k] = d
            elif isinstance(d, (FloatDistribution, IntDistribution)):
                cur = dists[k]
                dists[k] = type(d)(low=min(cur.low, d.low), high=max(cur.high, d.high), log=d.log, step=d.step)
    names = list(dists)
    defs = [dist_def(k, dists[k]) for k in names]

    # Synthetic, plausible wall-clock times: n_workers parallel workers.
    worker_free = [BASE_TIME + dt.timedelta(seconds=study_id * 3600 * 11)] * n_workers
    out_trials = []
    for tr in trials:
        w = min(range(n_workers), key=lambda i: worker_free[i])
        start = worker_free[w] + dt.timedelta(seconds=random.uniform(0.5, 4))
        frac = 1.0
        if tr.state == TrialState.PRUNED:
            frac = (max(tr.intermediate_values) if tr.intermediate_values else 1) / 20
            frac = min(max(frac, 0.1), 0.9)
        elif tr.state == TrialState.FAIL:
            frac = random.uniform(0.05, 0.3)
        dur = random.lognormvariate(math.log(mean_duration_s), 0.35) * frac
        complete = start + dt.timedelta(seconds=dur)
        worker_free[w] = complete
        row_params: list[Any] = []
        for k in names:
            if k in tr.params:
                v = tr.params[k]
                row_params.append(r(v) if isinstance(v, float) else v)
            else:
                row_params.append(None)
        running = tr.state == TrialState.RUNNING
        out_trials.append(
            {
                "n": tr.number,
                "s": tr.state.name[0],  # C, P, F, R, W
                "v": [r(v) for v in tr.values] if tr.values else None,
                "p": row_params,
                "iv": [[k, r(v)] for k, v in sorted(tr.intermediate_values.items())],
                "ua": tr.user_attrs,
                "t0": int(start.timestamp()),
                "t1": None if running else int(complete.timestamp()),
                "w": w,
            }
        )

    # Importance per objective (fANOVA on completed trials).
    importance = []
    for i in range(len(directions)):
        try:
            imp = optuna.importance.get_param_importances(
                study,
                target=(lambda t, i=i: t.values[i]),
                evaluator=optuna.importance.FanovaImportanceEvaluator(seed=0),
                normalize=True,
            )
        except Exception:
            imp = {}
        importance.append([[k, r(v, 4)] for k, v in imp.items()])

    return {
        "id": study_id,
        "name": name,
        "description": description,
        "tags": tags or [],
        "directions": directions,
        "objectiveNames": objective_names,
        "userAttrs": user_attrs or {},
        "params": defs,
        "importance": importance,
        "trials": out_trials,
    }


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    specs = [
        dict(
            study_id=1, name="llm-finetune-sweep", objective=llm_finetune, n_trials=2400,
            directions=["minimize"], objective_names=["val_loss"],
            sampler=optuna.samplers.TPESampler(seed=1, multivariate=True, n_startup_trials=40),
            pruner=optuna.pruners.MedianPruner(n_startup_trials=30, n_warmup_steps=4),
            user_attrs={"model": "llama-4-8b", "dataset": "ultrachat-200k", "owner": "research"},
            n_running=6, mean_duration_s=1800, n_workers=16, tags=["llm", "lora", "production"],
            description="LoRA fine-tuning sweep over optimizer, schedule and adapter shape.",
        ),
        dict(
            study_id=2, name="xgboost-churn", objective=xgboost, n_trials=1500,
            directions=["maximize"], objective_names=["auc"],
            sampler=optuna.samplers.TPESampler(seed=2),
            user_attrs={"dataset": "churn-v7", "cv_folds": 5}, mean_duration_s=95, n_workers=8,
            tags=["tabular", "gbdt"], description="Gradient-boosted trees for customer churn.",
        ),
        dict(
            study_id=3, name="lead-optimization-mo", objective=drug_design, n_trials=1200,
            directions=["maximize", "minimize", "minimize"],
            objective_names=["potency_pIC50", "toxicity", "synthesis_cost"],
            sampler=optuna.samplers.NSGAIISampler(seed=3, population_size=60),
            user_attrs={"target": "KRAS-G12C"}, mean_duration_s=40, n_workers=12,
            tags=["multi-objective", "chemistry"],
            description="Three-objective molecular design in a learned latent space.",
        ),
        dict(
            study_id=4, name="ppo-locomotion", objective=ppo, n_trials=700,
            directions=["maximize"], objective_names=["mean_return"],
            sampler=optuna.samplers.TPESampler(seed=4),
            pruner=optuna.pruners.MedianPruner(n_startup_trials=20, n_warmup_steps=5),
            user_attrs={"env": "Humanoid-v5"}, n_running=3, mean_duration_s=2400, n_workers=6,
            tags=["rl"], description="PPO with conditional architecture parameters.",
        ),
        dict(
            study_id=5, name="resnet50-cifar100", objective=resnet, n_trials=420,
            directions=["minimize"], objective_names=["top1_error"],
            sampler=optuna.samplers.TPESampler(seed=5),
            pruner=optuna.pruners.HyperbandPruner(min_resource=1, max_resource=30),
            user_attrs={"dataset": "cifar100"}, mean_duration_s=900, n_workers=4,
            tags=["vision"], description="Classic ResNet-50 recipe search.",
        ),
    ]
    index = []
    for spec in specs:
        data = run_and_export(**spec)  # type: ignore[arg-type]
        path = OUT / f"study-{data['id']}.json"
        path.write_text(json.dumps(data, separators=(",", ":")))
        entry = {k: data[k] for k in ("id", "name", "description", "tags", "directions", "objectiveNames", "userAttrs")}
        trs = data["trials"]
        counts: dict[str, int] = {}
        for t in trs:
            counts[t["s"]] = counts.get(t["s"], 0) + 1
        sign = 1 if data["directions"][0] == "minimize" else -1
        best = None
        spark = []
        for t in trs:
            if t["s"] == "C" and t["v"] is not None and t["v"][0] is not None:
                if best is None or sign * t["v"][0] < sign * best:
                    best = t["v"][0]
            spark.append(best)
        step = max(1, len(spark) // 60)
        entry.update(
            nTrials=len(trs),
            nParams=len(data["params"]),
            stateCounts=counts,
            best=best if len(data["directions"]) == 1 else None,
            spark=[v for v in spark[::step] if v is not None],
            firstStart=min(t["t0"] for t in trs),
            lastActivity=max(t["t1"] or t["t0"] for t in trs),
        )
        index.append(entry)
        print(f"{path.name}: {len(data['trials'])} trials, {len(data['params'])} params, {path.stat().st_size / 1e6:.2f} MB")
    (OUT / "index.json").write_text(json.dumps(index, separators=(",", ":")))


if __name__ == "__main__":
    main()
