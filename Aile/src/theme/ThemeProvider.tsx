import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

type Theme = "light" | "dark";
const KEY = "aile-mobile-theme-v1";

function storedTheme(): Theme | null {
  try {
    const value = window.localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
}

function systemTheme(): Theme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function initialTheme(): Theme {
  return storedTheme() ?? systemTheme();
}

export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
}

const ThemeContext = createContext<{ theme: Theme; chooseTheme: (theme: Theme) => void } | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(initialTheme);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystemChange = () => {
      if (!storedTheme()) setTheme(systemTheme());
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === KEY || event.key === null) setTheme(initialTheme());
    };
    media.addEventListener("change", onSystemChange);
    window.addEventListener("storage", onStorage);
    return () => {
      media.removeEventListener("change", onSystemChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  function chooseTheme(next: Theme) {
    try {
      window.localStorage.setItem(KEY, next);
    } catch {
      // The selection still works for this session if storage is unavailable.
    }
    applyTheme(next);
    setTheme(next);
  }

  return <ThemeContext.Provider value={{ theme, chooseTheme }}>{children}</ThemeContext.Provider>;
}

export function ThemeToggle() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("ThemeToggle must be inside ThemeProvider.");
  const { theme, chooseTheme } = context;
  return (
    <label className="theme-setting">
      <span>
        <strong>Dark mode</strong>
        <span className="theme-description">Changes the appearance on this device.</span>
      </span>
      <input className="theme-switch" type="checkbox" role="switch" checked={theme === "dark"}
        onChange={event => chooseTheme(event.target.checked ? "dark" : "light")} />
    </label>
  );
}
