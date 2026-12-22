import { ACCENTS, ACCENT_HEX, applyAccent } from "../lib/accent";
import type { AccentColor } from "../types";
import type { PreferencesInput } from "../services/preferences";

export type LocalAccentColor = AccentColor | "cyan" | "yellow";
export type LocalPreferences = Omit<PreferencesInput, "accent_color"> & {
  accent_color: LocalAccentColor;
};

export const LOCAL_ACCENTS: LocalAccentColor[] = [...ACCENTS, "cyan", "yellow"];
export const LOCAL_ACCENT_HEX: Record<LocalAccentColor, string> = {
  ...ACCENT_HEX,
  cyan: "#06b6d4",
  yellow: "#facc15",
};

export function applyLocalAccent(accent: LocalAccentColor) {
  if (accent === "cyan" || accent === "yellow") {
    document.documentElement.style.setProperty("--accent", LOCAL_ACCENT_HEX[accent]);
    document.documentElement.style.setProperty("--accent-contrast", "#10141c");
  } else {
    applyAccent(accent);
  }
}
