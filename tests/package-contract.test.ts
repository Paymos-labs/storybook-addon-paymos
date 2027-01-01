import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

describe("Storybook Integration Catalog & package distribution contract", () => {
  const pkg = JSON.parse(readFileSync(resolve(rootDir, "package.json"), "utf8")) as {
    name: string;
    version: string;
    description: string;
    author: string;
    license: string;
    homepage: string;
    repository: { type: string; url: string };
    bugs: { url: string };
    keywords: string[];
    storybook: {
      displayName: string;
      icon: string;
      supportedFrameworks: string[];
    };
    main: string;
    module: string;
    types: string;
    exports: Record<string, unknown>;
    files: string[];
    dependencies: Record<string, string>;
    peerDependencies: Record<string, string>;
    peerDependenciesMeta: Record<string, { optional?: boolean }>;
  };

  it("satisfies Storybook Integration Catalog metadata, keyword order, and PNG icon URL", () => {
    expect(pkg.name).toBe("storybook-addon-paymos");
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.license).toBe("MIT");
    expect(pkg.author).toBe("Paymos Labs <support@paymos.io>");
    expect(pkg.homepage).toBe("https://paymos.io/docs/overview");
    expect(pkg.repository.url).toBe("https://github.com/Paymos-labs/storybook-addon-paymos");
    expect(pkg.bugs.url).toBe("https://github.com/Paymos-labs/storybook-addon-paymos/issues");

    expect(pkg.keywords[0]).toBe("storybook-addon");
    expect(pkg.storybook.displayName).toBe("Paymos");
    expect(pkg.storybook.icon).toBe(
      "https://raw.githubusercontent.com/Paymos-labs/storybook-addon-paymos/main/assets/icon.png",
    );
    expect(pkg.storybook.icon.endsWith(".png")).toBe(true);
    expect(pkg.storybook.supportedFrameworks).toEqual([
      "react",
      "vue",
      "angular",
      "web-components",
      "html",
      "svelte",
      "preact",
    ]);
  });

  it("declares zero runtime deps, optional Storybook 8-11 peer, ./preset.js export, and .d.mts/.d.cts types", () => {
    expect(pkg.dependencies).toEqual({});
    expect(pkg.peerDependencies.storybook).toContain("^8.0.0");
    expect(pkg.peerDependencies.storybook).toContain("^9.0.0");
    expect(pkg.peerDependencies.storybook).toContain("^10.0.0");
    expect(pkg.peerDependencies.storybook).toContain("^11.0.0-0");
    expect(pkg.peerDependenciesMeta.storybook?.optional).toBe(true);
    expect(pkg.peerDependenciesMeta.react?.optional).toBe(true);

    expect(pkg.exports["./preset.js"]).toBe("./preset.js");
    for (const key of [".", "./preset", "./manager", "./preview"]) {
      const entry = pkg.exports[key] as {
        import: { types: string; default: string };
        require: { types: string; default: string };
      };
      expect(entry.import.types.endsWith(".d.mts")).toBe(true);
      expect(entry.import.default.endsWith(".mjs")).toBe(true);
      expect(entry.require.types.endsWith(".d.cts")).toBe(true);
      expect(entry.require.default.endsWith(".cjs")).toBe(true);
    }

    expect(pkg.files).toEqual(["dist", "preset.js", "assets/icon.png", "README.md", "LICENSE"]);
    expect(pkg.description).not.toMatch(/0\.5%|0% on TRON/i);
  });

  it("ships a valid PNG icon at assets/icon.png and pins CI actions to immutable SHAs", () => {
    const iconPath = resolve(rootDir, "assets", "icon.png");
    expect(existsSync(iconPath)).toBe(true);
    const bytes = readFileSync(iconPath);
    expect(Array.from(bytes.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    const ci = readFileSync(resolve(rootDir, ".github", "workflows", "ci.yml"), "utf8");
    expect(ci).toMatch(/actions\/checkout@[0-9a-f]{40}/);
    expect(ci).toMatch(/actions\/setup-node@[0-9a-f]{40}/);

    const readme = readFileSync(resolve(rootDir, "README.md"), "utf8");
    expect(readme).not.toContain(`${"whsec"}_${"live"}_`);
  });

  it("exports an ES5 CommonJS root preset.js pointing to deduplicated ESM dist/manager.mjs and dist/preview.mjs", () => {
    const presetPath = resolve(rootDir, "preset.js");
    expect(existsSync(presetPath)).toBe(true);

    const presetSource = readFileSync(presetPath, "utf8");
    expect(presetSource).not.toMatch(/\b(const|let|import|export)\b/);

    const preset = require(presetPath) as {
      managerEntries: (entry?: Array<string | { bare?: string; absolute?: string }>) => unknown[];
      previewAnnotations: (
        entry?: Array<string | { bare?: string; absolute?: string }>,
      ) => unknown[];
    };

    const managers = preset.managerEntries(["existing-manager.js"]);
    const previews = preset.previewAnnotations(["existing-preview.js"]);
    expect(managers).toEqual(["existing-manager.js", resolve(rootDir, "dist", "manager.mjs")]);
    expect(previews).toEqual(["existing-preview.js", resolve(rootDir, "dist", "preview.mjs")]);

    // Deduplication: string entries AND Storybook object-form { bare, absolute } entries must NOT duplicate
    expect(preset.managerEntries(managers as string[])).toEqual(managers);
    expect(preset.previewAnnotations(previews as string[])).toEqual(previews);
    expect(preset.managerEntries(["storybook-addon-paymos/manager"])).toEqual([
      "storybook-addon-paymos/manager",
    ]);
    expect(preset.previewAnnotations(["storybook-addon-paymos/preview"])).toEqual([
      "storybook-addon-paymos/preview",
    ]);
    const objManager = [{ bare: "storybook-addon-paymos/manager", absolute: "/x/manager.mjs" }];
    const objPreview = [{ bare: "other", absolute: resolve(rootDir, "dist", "preview.mjs") }];
    expect(preset.managerEntries(objManager)).toEqual(objManager);
    expect(preset.previewAnnotations(objPreview)).toEqual(objPreview);
  });

  it("emits all dual ESM/CJS artifacts plus .d.mts/.d.cts declarations with zero source maps", () => {
    const distDir = resolve(rootDir, "dist");
    expect(existsSync(distDir)).toBe(true);

    for (const base of ["index", "manager", "preview", "preset"]) {
      for (const ext of [".cjs", ".mjs", ".d.ts", ".d.mts", ".d.cts"]) {
        expect(existsSync(join(distDir, `${base}${ext}`)), `missing dist/${base}${ext}`).toBe(true);
      }
    }

    const allDistFiles = readdirSync(distDir);
    expect(allDistFiles.filter((f) => f.endsWith(".map"))).toEqual([]);
  });

  it("shares live preview runtime state seamlessly across built dist/preview.cjs and dist/index.cjs without dual-bundle split", async () => {
    const distDir = resolve(rootDir, "dist");
    for (const browserBundle of ["manager.cjs", "manager.mjs", "preview.cjs", "preview.mjs"]) {
      const code = readFileSync(join(distDir, browserBundle), "utf8");
      expect(code).not.toMatch(/(?:from\s+["']node:|require\(["']node:)/);
    }

    const cjsPreview = require(join(distDir, "preview.cjs")) as {
      createPaymosDecorator: (opts?: unknown) => (fn: () => unknown, ctx?: unknown) => unknown;
      cleanupPaymosPreview: () => void;
      decorators: unknown[];
    };
    const cjsIndex = require(join(distDir, "index.cjs")) as {
      EVENTS: { STATE_UPDATED: string };
      getPaymosState: () => { invoice: { status: string; token: string; network: string } };
      subscribePaymosState: (fn: (s: { invoice: { status: string } }) => void) => () => void;
      cleanupPaymosPreview: () => void;
    };
    const esmPreset = (await import(new URL("../dist/preset.mjs", import.meta.url).href)) as {
      managerEntries: () => string[];
      previewAnnotations: () => string[];
    };

    expect(Array.isArray(cjsPreview.decorators)).toBe(true);
    expect(esmPreset.managerEntries()[0]).toBe(resolve(distDir, "manager.mjs"));
    expect(esmPreset.previewAnnotations()[0]).toBe(resolve(distDir, "preview.mjs"));

    // Prove built dist/preview.cjs and dist/index.cjs share the EXACT same live singleton state & listeners
    const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
    const channel = {
      on(e: string, fn: (...args: unknown[]) => void) {
        if (!listeners.has(e)) listeners.set(e, new Set());
        listeners.get(e)!.add(fn);
      },
      off(e: string, fn: (...args: unknown[]) => void) {
        listeners.get(e)?.delete(fn);
      },
      emit(e: string, ...args: unknown[]) {
        for (const fn of listeners.get(e) ?? []) fn(...args);
      },
    };

    try {
      const seen: string[] = [];
      const unsub = cjsIndex.subscribePaymosState((s) => seen.push(s.invoice.status));
      const decorate = cjsPreview.createPaymosDecorator({ channel });
      decorate(() => null, {
        id: "dual-bundle--sync",
        parameters: { paymos: { status: "awaiting_payment", token: "USDT", network: "TRC20" } },
      });

      expect(cjsIndex.getPaymosState().invoice.status).toBe("awaiting_payment");

      channel.emit(cjsIndex.EVENTS.STATE_UPDATED, {
        status: "paid",
        token: "USDC",
        network: "BASE",
      });
      expect(cjsIndex.getPaymosState().invoice.status).toBe("paid");
      expect(cjsIndex.getPaymosState().invoice.token).toBe("USDC");
      expect(cjsIndex.getPaymosState().invoice.network).toBe("BASE");
      expect(seen).toEqual(["awaiting_payment", "paid"]);
      unsub();
    } finally {
      cjsPreview.cleanupPaymosPreview();
      cjsIndex.cleanupPaymosPreview();
    }
  });
});
