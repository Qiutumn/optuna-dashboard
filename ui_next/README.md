# Optuna Dashboard · UI Next (prototype)

A standalone redesign of the dashboard front end. It talks to a **stock
optuna-dashboard backend** (no server changes, same REST API) and falls back to
studies embedded in the bundle (`src/data/`, generated from real Optuna runs by
`scripts/generate_data.py`) when no backend answers on `api/meta`.

```bash
cd ui_next
pnpm install --ignore-workspace
pnpm dev            # http://localhost:5173
pnpm build          # static bundle in dist/ (works from any path)
```

## Backend

The UI has its own backend, `optuna_dashboard/_next` (REST API v2), instead of the legacy
`/api`. It reuses the project's fast RDB loader and caches but speaks a compact protocol:

```bash
pnpm build                                              # once; the backend serves ui_next/dist
python -m optuna_dashboard._next sqlite:///example.db --port 8080 [--allow-trial-editing] [--config dashboard.toml]
# development with hot reload:
OPTUNA_DASHBOARD_URL=http://127.0.0.1:8080 pnpm dev     # proxies /api to the backend
```

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v2/studies` | list, newest (highest id) first, with counts/best from one aggregate query |
| `GET /api/v2/studies/<id>?epoch=&version=` | trials as pre-encoded rows; only rows changed since `version` (an unknown `epoch` returns everything) |
| `GET /api/v2/studies/<id>/importance` | parameter importances |
| trial-admin routes | edit / reset trials, migrate categorical choices (`--allow-trial-editing`) |

* A trial is one array `[id, number, state, start, end, values, params, user_attrs, intermediate]`.
  `params` is aligned with the study's parameter list, and queued (Waiting) trials carry
  their enqueued values, even in a study where nothing has run yet (the parameter's type is
  inferred from the value until a real distribution appears). `user_attrs` is real nested JSON, not a stringified copy.
* Rows are JSON-encoded once per change and cached, so a response is a string join; polls with
  nothing new answer in ~1 ms. Measured on 10 000 trials x 14 params: 1.6 MB vs 3.2 MB gzipped
  (3.8 MB vs 39 MB raw), repeat load 28 ms vs 1.8 s, idle poll 1 ms vs 470 ms.
* The browser keeps the open study's trials in memory and filters/sorts/pages locally.
* Without a backend (static `dist/`), the app falls back to the embedded demo studies.
* Optuna does not record which process ran a trial, so worker lanes in the timeline are inferred.

### Presentation rules

* Queued (`Waiting`) trials are their own state, shown grey as *queued*: a separate badge and count
  next to *running* in the studies list, a grey segment and legend in progress bars, and "queued"
  instead of a duration in the trials table. Running counts include only trials that have started.
* Parameters that never change are hidden from the trials table by default (the column picker
  lists them as *constant*). This needs at least two finished trials, so a queued-only study
  shows all of its parameters.
* A nested `user_attrs` dict starts as one column with a compact summary (`{loss: 0.1, acc: …}`).
  The ⟷ button in its header splits it into one column per key, level by level; ⟵⟶ folds the
  keys back. The column picker shows the attrs as a tree and has *Collapsed / Expanded / None*
  presets. Dotted paths work in queries (`eval.valid.loss<0.5`).
* A user attr whose value is JSON text of an object or array (`json.dumps({...})`) is treated as
  that data, at any depth: it expands into columns and works in queries like a real dict. The
  stored text is not changed, and the edit form still shows and saves it as text.
* Optimization history plots completed trials only. Pruned trials stop early, so their last
  intermediate value is not a result; the chart says how many it skipped, and the axis and the
  best-value line end at the last completed trial.
* Parallel coordinates draw straight segments, and each axis spans its distribution widened to
  the plotted values, so no line runs past the end of an axis.
* View state is kept per study for the browser tab (sessionStorage): the filter and brushed
  ranges (redrawn on the charts), sort, objective, Explore axes and Pareto objectives, history
  log scale, trials-table columns and the selected parameter. Switching tabs, opening a trial
  or another study, or reloading does not reset it.
* The study list is ordered by id, newest first. It can be sorted by id, trials, running,
  completed, best value, last update or name, and the search box accepts filters such as
  `id>10`, `id:3..8`, `trials>=100`, `running>0`, `failed=0`, `best<0.1`, mixed with free text.

### Pinning, highlighting and hiding studies

Shared rules live in the `[studies]` table of the file given with `--config` (the same file may
hold `[optuna_dashboard] storage = "..."`, so the storage argument can be left out). The file is
re-read when it changes; mistakes are reported in the UI's *Rules* panel and the last good rules
stay in force.

```toml
[studies]
pin  = ["reactor-yield", "#12"]            # shown first
hide = ["*test", "tmp_*", "re:^scratch[-_]"]

[studies.highlight]                        # pattern = accent | green | amber | red | violet | cyan
"prod-*" = "green"
"#3"     = "amber"
```

A pattern is a name glob (`*`, `?`, `[abc]`, case-insensitive), `#<id>`, or `re:<regex>`
(case-insensitive, matched anywhere in the name).

