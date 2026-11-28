# Optuna Dashboard · UI Next (prototype)

A standalone redesign of the dashboard front end. It is **UI only**: it does not
talk to an Optuna backend. Every study shown is embedded in the bundle as JSON
(`src/data/`), produced by running real Optuna studies (TPE / NSGA-II samplers,
median & hyperband pruning, fANOVA importances) in `scripts/generate_data.py`.

```bash
cd ui_next
pnpm install --ignore-workspace
pnpm dev            # http://localhost:5173
pnpm build          # static bundle in dist/ (works from any path)
```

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
| Trial detail | separate page | slide-over panel: learning curve vs. completed-trial median/IQR, params sorted by importance with percentile markers, copy-as-JSON |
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
