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

## Against a real Optuna backend

```bash
optuna-dashboard sqlite:///example.db --port 8080     # or any RDB storage
cd ui_next
OPTUNA_DASHBOARD_URL=http://127.0.0.1:8080 pnpm dev   # proxies /api to it
```

* Studies load once, then refresh every 4 s with `?after=<first unfinished trial>`,
  so a poll only moves trials that can still change (every 15th poll re-reads all).
* The UI keeps all trials of the open study in memory as compact arrays and
  does filtering, sorting and paging locally; the backend is only asked for deltas.
* Distributions that differ between trials (e.g. edited trials) are merged:
  categorical choices and numeric bounds grow to cover every trial.
* Optuna does not record which process ran a trial, so worker lanes in the
  timeline are inferred by packing overlapping trials.
* The built bundle (`pnpm build`) uses relative URLs, so serving `dist/` from the
  same origin as the API works without the proxy.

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

## What's different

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
  pages/           StudyList, Overview, TrialsTable, ParamExplorer, Explore
```

`TrialSource` adds a small simulated latency so the auto-loading behaviour is
visible; swapping it for a real paginated endpoint is the integration point.
