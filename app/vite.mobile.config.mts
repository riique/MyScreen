import { resolve } from "node:path";
import { defineConfig, mergeConfig } from "vite";
import base from "./vite.config.mts";

// A mesma interface do Windows, com a ponte do Android na frente. Sai direto
// nos assets do projeto em ../mobile/android, de onde o Gradle monta o APK.
export default mergeConfig(
  base,
  defineConfig({
    mode: "mobile",
    root: resolve(import.meta.dirname, "src/mobile"),
    publicDir: resolve(import.meta.dirname, "src/renderer/public"),
    build: {
      outDir: resolve(import.meta.dirname, "../mobile/android/app/src/main/assets/www"),
      // O WebView do Android se atualiza pela Play Store, também nos aparelhos antigos.
      target: "chrome120",
      rollupOptions: { input: { index: resolve(import.meta.dirname, "src/mobile/index.html") } },
    },
  }),
);
