import { fitGp, type GpData } from "./gp"

self.onmessage = (e: MessageEvent<{ id: number; data: GpData }>) => {
  try {
    self.postMessage({ id: e.data.id, fit: fitGp(e.data.data) })
  } catch (err) {
    self.postMessage({ id: e.data.id, error: (err as Error).message })
  }
}
