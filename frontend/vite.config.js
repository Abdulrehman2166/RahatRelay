import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cpSync } from "node:fs";
import { fileURLToPath } from "node:url";

const frontendDirectory = fileURLToPath(new URL(".", import.meta.url));
const resourcesWebDirectory = fileURLToPath(new URL("../src/main/resources/web", import.meta.url));
const classpathWebDirectory = fileURLToPath(new URL("../target/classes/web", import.meta.url));

// The Java server serves static files from the classpath root "/web" (== target/classes/web).
// After each production build, mirror the freshly emitted bundle into that directory so a
// running/relaunched server picks up the latest assets without a manual copy step.
function syncToClasspath() {
  return {
    name: "sync-web-to-classpath",
    apply: "build",
    closeBundle() {
      try {
        cpSync(resourcesWebDirectory, classpathWebDirectory, { recursive: true, force: true });
      } catch (error) {
        this.warn("Could not sync build to target/classes/web: " + error.message);
      }
    }
  };
}

export default defineConfig({
  root: frontendDirectory,
  base: "/",
  plugins: [react(), syncToClasspath()],
  server: {
    host: "127.0.0.1",
    proxy: {
      "/api": "http://127.0.0.1:8080"
    }
  },
  build: {
    // The Java server (com.rahatrelay.web.ApiServer) serves static files from the
    // classpath root "/web", so the React build IS the app served on port 8080.
    outDir: "../src/main/resources/web",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        codeSplitting: {
          groups: [
            { test: /node_modules[\\/]react(?:-dom)?[\\/]/, name: "vendor-react" },
            { test: /node_modules[\\/](?:framer-motion|motion)[\\/]/, name: "vendor-motion" },
            { test: /node_modules[\\/]@(?:animate-ui|base-ui)[\\/]/, name: "vendor-ui" }
          ]
        }
      }
    }
  }
});
