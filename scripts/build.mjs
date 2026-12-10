import { execFileSync } from "node:child_process";
import { copyFileSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const distDir = resolve(rootDir, "dist");
const tscBin = resolve(rootDir, "node_modules", "typescript", "bin", "tsc");

const ENTRY_POINTS = [
  { name: "index", source: resolve(rootDir, "src", "index.ts"), platform: "neutral" },
  { name: "preview", source: resolve(rootDir, "src", "preview.ts"), platform: "browser" },
  { name: "manager", source: resolve(rootDir, "src", "manager.ts"), platform: "browser" },
  { name: "preset", source: resolve(rootDir, "src", "preset.ts"), platform: "node" },
];

rmSync(distDir, { recursive: true, force: true });

// 1. Emit TypeScript declaration files (.d.ts)
execFileSync(process.execPath, [tscBin, "-p", resolve(rootDir, "tsconfig.build.json")], {
  cwd: rootDir,
  stdio: "inherit",
});

// 2. Bundle ESM (.mjs) and CJS (.cjs) entrypoints via esbuild (zero source maps)
for (const entry of ENTRY_POINTS) {
  const shared = {
    entryPoints: [entry.source],
    bundle: true,
    target: "es2022",
    platform: entry.platform,
    sourcemap: false,
    minify: false,
    keepNames: true,
    legalComments: "none",
    external: entry.platform === "node" ? ["node:path", "node:url", "path"] : [],
  };

  await build({
    ...shared,
    format: "esm",
    outfile: resolve(distDir, `${entry.name}.mjs`),
  });

  await build({
    ...shared,
    format: "cjs",
    outfile: resolve(distDir, `${entry.name}.cjs`),
    ...(entry.name === "preset" ? { define: { "import.meta.url": '""' } } : {}),
  });
}

// 3. Emit matching .d.mts (ESM) and .d.cts (CJS) declarations for strict Node16/NodeNext resolution
function mirrorDeclarations(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, item.name);
    if (item.isDirectory()) {
      mirrorDeclarations(fullPath);
    } else if (item.name.endsWith(".d.ts")) {
      const basePath = fullPath.slice(0, -".d.ts".length);
      const original = readFileSync(fullPath, "utf8");

      const mtsPath = `${basePath}.d.mts`;
      const mtsContent = original.replace(
        /((?:from\s+|import\()["']\.[^"']+)\.js(["'])/g,
        "$1.mjs$2",
      );
      if (mtsContent === original) {
        copyFileSync(fullPath, mtsPath);
      } else {
        writeFileSync(mtsPath, mtsContent, "utf8");
      }

      const ctsPath = `${basePath}.d.cts`;
      const ctsContent = original.replace(
        /((?:from\s+|import\()["']\.[^"']+)\.js(["'])/g,
        "$1.cjs$2",
      );
      if (ctsContent === original) {
        copyFileSync(fullPath, ctsPath);
      } else {
        writeFileSync(ctsPath, ctsContent, "utf8");
      }
    }
  }
}

mirrorDeclarations(distDir);

// 4. Verify dist/ cleanliness: zero source maps and zero node:* imports in browser entries
function assertDistClean(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, item.name);
    if (item.isDirectory()) {
      assertDistClean(fullPath);
    } else if (item.name.endsWith(".map")) {
      throw new Error(`Unexpected source map file in dist/: ${fullPath}`);
    }
  }
}

assertDistClean(distDir);

for (const browserEntry of ["manager.cjs", "manager.mjs", "preview.cjs", "preview.mjs"]) {
  const code = readFileSync(resolve(distDir, browserEntry), "utf8");
  if (/(?:from\s+["']node:|require\(["']node:)/.test(code)) {
    throw new Error(`Browser entry ${browserEntry} must not statically import node:* built-ins.`);
  }
}
