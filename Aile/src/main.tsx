import { StrictMode, Suspense, lazy, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import "./theme/fonts.css";
import { LocalApp } from "./local/LocalApp";
import { WorkspaceBoundary } from "./local/WorkspaceBoundary";
import { applyTheme, initialTheme, ThemeProvider } from "./theme/ThemeProvider";
import { applyFont, initialFont, FontProvider } from "./theme/FontProvider";

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Root element #root not found.");
applyTheme(initialTheme());
applyFont(initialFont());

const CloudWorkspace = lazy(() => import("./local/CloudWorkspace"));

function MobileEntry() {
  const [cloud, setCloud] = useState(false);
  return cloud ? (
    <WorkspaceBoundary onBack={() => setCloud(false)}>
      <Suspense fallback={<p className="msg msg-muted">Loading account workspace…</p>}>
        <CloudWorkspace onBack={() => setCloud(false)} />
      </Suspense>
    </WorkspaceBoundary>
  ) : <LocalApp onOpenAccount={() => setCloud(true)} />;
}

createRoot(rootEl).render(
  <StrictMode>
    <ThemeProvider><FontProvider><MobileEntry /></FontProvider></ThemeProvider>
  </StrictMode>
);
