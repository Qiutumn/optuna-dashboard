import { Card, CardContent, Stack, Switch, Typography } from "@mui/material"
import FormControlLabel from "@mui/material/FormControlLabel"
import Grid from "@mui/material/Grid"
import { DataGrid } from "@optuna/react"
import * as Optuna from "@optuna/types"
import { FC, useState } from "react"
import { Trial } from "ts/types/optuna"
import {
  useStudyDetailValue,
  useStudyDirections,
  useStudySummaryValue,
} from "../state"
import { ArtifactCards } from "./Artifact/ArtifactCards"
import { BestTrialsCard } from "./BestTrialsCard"
import { GraphHistory } from "./GraphHistory"
import { GraphHyperparameterImportance } from "./GraphHyperparameterImportances"
import { GraphIntermediateValues } from "./GraphIntermediateValues"
import { GraphParetoFront } from "./GraphParetoFront"
import { GraphTimeline } from "./GraphTimeline"
import { PageContainer } from "./Layout"
import { StudySummaryStrip } from "./StudySummaryStrip"
import { UserDefinedPlot } from "./UserDefinedPlot"

import { ColumnDef, createColumnHelper } from "@tanstack/react-table"
import { useArtifactIsAvailable } from "../hooks/useAPIMeta"

export const StudyHistory: FC<{ studyId: number }> = ({ studyId }) => {
  const directions = useStudyDirections(studyId)
  const studySummary = useStudySummaryValue(studyId)
  const studyDetail = useStudyDetailValue(studyId)
  const [logScale, setLogScale] = useState<boolean>(false)
  const [includePruned, setIncludePruned] = useState<boolean>(true)
  const artifactEnabled = useArtifactIsAvailable()

  const handleLogScaleChange = () => {
    setLogScale(!logScale)
  }

  const handleIncludePrunedChange = () => {
    setIncludePruned(!includePruned)
  }

  const userAttrs = studySummary?.user_attrs || studyDetail?.user_attrs || []
  const columnHelper = createColumnHelper<Optuna.Attribute>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const columns: ColumnDef<Optuna.Attribute, any>[] = [
    columnHelper.accessor("key", {
      header: "Key",
      enableSorting: true,
      enableColumnFilter: false,
    }),
    columnHelper.accessor("value", {
      header: "Value",
      enableSorting: true,
      enableColumnFilter: false,
    }),
  ]
  const trials: Trial[] = studyDetail?.trials || []
  const half = { xs: 12, lg: 6 } as const
  return (
    <PageContainer>
      <StudySummaryStrip studyDetail={studyDetail} />
      <Stack
        direction="row"
        spacing={2}
        alignItems="center"
        justifyContent="flex-end"
        sx={{ mb: -1 }}
      >
        <FormControlLabel
          control={
            <Switch
              checked={logScale}
              onChange={handleLogScaleChange}
              value="enable"
            />
          }
          label={<Typography variant="body2">Log y scale</Typography>}
        />
        <FormControlLabel
          control={
            <Switch
              checked={
                studyDetail
                  ? studyDetail.has_intermediate_values && includePruned
                  : false
              }
              onChange={handleIncludePrunedChange}
              disabled={!studyDetail?.has_intermediate_values}
              value="enable"
            />
          }
          label={<Typography variant="body2">Include PRUNED trials</Typography>}
        />
      </Stack>
      {directions !== null && directions.length > 1 ? (
        <Card>
          <CardContent>
            <GraphParetoFront study={studyDetail} />
          </CardContent>
        </Card>
      ) : null}
      <Card>
        <CardContent>
          <GraphHistory
            studies={studyDetail !== null ? [studyDetail] : []}
            includePruned={includePruned}
            logScale={logScale}
          />
        </CardContent>
      </Card>
      <Grid container spacing={2}>
        <Grid item {...half}>
          <GraphHyperparameterImportance
            studyId={studyId}
            study={studyDetail}
            graphHeight="420px"
          />
        </Grid>
        <Grid item {...half}>
          <GraphTimeline study={studyDetail} />
        </Grid>
        {studyDetail !== null &&
        studyDetail.directions.length === 1 &&
        studyDetail.has_intermediate_values ? (
          <Grid item {...half}>
            <GraphIntermediateValues
              trials={trials}
              includePruned={includePruned}
              logScale={logScale}
            />
          </Grid>
        ) : null}
        {studyDetail !== null &&
          studyDetail.plotly_graph_objects.map((go) => (
            <Grid item {...half} key={go.id}>
              <Card>
                <CardContent>
                  <UserDefinedPlot graphObject={go} />
                </CardContent>
              </Card>
            </Grid>
          ))}
        <Grid item {...half}>
          <BestTrialsCard studyDetail={studyDetail} />
        </Grid>
        <Grid item {...half}>
          <Card sx={{ height: "100%" }}>
            <CardContent sx={{ display: "flex", flexDirection: "column" }}>
              <Typography variant="h6" sx={{ mb: 1 }}>
                Study User Attributes
              </Typography>
              <DataGrid data={userAttrs} columns={columns} />
            </CardContent>
          </Card>
        </Grid>
        {artifactEnabled && studyDetail !== null && (
          <Grid item xs={12}>
            <Card>
              <CardContent sx={{ display: "flex", flexDirection: "column" }}>
                <Typography variant="h6" sx={{ mb: 1 }}>
                  Study Artifacts
                </Typography>
                <ArtifactCards
                  studyOrTrial={{ type: "study", study: studyDetail }}
                />
              </CardContent>
            </Card>
          </Grid>
        )}
      </Grid>
    </PageContainer>
  )
}
