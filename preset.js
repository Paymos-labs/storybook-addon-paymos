"use strict";

var path = require("path");

var MANAGER_ENTRY = path.resolve(__dirname, "./dist/manager.mjs");
var PREVIEW_ENTRY = path.resolve(__dirname, "./dist/preview.mjs");

function matchesPaymosPath(value, normalizedTarget, pattern) {
  if (typeof value !== "string" || value === "") {
    return false;
  }
  var normalized = value.replace(/\\/g, "/");
  return normalized === normalizedTarget || pattern.test(normalized);
}

function hasPaymosEntry(entries, target, kind) {
  var normalizedTarget = target.replace(/\\/g, "/");
  var pattern = new RegExp(
    "(?:^|/)storybook-addon-paymos/(?:dist/)?" + kind + "(?:\\.[cm]?js)?$"
  );
  for (var i = 0; i < entries.length; i += 1) {
    var item = entries[i];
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

function managerEntries(entry) {
  var entries = Array.isArray(entry) ? entry.slice() : [];
  if (!hasPaymosEntry(entries, MANAGER_ENTRY, "manager")) {
    entries.push(MANAGER_ENTRY);
  }
  return entries;
}

function previewAnnotations(entry) {
  var entries = Array.isArray(entry) ? entry.slice() : [];
  if (!hasPaymosEntry(entries, PREVIEW_ENTRY, "preview")) {
    entries.push(PREVIEW_ENTRY);
  }
  return entries;
}

module.exports = {
  managerEntries: managerEntries,
  previewAnnotations: previewAnnotations,
};
