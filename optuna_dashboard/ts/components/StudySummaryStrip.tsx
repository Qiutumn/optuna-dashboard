import { Box, Card, Stack, Tooltip, Typography, useTheme } from "@mui/material"
import * as Optuna from "@optuna/types"
import { FC, ReactNode, useMemo } from "react"
import { formatDuration } from "../dateUtil"
import { monoFontFamily } from "../theme"
import { StudyDetail } from "../types/optuna"

export const formatValue = (v: number): string => {
  if (!Number.isFinite(v)) {
    return String(v)
  }
  const abs = Math.abs(v)
  if (abs !== 0 && (abs >= 1e6 || abs < 1e-4)) {
    return v.toExponential(4)
  }
  return Number(v.toPrecision(6)).toString()
}

const stateOrder: Optuna.TrialState[] = [
  "Complete",
  "Pruned",
  "Fail",
  "Running",
  "Waiting",
]

export const useTrialStateColors = (): Record<Optuna.TrialState, string> => {
  const theme = useTheme()
  return {
    Complete: theme.palette.success.main,
    Pruned: theme.palette.warning.main,
    Fail: theme.palette.error.main,
    Running: theme.palette.info.main,
    Waiting: theme.palette.text.disabled,
  }
}

export const TrialStateBar: FC<{
  counts: Partial<Record<Optuna.TrialState, number>>
  total: number
  height?: number
}> = ({ counts, total, height = 6 }) => {
  const theme = useTheme()
  const colors = useTrialStateColors()
  const label = stateOrder
    .filter((s) => (counts[s] ?? 0) > 0)
    .map((s) => `${s}: ${counts[s]}`)
    .join(" · ")
  return (
    <Tooltip title={label || "No trials"}>
      <Box
        component="div"
        sx={{
          display: "flex",
          width: "100%",
          minWidth: 80,
          height,
          borderRadius: height,
          overflow: "hidden",
          backgroundColor: theme.palette.action.hover,
        }}
      >
        {total > 0 &&
          stateOrder.map((s) => {
            const n = counts[s] ?? 0
            if (n === 0) {
              return null
            }
            return (
              <Box
                component="div"
                key={s}
                sx={{
                  width: `${(n / total) * 100}%`,
                  backgroundColor: colors[s],
                }}
              />
            )
          })}
      </Box>
    </Tooltip>
  )
}

const Kpi: FC<{ label: string; value: ReactNode; sub?: ReactNode }> = ({
  label,
  value,
  sub,
}) => (
  <Box component="div" sx={{ minWidth: 0 }}>
    <Typography
      variant="caption"
      color="text.secondary"
      sx={{
        textTransform: "uppercase",
        letterSpacing: "0.04em",
        fontWeight: 600,
      }}
    >
      {label}
    </Typography>
    <Typography
      sx={{
        fontSize: "1.15rem",
        fontWeight: 650,
        fontFamily: monoFontFamily,
        lineHeight: 1.3,
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
      }}
    >
      {value}
    </Typography>
    {sub !== undefined && (
      <Typography
        variant="caption"
        color="text.secondary"
        component="div"
        sx={{
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {sub}
      </Typography>
    )}
  </Box>
)

/** A compact row of key figures of the study. */
export const StudySummaryStrip: FC<{ studyDetail: StudyDetail | null }> = ({
  studyDetail,
}) => {
  const colors = useTrialStateColors()
  const summary = useMemo(() => {
    if (studyDetail === null) {
      return null
    }
    const counts: Partial<Record<Optuna.TrialState, number>> = {}
    let firstStart = Number.POSITIVE_INFINITY
    let lastEnd = Number.NEGATIVE_INFINITY
    let durationSum = 0
    let durationN = 0
    for (const t of studyDetail.trials) {
      counts[t.state] = (counts[t.state] ?? 0) + 1
      const start = t.datetime_start?.getTime()
      const end = t.datetime_complete?.getTime()
      if (start !== undefined) {
        firstStart = Math.min(firstStart, start)
        lastEnd = Math.max(lastEnd, start)
      }
      if (end !== undefined) {
        lastEnd = Math.max(lastEnd, end)
        if (start !== undefined) {
          durationSum += end - start
          durationN += 1
        }
      }
    }
    return {
      counts,
      total: studyDetail.trials.length,
      elapsed: lastEnd - firstStart,
      meanDuration: durationN > 0 ? durationSum / durationN : Number.NaN,
    }
  }, [studyDetail?.trials])

  if (studyDetail === null || summary === null) {
    return null
  }

  const nObjectives = studyDetail.directions.length
  const best = studyDetail.best_trials
  let bestKpi: ReactNode
  if (studyDetail.is_preferential) {
    bestKpi = <Kpi label="Best trials" value={best.length} />
  } else if (nObjectives === 1) {
    const b = best.at(0)
    const v = b?.values?.at(0)
    bestKpi = (
      <Kpi
        label={`Best (${studyDetail.directions[0]})`}
        value={v !== undefined ? formatValue(v) : "–"}
        sub={b !== undefined ? `trial #${b.number}` : "no completed trials"}
      />
    )
  } else {
    bestKpi = (
      <Kpi
        label="Pareto front"
        value={best.length}
        sub={`${nObjectives} objectives`}
      />
    )
  }

  const stateSub = stateOrder
    .filter((s) => (summary.counts[s] ?? 0) > 0)
    .map((s) => (
      <Box component="span" key={s} sx={{ mr: 1, whiteSpace: "nowrap" }}>
        <Box
          component="span"
          sx={{
            display: "inline-block",
            width: 7,
            height: 7,
            borderRadius: "50%",
            backgroundColor: colors[s],
            mr: 0.5,
          }}
        />
        {s} {summary.counts[s]}
      </Box>
    ))

  return (
    <Card sx={{ px: 2, py: 1.5 }}>
      <Stack
        direction="row"
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: {
            xs: "repeat(2, minmax(0, 1fr))",
            md: "minmax(0, 2fr) repeat(4, minmax(0, 1fr))",
          },
          alignItems: "start",
        }}
      >
        <Box component="div" sx={{ minWidth: 0 }}>
          <Kpi label="Trials" value={summary.total.toLocaleString()} />
          <Box component="div" sx={{ my: 0.5 }}>
            <TrialStateBar counts={summary.counts} total={summary.total} />
          </Box>
          <Typography variant="caption" color="text.secondary" component="div">
            {stateSub}
          </Typography>
        </Box>
        {bestKpi}
        <Kpi
          label="Parameters"
          value={studyDetail.union_search_space.length}
          sub={`${studyDetail.intersection_search_space.length} in all trials`}
        />
        <Kpi
          label="Elapsed"
          value={formatDuration(summary.elapsed)}
          sub="first start → last update"
        />
        <Kpi
          label="Mean duration"
          value={formatDuration(summary.meanDuration)}
          sub="per finished trial"
        />
      </Stack>
    </Card>
  )
}
