import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type StorybookPresetEntry =
  | string
  | {
      readonly bare?: string;
      readonly absolute?: string;
    };

function getDistDir(): string {
  if (typeof __dirname === "string") {
    return __dirname;
  }
  return dirname(fileURLToPath(import.meta.url));
}

function matchesPaymosPath(value: unknown, normalizedTarget: string, pattern: RegExp): boolean {
  if (typeof value !== "string" || value === "") {
    return false;
  }
  const normalized = value.replace(/\\/g, "/");
  return normalized === normalizedTarget || pattern.test(normalized);
}

function hasPaymosEntry(
  entries: readonly StorybookPresetEntry[],
  target: string,
  kind: "manager" | "preview",
): boolean {
  const normalizedTarget = target.replace(/\\/g, "/");
  const pattern = new RegExp(`(?:^|/)storybook-addon-paymos/(?:dist/)?${kind}(?:\\.[cm]?js)?$`);
  for (const item of entries) {
    if (typeof item === "string") {
      if (matchesPaymosPath(item, normalizedTarget, pattern)) {
        return true;
      }
    } else if (item && typeof item === "object") {
      if (
        matchesPaymosPath(item.absolute, normalizedTarget, pattern) ||
        matchesPaymosPath(item.bare, normalizedTarget, pattern)
      ) {
        return true;
      }
    }
  }
  return false;
}

export function managerEntries(
  entry: readonly StorybookPresetEntry[] = [],
): StorybookPresetEntry[] {
  const list: StorybookPresetEntry[] = Array.isArray(entry) ? [...entry] : [];
  const target = resolve(getDistDir(), "manager.mjs");
  if (!hasPaymosEntry(list, target, "manager")) {
    list.push(target);
  }
  return list;
}

export function previewAnnotations(
  entry: readonly StorybookPresetEntry[] = [],
): StorybookPresetEntry[] {
  const list: StorybookPresetEntry[] = Array.isArray(entry) ? [...entry] : [];
  const target = resolve(getDistDir(), "preview.mjs");
  if (!hasPaymosEntry(list, target, "preview")) {
    list.push(target);
  }
  return list;
}
