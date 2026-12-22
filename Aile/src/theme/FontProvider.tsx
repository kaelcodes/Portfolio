import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

const KEY = "aile-mobile-font-v1";
const fonts = [
  { id: "system", name: "System", family: "--font-system" },
  { id: "comic", name: "Comic Sans", family: "--font-comic" },
  { id: "times", name: "Times New Roman", family: "--font-times" },
  { id: "lora", name: "Lora", family: "--font-lora" },
  { id: "nunito", name: "Nunito", family: "--font-nunito" },
] as const;
type Font = typeof fonts[number]["id"];

export function initialFont(): Font {
  try {
    const saved = window.localStorage.getItem(KEY);
    return fonts.find(font => font.id === saved)?.id ?? "system";
  } catch {
    return "system";
  }
}

export function applyFont(font: Font) {
  document.documentElement.dataset.font = font;
}

const FontContext = createContext<{ font: Font; chooseFont: (font: Font) => void } | null>(null);

export function FontProvider({ children }: { children: ReactNode }) {
  const [font, setFont] = useState<Font>(initialFont);
  useEffect(() => {
    applyFont(font);
  }, [font]);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === KEY || event.key === null) setFont(initialFont());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  function chooseFont(next: Font) {
    try {
      window.localStorage.setItem(KEY, next);
    } catch {
      // Keep the selection for this session when storage is unavailable.
    }
    applyFont(next);
    setFont(next);
  }
  return <FontContext.Provider value={{ font, chooseFont }}>{children}</FontContext.Provider>;
}

export function FontPicker() {
  const context = useContext(FontContext);
  if (!context) throw new Error("FontPicker must be inside FontProvider.");
  const { font, chooseFont } = context;
  return (
    <fieldset className="font-picker">
      <legend>App font</legend>
      <p className="theme-description">Choose a style to preview it throughout Aile.</p>
      <div className="font-options">
        {fonts.map(option => (
          <label key={option.id} className={`font-option${font === option.id ? " is-selected" : ""}`}
            style={{ fontFamily: `var(${option.family})` }}>
            <input type="radio" name="app-font" value={option.id} checked={font === option.id}
              onChange={() => chooseFont(option.id)} />
            <span><strong>{option.name}</strong><small>Plan your day</small></span>
          </label>
        ))}
      </div>
      <p className="theme-description">Comic Neue and Tinos are used when Comic Sans or Times New Roman are unavailable.</p>
    </fieldset>
  );
}