In the browser, every study card / row has pin, highlight and hide buttons, and the *Rules*
panel takes extra hide patterns with a live match count. These choices are kept in this browser
(localStorage) and win over the file for that study; *Copy as TOML* turns the combined state
into a `[studies]` table to paste into the shared file. Hidden studies are left out of the list,
the totals and the command palette (unless searched for by name); *N hidden* in the header or
*Show hidden* in the panel brings them back, dimmed.

### Editing trials

Start the backend with `--allow-trial-editing` (and `optuna-trial-admin` installed);
the UI then shows:

* **Edit** in the trial panel: state, objective values, parameters (typed inputs,
  dropdowns for categoricals), user attributes (edit / add / delete), **Reset to
  Waiting** (optionally keeping params / intermediate values), and the trial's
  edit history. Only changed fields are sent; the server reports applied steps if
  one fails.
* **edit…** next to a categorical parameter: change its choices for the whole
  study, map removed values to new ones, choose what happens to the rest, preview
  with a dry run, then apply. The database stays readable by stock Optuna.

Regenerate the demo data (needs the repo's Python env with Optuna):

```bash
python ui_next/scripts/generate_data.py
```

## Recorder: a second UI on the same data

`recorder.html` is a separate take on the dashboard, built and served next to the classic one
(`/recorder.html`; each UI links to the other in its header). It shares the backend, the query
language, the filters and trial editing. A study is drawn like a strip-chart recording: the
objective on top, one lane per parameter below, all on the same trial axis, so you can see which
settings moved when the result improved.

| View | What it answers |
| --- | --- |
| **Record** | What happened? The title states the result in a sentence. The right margin shows where the best 10% of trials landed in each lane, with the range worth searching next. Drag across a lane to filter, click a lane name to enlarge it, press play to replay the study. The side panel lists findings, or the selected trial; `p` pins trials to compare them. |
| **Trade-offs** | Which trial on the Pareto front suits me? Weigh the objectives and the front is re-ranked (multi-objective studies only). |
| **What if** | What would these settings score? A Gaussian process fitted in the browser (web worker, up to 220 trials) predicts the result while you drag any setting, with its uncertainty and its score on held-out trials. It can propose a safe bet or a gamble as `enqueue_trial` code. |
| **Next run** | What should I search next? Every range is narrowed, widened, fixed or kept from the evidence; adjust it by dragging and copy the result as Python. |
| **Trials** | The virtualized table from the classic UI. |

* Advice needs 20 completed trials. Failed, pruned and queued trials are never used as results.
* What-if predictions are only as good as the "How far to trust it" score shown beside them.
* Links to classic tabs work: `#/study/3/params?param=lr` opens that lane in the Record.

## What's different in the classic UI

| Area | Before | Now |
| --- | --- | --- |
| Charts | Plotly (SVG/DOM, slow past a few thousand points) | **ECharts 6 on canvas**, tree-shaken; zoom (pinch / ⌃+wheel), range brushing, click-through to trials |
| Trial list | paginated MUI table | **virtualized infinite table**: pages are fetched as they scroll into view (no pagination), sortable on any column, searchable column picker, inline range bars for params, sticky objective columns |
| Search | per-widget filters | one **query language** shared by every view: `val_loss<1.6 optimizer=adamw lora_rank:16..64 state:complete -pruned`, with field autocomplete |
| Cross-filtering | none | brushing any chart (history, slice, parallel axes) adds a filter chip that every other view and the table respect |
| Parameters | static plots | **Parameter explorer**: fuzzy-searchable, keyboard-navigable list with importance, Spearman direction and good-vs-all distribution sparklines; slice, "where the good trials are" density, and 2-D interaction heatmap per parameter |
| Navigation | drawer menu | ⌘K **command palette** (studies, pages, parameters, jump to trial number), `1–4` tab keys, `j/k` to step through trials |
| Trial detail | separate page | slide-over panel that needs **no per-step values**: rank and objective histogram among all trials, each parameter against the range spanned by the best ~10% of trials (and the best trial), deviation sort, nearest trials in parameter space, copy-as-JSON. Intermediate values appear only when a trial has them |
| Progress view | learning curves only | "Sampling progress": rolling median and 10–90% spread of the objective, meaningful for any job; per-step curves are shown only if the study reports them |
| Look | Material 2 | dense dark/light design tokens (Tailwind 4), mono tabular numerals, live-run indicators |

## Structure

```
src/
  data/            embedded study JSON + lazy loader (one chunk per study)
  lib/query.ts     query language: parse, match, describe
  lib/trialSource  paginated trial API shape (offset/limit/filter/sort) over embedded data
  app/             hash router, theme, per-study state (query, brush filters, sort)
  components/      Chart (ECharts host), QueryBar, CommandPalette, TrialDrawer, ui primitives
  recorder/        the Recorder UI: model.ts (findings, search-space advice), gp.ts (Gaussian
                   process + worker), paint.ts (canvas helpers), one file per view
  pages/           StudyList, Overview, TrialsTable, ParamExplorer, Explore
```

`TrialSource` adds a small simulated latency so the auto-loading behaviour is
visible; swapping it for a real paginated endpoint is the integration point.
