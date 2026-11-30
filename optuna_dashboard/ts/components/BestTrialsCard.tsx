import LinkIcon from "@mui/icons-material/Link"
import {
  Box,
  Button,
  Card,
  CardContent,
  Divider,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Typography,
  useTheme,
} from "@mui/material"
import { FC, Fragment, ReactNode, useMemo } from "react"
import { Link } from "react-router-dom"
import { StudyDetail, Trial } from "ts/types/optuna"
import { useConstants } from "../constantsProvider"
import { monoFontFamily } from "../theme"

const useBestTrials = (studyDetail: StudyDetail | null): Trial[] => {
  return useMemo(() => studyDetail?.best_trials || [], [studyDetail])
}

export const BestTrialsCard: FC<{
  studyDetail: StudyDetail | null
}> = ({ studyDetail }) => {
  const { url_prefix } = useConstants()

  const theme = useTheme()
  const bestTrials = useBestTrials(studyDetail)

  let header = "Best Trials"
  let content: ReactNode = null
  if (bestTrials.length === 1) {
    const bestTrial = bestTrials[0]
    header = `Best Trial · #${bestTrial.number}`
    content = (
      <>
        {!studyDetail?.is_preferential &&
          (bestTrial.values === undefined || bestTrial.values.length === 1 ? (
            <Typography
              sx={{
                fontFamily: monoFontFamily,
                fontSize: "1.6rem",
                fontWeight: 650,
                color: "primary.main",
                lineHeight: 1.2,
                mb: 1.5,
                overflowWrap: "anywhere",
              }}
            >
              {bestTrial.values?.map((v) => String(v)).join(", ")}
            </Typography>
          ) : (
            <Typography sx={{ fontFamily: monoFontFamily, mb: 1.5 }}>
              [{bestTrial.values?.join(", ")}]
            </Typography>
          ))}
        <Box
          component="div"
          sx={{
            display: "grid",
            gridTemplateColumns: "minmax(80px, max-content) 1fr",
            columnGap: 2,
            rowGap: 0.5,
            mb: 1.5,
          }}
        >
          {bestTrial.params.map((p) => (
            <Fragment key={p.name}>
              <Typography variant="body2" color="text.secondary" noWrap>
                {p.name}
              </Typography>
              <Typography
                variant="body2"
                sx={{ fontFamily: monoFontFamily, overflowWrap: "anywhere" }}
              >
                {p.param_external_value}
              </Typography>
            </Fragment>
          ))}
        </Box>
        <Button
          variant="outlined"
          startIcon={<LinkIcon />}
          component={Link}
          to={`${url_prefix}/studies/${bestTrial.study_id}/trials?numbers=${bestTrial.number}`}
        >
          Open trial
        </Button>
      </>
    )
  } else if (bestTrials.length > 1) {
    content = (
      <>
        <Divider
          sx={{ paddingBottom: theme.spacing(1) }}
          orientation="horizontal"
        />
        <Box
          component="div"
          sx={{
            overflow: "auto",
            height: "450px",
            width: "100%",
          }}
        >
          <List>
            {bestTrials.map((trial) => (
              <ListItem key={trial.number} disablePadding>
                <ListItemButton
                  component={Link}
                  to={
                    url_prefix +
                    `/studies/${trial.study_id}/trials?numbers=${trial.number}`
                  }
                  sx={{ flexDirection: "column", alignItems: "flex-start" }}
                >
                  <ListItemText
                    primary={
                      <Typography variant="h6">Trial {trial.number}</Typography>
                    }
                  />
                  {studyDetail?.is_preferential ? null : (
                    <Typography>
                      Objective Values = [{trial.values?.join(", ")}]
                    </Typography>
                  )}
                  <Typography>
                    Params = [
                    {trial.params
                      .map((p) => `${p.name}: ${p.param_external_value}`)
                      .join(", ")}
                    ]
                  </Typography>
                </ListItemButton>
              </ListItem>
            ))}
          </List>
        </Box>
      </>
    )
  }
  return (
    <Card>
      <CardContent
        sx={{
          display: "inline-content",
          flexDirection: "column",
        }}
      >
        <Typography variant="h6" sx={{ mb: 1 }}>
          {header}
        </Typography>
        {content}
      </CardContent>
    </Card>
  )
}
