import { Delete, Refresh, Search } from "@mui/icons-material"
import AddIcon from "@mui/icons-material/Add"
import CompareIcon from "@mui/icons-material/Compare"
import DriveFileRenameOutlineIcon from "@mui/icons-material/DriveFileRenameOutline"
import HomeIcon from "@mui/icons-material/Home"
import NorthIcon from "@mui/icons-material/North"
import SouthIcon from "@mui/icons-material/South"
import {
  Box,
  Button,
  Card,
  Chip,
  IconButton,
  InputAdornment,
  LinearProgress,
  Link as MuiLink,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  Tooltip,
  Typography,
  alpha,
  useTheme,
} from "@mui/material"
import { useQuery as useReactQuery } from "@tanstack/react-query"
import { useAtomValue } from "jotai"
import { FC, useDeferredValue, useEffect, useMemo, useState } from "react"
import { Link, useNavigate } from "react-router-dom"

import { StudySummary } from "ts/types/optuna"
import { actionCreator } from "../action"
import { StudyStats } from "../apiClient"
import { useAPIClient } from "../apiClientProvider"
import { useConstants } from "../constantsProvider"
import { formatRelativeTime } from "../dateUtil"
import { useCreateStudyDialog } from "../hooks/useCreateStudyDialog"
import { useDeleteStudyDialog } from "../hooks/useDeleteStudyDialog"
import { useRenameStudyDialog } from "../hooks/useRenameStudyDialog"
import { studySummariesLoadingState, studySummariesState } from "../state"
import { monoFontFamily } from "../theme"
import { useQuery } from "../urlQuery"
import { AppDrawer } from "./AppDrawer"
import { TrialStateBar, formatValue } from "./StudySummaryStrip"

type SortKey = "id" | "name" | "trials" | "best" | "activity"
type SortDir = "asc" | "desc"

const useStudyStats = (): Map<number, StudyStats> | undefined => {
  const { apiClient } = useAPIClient()
  const { data } = useReactQuery({
    queryKey: ["studyStats"],
    queryFn: () => apiClient.getStudyStats(),
    staleTime: 5000,
    refetchInterval: 30000,
  })
  return useMemo(
    () =>
      data === undefined
        ? undefined
        : new Map(data.map((s) => [s.study_id, s] as const)),
    [data]
  )
}

const matchesFilter = (study: StudySummary, keywords: string[]): boolean => {
  const haystack = [
    study.study_name,
    String(study.study_id),
    ...study.user_attrs.map((a) => `${a.key}:${a.value}`),
  ]
    .join(" ")
    .toLowerCase()
  return keywords.every((k) => haystack.includes(k))
}

