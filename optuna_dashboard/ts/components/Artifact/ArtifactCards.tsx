import DeleteIcon from "@mui/icons-material/Delete"
import DownloadIcon from "@mui/icons-material/Download"
import FullscreenIcon from "@mui/icons-material/Fullscreen"
import UploadFileIcon from "@mui/icons-material/UploadFile"
import {
  Box,
  Card,
  CardActionArea,
  CardContent,
  IconButton,
  Tooltip,
  Typography,
  useTheme,
} from "@mui/material"
import {
  ChangeEventHandler,
  DragEventHandler,
  FC,
  MouseEventHandler,
  useRef,
  useState,
} from "react"
import { actionCreator } from "../../action"
import { useArtifactBaseUrlPath } from "../../hooks/useAPIMeta"
import { StudyDetail, Trial } from "../../types/optuna"
import { ArtifactCardMedia } from "./ArtifactCardMedia"
import { useDeleteArtifactDialog } from "./DeleteArtifactDialog"
import { isTableArtifact, useTableArtifactModal } from "./TableArtifactViewer"

export const getTrialArtifactUrlPath = (
  baseUrlPath: string,
  studyId: number,
  trialId: number | null,
  artifactId: string
): string => {
  return `${baseUrlPath}/artifacts/${studyId}${
    trialId !== null ? `/${trialId}` : ""
  }/${artifactId}`
}

type StudyOrTrial =
  | {
      type: "study"
      study: StudyDetail
    }
  | {
      type: "trial"
      trial: Trial
    }
export const ArtifactCards: FC<{
  studyOrTrial: StudyOrTrial
  isArtifactModifiable?: boolean
}> = ({ studyOrTrial, isArtifactModifiable = true }) => {
  const theme = useTheme()
  const artifactBaseUrl = useArtifactBaseUrlPath()
  const [openDeleteArtifactDialog, renderDeleteArtifactDialog] =
    useDeleteArtifactDialog()
  const [openTableArtifactModal, renderTableArtifactModal] =
    useTableArtifactModal()

  const height = "140px"
  const sortedArtifacts = [
    ...(studyOrTrial.type === "study"
      ? studyOrTrial.study.artifacts
      : studyOrTrial.trial.artifacts),
  ].sort((a, b) => a.filename.localeCompare(b.filename))

  return (
    <>
      <Box
        component="div"
        sx={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(176px, 1fr))",
          gap: 1.5,
          py: 1,
        }}
      >
        {sortedArtifacts.map((artifact) => {
          const urlPath = getTrialArtifactUrlPath(
            artifactBaseUrl,
            studyOrTrial.type === "study"
              ? studyOrTrial.study.id
              : studyOrTrial.trial.study_id,
            studyOrTrial.type === "study" ? null : studyOrTrial.trial.trial_id,
            artifact.artifact_id
          )
          return (
            <Card
              key={artifact.artifact_id}
              sx={{
                display: "flex",
                flexDirection: "column",
                alignItems: "stretch",
                overflow: "hidden",
                transition: "border-color 120ms",
                "&:hover": { borderColor: theme.palette.primary.main },
                "& .artifact-actions": { opacity: 0.55 },
                "&:hover .artifact-actions": { opacity: 1 },
              }}
            >
              <Box
                component="div"
                sx={{
                  backgroundColor: theme.palette.action.hover,
                  borderBottom: `1px solid ${theme.palette.divider}`,
                }}
              >
                <ArtifactCardMedia
                  artifact={artifact}
                  urlPath={urlPath}
                  height={height}
                />
              </Box>
              <Box
                component="div"
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 0.5,
                  px: 1.25,
                  py: 0.75,
                  mt: "auto",
                }}
              >
                <Box component="div" sx={{ flexGrow: 1, minWidth: 0 }}>
                  <Tooltip title={artifact.filename}>
                    <Typography
                      noWrap
                      sx={{ fontSize: "0.8rem", fontWeight: 600 }}
                    >
                      {artifact.filename}
                    </Typography>
                  </Tooltip>
                  <Typography
                    noWrap
                    variant="caption"
                    color="text.secondary"
                    component="div"
                  >
                    {artifact.mimetype || "unknown type"}
                  </Typography>
                </Box>
                <Box
                  component="div"
                  className="artifact-actions"
                  sx={{ display: "flex", flexShrink: 0 }}
                >
                  {isTableArtifact(artifact) ? (
                    <Tooltip title="Open table">
                      <IconButton
                        aria-label="show artifact table"
                        color="inherit"
                        onClick={() => {
                          openTableArtifactModal(urlPath, artifact)
                        }}
                      >
                        <FullscreenIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  ) : null}
                  <Tooltip title="Download">
                    <IconButton
                      aria-label="download artifact"
                      color="inherit"
                      download={artifact.filename}
                      href={urlPath}
                    >
                      <DownloadIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  {isArtifactModifiable && (
                    <Tooltip title="Delete">
                      <IconButton
                        aria-label="delete artifact"
                        color="inherit"
                        onClick={() => {
                          openDeleteArtifactDialog(
                            studyOrTrial.type === "study"
                              ? {
                                  type: "study",
                                  studyId: studyOrTrial.study.id,
                                  artifact,
                                }
                              : {
                                  type: "trial",
                                  studyId: studyOrTrial.trial.study_id,
                                  trialId: studyOrTrial.trial.trial_id,
                                  artifact,
                                }
                          )
                        }}
                      >
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                </Box>
              </Box>
            </Card>
          )
        })}
        {isArtifactModifiable && (
          <ArtifactUploader studyOrTrial={studyOrTrial} height={height} />
        )}
      </Box>
      {!isArtifactModifiable && sortedArtifacts.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          No artifacts.
        </Typography>
      )}
      {renderDeleteArtifactDialog()}
      {renderTableArtifactModal()}
    </>
  )
}

