import "./styles/globals.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { bootTheme } from "./lib/theme";
import { watchWindowVisible } from "./lib/windowVisible";
import { desktopPlatform, loadServerUrl, PlatformProvider } from "./platform";

bootTheme();
watchWindowVisible();
void loadServerUrl().finally(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <PlatformProvider value={desktopPlatform}>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </PlatformProvider>
    </StrictMode>,
  );
});
