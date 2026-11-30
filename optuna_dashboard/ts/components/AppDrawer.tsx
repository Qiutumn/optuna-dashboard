import AutoGraphIcon from "@mui/icons-material/AutoGraph"
import Brightness4Icon from "@mui/icons-material/Brightness4"
import Brightness7Icon from "@mui/icons-material/Brightness7"
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft"
import ChevronRightIcon from "@mui/icons-material/ChevronRight"
import RateReviewIcon from "@mui/icons-material/RateReview"
import RuleIcon from "@mui/icons-material/Rule"
import SettingsIcon from "@mui/icons-material/Settings"
import SyncIcon from "@mui/icons-material/Sync"
import SyncDisabledIcon from "@mui/icons-material/SyncDisabled"
import ViewListIcon from "@mui/icons-material/ViewList"
import MuiAppBar, { AppBarProps as MuiAppBarProps } from "@mui/material/AppBar"
import Box from "@mui/material/Box"
import Divider from "@mui/material/Divider"
import MuiDrawer from "@mui/material/Drawer"
import IconButton from "@mui/material/IconButton"
import List from "@mui/material/List"
import ListItem from "@mui/material/ListItem"
import ListItemButton from "@mui/material/ListItemButton"
import ListItemIcon from "@mui/material/ListItemIcon"
import ListItemText from "@mui/material/ListItemText"
import Modal from "@mui/material/Modal"
import Toolbar from "@mui/material/Toolbar"
import {
  CSSObject,
  SxProps,
  Theme,
  styled,
  useTheme,
} from "@mui/material/styles"
import { useAtom, useAtomValue } from "jotai"
import React, { FC } from "react"
import { Link, matchPath, useLocation } from "react-router-dom"
import {
  drawerOpenState,
  reloadIntervalState,
  studyDetailLoadingState,
  useStudyIsPreferential,
} from "../state"
import { Settings } from "./Settings"

import GitHubIcon from "@mui/icons-material/GitHub"
import HistoryIcon from "@mui/icons-material/History"
import HomeIcon from "@mui/icons-material/Home"
import MenuIcon from "@mui/icons-material/Menu"
import OpenInNewIcon from "@mui/icons-material/OpenInNew"
import QueryStatsIcon from "@mui/icons-material/QueryStats"
import TableChartIcon from "@mui/icons-material/TableChart"
import ThumbUpAltIcon from "@mui/icons-material/ThumbUpAlt"
import { Chip, Switch, Tooltip, Typography } from "@mui/material"
import { actionCreator } from "../action"
import { useConstants } from "../constantsProvider"

const drawerWidth = 224

const openedMixin = (theme: Theme): CSSObject => ({
  width: drawerWidth,
  transition: theme.transitions.create("width", {
    easing: theme.transitions.easing.sharp,
    duration: theme.transitions.duration.enteringScreen,
  }),
  overflowX: "hidden",
})

const closedMixin = (theme: Theme): CSSObject => ({
  transition: theme.transitions.create("width", {
    easing: theme.transitions.easing.sharp,
    duration: theme.transitions.duration.leavingScreen,
  }),
  overflowX: "hidden",
  width: `calc(${theme.spacing(7)} + 1px)`,
})

const DrawerHeader = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-end",
  padding: theme.spacing(0, 1),
  // necessary for content to be below app bar
  ...theme.mixins.toolbar,
}))

interface AppBarProps extends MuiAppBarProps {
  open?: boolean
}

const AppBar = styled(MuiAppBar, {
  shouldForwardProp: (prop) => prop !== "open",
})<AppBarProps>(({ theme, open }) => ({
  zIndex: theme.zIndex.drawer + 1,
  transition: theme.transitions.create(["width", "margin"], {
    easing: theme.transitions.easing.sharp,
    duration: theme.transitions.duration.leavingScreen,
  }),
  ...(open && {
    marginLeft: drawerWidth,
    width: `calc(100% - ${drawerWidth}px)`,
    transition: theme.transitions.create(["width", "margin"], {
      easing: theme.transitions.easing.sharp,
      duration: theme.transitions.duration.enteringScreen,
    }),
  }),
}))

