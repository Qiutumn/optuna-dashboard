import AddIcon from "@mui/icons-material/Add"
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward"
import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown"
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward"
import DeleteIcon from "@mui/icons-material/Delete"
import EditIcon from "@mui/icons-material/Edit"
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  FormControlLabel,
  IconButton,
  InputLabel,
  Menu,
  MenuItem,
  Select,
  TextField,
  Tooltip,
  Typography,
  useTheme,
} from "@mui/material"
import * as Optuna from "@optuna/types"
import { useSnackbar } from "notistack"
import { FC, useEffect, useMemo, useState } from "react"
import { actionCreator } from "../action"
import {
  CategoricalChoiceValue,
  MigrateCategoricalReport,
  MigrateCategoricalRequest,
  TrialHistoryEntry,
  TrialPatch,
  isFetchAPIClientError,
} from "../apiClient"
import { useAPIClient } from "../apiClientProvider"
import { useTrialEditingIsAvailable } from "../hooks/useAPIMeta"
import { monoFontFamily } from "../theme"
import { Trial } from "../types/optuna"

type DialogKind = "edit" | "reset" | "migrate" | "history" | "delete"

const LIVE_WORKER_NOTE =
  "Optuna workers that are already running keep finished trials in a cache, so they " +
  "won't see this change. Workers started afterwards will."

// ---------------------------------------------------------------- helpers

type PyType = "str" | "int" | "float" | "bool" | "NoneType"
const PY_TYPES: PyType[] = ["str", "int", "float", "bool", "NoneType"]

const pyTypeOf = (pytype: string): PyType => {
  // The server serializes the type as e.g. "<class 'int'>".
  const match = /'(\w+)'/.exec(pytype)
  const name = match ? match[1] : pytype
  return (PY_TYPES as string[]).includes(name) ? (name as PyType) : "str"
}

// Returns undefined if `text` is not a valid value of `type`.
const parseChoice = (
  text: string,
  type: PyType
): CategoricalChoiceValue | undefined => {
  switch (type) {
    case "NoneType":
      return null
    case "bool":
      if (text === "True" || text === "true") return true
      if (text === "False" || text === "false") return false
      return undefined
    case "int":
      return /^-?\d+$/.test(text.trim()) ? parseInt(text, 10) : undefined
    case "float": {
      const v = Number(text)
      return text.trim() !== "" && Number.isFinite(v) ? v : undefined
    }
    default:
      return text
  }
}

const choiceValue = (
  c: Optuna.CategoricalChoiceType
): CategoricalChoiceValue | undefined =>
  parseChoice(c.value, pyTypeOf(c.pytype))

const choiceKey = (v: CategoricalChoiceValue | undefined): string =>
  JSON.stringify(v ?? null) + typeof v

const displayChoice = (v: CategoricalChoiceValue | undefined): string =>
  v === null || v === undefined
    ? "None"
    : typeof v === "boolean"
      ? v
        ? "True"
        : "False"
      : String(v)

const NUMBER_LITERAL = /^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/

const attrValue = (text: string): string | number =>
  NUMBER_LITERAL.test(text.trim()) ? Number(text) : text

const errorReason = (err: unknown): string => {
  if (isFetchAPIClientError<{ reason?: string; applied?: string[] }>(err)) {
    const applied = err.response?.data?.applied
    return applied && applied.length > 0
      ? `${err.message} (already saved: ${applied.join(", ")})`
      : err.message
  }
  return err instanceof Error ? err.message : String(err)
}

// Runs an edit, then reloads every trial of the study (finished ones included).
const useRunEdit = (studyId: number) => {
  const action = actionCreator()
  const { enqueueSnackbar } = useSnackbar()
  const [running, setRunning] = useState(false)
  const run = async (
    edit: () => Promise<unknown>,
    success: string
  ): Promise<boolean> => {
    setRunning(true)
    try {
      await edit()
      enqueueSnackbar(success, { variant: "success" })
      return true
    } catch (err) {
      enqueueSnackbar(`Failed to edit the trial: ${errorReason(err)}`, {
        variant: "error",
      })
      return false
    } finally {
      // Reload even on failure: some steps of a PATCH may already be saved.
      await action.reloadStudyDetail(studyId).catch(console.error)
      setRunning(false)
    }
  }
  return { run, running }
}

