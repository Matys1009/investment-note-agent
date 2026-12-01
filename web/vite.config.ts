import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import basicSsl from "@vitejs/plugin-basic-ssl";
import { readFileSync } from "fs";
import { resolve, join } from "path";
import os from "os";

function findProjectRoot(): string {
  let dir = __dirname;
  while (dir !== "/") {
    const packageJson = resolve(dir, "package.json");
    try {
      readFileSync(packageJson);
      return dir;
    } catch {}
    const parent = resolve(dir, "..");
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("Could not find project root for web config");
}

function loadAppConfig(): {
  server?: { port?: number };
  web: { apiBaseUrl: string; devHost: string; devPort: number; https?: boolean };
} {
  const configPath = process.env.CONFIG_PATH ?? join(findProjectRoot(), "etc", "config.json");
  const raw = readFileSync(configPath, "utf-8");
  return JSON.parse(raw);
}

const config = loadAppConfig();
const isE2E = process.env.E2E === 'true';
const useHttps = !isE2E && config.web.https !== false;
const apiBaseUrl = isE2E ? '/api' : config.web.apiBaseUrl;
const proxyTarget = config.web.apiBaseUrl.startsWith('http')
  ? new URL(config.web.apiBaseUrl).origin
  : `http://127.0.0.1:${config.server?.port ?? 3000}`;

function printNetworkUrlsPlugin() {
  return {
    name: "print-network-urls",
    configureServer(server: import("vite").ViteDevServer) {
      server.httpServer?.on("listening", () => {
        const addr = server.httpServer?.address();
        if (!addr) return;
        const protocol = useHttps ? "https" : "http";
        const port = (addr as import("net").AddressInfo).port;
        const localUrl = `${protocol}://localhost:${port}/`;

        const networkInterfaces = os.networkInterfaces();
        let networkUrl: string | null = null;
        for (const name of Object.keys(networkInterfaces)) {
          if (Array.isArray(networkInterfaces[name])) {
            for (const iface of networkInterfaces[name] ?? []) {
              if (iface.family === "IPv4" && !iface.internal) {
                networkUrl = `${protocol}://${iface.address}:${port}/`;
                break;
              }
            }
            if (networkUrl) break;
          }
        }

        console.log("");
        console.log(`  ➜  Local:   ${localUrl}`);
        if (networkUrl) {
          console.log(`  ➜  Network: ${networkUrl}`);
        }
        console.log("");
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  root: __dirname,
  cacheDir: resolve(findProjectRoot(), "node_modules", ".vite", "web"),
  plugins: [
    ...(useHttps ? [react(), basicSsl()] : [react()]),
    printNetworkUrlsPlugin(),
  ],
  server: {
    host: config.web.devHost,
    port: config.web.devPort,
    strictPort: true,
    allowedHosts: true,
    proxy: {
      "/api": {
        target: proxyTarget,
        changeOrigin: true,
        ws: true,
      },
    },
  },
  define: {
    __API_BASE_URL__: JSON.stringify(apiBaseUrl),
  },
}));