const Drawer = styled(MuiDrawer, {
  shouldForwardProp: (prop) => prop !== "open",
})(({ theme, open }) => ({
  width: drawerWidth,
  flexShrink: 0,
  whiteSpace: "nowrap",
  boxSizing: "border-box",
  ...(open && {
    ...openedMixin(theme),
    "& .MuiDrawer-paper": openedMixin(theme),
  }),
  ...(!open && {
    ...closedMixin(theme),
    "& .MuiDrawer-paper": closedMixin(theme),
  }),
}))

type NavItem = {
  key: string
  label: string
  icon: React.ReactNode
  to: string
  pattern: string
}

export const AppDrawer: FC<{
  studyId?: number
  toggleColorMode: () => void
  toolbar: React.ReactNode
  children?: React.ReactNode
}> = ({ studyId, toggleColorMode, toolbar, children }) => {
  const { color_mode, url_prefix } = useConstants()

  const theme = useTheme()
  const constants = useConstants()
  const action = actionCreator()
  const [open, setOpen] = useAtom(drawerOpenState)
  const { pathname } = useLocation()
  const reloadInterval = useAtomValue(reloadIntervalState)
  const loadingByStudy = useAtomValue(studyDetailLoadingState)
  const isPreferential = useStudyIsPreferential(studyId ?? -1)
  const isSyncing = studyId !== undefined && !!loadingByStudy[studyId]

  const mainSx: SxProps = {
    flexGrow: 1,
    minWidth: 0,
  }
  if (constants.environment === "jupyterlab") {
    // 100vh - (the height of Optuna Dashboard toolbar) - (the height of JupyterLab toolbar)
    mainSx.height = `calc(100vh - ${theme.mixins.toolbar.minHeight}px - 29px)`
    mainSx.overflow = "auto"
  }

  const [settingOpen, setSettingOpen] = React.useState(false)

  const studyBase = `${url_prefix}/studies/${studyId}`
  const navItems: NavItem[] = [
    {
      key: "History",
      label: isPreferential ? "Feedback Preference" : "Overview",
      icon: isPreferential ? <ThumbUpAltIcon /> : <AutoGraphIcon />,
      to: studyBase,
      pattern: `${url_prefix}/studies/:studyId`,
    },
    ...(isPreferential
      ? [
          {
            key: "PreferenceHistory",
            label: "Preferences (History)",
            icon: <HistoryIcon />,
            to: `${studyBase}/preference-history`,
            pattern: `${url_prefix}/studies/:studyId/preference-history`,
          },
        ]
      : []),
    {
      key: "Analytics",
      label: "Analytics",
      icon: <QueryStatsIcon />,
      to: `${studyBase}/analytics`,
      pattern: `${url_prefix}/studies/:studyId/analytics`,
    },
    {
      key: "TableList",
      label: "Trials (List)",
      icon: <ViewListIcon />,
      to: `${studyBase}/trials`,
      pattern: `${url_prefix}/studies/:studyId/trials`,
    },
    {
      key: "TrialTable",
      label: "Trials (Table)",
      icon: <TableChartIcon />,
      to: `${studyBase}/trialTable`,
      pattern: `${url_prefix}/studies/:studyId/trialTable`,
    },
    {
      key: "TrialSelection",
      label: "Smart Selection",
      icon: <RuleIcon />,
      to: `${studyBase}/smartSelection`,
      pattern: `${url_prefix}/studies/:studyId/smartSelection`,
    },
    {
      key: "Note",
      label: "Note",
      icon: <RateReviewIcon />,
      to: `${studyBase}/note`,
      pattern: `${url_prefix}/studies/:studyId/note`,
    },
  ]

  const itemSx = {
    minHeight: 38,
    my: 0.25,
    mx: 1,
    px: 1.25,
    justifyContent: open ? "initial" : "center",
  }
  const iconSx = {
    minWidth: 0,
    mr: open ? 1.5 : "auto",
    justifyContent: "center",
    "& svg": { fontSize: 20 },
  }
  const textSx = { opacity: open ? 1 : 0, whiteSpace: "nowrap" }
  const trailingSx = { display: open ? "inherit" : "none" }

  const navButton = (item: {
    key: string
    label: string
    icon: React.ReactNode
    selected?: boolean
    trailing?: React.ReactNode
    linkProps?: Record<string, unknown>
    onClick?: () => void
  }) => (
    <ListItem key={item.key} disablePadding sx={{ display: "block" }}>
      <Tooltip title={open ? "" : item.label} placement="right">
        <ListItemButton
          {...(item.linkProps ?? {})}
          onClick={item.onClick}
          selected={item.selected}
          sx={itemSx}
        >
          <ListItemIcon sx={iconSx}>{item.icon}</ListItemIcon>
          <ListItemText primary={item.label} sx={textSx} />
          {item.trailing !== undefined && (
            <Box component="span" sx={trailingSx}>
              {item.trailing}
            </Box>
          )}
        </ListItemButton>
      </Tooltip>
    </ListItem>
  )

  return (
    <Box component="div" sx={{ display: "flex", width: "100%" }}>
      <AppBar position="fixed" open={open}>
        <Toolbar sx={{ gap: 1 }}>
          <IconButton
            color="inherit"
            aria-label="open drawer"
            onClick={() => setOpen(true)}
            edge="start"
            sx={{
              marginRight: 1,
              ...(open && { display: "none" }),
            }}
          >
            <MenuIcon fontSize="small" />
          </IconButton>
          <Box
            component="div"
            sx={{
              display: "flex",
              alignItems: "center",
              minWidth: 0,
              flexGrow: 1,
            }}
          >
            {toolbar}
          </Box>
          {studyId !== undefined && (
            <Tooltip
              title={
                reloadInterval === -1
                  ? "Live update is off"
                  : isSyncing
                    ? "Syncing…"
                    : "Live update is on"
              }
            >
              <Chip
                size="small"
                variant="outlined"
                onClick={() =>
                  action.saveReloadInterval(reloadInterval === -1 ? 10 : -1)
                }
                icon={
                  <Box
                    component="span"
                    sx={{
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      ml: "8px !important",
                      backgroundColor:
                        reloadInterval === -1
                          ? theme.palette.text.disabled
                          : theme.palette.success.main,
                      animation:
                        reloadInterval !== -1 && isSyncing
                          ? "optuna-pulse 1s ease-in-out infinite"
                          : "none",
                      "@keyframes optuna-pulse": {
                        "0%, 100%": { opacity: 1 },
                        "50%": { opacity: 0.25 },
                      },
                    }}
                  />
                }
                label={reloadInterval === -1 ? "Paused" : "Live"}
              />
            </Tooltip>
          )}
        </Toolbar>
      </AppBar>
      <Drawer variant="permanent" open={open}>
        <DrawerHeader
          sx={{ justifyContent: open ? "space-between" : "center" }}
        >
          {open && (
            <Box
              component={Link}
              to={`${url_prefix}/`}
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 1,
                pl: 1,
                color: "text.primary",
                textDecoration: "none",
              }}
            >
              <OptunaMark />
              <Typography sx={{ fontWeight: 700, fontSize: "0.95rem" }}>
                Optuna Dashboard
              </Typography>
            </Box>
          )}
          <IconButton onClick={() => setOpen(!open)}>
            {open ? (
              <ChevronLeftIcon fontSize="small" />
            ) : (
              <ChevronRightIcon fontSize="small" />
            )}
          </IconButton>
        </DrawerHeader>
        <Divider />
        <List dense sx={{ py: 1 }}>
          {navButton({
            key: "Studies",
            label: "All studies",
            icon: <HomeIcon />,
            selected: pathname === `${url_prefix}/` || pathname === url_prefix,
            linkProps: { component: Link, to: `${url_prefix}/` },
          })}
        </List>
        {studyId !== undefined &&
          pathname.startsWith(`${url_prefix}/studies/`) && (
            <>
              <Divider />
              {open && (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{
                    px: 2.25,
                    pt: 1.5,
                    fontWeight: 600,
                    letterSpacing: "0.05em",
                    textTransform: "uppercase",
                  }}
                >
                  Study
                </Typography>
              )}
              <List dense sx={{ py: 0.5 }}>
                {navItems.map((item) =>
                  navButton({
                    key: item.key,
                    label: item.label,
                    icon: item.icon,
                    selected: matchPath(item.pattern, pathname) !== null,
                    linkProps: { component: Link, to: item.to },
                  })
                )}
              </List>
            </>
          )}
        <Box component="div" sx={{ flexGrow: 1 }} />
        <Divider />
        <List dense sx={{ py: 1 }}>
          {studyId !== undefined &&
            navButton({
              key: "LiveUpdate",
              label: "Live Update",
              icon: reloadInterval === -1 ? <SyncDisabledIcon /> : <SyncIcon />,
              onClick: () =>
                action.saveReloadInterval(reloadInterval === -1 ? 10 : -1),
              trailing: (
                <Switch
                  edge="end"
                  checked={reloadInterval !== -1}
                  inputProps={{
                    "aria-labelledby": "switch-list-label-live-update",
                  }}
                />
              ),
            })}
          {navButton({
            key: "Settings",
            label: "Settings",
            icon: <SettingsIcon />,
            onClick: () => setSettingOpen(true),
          })}
          {color_mode === undefined &&
            navButton({
              key: "DarkMode",
              label: "Dark Mode",
              icon:
                theme.palette.mode === "dark" ? (
                  <Brightness4Icon />
                ) : (
                  <Brightness7Icon />
                ),
              onClick: () => toggleColorMode(),
              trailing: (
                <Switch
                  edge="end"
                  checked={theme.palette.mode === "dark"}
                  inputProps={{
                    "aria-labelledby": "switch-list-label-dark-mode",
                  }}
                />
              ),
            })}
          {navButton({
            key: "Feedback",
            label: "Send Feedback",
            icon: <GitHubIcon />,
            linkProps: {
              component: "a",
              target: "_blank",
              href: "https://github.com/optuna/optuna-dashboard/discussions/new/choose",
            },
            trailing: <OpenInNewIcon sx={{ fontSize: 14 }} />,
          })}
        </List>
        <Modal
          open={settingOpen}
          onClose={() => setSettingOpen(false)}
          aria-labelledby="modal-modal-title"
          aria-describedby="modal-modal-description"
        >
          <Box
            component="div"
            sx={{
              position: "absolute",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              overflow: "auto",
              width: "min(600px, 94vw)",
              maxHeight: "86vh",
              bgcolor: "background.paper",
              borderRadius: 3,
              border: `1px solid ${theme.palette.divider}`,
            }}
          >
            <Settings handleClose={() => setSettingOpen(false)} />
          </Box>
        </Modal>
      </Drawer>
      <Box component="main" sx={mainSx}>
        <DrawerHeader />
        {children || null}
      </Box>
    </Box>
  )
}