// ---------------------------------------------------------------- menu

export const TrialAdminMenu: FC<{
  trial: Trial
  directions: Optuna.StudyDirection[]
  metricNames: string[]
  isLastTrial?: boolean
}> = ({ trial, directions, metricNames, isLastTrial = false }) => {
  const available = useTrialEditingIsAvailable()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [open, setOpen] = useState<DialogKind | null>(null)
  const hasCategorical = trial.params.some(
    (p) => p.distribution.type === "CategoricalDistribution"
  )

  if (!available) {
    return null
  }
  const choose = (kind: DialogKind) => () => {
    setAnchor(null)
    setOpen(kind)
  }
  const close = () => setOpen(null)

  return (
    <>
      <Button
        variant="outlined"
        size="small"
        startIcon={<EditIcon />}
        endIcon={<ArrowDropDownIcon />}
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ marginLeft: 1 }}
      >
        Edit
      </Button>
      <Menu
        anchorEl={anchor}
        open={anchor !== null}
        onClose={() => setAnchor(null)}
      >
        <MenuItem onClick={choose("edit")}>Edit trial…</MenuItem>
        <MenuItem
          onClick={choose("reset")}
          disabled={trial.state === "Waiting"}
        >
          Reset to Waiting…
        </MenuItem>
        <MenuItem onClick={choose("migrate")} disabled={!hasCategorical}>
          Change categorical choices…
        </MenuItem>
        <MenuItem onClick={choose("history")}>Edit history</MenuItem>
        <Divider />
        <MenuItem
          onClick={choose("delete")}
          disabled={!isLastTrial}
          sx={{ color: isLastTrial ? "error.main" : undefined }}
        >
          {isLastTrial ? "Delete trial…" : "Delete (last trial only)"}
        </MenuItem>
      </Menu>
      {open === "edit" && (
        <EditTrialDialog
          trial={trial}
          directions={directions}
          metricNames={metricNames}
          onClose={close}
        />
      )}
      {open === "reset" && <ResetTrialDialog trial={trial} onClose={close} />}
      {open === "migrate" && (
        <MigrateChoicesDialog trial={trial} onClose={close} />
      )}
      {open === "delete" && <DeleteTrialDialog trial={trial} onClose={close} />}
      {open === "history" && (
        <TrialHistoryDialog trial={trial} onClose={close} />
      )}
    </>
  )
}

// ---------------------------------------------------------------- edit

type AttrRow = {
  id: number
  key: string
  value: string
  original?: { key: string; value: string }
  removed: boolean
}

const EDITABLE_STATES: Optuna.TrialState[] = [
  "Complete",
  "Pruned",
  "Fail",
  "Running",
]

const initialParamInput = (p: Optuna.TrialParam): string =>
  p.distribution.type === "CategoricalDistribution"
    ? String(p.param_internal_value)
    : p.param_external_value

const validateParam = (
  p: Optuna.TrialParam,
  text: string
): { value?: CategoricalChoiceValue; error?: string } => {
  const d = p.distribution
  if (d.type === "CategoricalDistribution") {
    const v = choiceValue(d.choices[Number(text)])
    return v === undefined ? { error: "Invalid choice" } : { value: v }
  }
  const v = Number(text)
  if (text.trim() === "" || !Number.isFinite(v)) {
    return { error: "Enter a number" }
  }
  if (d.type === "IntDistribution" && !Number.isInteger(v)) {
    return { error: "Enter an integer" }
  }
  if (v < d.low || v > d.high) {
    return { error: `Must be between ${d.low} and ${d.high}` }
  }
  return { value: v }
}

