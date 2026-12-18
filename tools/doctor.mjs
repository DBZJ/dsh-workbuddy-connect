#!/usr/bin/env node
/**
 * Standalone diagnosis for "API key invalid / not signed in" on a machine that
 * runs dsh-workbuddy-connect with WorkBuddy installed.
 *
 * Use it when DSH shows 本轮运行失败 · API 密钥无效:
 *
 *   node tools/doctor.mjs
 *
 * DSH turns every 401 into that one message, so the message alone does not say
 * what failed. This script walks the same chain the plugin walks — electron
 * binary -> at-rest key -> decrypt -> upstream call — and reports the first
 * step that fails. It prints sizes and statuses only, never a token.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const HOME = os.homedir();
const OUT = [];
const line = (s = "") => OUT.push(s);
let failed = 0;
const ok = (m) => line("  [ OK ] " + m);
const bad = (m) => { failed += 1; line("  [FAIL] " + m); };

line("=== dsh-workbuddy-connect doctor ===");
line("platform: " + process.platform);

// ---- 1. plugin version -------------------------------------------------
line("");
line("1. plugin");
const PD = path.join(HOME, ".dsh", "profiles", "desktop", "node_modules", "dsh-workbuddy-connect");
let pluginVersion = null;
try {
  pluginVersion = JSON.parse(fs.readFileSync(path.join(PD, "package.json"), "utf8")).version;
  ok("version " + pluginVersion + "  (" + PD + ")");
} catch {
  bad("plugin not found at " + PD);
}
if (pluginVersion) {
  const major = pluginVersion.split(".");
  const numeric = Number(major[0]) * 100 + Number(major[1]);
  if (numeric < 12) {
    line("         ^ this build predates 0.12.0: it cannot auto-detect a WorkBuddy");
    line("           version directory (WorkBuddy 5.12+ deletes the old one on upgrade).");
    line("           Fix: update the plugin to 0.12.0+ first.");
  }
}

// ---- 2. environment ----------------------------------------------------
line("");
line("2. environment");
const envPath = process.env.WORKBUDDY_ELECTRON_BIN;
if (!envPath) {
  ok("WORKBUDDY_ELECTRON_BIN is unset (discovery will be used)");
} else if (fs.existsSync(envPath)) {
  ok("WORKBUDDY_ELECTRON_BIN -> " + envPath + " (exists)");
} else {
  bad("WORKBUDDY_ELECTRON_BIN -> " + envPath + "  (path does NOT exist)");
  line("         A WorkBuddy upgrade deletes the previous version directory.");
  line("         0.12.0 falls back to discovery; older builds stop here.");
}

// ---- 3. workbuddy install ---------------------------------------------
line("");
line("3. WorkBuddy install");
const roots = [
  "E:\\WorkBuddy",
  path.join(HOME, "AppData", "Local", "Programs", "WorkBuddy"),
  "C:\\Program Files\\WorkBuddy",
];
const found = [];
for (const root of roots) {
  if (!fs.existsSync(root)) continue;
  found.push(root);
  line("  root: " + root);
  let versions = [];
  try {
    versions = fs
      .readdirSync(path.join(root, "versions"), { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith("."))
      .map((e) => e.name);
  } catch {}
  if (versions.length) {
    line("    versioned layout: " + versions.join(", "));
    for (const v of versions) {
      const exe = path.join(root, "versions", v, "WorkBuddy-app.exe");
      if (fs.existsSync(exe)) ok("electron: " + exe);
    }
  } else {
    const flat = path.join(root, "WorkBuddy.exe");
    if (fs.existsSync(flat)) {
      const size = fs.statSync(flat).size;
      if (size > 50 * 1024 * 1024) ok("flat layout electron: " + flat + " (" + Math.round(size / 1048576) + " MB)");
      else line("    flat WorkBuddy.exe is " + Math.round(size / 1024) + " KB - a launcher, not Electron");
    }
  }
}
if (found.length === 0) bad("no WorkBuddy install found in the usual locations");

// ---- 4. electron binary -------------------------------------------------
line("");
line("4. electron binary");
const candidates = [];
if (envPath && fs.existsSync(envPath)) candidates.push(envPath);
for (const root of found) {
  try {
    for (const v of fs.readdirSync(path.join(root, "versions"), { withFileTypes: true })) {
      if (!v.isDirectory() || v.name.startsWith(".")) continue;
      for (const n of ["WorkBuddy-app.exe", "WorkBuddy.exe"]) {
        const p = path.join(root, "versions", v.name, n);
        if (fs.existsSync(p)) candidates.push(p);
      }
    }
  } catch {}
  for (const n of ["WorkBuddy-app.exe", "WorkBuddy.exe"]) {
    const p = path.join(root, n);
    if (fs.existsSync(p) && fs.statSync(p).size > 50 * 1024 * 1024) candidates.push(p);
  }
}
const electron = [...new Set(candidates)].sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
if (electron) ok("using " + electron);
else bad("no usable Electron binary found");

// ---- 5. at-rest key ----------------------------------------------------
let secret = null;
if (electron) {
  line("");
  line("5. at-rest key helper");
  const probe = path.join(os.tmpdir(), "wb-doctor-" + crypto.randomBytes(4).toString("hex") + ".js");
  try {
    fs.writeFileSync(probe, 
      'process.stdout.write(String(process._linkedBinding("electron_browser_workbuddy_storage").loggerGet()));\n',
      "ascii",
    );
    const raw = execFileSync(electron, [probe], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      timeout: 30000,
      maxBuffer: 1048576,
      windowsHide: true,
    }).toString().trim();
    secret = JSON.parse(raw).atRestSecretKey || null;
    if (secret) ok("secret obtained (" + secret.length + " chars)");
    else bad("payload had no atRestSecretKey");
  } catch (e) {
    bad("helper failed: " + String(e && e.message).slice(0, 80));
  } finally {
    try { fs.rmSync(probe, { force: true }); } catch {}
  }
}

// ---- 6. auth file ------------------------------------------------------
line("");
line("6. auth file");

/**
 * The plugin probes, in this order:
 *   WORKBUDDY_AUTH_FILE (if set)  ->  ~/.workbuddy/auth  ->  Local  ->  Roaming
 * Taking the first one that exists is what the plugin itself does, so the
 * doctor must too: an earlier version of this script hard-coded only the
 * AppData\Local path and reported "healthy" while the plugin was reading a
 * different (and revoked) file.
 */
