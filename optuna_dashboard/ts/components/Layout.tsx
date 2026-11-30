import { Box, Typography } from "@mui/material"
import { FC, ReactNode } from "react"

export const PageContainer: FC<{ children: ReactNode }> = ({ children }) => (
  <Box
    component="div"
    sx={{
      display: "flex",
      flexDirection: "column",
      gap: 2,
      width: "100%",
      p: { xs: 1.5, md: 2 },
    }}
  >
    {children}
  </Box>
)

export const SectionTitle: FC<{ children: ReactNode }> = ({ children }) => (
  <Typography
    variant="subtitle2"
    color="text.secondary"
    sx={{
      textTransform: "uppercase",
      letterSpacing: "0.06em",
      mt: 1,
      mb: -1,
    }}
  >
    {children}
  </Typography>
)
