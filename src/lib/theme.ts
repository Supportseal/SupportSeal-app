const TOKEN_KEYS = [
  "primary",
  "primary-dark",
  "primary-light",
  "success",
  "danger",
  "warning",
  "info",
  "secondary",
  "heading",
  "body",
  "muted",
  "border",
  "surface",
  "body-bg",
] as const;

export type ThemeColorKey = (typeof TOKEN_KEYS)[number];

export type ThemeColors = Record<ThemeColorKey, string>;

const FALLBACK: ThemeColors = {
  primary: "#b93a22",
  "primary-dark": "#9e301b",
  "primary-light": "#ea5a3f",
  success: "#1e7b34",
  danger: "#b0174a",
  warning: "#8f5500",
  info: "#0e6ba0",
  secondary: "#626a6f",
  heading: "#16191b",
  body: "#464c50",
  muted: "#626a6f",
  border: "#e0e3e5",
  surface: "#ffffff",
  "body-bg": "#f6f7f7",
};

export function readCssVar(name: string, fallback = ""): string {
  if (typeof window === "undefined") return fallback;
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  return value || fallback;
}

export function readThemeColors(): ThemeColors {
  return TOKEN_KEYS.reduce((acc, key) => {
    acc[key] = readCssVar(`--vx-${key}`, FALLBACK[key]);
    return acc;
  }, {} as ThemeColors);
}