const envAuth = process.env.WORKBUDDY_AUTH_FILE;
const authCandidates = envAuth
  ? [envAuth]
  : [
      path.join(HOME, ".workbuddy", "auth", "workbuddy-desktop.info"),
      path.join(HOME, "AppData", "Local", "CodeBuddyExtension", "Data", "Public", "auth", "workbuddy-desktop.info"),
      path.join(HOME, "AppData", "Roaming", "CodeBuddyExtension", "Data", "Public", "auth", "workbuddy-desktop.info"),
    ];

line("  candidates, in probe order:");
for (const c of authCandidates) {
  let note = "missing";
  try {
    const st = fs.statSync(c);
    note = "EXISTS " + st.size + "B  " + st.mtime.toISOString();
  } catch {}
  line("    " + note + "  " + c);
}
if (envAuth) line("  (WORKBUDDY_AUTH_FILE is set, so only that path is probed)");

const authPath = authCandidates.find((p) => fs.existsSync(p));
const ownPath = path.join(HOME, ".dsh", ".workbuddy-auth.json");
let hasDesktop = false;
if (authPath) {
  hasDesktop = true;
  ok("using " + authPath);
} else {
  bad("no desktop auth file in any candidate - sign in in the WorkBuddy app");
}
{ let st = null; try { st = fs.statSync(ownPath); } catch {}
  line("  plugin copy : " + (st ? st.size + " bytes, modified " + st.mtime.toISOString() : "missing")); }