export const StudyList: FC<{
  toggleColorMode: () => void
}> = ({ toggleColorMode }) => {
  const { url_prefix } = useConstants()
  const action = actionCreator()
  const navigate = useNavigate()
  const query = useQuery()

  const [filterInput, setFilterInput] = useState<string>("")
  const filterText = useDeferredValue(filterInput)
  const studies = useAtomValue(studySummariesState)
  const isLoading = useAtomValue(studySummariesLoadingState)
  const stats = useStudyStats()

  const [openCreateStudyDialog, renderCreateStudyDialog] =
    useCreateStudyDialog()
  const [openDeleteStudyDialog, renderDeleteStudyDialog] =
    useDeleteStudyDialog()
  const [openRenameStudyDialog, renderRenameStudyDialog] =
    useRenameStudyDialog(studies)

  const [sortKey, setSortKey] = useState<SortKey>("id")
  const [sortDir, setSortDir] = useState<SortDir>(
    query.get("studies_order_by") === "asc" ? "asc" : "desc"
  )

  useEffect(() => {
    action.updateStudySummaries()
  }, [])

  useEffect(() => {
    if (sortKey !== "id") {
      return
    }
    query.set("studies_order_by", sortDir)
    navigate(`${location.pathname}?${query.toString()}`, { replace: true })
  }, [sortDir, sortKey])

  const rows = useMemo(() => {
    const keywords = filterText
      .toLowerCase()
      .split(/\s+/)
      .filter((k) => k !== "")
    const filtered = studies.filter((s) => matchesFilter(s, keywords))
    const key = (s: StudySummary): number | string => {
      const st = stats?.get(s.study_id)
      switch (sortKey) {
        case "name":
          return s.study_name.toLowerCase()
        case "trials":
          return st?.n_trials ?? -1
        case "best":
          return st?.best_value ?? Number.NEGATIVE_INFINITY
        case "activity":
          return st?.last_activity ?? ""
        default:
          return s.study_id
      }
    }
    const sign = sortDir === "asc" ? 1 : -1
    return [...filtered].sort((a, b) => {
      const ka = key(a)
      const kb = key(b)
      if (ka < kb) return -sign
      if (ka > kb) return sign
      return (a.study_id - b.study_id) * sign
    })
  }, [studies, filterText, sortKey, sortDir, stats])

  const onSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir(sortDir === "asc" ? "desc" : "asc")
    } else {
      setSortKey(key)
      setSortDir(key === "name" ? "asc" : "desc")
    }
  }
  const sortHeader = (key: SortKey, label: string, align?: "right") => (
    <TableCell align={align} sortDirection={sortKey === key ? sortDir : false}>
      <TableSortLabel
        active={sortKey === key}
        direction={sortKey === key ? sortDir : "asc"}
        onClick={() => onSort(key)}
      >
        {label}
      </TableSortLabel>
    </TableCell>
  )

  const toolbar = (
    <Stack direction="row" alignItems="center" spacing={1}>
      <HomeIcon fontSize="small" sx={{ color: "text.secondary" }} />
      <Typography sx={{ fontWeight: 600 }}>Studies</Typography>
    </Stack>
  )

  const showSkeleton = isLoading && studies.length === 0

  return (
    <Box component="div" sx={{ display: "flex" }}>
      <AppDrawer toggleColorMode={toggleColorMode} toolbar={toolbar}>
        <Box component="div" sx={{ p: { xs: 1.5, md: 2.5 }, maxWidth: 1800 }}>
          <Stack
            direction={{ xs: "column", md: "row" }}
            spacing={1.5}
            alignItems={{ md: "center" }}
            sx={{ mb: 2 }}
          >
            <Box component="div" sx={{ mr: 1 }}>
              <Typography variant="h5">Studies</Typography>
              <Typography variant="body2" color="text.secondary">
                {studies.length} studies
                {stats !== undefined &&
                  ` · ${Array.from(stats.values())
                    .reduce((acc, s) => acc + s.n_trials, 0)
                    .toLocaleString()} trials`}
              </Typography>
            </Box>
            <TextField
              id="search-study"
              placeholder="Filter by name, ID or user attribute…"
              value={filterInput}
              onChange={(e) => setFilterInput(e.target.value)}
              sx={{ flexGrow: 1, maxWidth: { md: 420 } }}
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <Search fontSize="small" />
                  </InputAdornment>
                ),
              }}
            />
            <Box component="div" sx={{ flexGrow: 1 }} />
            <Stack direction="row" spacing={1}>
              <Button
                variant="outlined"
                color="inherit"
                startIcon={<Refresh />}
                onClick={() => action.updateStudySummaries("Reloaded")}
              >
                Reload
              </Button>
              <Button
                variant="outlined"
                color="inherit"
                startIcon={<CompareIcon />}
                component={Link}
                to={`${url_prefix}/compare-studies`}
              >
                Compare
              </Button>
              <Button
                variant="contained"
                startIcon={<AddIcon />}
                onClick={() => openCreateStudyDialog()}
              >
                New study
              </Button>
            </Stack>
          </Stack>

          <Card>
            {isLoading && <LinearProgress sx={{ height: 2 }} />}
            <TableContainer>
              <Table stickyHeader aria-label="studies">
                <TableHead>
                  <TableRow>
                    {sortHeader("id", "ID")}
                    {sortHeader("name", "Name")}
                    <TableCell>Objectives</TableCell>
                    {sortHeader("trials", "Trials")}
                    <TableCell sx={{ width: 140, minWidth: 100 }}>
                      States
                    </TableCell>
                    {sortHeader("best", "Best value", "right")}
                    {sortHeader("activity", "Last activity")}
                    <TableCell>User attributes</TableCell>
                    <TableCell align="right" />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {showSkeleton && (
                    <TableRow>
                      <TableCell colSpan={9}>
                        <Typography color="text.secondary" sx={{ py: 2 }}>
                          Loading studies…
                        </Typography>
                      </TableCell>
                    </TableRow>
                  )}
                  {!showSkeleton && rows.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={9}>
                        <Typography color="text.secondary" sx={{ py: 2 }}>
                          No studies found.
                        </Typography>
                      </TableCell>
                    </TableRow>
                  )}
                  {rows.map((study) => (
                    <StudyRow
                      key={study.study_id}
                      study={study}
                      stats={stats?.get(study.study_id)}
                      statsLoaded={stats !== undefined}
                      href={`${url_prefix}/studies/${study.study_id}`}
                      onOpen={() =>
                        navigate(`${url_prefix}/studies/${study.study_id}`)
                      }
                      onRename={() =>
                        openRenameStudyDialog(study.study_id, study.study_name)
                      }
                      onDelete={() => openDeleteStudyDialog(study.study_id)}
                    />
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Card>
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ display: "block", mt: 1, ml: 0.5 }}
          >
            Tip: click a row to open the study. Statistics refresh every 30
            seconds.
          </Typography>
        </Box>
      </AppDrawer>
      {renderCreateStudyDialog()}
      {renderDeleteStudyDialog()}
      {renderRenameStudyDialog()}
    </Box>
  )
}

