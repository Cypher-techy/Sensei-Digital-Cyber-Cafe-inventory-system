/**
 * Design tokens for the Android app. Mirrors the web palette so a shop looks the
 * same on the counter laptop and the owner's phone.
 */
export const colors = {
  brand: {
    50: "#eef7f5",
    100: "#d6ebe6",
    200: "#aed8cf",
    300: "#7cbfb4",
    400: "#4ea295",
    500: "#2f8679",
    600: "#1f6f63",
    700: "#185850",
    800: "#14453f",
    900: "#0f3d3e",
  },
  background: "#f7faf9",
  surface: "#ffffff",
  surfaceMuted: "#f1f5f4",
  border: "#dfe7e5",
  text: "#13201e",
  textMuted: "#5c6f6b",
  inverse: "#ffffff",
  success: "#1c8552",
  successSoft: "#e6f5ec",
  warning: "#b45309",
  warningSoft: "#fdf3e3",
  danger: "#c0342b",
  dangerSoft: "#fdecea",
  info: "#1d6fa5",
  infoSoft: "#e8f2f9",
  shadow: "rgba(15, 61, 62, 0.12)",
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  pill: 999,
} as const;

export const typography = {
  title: { fontSize: 22, fontWeight: "700" as const, letterSpacing: -0.3 },
  heading: { fontSize: 17, fontWeight: "700" as const },
  body: { fontSize: 15, fontWeight: "400" as const },
  label: { fontSize: 13, fontWeight: "600" as const },
  caption: { fontSize: 12, fontWeight: "400" as const },
  mono: { fontSize: 13, fontVariant: ["tabular-nums" as const] },
};

export const shadow = {
  card: {
    shadowColor: "#0f3d3e",
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
} as const;