// ---- 7. real upstream call ---------------------------------------------
if (hasDesktop && secret) {
  line("");
  line("7. upstream call with that file's token");

  const AAD_PREFIX = Buffer.from("WB-AAD\0", "ascii");
  const aad = (keyId, suite) => {
    const lp = (v) => { const b = Buffer.from(v, "utf8"); const h = Buffer.allocUnsafe(4); h.writeUInt32BE(b.length); return Buffer.concat([h, b]); };
    const sb = Buffer.allocUnsafe(4); sb.writeUInt32BE(suite);
    return Buffer.concat([AAD_PREFIX, Buffer.from([1]), lp("WBEV1"), lp("sym-v1"), sb, lp(keyId), Buffer.from([2]), Buffer.from([0]), Buffer.from([0])]);
  };
  const openField = (wrapped) => {
    const env = JSON.parse(Buffer.from(wrapped.envelope, "base64").toString("utf8"));
    const n = Buffer.from(env.nonce, "base64");
    const t = Buffer.from(env.authTag, "base64");
    const c = Buffer.from(env.ciphertext, "base64");
    const d = crypto.createDecipheriv("aes-256-gcm", crypto.createHash("sha256").update(secret, "utf8").digest(), n, { authTagLength: t.length });
    d.setAAD(aad(env.keyId, env.suite));
    d.setAuthTag(t);
    return Buffer.concat([d.update(c), d.final()]).toString("utf8");
  };

  let doc = null;
  try {
    doc = JSON.parse(fs.readFileSync(authPath, "utf8"));
  } catch (e) {
    bad("cannot parse " + authPath + ": " + String(e && e.message).slice(0, 60));
  }
  if (doc) {
    const a = doc.auth || {};
    let token = null;
    try {
      token = typeof a.accessToken === "string" ? a.accessToken : openField(a.accessToken);
      ok("token decrypted (" + token.length + " chars)");
    } catch (e) {
      bad("token could not be decrypted: " + String(e && e.message).slice(0, 60));
    }
    if (typeof a.expiresAt === "number") {
      const ms = a.expiresAt > 1e12 ? a.expiresAt : a.expiresAt * 1000;
      const left = (ms - Date.now()) / 86400000;
      line("  access token expires: " + new Date(ms).toISOString() + " (" + left.toFixed(1) + " days)");
      if (left < 0) bad("the stored access token is expired");
    }
    if (doc.account && doc.account.uid) line("  uid: " + String(doc.account.uid).slice(0, 8) + "...");

    if (token) {
      const uid = doc.account?.uid ?? "";
      const uuid = () => crypto.randomUUID();
      const headers = {
        Authorization: "Bearer " + token,
        "User-Agent": "CLI/2.63.2 CodeBuddy/2.63.2",
        Origin: "https://www.codebuddy.cn",
        Referer: "https://www.codebuddy.cn/",
        "X-User-Id": uid,
        "X-IDE-Type": "WorkBuddy",
        "X-IDE-Name": "WorkBuddy",
        "X-IDE-Version": "5.13.2",
        "X-Product": "SaaS",
        Accept: "application/json",
      };
      try {
        const r = await fetch("https://copilot.tencent.com/v3/config", { headers, signal: AbortSignal.timeout(25000) });
        const j = await r.json().catch(() => ({}));
        const models = new Set();
        for (const ag of (j?.data?.agents ?? [])) for (const m of (ag.models ?? [])) models.add(typeof m === "string" ? m : m.id);
        line("  GET /v3/config -> " + r.status + (r.status === 200 ? " (" + models.size + " models)" : ""));
        if (r.status === 401) bad("the upstream REJECTED this token (401) - it is revoked or expired");
        else if (r.status !== 200) bad("config returned " + r.status);
        else ok("token accepted by upstream");
      } catch (e) {
        bad("config request failed: " + String(e && e.message).slice(0, 60));
      }
      try {
        const r = await fetch("https://copilot.tencent.com/v2/chat/completions", {
          method: "POST",
          headers: {
            ...headers,
            "Content-Type": "application/json",
            "x-requested-with": "XMLHttpRequest",
            "X-Domain": "www.workbuddy.cn",
            "X-No-Enterprise-Id": "1",
            "X-Conversation-ID": uuid(),
            "X-Conversation-Request-ID": uuid(),
            "X-Conversation-Message-ID": uuid(),
          },
          body: JSON.stringify({ model: "deepseek-v4.1-flash", messages: [{ role: "user", content: "hi" }], stream: true, max_tokens: 8 }),
          signal: AbortSignal.timeout(30000),
        });
        line("  POST /v2/chat/completions -> " + r.status + " " + (r.headers.get("content-type") || "").slice(0, 20));
        await r.text();
        if (r.status === 401) bad("the CHAT endpoint rejected this token (401)");
      } catch (e) {
        bad("chat request failed: " + String(e && e.message).slice(0, 60));
      }
    }
  }
}

line(failed === 0 ? "RESULT: chain looks healthy (if DSH still fails, send this output)" : "RESULT: " + failed + " step(s) failed - send this output");
console.log(OUT.join("\n"));
process.exit(failed === 0 ? 0 : 1);