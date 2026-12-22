import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, loadEnv } from "vite"

// Point the dev server at a running optuna-dashboard, e.g.
//   OPTUNA_DASHBOARD_URL=http://127.0.0.1:8080 pnpm dev
// Without it, /api is not proxied and the app uses its embedded demo data.
export default defineConfig(({ mode }) => {
  const backend = loadEnv(mode, ".", "").OPTUNA_DASHBOARD_URL
  return {
    server: backend ? { proxy: { "/api": { target: backend, changeOrigin: true } } } : {},
    plugins: [react(), tailwindcss()],
    base: "./",
    build: {
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        // Two UIs over the same data layer: index.html and recorder.html.
        input: ["index.html", "recorder.html"],
        output: {
          manualChunks: { echarts: ["echarts"] },
        },
      },
    },
  }
})
