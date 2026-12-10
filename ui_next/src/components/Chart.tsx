import { BarChart, BoxplotChart, CustomChart, HeatmapChart, LineChart, ParallelChart, ScatterChart } from "echarts/charts"
import {
  BrushComponent,
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  MarkLineComponent,
  ParallelComponent,
  ToolboxComponent,
  TooltipComponent,
  VisualMapComponent,
} from "echarts/components"
import * as echarts from "echarts/core"
import { CanvasRenderer } from "echarts/renderers"
import { type CSSProperties, useEffect, useLayoutEffect, useRef } from "react"
import { type ThemeColors, themeColors, useThemeMode } from "../app/theme"

echarts.use([
  ScatterChart,
  LineChart,
  BarChart,
  HeatmapChart,
  ParallelChart,
  CustomChart,
  BoxplotChart,
  GridComponent,
  TooltipComponent,
  DataZoomComponent,
  BrushComponent,
  VisualMapComponent,
  LegendComponent,
  MarkLineComponent,
  MarkAreaComponent,
  ParallelComponent,
  ToolboxComponent,
  CanvasRenderer,
])

export type EChartsOption = echarts.EChartsCoreOption
export type ChartEvents = Record<string, (params: any, chart: echarts.ECharts) => void>

/**
 * Thin ECharts host: canvas rendering (fast with thousands of points),
 * resize-aware, theme-aware. `build` receives resolved theme colors and
 * returns the option; it is re-run whenever deps or the theme change.
 */
export function Chart({
  build,
  deps,
  events,
  style,
  className,
  onReady,
  afterSet,
}: {
  build: (c: ThemeColors) => EChartsOption
  deps: unknown[]
  events?: ChartEvents
  style?: CSSProperties
  className?: string
  onReady?: (chart: echarts.ECharts) => void
  /** runs after every redraw, e.g. to re-apply a saved brush selection */
  afterSet?: (chart: echarts.ECharts) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const chartRef = useRef<echarts.ECharts | null>(null)
  const eventsRef = useRef(events)
  eventsRef.current = events
  const mode = useThemeMode()

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const chart = echarts.init(el, undefined, { renderer: "canvas" })
    chartRef.current = chart
    const ro = new ResizeObserver(() => chart.resize({ animation: { duration: 0 } }))
    ro.observe(el)
    onReady?.(chart)
    return () => {
      ro.disconnect()
      chart.dispose()
      chartRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: deps are passed explicitly
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const c = themeColors()
    chart.setOption(withDefaults(build(c), c), { notMerge: true, lazyUpdate: !afterSet })
    afterSet?.(chart)
  }, [mode, ...deps])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !events) return
    const names = Object.keys(events)
    const handlers = names.map((n) => {
      const h = (p: unknown) => eventsRef.current?.[n]?.(p, chart)
      chart.on(n, h)
      return [n, h] as const
    })
    return () => {
      for (const [n, h] of handlers) chart.off(n, h)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events ? Object.keys(events).join() : ""])

  return <div ref={ref} className={className} style={{ width: "100%", height: "100%", ...style }} />
}

function withDefaults(o: EChartsOption, c: ThemeColors): EChartsOption {
  // Plain wheel scrolls the page; ctrl+wheel (also trackpad pinch) zooms.
  if (Array.isArray(o.dataZoom)) {
    o.dataZoom = o.dataZoom.map((z: Record<string, unknown>) =>
      z.type === "inside" ? { zoomOnMouseWheel: "ctrl", moveOnMouseWheel: false, preventDefaultMouseMove: false, ...z } : z,
    )
  }
  // Brushing is driven programmatically; never show the brush toolbox icons.
  if (o.brush) {
    o.brush = { toolbox: [], ...(o.brush as object) }
    o.toolbox = { show: false }
  }
  return {
    animationDuration: 250,
    animationDurationUpdate: 200,
    textStyle: { fontFamily: "Inter, system-ui, sans-serif", color: c.muted, fontSize: 11 },
    ...o,
    tooltip: {
      backgroundColor: c.surface,
      borderColor: c.lineStrong,
      borderWidth: 1,
      padding: [6, 10],
      textStyle: { color: c.fg, fontSize: 12 },
      extraCssText: "border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.25);",
      ...(o.tooltip as object),
    },
  }
}

/** Standard axis styling. */
export function axis(c: ThemeColors, extra: Record<string, unknown> = {}) {
  return {
    axisLine: { lineStyle: { color: c.lineStrong } },
    axisTick: { show: false },
    axisLabel: { color: c.faint, fontSize: 10, hideOverlap: true },
    splitLine: { lineStyle: { color: c.line, type: "dashed" as const } },
    nameTextStyle: { color: c.muted, fontSize: 11 },
    ...extra,
  }
}
