import { createContext, useContext } from "react"

/** Re-reads the open study from the backend (used after edits). */
export const ReloadCtx = createContext<() => Promise<void>>(async () => {})
export const useReload = () => useContext(ReloadCtx)