const StudyRow: FC<{
  study: StudySummary
  stats: StudyStats | undefined
  statsLoaded: boolean
  href: string
  onOpen: () => void
  onRename: () => void
  onDelete: () => void
}> = ({ study, stats, statsLoaded, href, onOpen, onRename, onDelete }) => {
  const theme = useTheme()
  const pending = statsLoaded ? "–" : "…"
  const maxAttrs = 3
  return (
    <TableRow
      hover
      onClick={onOpen}
      sx={{
        cursor: "pointer",
        "& .row-actions": { opacity: 0, transition: "opacity 120ms" },
        "&:hover .row-actions": { opacity: 1 },
      }}
    >
      <TableCell
        sx={{ color: "text.secondary", fontFamily: monoFontFamily, width: 56 }}
      >
        {study.study_id}
      </TableCell>
      <TableCell sx={{ minWidth: 200, maxWidth: 420 }}>
        <Stack direction="row" spacing={1} alignItems="center">
          <MuiLink
            component={Link}
            to={href}
            underline="hover"
            color="text.primary"
            onClick={(e) => e.stopPropagation()}
            sx={{ fontWeight: 600, overflowWrap: "anywhere" }}
          >
            {study.study_name}
          </MuiLink>
          {study.is_preferential && (
            <Chip label="Preferential" color="secondary" variant="outlined" />
          )}
        </Stack>
      </TableCell>
      <TableCell>
        <Stack direction="row" spacing={0.5}>
          {study.directions.map((d, i) => (
            <Chip
              key={i}
              variant="outlined"
              icon={
                d === "maximize" ? (
                  <NorthIcon sx={{ fontSize: "12px !important" }} />
                ) : (
                  <SouthIcon sx={{ fontSize: "12px !important" }} />
                )
              }
              label={d === "maximize" ? "max" : "min"}
              sx={{ height: 20, fontSize: "0.7rem" }}
            />
          ))}
        </Stack>
      </TableCell>
      <TableCell sx={{ fontFamily: monoFontFamily }}>
        {stats ? stats.n_trials.toLocaleString() : pending}
      </TableCell>
      <TableCell>
        {stats ? (
          <TrialStateBar counts={stats.state_counts} total={stats.n_trials} />
        ) : (
          pending
        )}
      </TableCell>
      <TableCell align="right" sx={{ fontFamily: monoFontFamily }}>
        {stats && stats.best_value !== null
          ? formatValue(stats.best_value)
          : pending}
      </TableCell>
      <TableCell sx={{ whiteSpace: "nowrap", color: "text.secondary" }}>
        {stats?.last_activity ? (
          <Tooltip title={new Date(stats.last_activity).toLocaleString()}>
            <span>{formatRelativeTime(new Date(stats.last_activity))}</span>
          </Tooltip>
        ) : (
          pending
        )}
      </TableCell>
      <TableCell sx={{ maxWidth: 360 }}>
        <Stack
          direction="row"
          spacing={0.5}
          sx={{ flexWrap: "wrap", gap: 0.5 }}
        >
          {study.user_attrs.slice(0, maxAttrs).map((a) => (
            <Chip
              key={a.key}
              label={`${a.key}: ${a.value}`}
              sx={{
                height: 20,
                fontSize: "0.7rem",
                maxWidth: 180,
                backgroundColor: alpha(theme.palette.primary.main, 0.08),
              }}
            />
          ))}
          {study.user_attrs.length > maxAttrs && (
            <Tooltip
              title={study.user_attrs
                .slice(maxAttrs)
                .map((a) => `${a.key}: ${a.value}`)
                .join("\n")}
            >
              <Chip
                label={`+${study.user_attrs.length - maxAttrs}`}
                sx={{ height: 20, fontSize: "0.7rem" }}
              />
            </Tooltip>
          )}
        </Stack>
      </TableCell>
      <TableCell align="right" sx={{ whiteSpace: "nowrap", width: 80 }}>
        <Box component="span" className="row-actions">
          <Tooltip title="Rename">
            <IconButton
              aria-label="rename study"
              onClick={(e) => {
                e.stopPropagation()
                onRename()
              }}
            >
              <DriveFileRenameOutlineIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <Tooltip title="Delete">
            <IconButton
              aria-label="delete study"
              onClick={(e) => {
                e.stopPropagation()
                onDelete()
              }}
            >
              <Delete fontSize="small" />
            </IconButton>
          </Tooltip>
        </Box>
      </TableCell>
    </TableRow>
  )
}
