import { useAtomValue } from "jotai"
import { useEffect, useRef } from "react"
import { actionCreator } from "../action"
import { reloadIntervalState, useStudyDetailValue } from "../state"
import { StudyDetail } from "../types/optuna"

const pollingIntervalMs = (
  reloadIntervalSec: number,
  shortInterval: boolean,
  nTrials: number
): number => {
  if (shortInterval) {
    if (nTrials < 100) {
      return 2000
    } else if (nTrials < 500) {
      return 5000
    }
  }
  return reloadIntervalSec * 1000
}

export const useLatestStudyDetail = ({
  studyId,
  shortInterval,
}: {
  studyId: number
  shortInterval: boolean
}): StudyDetail | null => {
  const action = actionCreator()
  const reloadInterval = useAtomValue(reloadIntervalState)
  const studyDetail = useStudyDetailValue(studyId)

  // Keep the latest values in refs so that the polling loop does not need to be restarted
  // (and an extra request issued) every time the study detail changes.
  const actionRef = useRef(action)
  actionRef.current = action
  const nTrialsRef = useRef(0)
  nTrialsRef.current = studyDetail?.trials.length ?? 0

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const schedule = () => {
      if (cancelled || reloadInterval < 0) {
        return
      }
      // Always keep at most one pending timer.
      clearTimeout(timer)
      timer = setTimeout(
        tick,
        pollingIntervalMs(reloadInterval, shortInterval, nTrialsRef.current)
      )
    }
    const tick = () => {
      if (cancelled) {
        return
      }
      // Do not poll while the tab is hidden. Polling resumes when it becomes visible.
      if (document.visibilityState === "hidden") {
        return
      }
      // The next request is scheduled only after the current one finishes, so slow
      // responses (e.g. a remote database) never pile up.
      actionRef.current.updateStudyDetail(studyId).finally(schedule)
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible" && reloadInterval >= 0) {
        clearTimeout(timer)
        tick()
      }
    }

    actionRef.current.updateStudyDetail(studyId).finally(schedule)
    document.addEventListener("visibilitychange", onVisibilityChange)
    return () => {
      cancelled = true
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", onVisibilityChange)
    }
  }, [studyId, reloadInterval, shortInterval])

  return studyDetail
}
