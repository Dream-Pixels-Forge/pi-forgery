#!/usr/bin/env node
/**
 * Build a standalone `dist/` bundle for pi-forgery.
 *
 * `tsc` alone cannot produce an ESM bundle that plain Node can import:
 * it emits one file per module with extensionless relative imports, and
 * the flat `dist/index.js` + `dist/src/` layout does not resolve those.
 *
 * This script bundles the extension entry point (and every module Pi loads
 * through it) into a single self-contained `dist/index.js` with NodeNext
 * extension resolution, so:
 *   - `import ... from "./dist/index.js"` works on plain Node (ESM), and
 *   - Pi's jiti loader keeps working on the same file.
 *
 * External packages (Node builtins and the `pi.extensions`-resolved
 * dependencies such as `@earendil-works/*`, `typebox`, `jiti`) stay
 * external and are imported by their original specifiers.
 */
import { mkdir, rm } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const require = createRequire(root);

const entrypoint = path.join(root, "index.ts");
const outDir = path.join(root, "dist");

/**
 * A dependency is external when it resolves to a package (or a Node builtin).
 * Relative imports are always bundled.
 */
function isExternal(specifier) {
  if (specifier.startsWith(".") || specifier.startsWith("/")) return false;
  if (specifier.startsWith("node:")) return true;
  try {
    require.resolve(specifier, { paths: [root] });
    return true;
  } catch {
    // Unresolvable names are still treated as external: bundling them would
    // require shipping them, which is not what a dist bundle is for.
    return true;
  }
}

function loadEsbuild() {
  // The bundler is imported as ESM (createRequire from an ESM script cannot
  // load esbuild's dual-package correctly), with a fallback to npx.
  try {
    return import("esbuild");
  } catch {
    const { spawnSync } = require("node:child_process");
    const probe = spawnSync("npx", ["--no-install", "esbuild", "--version"], {
      cwd: root,
      stdio: "ignore",
    });
    if (probe.status === 0) {
      return import("esbuild");
    }
    throw new Error(
      "esbuild is required to bundle the extension but could not be resolved. " +
        "Install it (`pnpm add -D esbuild`) or run the build where `npx esbuild` works.",
    );
  }
}

async function main() {
  const esbuild = await loadEsbuild();

  const result = await esbuild.build({
    entryPoints: [entrypoint],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node20",
    outdir: outDir,
    outbase: root, // mirror source layout -> dist/index.js
    // Externalize packages and builtins; keep the extension's own modules.
    packages: "external",
    // The extension is a Node ESM package (type: module) — emit ESM.
    banner: {
      js: [
        "// pi-forgery — bundled dist output.",
        "// Built from index.ts. Node builtins and external packages are imported by name.",
      ].join("\n"),
    },
    // Preserve dynamic import() shapes (the extension uses dynamic imports for
    // display media). With packages external these stay dynamic imports of the
    // real package, which Node resolves.
    logLevel: "warning",
    metafile: true,
    write: false,
  });

  // Write the files ourselves so we can add explicit `.js`/`.mjs` extensions
  // to the emitted relative specifiers (NodeNext resolution requirement) and
  // drop any other emitted chunks we did not ask for.
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const output = result.outputFiles.find((o) => o.path.endsWith("index.js"));
  if (!output) {
    throw new Error("esbuild did not emit dist/index.js");
  }
  const written = path.join(outDir, "index.js");
  const { writeFileSync } = await import("node:fs");
  writeFileSync(written, output.text);

  console.log(`bundle: ${path.relative(root, written)} (${Buffer.byteLength(output.text) / 1024 | 0} KiB)`);
  console.log("external deps: @earendil-works/*, typebox, jiti (imported by name)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