const OptunaMark: FC = () => (
  <svg width="22" height="22" viewBox="0 0 221 210" aria-hidden="true">
    <path
      fill="rgb(6, 71, 135)"
      d="M104.5.6c-31.2 4.6-55 16.5-74.5 37A107.3 107.3 0 0 0 3.2 84.9a78.4 78.4 0 0 0-2.6 24.6c0 12.5.3 16.4 2.2 23.5a114.2 114.2 0 0 0 19.5 38 114 114 0 0 0 103.3 37.5 111.6 111.6 0 0 0 83.1-63.1 100.3 100.3 0 0 0 11-44.9c.4-11.5.1-15.7-1.5-23.5a85.3 85.3 0 0 0-25.1-47.1 98 98 0 0 0-49.4-27c-8-2-31.9-3.4-39.2-2.3z"
    />
    <path
      fill="rgb(39, 126, 170)"
      d="M96 57.6a58.6 58.6 0 0 0-40 35 43 43 0 0 0 1.6 30.4 62.8 62.8 0 0 0 20.2 22.6 70.7 70.7 0 0 0 28.8 10c34.6 3.2 64.7-28.1 58-60.4a50 50 0 0 0-37.3-37.7c-7.2-1.9-24-1.8-31.3.1z"
    />
    <path
      fill="rgb(150, 205, 225)"
      d="M109.5 86.9c-12.1 3-20.9 13.7-19.1 23.4 2.6 14.1 25 17.3 37.4 5.4 4.5-4.3 6.4-8.1 6.4-13.1.2-11.4-11.6-18.8-24.7-15.7z"
    />
  </svg>
)
