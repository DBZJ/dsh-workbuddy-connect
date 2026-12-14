#!/usr/bin/env node
/**
 * Report disk usage of every entry in the project root.
 *
 * Written in Node rather than PowerShell on purpose: PowerShell can report a
 * Chinese path as non-existent because of console encoding, which makes a
 * routine size check look like data loss. Node reads the path as UTF-8 and is
 * not affected.
 *
 * Usage:
 *   node tools/sizes.mjs [root]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(here, "..");

if (!fs.existsSync(ROOT)) {
  console.error("no such directory: " + ROOT);
  process.exit(1);
}

/** Total bytes and file count under one path. */
function measure(target) {
  let bytes = 0;
  let files = 0;
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      try {
        if (entry.isDirectory()) walk(full);
        else {
          bytes += fs.statSync(full).size;
          files += 1;
        }
      } catch {
        // A file that vanished mid-walk is not an error worth reporting.
      }
    }
  };
  walk(target);
  return { bytes, files };
}

const rows = [];
for (const entry of fs.readdirSync(ROOT, { withFileTypes: true })) {
  const full = path.join(ROOT, entry.name);
  if (entry.isDirectory()) {
    const s = measure(full);
    rows.push({ kind: "DIR ", name: entry.name, mb: s.bytes / 1048576, files: s.files });
  } else {
    let size = 0;
    try {
      size = fs.statSync(full).size;
    } catch {}
    rows.push({ kind: "FILE", name: entry.name, mb: size / 1048576, files: 1 });
  }
}

rows.sort((a, b) => b.mb - a.mb);

console.log("root: " + ROOT);
console.log("");
let total = 0;
for (const row of rows) {
  total += row.mb;
  const count = row.files > 1 ? String(row.files) + " files" : "";
  console.log(row.kind + " " + row.name.padEnd(34) + String(Math.round(row.mb)).padStart(7) + " MB  " + count);
}
console.log("");
console.log("TOTAL: " + Math.round(total) + " MB");
