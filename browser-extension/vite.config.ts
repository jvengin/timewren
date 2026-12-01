import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build, defineConfig, type Plugin } from "vite";
import { viteStaticCopy } from "vite-plugin-static-copy";

/**
 * Content scripts er klassiske scripts og kan ikke importere delte chunks.
 * Gmail-scriptet bygges derfor for sig som én selvstændig IIFE (med sit eget
 * udsnit af i18n-laget: src/i18n/catalog-modules.gmail.ts), efter at
 * hovedbygget er færdigt.
 */
function gmailContentScript(outDir: string): Plugin {
  return {
    name: "timetrack-gmail-iife",
    apply: "build",
    async closeBundle() {
      await build({
        configFile: false,
        logLevel: "warn",
        resolve: {
          alias: [
            // Kun Gmail-scriptets navneområder, ikke hele kataloget i alle sprog.
            {
              find: /^\.\/catalog-modules$/,
              replacement: resolve(
                import.meta.dirname,
                "src/i18n/catalog-modules.gmail.ts",
              ),
            },
            { find: "@", replacement: resolve(import.meta.dirname, "src") },
          ],
        },
        build: {
          outDir,
          emptyOutDir: false,
          sourcemap: false,
          minify: true,
          lib: {
            entry: resolve(import.meta.dirname, "src/content/gmail.ts"),
            formats: ["iife"],
            name: "TimeTrackGmail",
            fileName: () => "gmail.js",
          },
        },
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const isFirefox = mode === "firefox";
  const outDir = isFirefox ? "dist-firefox" : "dist";

  return {
    plugins: [
      tailwindcss(),
      react(),
      gmailContentScript(resolve(import.meta.dirname, outDir)),
      viteStaticCopy({
        targets: [
          {
            src: isFirefox ? "manifest.firefox.json" : "manifest.json",
            dest: ".",
            rename: "manifest.json",
          },
          // public/icons reaches dist/icons through Vite's publicDir; no copy
          // target here (vite-plugin-static-copy 4 keeps the source path).
          {
            src: "_locales",
            dest: ".",
          },
        ],
      }),
    ],
    base: "./",
    build: {
      outDir,
      emptyOutDir: true,
      sourcemap: false,
      minify: true,
      rolldownOptions: {
        input: {
          popup: resolve(import.meta.dirname, "popup.html"),
          newtab: resolve(import.meta.dirname, "newtab.html"),
          background: resolve(import.meta.dirname, "src/background/index.ts"),
        },
        output: {
          entryFileNames: "[name].js",
          chunkFileNames: "chunks/[name].[hash].js",
          assetFileNames: "assets/[name].[ext]",
        },
      },
    },
    resolve: {
      alias: {
        "@": resolve(import.meta.dirname, "src"),
      },
    },
  };
});