const ArtifactUploader: FC<{
  studyOrTrial: StudyOrTrial
  height: string
}> = ({ studyOrTrial, height }) => {
  const theme = useTheme()
  const action = actionCreator()
  const [dragOver, setDragOver] = useState(false)

  const inputRef = useRef<HTMLInputElement>(null)
  const handleClick: MouseEventHandler = () => {
    if (!inputRef || !inputRef.current) {
      return
    }
    inputRef.current.click()
  }

  const uploadFiles = (files: FileList) => {
    for (let i = 0; i < files.length; i++) {
      if (studyOrTrial.type === "study") {
        action.uploadStudyArtifact(studyOrTrial.study.id, files[i])
      } else if (studyOrTrial.type === "trial") {
        action.uploadTrialArtifact(
          studyOrTrial.trial.study_id,
          studyOrTrial.trial.trial_id,
          files[i]
        )
      }
    }
  }

  const handleOnChange: ChangeEventHandler<HTMLInputElement> = (e) => {
    const files = e.target.files
    if (files === null) {
      return
    }
    uploadFiles(files)
    // Allow selecting the same file again.
    e.target.value = ""
  }

  const handleDragOver: DragEventHandler = (e) => {
    e.stopPropagation()
    e.preventDefault()
    e.dataTransfer.dropEffect = "copy"
    setDragOver(true)
  }

  const handleDragLeave: DragEventHandler = (e) => {
    e.stopPropagation()
    e.preventDefault()
    e.dataTransfer.dropEffect = "copy"
    setDragOver(false)
  }

  const handleDrop: DragEventHandler = (e) => {
    e.stopPropagation()
    e.preventDefault()
    setDragOver(false)
    uploadFiles(e.dataTransfer.files)
  }

  return (
    <Card
      sx={{
        minHeight: `calc(${height} + 48px)`,
        borderStyle: "dashed",
        borderWidth: dragOver ? 2 : 1,
        borderColor: dragOver ? theme.palette.primary.main : undefined,
        backgroundColor: dragOver
          ? theme.palette.action.selected
          : "transparent",
      }}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <CardActionArea onClick={handleClick} sx={{ height: "100%" }}>
        <CardContent
          sx={{
            display: "flex",
            height: "100%",
            flexDirection: "column",
            justifyContent: "center",
            alignItems: "center",
            gap: 0.5,
            textAlign: "center",
          }}
        >
          <UploadFileIcon
            sx={{
              fontSize: 36,
              color: dragOver ? "primary.main" : "text.secondary",
            }}
          />
          <input
            type="file"
            multiple
            ref={inputRef}
            onChange={handleOnChange}
            style={{ display: "none" }}
          />
          <Typography sx={{ fontWeight: 600, fontSize: "0.85rem" }}>
            Upload files
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Drop files here or click to browse
          </Typography>
        </CardContent>
      </CardActionArea>
    </Card>
  )
}
