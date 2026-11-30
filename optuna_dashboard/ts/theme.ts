import { Theme, alpha, createTheme } from "@mui/material/styles"

// A compact, flat theme. Smaller controls and tighter spacing increase information density,
// subtle borders replace drop shadows, and colors are tuned for both light and dark mode.

const fontFamily = [
  "Inter",
  "-apple-system",
  "BlinkMacSystemFont",
  '"Segoe UI"',
  "Roboto",
  '"Helvetica Neue"',
  "Arial",
  "sans-serif",
].join(",")

export const monoFontFamily = [
  '"JetBrains Mono"',
  '"SFMono-Regular"',
  "Menlo",
  "Consolas",
  "monospace",
].join(",")

export const createAppTheme = (mode: "light" | "dark"): Theme => {
  const isDark = mode === "dark"
  const primary = isDark ? "#8b9cff" : "#3f51e0"
  const divider = isDark ? "rgba(255,255,255,0.09)" : "rgba(15,23,42,0.09)"
  const paper = isDark ? "#161a22" : "#ffffff"
  const background = isDark ? "#0e1117" : "#f5f6f8"

  const base = createTheme({
    palette: {
      mode,
      primary: { main: primary },
      secondary: { main: isDark ? "#f472b6" : "#db2777" },
      success: { main: isDark ? "#4ade80" : "#16a34a" },
      warning: { main: isDark ? "#fbbf24" : "#d97706" },
      error: { main: isDark ? "#f87171" : "#dc2626" },
      info: { main: isDark ? "#60a5fa" : "#2563eb" },
      background: { default: background, paper },
      divider,
      text: isDark
        ? { primary: "#e6e8ee", secondary: "#9aa3b2" }
        : { primary: "#0f172a", secondary: "#5b6473" },
    },
    shape: { borderRadius: 8 },
    spacing: 8,
    typography: {
      fontFamily,
      fontSize: 13,
      h4: { fontSize: "1.5rem", fontWeight: 650, letterSpacing: "-0.01em" },
      h5: { fontSize: "1.15rem", fontWeight: 650, letterSpacing: "-0.01em" },
      h6: { fontSize: "0.98rem", fontWeight: 650 },
      subtitle1: { fontSize: "0.9rem" },
      subtitle2: { fontSize: "0.8rem", fontWeight: 600 },
      body1: { fontSize: "0.875rem" },
      body2: { fontSize: "0.8125rem" },
      caption: { fontSize: "0.72rem" },
      button: { textTransform: "none", fontWeight: 550 },
    },
    mixins: {
      toolbar: { minHeight: 52 },
    },
  })

  return createTheme(base, {
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          body: {
            backgroundColor: background,
            WebkitFontSmoothing: "antialiased",
          },
          "*::-webkit-scrollbar": { width: 10, height: 10 },
          "*::-webkit-scrollbar-thumb": {
            backgroundColor: isDark
              ? "rgba(255,255,255,0.14)"
              : "rgba(15,23,42,0.18)",
            borderRadius: 8,
            border: `2px solid ${paper}`,
          },
          "*::-webkit-scrollbar-track": { backgroundColor: "transparent" },
        },
      },
      MuiPaper: {
        defaultProps: { elevation: 0 },
        styleOverrides: { root: { backgroundImage: "none" } },
      },
      MuiCard: {
        defaultProps: { variant: "outlined" },
        styleOverrides: {
          root: {
            borderColor: divider,
            borderRadius: 10,
          },
        },
      },
      MuiCardContent: {
        styleOverrides: {
          root: {
            padding: base.spacing(1.5, 2),
            "&:last-child": { paddingBottom: base.spacing(1.5) },
          },
        },
      },
      MuiAppBar: {
        defaultProps: { elevation: 0, color: "inherit" },
        styleOverrides: {
          root: {
            backgroundColor: alpha(paper, 0.85),
            backdropFilter: "saturate(180%) blur(8px)",
            borderBottom: `1px solid ${divider}`,
          },
        },
      },
      MuiToolbar: {
        styleOverrides: {
          root: {
            minHeight: "52px !important",
          },
        },
      },
      MuiDrawer: {
        styleOverrides: {
          paper: {
            backgroundColor: paper,
            borderRight: `1px solid ${divider}`,
          },
        },
      },
      MuiButton: {
        defaultProps: { size: "small", disableElevation: true },
        styleOverrides: {
          root: { borderRadius: 7, paddingLeft: 12, paddingRight: 12 },
        },
      },
      MuiIconButton: { defaultProps: { size: "small" } },
      MuiToggleButton: {
        defaultProps: { size: "small" },
        styleOverrides: { root: { textTransform: "none" } },
      },
      MuiTextField: { defaultProps: { size: "small" } },
      MuiFormControl: { defaultProps: { size: "small" } },
      MuiSelect: { defaultProps: { size: "small" } },
      MuiAutocomplete: { defaultProps: { size: "small" } },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 7,
            backgroundColor: isDark ? "rgba(255,255,255,0.02)" : paper,
          },
          notchedOutline: { borderColor: divider },
        },
      },
      MuiSwitch: { defaultProps: { size: "small" } },
      MuiCheckbox: { defaultProps: { size: "small" } },
      MuiRadio: { defaultProps: { size: "small" } },
      MuiChip: {
        defaultProps: { size: "small" },
        styleOverrides: { root: { borderRadius: 6, fontWeight: 500 } },
      },
      MuiTable: { defaultProps: { size: "small" } },
      MuiTableCell: {
        styleOverrides: {
          root: {
            borderBottomColor: divider,
            padding: "5px 10px",
          },
          head: {
            fontWeight: 600,
            color: base.palette.text.secondary,
            fontSize: "0.75rem",
            whiteSpace: "nowrap",
          },
        },
      },
      MuiTableRow: {
        styleOverrides: {
          root: {
            "&.MuiTableRow-hover:hover": {
              backgroundColor: alpha(primary, isDark ? 0.08 : 0.04),
            },
          },
        },
      },
      MuiListItemButton: {
        styleOverrides: {
          root: {
            borderRadius: 7,
            "&.Mui-selected": {
              backgroundColor: alpha(primary, isDark ? 0.16 : 0.1),
              color: primary,
              "& .MuiListItemIcon-root": { color: primary },
            },
          },
        },
      },
      MuiListItemIcon: {
        styleOverrides: { root: { minWidth: 34 } },
      },
      MuiListItemText: {
        styleOverrides: { primary: { fontSize: "0.85rem", fontWeight: 500 } },
      },
      MuiTooltip: {
        defaultProps: { arrow: true },
        styleOverrides: { tooltip: { fontSize: "0.75rem" } },
      },
      MuiTab: {
        styleOverrides: {
          root: { textTransform: "none", minHeight: 40, fontWeight: 550 },
        },
      },
      MuiTabs: { styleOverrides: { root: { minHeight: 40 } } },
      MuiDialog: {
        styleOverrides: { paper: { borderRadius: 12 } },
      },
      MuiDivider: { styleOverrides: { root: { borderColor: divider } } },
      MuiAlert: { styleOverrides: { root: { borderRadius: 8 } } },
    },
  })
}