const EditTrialDialog: FC<{
  trial: Trial
  directions: Optuna.StudyDirection[]
  metricNames: string[]
  onClose: () => void
}> = ({ trial, directions, metricNames, onClose }) => {
  const theme = useTheme()
  const { apiClient } = useAPIClient()
  const { run, running } = useRunEdit(trial.study_id)

  const initialValues = directions.map((_, i) =>
    trial.values?.[i] !== undefined ? String(trial.values[i]) : ""
  )
  const [state, setState] = useState<Optuna.TrialState>(trial.state)
  const [values, setValues] = useState<string[]>(initialValues)
  const [params, setParams] = useState<Record<string, string>>(() =>
    Object.fromEntries(trial.params.map((p) => [p.name, initialParamInput(p)]))
  )
  const [attrs, setAttrs] = useState<AttrRow[]>(() =>
    trial.user_attrs.map((a, i) => ({
      id: i,
      key: a.key,
      value: a.value,
      original: { key: a.key, value: a.value },
      removed: false,
    }))
  )
  const [nextAttrId, setNextAttrId] = useState(trial.user_attrs.length)

  const paramResults = trial.params.map((p) => ({
    param: p,
    ...validateParam(p, params[p.name]),
    changed: params[p.name] !== initialParamInput(p),
  }))

  const valuesChanged = values.some((v, i) => v !== initialValues[i])
  const stateChanged = state !== trial.state
  const valuesEditable = state !== "Running" && state !== "Waiting"
  const parsedValues = values.map((v) => Number(v))
  const filledValues = values.filter((v) => v.trim() !== "").length
  let valuesError: string | null = null
  if (valuesEditable && (stateChanged || valuesChanged)) {
    if (values.some((v) => v.trim() !== "" && !Number.isFinite(Number(v)))) {
      valuesError = "Values must be finite numbers."
    } else if (state === "Complete" && filledValues !== values.length) {
      valuesError = "A Complete trial needs a value for every objective."
    } else if (filledValues !== 0 && filledValues !== values.length) {
      valuesError = "Fill in every objective, or leave them all empty."
    }
  }

  const liveAttrs = attrs.filter((a) => !a.removed)
  const attrKeys = liveAttrs.map((a) => a.key.trim())
  const attrsError = attrKeys.some((k) => k === "")
    ? "Attribute keys must not be empty."
    : new Set(attrKeys).size !== attrKeys.length
      ? "Attribute keys must be unique."
      : null

  const patch = useMemo((): TrialPatch => {
    const p: TrialPatch = {}
    const changedParams = paramResults.filter((r) => r.changed)
    if (changedParams.length > 0) {
      p.params = Object.fromEntries(
        changedParams.map((r) => [r.param.name, r.value ?? null])
      )
    }
    const userAttrs: Record<string, string | number> = {}
    const deleted: string[] = []
    for (const a of attrs) {
      const key = a.key.trim()
      if (a.removed) {
        if (a.original) deleted.push(a.original.key)
        continue
      }
      if (a.original && a.original.key !== key) deleted.push(a.original.key)
      if (
        !a.original ||
        a.original.key !== key ||
        a.original.value !== a.value
      ) {
        userAttrs[key] = attrValue(a.value)
      }
    }
    if (Object.keys(userAttrs).length > 0) p.user_attrs = userAttrs
    const toDelete = deleted.filter((k) => !(k in userAttrs))
    if (toDelete.length > 0) p.delete_user_attrs = toDelete

    const sendValues =
      valuesEditable && filledValues === values.length && values.length > 0
    if (stateChanged) {
      p.state = state
      if (sendValues) p.values = parsedValues
    } else if (valuesChanged && sendValues) {
      p.values = parsedValues
    }
    return p
  }, [params, attrs, state, values])

  const hasError =
    paramResults.some((r) => r.error !== undefined) ||
    valuesError !== null ||
    attrsError !== null
  const hasChanges = Object.keys(patch).length > 0

  const save = async () => {
    const ok = await run(
      () => apiClient.patchTrial(trial.trial_id, patch),
      `Trial ${trial.number} updated.`
    )
    if (ok) onClose()
  }

  const sectionTitle = (text: string) => (
    <Typography
      variant="subtitle2"
      sx={{ marginTop: theme.spacing(2), marginBottom: theme.spacing(1) }}
    >
      {text}
    </Typography>
  )

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Edit trial {trial.number}</DialogTitle>
      <DialogContent>
        {sectionTitle("State and values")}
        <Box component="div" sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
          <FormControl size="small" sx={{ minWidth: 140 }}>
            <InputLabel id="trial-edit-state">State</InputLabel>
            <Select
              labelId="trial-edit-state"
              label="State"
              value={state}
              onChange={(e) => setState(e.target.value as Optuna.TrialState)}
            >
              {trial.state === "Waiting" && (
                <MenuItem value="Waiting" disabled>
                  Waiting
                </MenuItem>
              )}
              {EDITABLE_STATES.map((s) => (
                <MenuItem key={s} value={s}>
                  {s}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          {values.map((v, i) => (
            <TextField
              key={i}
              size="small"
              label={metricNames[i] || `Objective ${i}`}
              value={v}
              disabled={!valuesEditable}
              onChange={(e) =>
                setValues(values.map((x, j) => (j === i ? e.target.value : x)))
              }
              sx={{ width: 140 }}
            />
          ))}
        </Box>
        {valuesError && (
          <Typography color="error" variant="caption">
            {valuesError}
          </Typography>
        )}
        {stateChanged && state === "Running" && (
          <Alert severity="warning" sx={{ marginTop: 1 }}>
            Setting a trial to Running doesn't start it; use "Reset to Waiting"
            to have a worker run it again.
          </Alert>
        )}

        {trial.params.length > 0 && sectionTitle("Parameters")}
        {paramResults.map(({ param: p, error }) => (
          <Box
            component="div"
            key={p.name}
            sx={{ display: "flex", alignItems: "center", marginBottom: 1 }}
          >
            <Typography
              sx={{ minWidth: 160, fontFamily: monoFontFamily }}
              variant="body2"
            >
              {p.name}
            </Typography>
            {p.distribution.type === "CategoricalDistribution" ? (
              <Select
                size="small"
                value={params[p.name]}
                onChange={(e) =>
                  setParams({ ...params, [p.name]: String(e.target.value) })
                }
                sx={{ minWidth: 200 }}
              >
                {p.distribution.choices.map((c, i) => (
                  <MenuItem key={i} value={String(i)}>
                    {c.value}
                  </MenuItem>
                ))}
              </Select>
            ) : (
              <TextField
                size="small"
                value={params[p.name]}
                error={error !== undefined}
                helperText={
                  error ??
                  `${
                    p.distribution.type === "IntDistribution" ? "int" : "float"
                  } in [${p.distribution.low}, ${p.distribution.high}]`
                }
                onChange={(e) =>
                  setParams({ ...params, [p.name]: e.target.value })
                }
                sx={{ minWidth: 200 }}
              />
            )}
          </Box>
        ))}

        {sectionTitle("User attributes")}
        {attrs.map((a) =>
          a.removed ? null : (
            <Box
              component="div"
              key={a.id}
              sx={{ display: "flex", gap: 1, marginBottom: 1 }}
            >
              <TextField
                size="small"
                label="Key"
                value={a.key}
                onChange={(e) =>
                  setAttrs(
                    attrs.map((x) =>
                      x.id === a.id ? { ...x, key: e.target.value } : x
                    )
                  )
                }
                sx={{ width: 180 }}
              />
              <TextField
                size="small"
                label="Value"
                value={a.value}
                onChange={(e) =>
                  setAttrs(
                    attrs.map((x) =>
                      x.id === a.id ? { ...x, value: e.target.value } : x
                    )
                  )
                }
                sx={{ flexGrow: 1 }}
              />
              <IconButton
                aria-label={`Remove attribute ${a.key}`}
                onClick={() =>
                  setAttrs(
                    attrs.map((x) =>
                      x.id === a.id ? { ...x, removed: true } : x
                    )
                  )
                }
              >
                <DeleteIcon fontSize="small" />
              </IconButton>
            </Box>
          )
        )}
        <Button
          size="small"
          startIcon={<AddIcon />}
          onClick={() => {
            setAttrs([
              ...attrs,
              { id: nextAttrId, key: "", value: "", removed: false },
            ])
            setNextAttrId(nextAttrId + 1)
          }}
        >
          Add attribute
        </Button>
        <Typography variant="caption" display="block" color="text.secondary">
          Values that look like numbers are saved as numbers; everything else as
          text. Attributes you don't change keep their original type.
        </Typography>
        {attrsError && (
          <Typography color="error" variant="caption">
            {attrsError}
          </Typography>
        )}

        {trial.state !== "Running" && (stateChanged || valuesChanged) && (
          <Alert severity="info" sx={{ marginTop: 2 }}>
            {LIVE_WORKER_NOTE}
          </Alert>
        )}
        {trial.state === "Running" && (
          <Alert severity="warning" sx={{ marginTop: 2 }}>
            Only edit a Running trial if its worker has stopped; a live worker
            will overwrite your changes.
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          onClick={save}
          disabled={!hasChanges || hasError || running}
          startIcon={running ? <CircularProgress size={16} /> : undefined}
        >
          Save
        </Button>
      </DialogActions>
    </Dialog>
  )
}

// ---------------------------------------------------------------- reset

const ResetTrialDialog: FC<{ trial: Trial; onClose: () => void }> = ({
  trial,
  onClose,
}) => {
  const { apiClient } = useAPIClient()
  const { run, running } = useRunEdit(trial.study_id)
  const [keepParams, setKeepParams] = useState(true)
  const [keepIntermediate, setKeepIntermediate] = useState(false)

  const reset = async () => {
    const ok = await run(
      () =>
        apiClient.resetTrial(trial.trial_id, {
          keep_params: keepParams,
          keep_intermediate: keepIntermediate,
        }),
      `Trial ${trial.number} is waiting to run again.`
    )
    if (ok) onClose()
  }

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Reset trial {trial.number} to Waiting</DialogTitle>
      <DialogContent>
        <Typography gutterBottom>
          The trial's values and completion time are cleared, and the next
          worker that asks for a trial runs it again.
        </Typography>
        <FormControlLabel
          control={
            <Checkbox
              checked={keepParams}
              onChange={(e) => setKeepParams(e.target.checked)}
            />
          }
          label="Keep parameters (re-run the same configuration)"
        />
        <FormControlLabel
          control={
            <Checkbox
              checked={keepIntermediate}
              onChange={(e) => setKeepIntermediate(e.target.checked)}
            />
          }
          label="Keep intermediate values"
        />
        {trial.state === "Running" ? (
          <Alert severity="warning" sx={{ marginTop: 1 }}>
            Only reset a Running trial if its worker has stopped.
          </Alert>
        ) : (
          <Alert severity="info" sx={{ marginTop: 1 }}>
            {LIVE_WORKER_NOTE} Start at least one new worker to run this trial.
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          color="warning"
          onClick={reset}
          disabled={running}
          startIcon={running ? <CircularProgress size={16} /> : undefined}
        >
          Reset to Waiting
        </Button>
      </DialogActions>
    </Dialog>
  )
}

// ---------------------------------------------------------------- delete

const DeleteTrialDialog: FC<{ trial: Trial; onClose: () => void }> = ({
  trial,
  onClose,
}) => {
  const { apiClient } = useAPIClient()
  const { run, running } = useRunEdit(trial.study_id)

  const remove = async () => {
    const ok = await run(
      () => apiClient.deleteTrial(trial.trial_id),
      `Trial ${trial.number} was deleted.`
    )
    if (ok) onClose()
  }

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Delete trial {trial.number}</DialogTitle>
      <DialogContent>
        <Typography gutterBottom>
          This permanently removes the trial, with its parameters, values,
          intermediate values and attributes, from the database. It cannot be
          undone.
        </Typography>
        <Alert severity="info" sx={{ marginTop: 1 }}>
          Only the last trial can be deleted, so trial numbers stay contiguous.
          The next trial will reuse number {trial.number}. Artifact files are
          not deleted.
        </Alert>
        {trial.state === "Running" && (
          <Alert severity="warning" sx={{ marginTop: 1 }}>
            Only delete a Running trial if its worker has stopped.
          </Alert>
        )}
        {trial.state !== "Running" && trial.state !== "Waiting" && (
          <Alert severity="info" sx={{ marginTop: 1 }}>
            {LIVE_WORKER_NOTE}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          color="error"
          onClick={remove}
          disabled={running}
          startIcon={running ? <CircularProgress size={16} /> : undefined}
        >
          Delete trial
        </Button>
      </DialogActions>
    </Dialog>
  )
}

// ---------------------------------------------------------------- migrate

type ChoiceRow = {
  id: number
  text: string
  type: PyType
  original?: CategoricalChoiceValue
}

type OnMissing = NonNullable<MigrateCategoricalRequest["on_missing"]>

const MigrateChoicesDialog: FC<{ trial: Trial; onClose: () => void }> = ({
  trial,
  onClose,
}) => {
  const theme = useTheme()
  const { apiClient } = useAPIClient()
  const { run, running } = useRunEdit(trial.study_id)
  const categorical = trial.params.filter(
    (p) => p.distribution.type === "CategoricalDistribution"
  )
  const [paramName, setParamName] = useState(categorical[0]?.name ?? "")
  const param = categorical.find((p) => p.name === paramName)
  const oldChoices = useMemo(
    () =>
      param?.distribution.type === "CategoricalDistribution"
        ? param.distribution.choices.map((c) => ({
            value: choiceValue(c) ?? null,
            type: pyTypeOf(c.pytype),
          }))
        : [],
    [param]
  )

  const [rows, setRows] = useState<ChoiceRow[]>([])
  const [nextId, setNextId] = useState(0)
  const [mergeInto, setMergeInto] = useState<Record<string, number | "">>({})
  const [onMissing, setOnMissing] = useState<OnMissing>("error")
  const [preview, setPreview] = useState<MigrateCategoricalReport | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)

  useEffect(() => {
    setRows(
      oldChoices.map((c, i) => ({
        id: i,
        text: displayChoice(c.value),
        type: c.type,
        original: c.value,
      }))
    )
    setNextId(oldChoices.length)
    setMergeInto({})
    setPreview(null)
  }, [oldChoices])

  const parsed = rows.map((r) => ({
    row: r,
    value: parseChoice(r.text, r.type),
  }))
  const removed = oldChoices.filter(
    (c) =>
      !rows.some(
        (r) =>
          r.original !== undefined &&
          choiceKey(r.original) === choiceKey(c.value)
      )
  )
  const keys = parsed.map((p) => choiceKey(p.value))
  const rowsError = parsed.some((p) => p.value === undefined)
    ? "Some choices aren't valid for their type."
    : rows.length === 0
      ? "Keep at least one choice."
      : new Set(keys).size !== keys.length
        ? "Choices must be unique."
        : null

  const request = useMemo((): MigrateCategoricalRequest | null => {
    if (rowsError !== null) return null
    const mapping: [CategoricalChoiceValue, CategoricalChoiceValue][] = []
    for (const p of parsed) {
      if (
        p.row.original !== undefined &&
        choiceKey(p.row.original) !== choiceKey(p.value)
      ) {
        mapping.push([p.row.original, p.value as CategoricalChoiceValue])
      }
    }
    for (const c of removed) {
      const target = mergeInto[choiceKey(c.value)]
      if (target !== undefined && target !== "") {
        const t = parsed.find((p) => p.row.id === target)
        if (t) mapping.push([c.value, t.value as CategoricalChoiceValue])
      }
    }
    return {
      param_name: paramName,
      new_choices: parsed.map((p) => p.value as CategoricalChoiceValue),
      mapping,
      on_missing: onMissing,
    }
  }, [rows, mergeInto, onMissing, paramName, rowsError])

  useEffect(() => {
    setPreview(null)
    setPreviewError(null)
  }, [request])

  const updateRow = (id: number, patch: Partial<ChoiceRow>) =>
    setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  const move = (index: number, delta: number) => {
    const next = [...rows]
    const [row] = next.splice(index, 1)
    next.splice(index + delta, 0, row)
    setRows(next)
  }

  const runPreview = async () => {
    if (request === null) return
    try {
      setPreviewError(null)
      setPreview(
        await apiClient.migrateCategorical(trial.study_id, {
          ...request,
          dry_run: true,
        })
      )
    } catch (err) {
      setPreview(null)
      setPreviewError(errorReason(err))
    }
  }

  const apply = async () => {
    if (request === null) return
    const ok = await run(
      () => apiClient.migrateCategorical(trial.study_id, request),
      `Choices of "${paramName}" updated for the whole study.`
    )
    if (ok) onClose()
  }

  const trialList = (numbers: number[]) =>
    numbers.length > 8
      ? `${numbers.slice(0, 8).join(", ")}, … (${numbers.length})`
      : numbers.join(", ")

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Change categorical choices</DialogTitle>
      <DialogContent>
        <Typography gutterBottom>
          Changes the choices of a parameter for every trial in this study. Each
          trial keeps its value: renamed choices are renamed in every trial, and
          reordering doesn't change any trial's value.
        </Typography>
        <FormControl size="small" sx={{ minWidth: 220, marginY: 1 }}>
          <InputLabel id="migrate-param">Parameter</InputLabel>
          <Select
            labelId="migrate-param"
            label="Parameter"
            value={paramName}
            onChange={(e) => setParamName(e.target.value)}
          >
            {categorical.map((p) => (
              <MenuItem key={p.name} value={p.name}>
                {p.name}
              </MenuItem>
            ))}
          </Select>
        </FormControl>

        <Typography variant="subtitle2" sx={{ marginTop: 1 }}>
          New choices, in order
        </Typography>
        {parsed.map(({ row, value }, i) => (
          <Box
            component="div"
            key={row.id}
            sx={{ display: "flex", alignItems: "center", gap: 1, marginY: 1 }}
          >
            <TextField
              size="small"
              value={row.text}
              disabled={row.type === "NoneType"}
              error={value === undefined}
              onChange={(e) => updateRow(row.id, { text: e.target.value })}
              sx={{ width: 220 }}
            />
            <Select
              size="small"
              value={row.type}
              onChange={(e) =>
                updateRow(row.id, {
                  type: e.target.value as PyType,
                  text: e.target.value === "NoneType" ? "None" : row.text,
                })
              }
              sx={{ width: 120 }}
            >
              {PY_TYPES.map((t) => (
                <MenuItem key={t} value={t}>
                  {t === "NoneType" ? "None" : t}
                </MenuItem>
              ))}
            </Select>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ minWidth: 140 }}
            >
              {row.original === undefined
                ? "new"
                : choiceKey(row.original) !== choiceKey(value)
                  ? `renamed from ${displayChoice(row.original)}`
                  : ""}
            </Typography>
            <IconButton
              size="small"
              aria-label="Move up"
              disabled={i === 0}
              onClick={() => move(i, -1)}
            >
              <ArrowUpwardIcon fontSize="small" />
            </IconButton>
            <IconButton
              size="small"
              aria-label="Move down"
              disabled={i === rows.length - 1}
              onClick={() => move(i, 1)}
            >
              <ArrowDownwardIcon fontSize="small" />
            </IconButton>
            <IconButton
              size="small"
              aria-label="Remove choice"
              onClick={() => setRows(rows.filter((r) => r.id !== row.id))}
            >
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Box>
        ))}
        <Button
          size="small"
          startIcon={<AddIcon />}
          onClick={() => {
            setRows([...rows, { id: nextId, text: "", type: "str" }])
            setNextId(nextId + 1)
          }}
        >
          Add choice
        </Button>
        {rowsError && (
          <Typography color="error" variant="caption" display="block">
            {rowsError}
          </Typography>
        )}

        {removed.length > 0 && (
          <>
            <Typography variant="subtitle2" sx={{ marginTop: 2 }}>
              Removed choices
            </Typography>
            {removed.map((c) => (
              <Box
                component="div"
                key={choiceKey(c.value)}
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 1,
                  marginY: 1,
                }}
              >
                <Typography sx={{ minWidth: 160, fontFamily: monoFontFamily }}>
                  {displayChoice(c.value)}
                </Typography>
                <FormControl size="small" sx={{ minWidth: 220 }}>
                  <InputLabel id={`merge-${choiceKey(c.value)}`}>
                    Trials using it get
                  </InputLabel>
                  <Select
                    labelId={`merge-${choiceKey(c.value)}`}
                    label="Trials using it get"
                    value={mergeInto[choiceKey(c.value)] ?? ""}
                    onChange={(e) =>
                      setMergeInto({
                        ...mergeInto,
                        [choiceKey(c.value)]:
                          e.target.value === "" ? "" : Number(e.target.value),
                      })
                    }
                  >
                    <MenuItem value="">(no replacement)</MenuItem>
                    {parsed.map((p) => (
                      <MenuItem key={p.row.id} value={p.row.id}>
                        {displayChoice(p.value)}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Box>
            ))}
            <FormControl size="small" sx={{ minWidth: 320, marginTop: 1 }}>
              <InputLabel id="on-missing">
                Trials whose value has no replacement
              </InputLabel>
              <Select
                labelId="on-missing"
                label="Trials whose value has no replacement"
                value={onMissing}
                onChange={(e) => setOnMissing(e.target.value as OnMissing)}
              >
                <MenuItem value="error">
                  Stop without changing anything
                </MenuItem>
                <MenuItem value="drop_param">
                  Remove the parameter from those trials
                </MenuItem>
                <MenuItem value="fail_trial">
                  Remove the parameter and mark those trials Fail
                </MenuItem>
              </Select>
            </FormControl>
          </>
        )}

        <Alert severity="warning" sx={{ marginTop: 2 }}>
          Afterwards, your objective function must call suggest_categorical with
          exactly these choices in this order; Optuna rejects any other choices
          for this study.
        </Alert>

        {previewError && (
          <Alert severity="error" sx={{ marginTop: 2 }}>
            {previewError}
          </Alert>
        )}
        {preview && (
          <Box
            component="div"
            sx={{
              marginTop: 2,
              padding: theme.spacing(1, 2),
              borderRadius: 1,
              bgcolor: theme.palette.action.hover,
            }}
          >
            <Typography variant="subtitle2">Preview</Typography>
            <Typography variant="body2">
              {preview.remapped.length} trial(s) updated,{" "}
              {preview.unchanged.length} unchanged.
            </Typography>
            {preview.dropped.length > 0 && (
              <Typography variant="body2">
                Parameter removed from trial(s): {trialList(preview.dropped)}
              </Typography>
            )}
            {preview.failed.length > 0 && (
              <Typography variant="body2" color="error">
                Marked Fail: trial(s) {trialList(preview.failed)}
              </Typography>
            )}
            {preview.fixed_params_updated.length > 0 && (
              <Typography variant="body2">
                Queued trial(s) updated:{" "}
                {trialList(preview.fixed_params_updated)}
              </Typography>
            )}
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button onClick={runPreview} disabled={request === null}>
          Preview
        </Button>
        <Tooltip title={preview ? "" : "Preview the change first"}>
          <span>
            <Button
              variant="contained"
              color="warning"
              onClick={apply}
              disabled={preview === null || running}
              startIcon={running ? <CircularProgress size={16} /> : undefined}
            >
              Apply to study
            </Button>
          </span>
        </Tooltip>
      </DialogActions>
    </Dialog>
  )
}

// ---------------------------------------------------------------- history

const OP_LABELS: Record<string, string> = {
  reset_to_waiting: "Reset to Waiting",
  set_state: "State changed",
  set_values: "Values changed",
  set_param: "Parameter changed",
  delete_param: "Parameter removed",
  migrate_categorical: "Categorical choices changed",
  set_user_attr: "User attribute set",
  delete_user_attr: "User attribute removed",
  set_system_attr: "System attribute set",
  delete_system_attr: "System attribute removed",
}

const TrialHistoryDialog: FC<{ trial: Trial; onClose: () => void }> = ({
  trial,
  onClose,
}) => {
  const theme = useTheme()
  const { apiClient } = useAPIClient()
  const [entries, setEntries] = useState<TrialHistoryEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    apiClient
      .getTrialHistory(trial.trial_id)
      .then(setEntries)
      .catch((err) => setError(errorReason(err)))
  }, [apiClient, trial.trial_id])

  const json = (v: unknown) => (
    <Box
      component="pre"
      sx={{
        margin: 0,
        fontFamily: monoFontFamily,
        fontSize: "0.75rem",
        whiteSpace: "pre-wrap",
        wordBreak: "break-all",
      }}
    >
      {JSON.stringify(v, null, 1)}
    </Box>
  )

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Edit history of trial {trial.number}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error">{error}</Alert>}
        {entries === null && error === null && <CircularProgress size={24} />}
        {entries?.length === 0 && (
          <Typography color="text.secondary">
            This trial hasn't been edited.
          </Typography>
        )}
        {entries
          ?.slice()
          .reverse()
          .map((e, i) => (
            <Box
              component="div"
              key={i}
              sx={{
                borderBottom: `1px solid ${theme.palette.divider}`,
                paddingY: 1,
              }}
            >
              <Typography variant="subtitle2">
                {OP_LABELS[e.op] ?? e.op}{" "}
                <Typography
                  component="span"
                  variant="caption"
                  color="text.secondary"
                >
                  {new Date(e.ts).toLocaleString()}
                </Typography>
              </Typography>
              <Box
                component="div"
                sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2 }}
              >
                <Box component="div">
                  <Typography variant="caption" color="text.secondary">
                    Before
                  </Typography>
                  {json(e.before)}
                </Box>
                <Box component="div">
                  <Typography variant="caption" color="text.secondary">
                    After
                  </Typography>
                  {json(e.after)}
                </Box>
              </Box>
            </Box>
          ))}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  )
}
