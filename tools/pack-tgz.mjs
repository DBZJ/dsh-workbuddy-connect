#!/usr/bin/env node
/**
 * Build the installable tarball directly, without npm pack.
 *
 * `npm pack`/`pnpm pack` fire `prepack` -> `npm run build` (tsdown), and this
 * machine has neither npm nor tsdown. Writing the ustar stream by hand keeps
 * the archive byte-reproducible and executes no lifecycle script.
 *
 * Usage: node tools/pack-tgz.mjs [outFile]
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const OUT = path.resolve(process.argv[2] ?? path.join(ROOT, `dsh-workbuddy-connect-${pkg.version}.tgz`));

/** Every file `files` in package.json declares, package.json included. */
function collect() {
  const out = [];
  const add = (rel) => {
    const abs = path.join(ROOT, rel);
    const stat = fs.statSync(abs);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(abs).sort()) add(path.join(rel, name));
    } else if (stat.isFile()) out.push({ rel: rel.split(path.sep).join("/"), abs, stat });
  };
  for (const entry of pkg.files) add(entry);
  out.push({ rel: "package.json", abs: path.join(ROOT, "package.json"), stat: fs.statSync(path.join(ROOT, "package.json")) });
  return out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

function octal(value, width) {
  return value.toString(8).padStart(width - 1, "0") + "\0";
}

function header(name, stat) {
  const buf = Buffer.alloc(512, 0);
  const write = (text, offset, width) => buf.write(text, offset, Math.min(width, Buffer.byteLength(text)), "utf8");
  if (Buffer.byteLength(name) > 100) throw new Error(`tar name too long for ustar: ${name}`);
  write(name, 0, 100);
  write(octal(0o644, 8), 100, 8);
  write(octal(0, 8), 108, 8);
  write(octal(0, 8), 116, 8);
  write(octal(Math.floor(stat.size), 12), 124, 12);
  write(octal(Math.floor(stat.mtimeMs / 1000), 12), 136, 12);
  write("        ", 148, 8);
  write("0", 156, 1);
  write("ustar\0", 257, 6);
  write("00", 263, 2);
  let sum = 0;
  for (const byte of buf) sum += byte;
  write(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8);
  return buf;
}

const parts = [];
for (const file of collect()) {
  const body = fs.readFileSync(file.abs);
  parts.push(header(`package/${file.rel}`, { size: body.length, mtimeMs: file.stat.mtimeMs }), body);
  const pad = (512 - (body.length % 512)) % 512;
  if (pad > 0) parts.push(Buffer.alloc(pad, 0));
}
parts.push(Buffer.alloc(1024, 0));

fs.writeFileSync(OUT, zlib.gzipSync(Buffer.concat(parts), { level: 9 }));
console.log(path.basename(OUT), fs.statSync(OUT).size, "bytes");