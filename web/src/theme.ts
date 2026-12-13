/**
 * Chart colors by role, light and dark (the dataviz reference palette; validated with its script).
 * Charts read this object; the page itself uses the same values as CSS custom properties in styles.css.
 */
import { useEffect, useState } from "react";

export interface ChartTheme {
  mode: "light" | "dark";
  surface: string;
  text: string;
  textSecondary: string;
  grid: string;
  axis: string;
  /** Categorical slots 1 and 2: base and scenario. */
  series1: string;
  series2: string;
  /** Diverging poles: profit up (cost down) and profit down (cost up). */
  up: string;
  down: string;
  /** Totals in a bridge. */
  neutral: string;
}

export const LIGHT: ChartTheme = {
  mode: "light", surface: "#ffffff", text: "#191919", textSecondary: "#666666", grid: "#e7e7e7", axis: "#c2c2c2",
  series1: "#257de0", series2: "#f47230", up: "#257de0", down: "#ec4647", neutral: "#8a8a8a",
};

export const DARK: ChartTheme = {
  mode: "dark", surface: "#191919", text: "#efefef", textSecondary: "#9c9c9c", grid: "#303030", axis: "#474747",
  series1: "#338ced", series2: "#e76624", up: "#338ced", down: "#eb6263", neutral: "#b0b0b0",
};

/** True while the viewport is narrow (phones): charts give labels less room. */
export function useNarrow(query = "(max-width: 640px)"): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setNarrow(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return narrow;
}

export type ThemeChoice = "system" | "light" | "dark";

const media = () => window.matchMedia("(prefers-color-scheme: dark)");

/** The selected theme: the viewer's choice, or the operating system's setting. */
export function useTheme(): [ChartTheme, ThemeChoice, (c: ThemeChoice) => void] {
  const [choice, setChoice] = useState<ThemeChoice>(() => (localStorage.getItem("theme") as ThemeChoice | null) ?? "system");
  const [osDark, setOsDark] = useState(() => media().matches);
  useEffect(() => {
    const m = media();
    const on = () => setOsDark(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  useEffect(() => {
    if (choice === "system") {
      localStorage.removeItem("theme");
      delete document.documentElement.dataset.theme;
    } else {
      localStorage.setItem("theme", choice);
      document.documentElement.dataset.theme = choice;
    }
  }, [choice]);
  const dark = choice === "dark" || (choice === "system" && osDark);
  return [dark ? DARK : LIGHT, choice, setChoice];
}
