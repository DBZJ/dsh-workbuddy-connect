# 改造说明（Changelog）

本项目是 [corrinehu/dsh-workbuddy-connect](https://github.com/corrinehu/dsh-workbuddy-connect) 的兼容性维护分支。
上游已于 2026-10-19 停止更新并下架，无法等待官方适配，故由本分支接管版本兼容。

---

## 0.12.3 — 2026-12-18

### 目标

**Windows 的 registry 发现不再因为「输出含中文」就整段回退 PowerShell**，
并把发现预算从 10s 提到 25s。

### 问题

某台机器上没有设置 `WORKBUDDY_ELECTRON_BIN` 时，插件读不出 at-rest 密钥，
表现为「连接不上」。

原因在 `queryUninstallRoot`：

```js
const raw = await runTool(root, signal);
if (isAsciiOnly(raw)) return raw.toString("utf8");
return await runFallback(root, signal);   // 只要有一个非 ASCII 字节就整段改走 PowerShell
```

中文 Windows 上 `reg.exe` 的 `DisplayName` 含中文（例如 "腾讯文档"），
**每个根都会触发一次 PowerShell 进程启动**。三个根各启动一次 PowerShell，
实测加起来约 13.6s，而发现预算（`discoveryBudgetMs`）只有 10s ——
于是每处都在 10.0 秒整超时，抛 `electron-discovery-incomplete`。

设回环境变量则 0.34s 就成功，所以才被误认为是「环境变量的问题」。

### 改动

**1. 本地用系统 OEM 代码页解码，不再回退**

新增 `decodeWithOemCodePage()` / `oemCodePageLabel()`：

- 从 `HKLM\SYSTEM\CurrentControlSet\Control\Nls\CodePage` 的 `OEMCP` 读代码页（不启动进程）
- 用 `TextDecoder` 解码，遇到 `\uFFFD` 视为不可靠 → 仍走原来的 PowerShell 兜底
- 代码页到 TextDecoder 标签的映射表覆盖 437/850/852/866/874/932/936/949/950/1250-1258
- 结果缓存（OEMCP 运行时不变化）

**2. 预算与步骤超时**

- `discoveryBudgetMs`: 10s → **25s**
- `WINDOWS_REGISTRY_STEP_TIMEOUT_MS`: 10s → **15s**

### 验证

本机（OEMCP 936 / GBK）：

```
改前: resolved in 3019ms（三次 PowerShell 回退）
改后: resolved in 1076ms（0 次 PowerShell）
三根解码全部无 U+FFFD，HKCU 正确解出 "WorkBuddy 5.12.3"
```

---

## 0.12.2 — 2026-12-18

### 目标

**WorkBuddy 5.13.1 把 auth 文件迁到了新目录**，插件仍只读旧目录，于是读到一个
已被服务端吊销的旧 token，表现为「API 密钥无效」。本版把新目录加入候选。

### 问题

WorkBuddy 5.13.1 迁移了登录态文件：

```
旧  %LOCALAPPDATA%\CodeBuddyExtension\Data\Public\auth\workbuddy-desktop.info
新  ~/.workbuddy/auth/workbuddy-desktop.info        （旁边有 .migrated 标记）
```

插件的 `defaultDesktopAuthCandidates()` 的 win32 分支只有旧的两处
（Local、Roaming），所以一直读着旧文件——而旧文件里的 token 已被服务端吊销：
用那个 token 实测 `invalid_grant: refresh token revoked`。

### 改动

**1. `lib/host-heartbeat-*.js` — win32 候选加上新目录，且排在最前**

```js
if (process.platform === "win32") return [
  join(home, ".workbuddy", "auth", "workbuddy-desktop.info"),
  join(home, "AppData", "Local", ...),
  join(home, "AppData", "Roaming", ...)
];
```

两个变体（CN / AI）都受益，`desktopAuthCandidatesFor` 会替换 basename。

**2. `tools/doctor.mjs` — 之前会误报「健康」**

原来的 doctor **硬编码**了旧的 `AppData\Local` 路径，且从不调用上游；
所以它读的是旧文件、还报 OK——而这正是排查时最误导的地方。

现在：

- 候选路径与插件一致（`WORKBUDDY_AUTH_FILE` → `.workbuddy/auth` → Local → Roaming）
- 按顺序取**第一个存在的文件**，并打印全部候选的探测结果
- 真的解密 token、**真的调一次 `/v3/config` 与 `/v2/chat/completions`**
- 上游 401 时明确报「token 被拒」

### 验证

```
6. auth file
   候选（按探测顺序）:
     EXISTS 11875B  ...\.workbuddy\auth\workbuddy-desktop.info
     EXISTS 11875B  ...\AppData\Local\CodeBuddyExtension\...\workbuddy-desktop.info
     missing       ...\AppData\Roaming\...\workbuddy-desktop.info
   using C:\Users\...\.workbuddy\auth\workbuddy-desktop.info

7. upstream call with that file's token
   token decrypted (1655 chars)
   GET /v3/config -> 200 (18 models)
   POST /v2/chat/completions -> 200 text/event-stream
```

打补丁后的 store 实际选中的凭据来自新路径（`expiresAtMs` 为 2027-01-15，
对得上新文件，而非旧文件的 2027-01-11）。

### 用户感知

**什么都不用做。** 不需要设 `WORKBUDDY_AUTH_FILE` 环境变量。

---

## 0.12.1 — 2026-12-18

### 目标

正式发布 0.12.1：**确认 0.12.0 的代码在 DSH 0.3.0-rc.4 下可用**，并补一个给别的机器用的自检脚本。

**插件代码与 0.12.0 完全相同**，本版只是把上一条提交的文档与工具随版本号一起发布。

### 兼容性确认（DSH 0.3.0-rc.4）

下载 0.3.0-rc.4 安装包解包，与 rc.3 逐字节比对：

| 模块 | 变化 |
|---|---|
| `dsh-home-paths` | 仅 `package.json` 版本号，**代码相同** |
| `dsh-llm` | 仅 `package.json` |
| `dsh-llm-pi-ai` | 仅 `package.json` |
| `dsh-host-webserver` | 仅 `package.json` |

插件依赖的 8 个符号全部还在，`pi-ai` 导出列表完全一致。
**结论：0.12.0 无需改动即可用在 rc.4 上。**

版本门下，rc.3 与 rc.4 都拦 `dsh-ops` 和 `dsh-oil-ui`，无新增。

### 新增 `tools/doctor.mjs`

给「装完插件、调 WB 报 API 密钥无效」的机器用的独立自检脚本。

**为什么需要**：DSH 会把**任何 401** 都显示成「API 密钥无效」：

```js
if (status === 401 || status === 403) code = "AUTH";   // DSH 侧分类
```

而插件返回 401 只有两处：loopback bearer 校验失败（`unauthorized`）、
`store.resolve()` 抛错（`not_signed_in`）。**所以看到那句话不等于 token 真失效**，
它也可能是「找不到凭据」。

脚本按插件真实顺序走一遍并报告卡在哪一步：

1. 插件版本（**低于 0.12.0 会明确提示：那个版本没有自动发现**）
2. `WORKBUDDY_ELECTRON_BIN` 是否还在
3. WorkBuddy 安装（版本化 / 扁平布局）
4. Electron 二进制
5. at-rest 密钥
6. 桌面凭据文件与插件自有副本

只打印大小和状态码，不打印任何 token。

---

## 0.12.0 — 2026-12-18

### 目标

**WorkBuddy 升级后插件能自动找到新版本 Electron**，不再需要手动改环境变量。

### 问题

WorkBuddy 自 5.12 起把 Electron 放在版本化目录 `versions\<ver>\WorkBuddy-app.exe`，
升级时会**删掉旧版本目录**。而 `WORKBUDDY_ELECTRON_BIN` 里写死的还是旧路径：

```
WORKBUDDY_ELECTRON_BIN = E:\WorkBuddy\versions\5.13.1\WorkBuddy-app.exe
                                                            ↑ 升级后被删
```

旧代码遇到失效的显式路径**直接报错**，不会去找新版本，于是拿不到密钥、
判定未登录、模型列表空。

本机已踩过两次：5.12.3 → 5.13.1、5.13.1 → 5.13.2。

### 为什么注册表自动发现也救不了

1. 注册表 `DisplayIcon` 指向 `WorkBuddy.exe` —— 545 KB 的**启动器**，不是 Electron
2. `inspectWindowsElectronCandidate` 只认 `WorkBuddy.exe` 这个名字，
   而真程序叫 `WorkBuddy-app.exe`

### 改动（两处，都在 `lib/host-heartbeat-*.js`）

**1. 失效的显式路径改为回退到发现**

```js
if (this.explicitPath !== void 0 && isExecutable(this.explicitPath)) return this.explicitPath;
```

原来「路径不存在」就抛错，现在意味着「去找新的」。
两条 throw 移进 `discovery === "none"` 的分支——那种情况才真的没辙。

**2. 自动发现认得版本化布局**

新增 `versionedElectronCandidates()`：从注册表路径推根目录 → 扫 `<root>\versions\*`，
跳过点开头的暂存目录，**按版本号从新到旧**排序，同时尝试 `WorkBuddy.exe` 和 `WorkBuddy-app.exe`。

`inspectWindowsElectronCandidate` 放宽文件名判断，接受 `-app.exe` 后缀。

### 验证

用的是**真正装好的 0.12.0**，把环境变量故意指回已删除的 5.13.1：

```
env var (stale): E:\WorkBuddy\versions\5.13.1\WorkBuddy-app.exe
resolved:        E:\WorkBuddy\versions\5.13.2\workbuddy-app.exe
PASS - auto-discovered the new version
PASS - key helper works (44 chars)
```

环境变量完全没设也能找到：

```
env var: (unset)
resolved: E:\WorkBuddy\versions\5.13.2\workbuddy-app.exe
PASS - discovery works without the env var too
```

### 用户感知

WorkBuddy 升级后插件自动切到新版本，**无需重设环境变量、重装插件或重启 DSH**。
原来那个失效路径可以留着——现在它只是优先提示。

### 未改动

macOS 的发现逻辑（Spotlight，无版本化目录概念）。

---

## 0.11.0 — 2026-12-15

### 目标

修复 0.10.0 遗留的两个问题：**workbuddy 路由上任何带图片的请求必失败**，
以及**心跳版本号恒为 `0.0.0`**。

### 改动

**1. `lib/index.js` — profile 缺 `requestImageBudgetCount`，贴图必报错**

现象：在 workbuddy 路由下发带图的消息必失败，
`Image request maxImageBytes must be a positive integer.`（`INVALID_ATTACHMENT_REF`）。
且图片一旦进了历史，该会话后续每轮都复发。

根因：宿主 `resolveImageRequestBudget()` 计算
`Math.floor(maxRequestImageBytes / requestImageBudgetCount / 4) * 3`。
插件是手工拼 profile、不走宿主 `resolveProfiles()`，它展开的 `REQUEST_IMAGE_BUDGETS` 里
没有 `requestImageBudgetCount`，除到 `undefined` 得 `NaN`，`Math.min(NaN, …)` 仍是 `NaN`，
直到附件服务的整数校验才被拦下。

同时 `requestImageMaxBytes` 也是错的拼写：宿主在 `resolveProfiles()` 里把它改名成
`maxImageBytes`；插件跳过那一步，于是这个键宿主根本不读，每一项都退到 1 MiB 兜底。

```js
 const REQUEST_IMAGE_BUDGETS = {
   maxRequestImageBytes: 20971520,
+  requestImageBudgetCount: 20,
   requestImagePixelBudget: 4194304,
-  requestImageMaxBytes: 1048576
+  maxImageBytes: 1048576
 };
```

**2. `lib/host-heartbeat-SJaZ33tR.js` — ESM 下没有 `__dirname`**

0.10.0 把写死的 `"0.7.9"` 改成读 `package.json`，但用的是 `typeof __dirname === "string"`。
本包是 ESM（`"type": "module"`），`__dirname` 不存在且 `typeof` 不抛错，只是 `undefined`，
于是条件恒假、函数直接返回兜底 `"0.0.0"`。改用 `import.meta.url`：

```js
- const here = typeof __dirname === "string" ? __dirname : "";
- const pkg = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8"));
+ const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
```

**3. `lib/client.js` — 更新提醒的当前版本号同样写死 `0.7.9`**

浏览器包读不到 `package.json`，启动时用的是老字面量。宿主每次回包都带真实的
`currentVersion`，于是在 `acceptResult()` 里采用它，缓存键也能对上。

### 验证

用宿主 `app.asar` 里的真实 `resolveImageRequestBudget()` 跑插件交出来的 profile：

```
0.10.0: maxImageBytes = NaN     -> Image request maxImageBytes must be a positive integer.
0.11.0: maxImageBytes = 786432  -> PASS（另有 catalog resize 上限的模型同样 PASS）
```

`readConnectVersion()` 在 ESM 下实测返回 `0.11.0`；`node --check` 四个文件全过；
身份补丁 `normalizeSystemIdentity` 2 处在位；peer 范围不变。

**实机验证（2026-12-15）**：重启 DSH 后在 workbuddy 路由
（`provider: workbuddy` / `deepseek-v4.1-flash`）贴一张 1422×985、1,828,752 字节的 PNG，
正常返回；会话日志 `session-869a44c1-…` 里该用户消息之后的 52 个事件中，
`INVALID_ATTACHMENT_REF` 与 `maxImageBytes must be a positive integer` 出现 **0 次**。
心跳文件同步变为 `pluginVersion: "0.11.0"`。

### 附带

新增 `tools/pack-tgz.mjs`：直接写 ustar 流生成 tarball，不走 `npm pack`
（本机没有 npm/tsdown，`prepack` 会触发 `npm run build`）。

---
## 0.10.0 — 2026-12-14

### 目标

WorkBuddy 升级后 token 被服务端作废时，插件能**自动恢复**，不再需要用户手动重新登录。

### 改动

**两处，共约 20 行。**

**1. `lib/index.js` — `chatCompletions` 加 401 重试**

```js
let result = await client.chatStream(credential, prepared, controller.signal);
if (!result.ok && result.status === 401 && typeof store.refreshAfterUnauthorized === "function") {
  try {
    credential = await store.refreshAfterUnauthorized(credential);
    result = await client.chatStream(credential, prepared, controller.signal);
  } catch {}
}
```

**2. `lib/host-heartbeat-*.js` — 新增 `refreshAfterUnauthorized()`**

复用已有的 `refreshNow()` 和 `inflight` 去重机制，无 refreshToken 时直接返回原凭据。

### 为什么要改

插件的刷新判断只看本地时钟：

```js
needsRefresh(credential) {
  return Date.now() + this.refreshMarginMs >= credential.expiresAtMs;
}
```

但 WorkBuddy 升级会**在服务端作废 token**，而 JWT 的 `exp` 仍是未来时间。
结果：插件认为 token 有效，一直用废 token，一直 401。

### 实测证据

同一台机器、同为 5.13.1，只换 token：

| token | `/v3/config` | `/v2/chat/completions` |
|---|---|---|
| 作废的旧 token | 200 | **401** |
| 重新登录后的新 token | 200 | **200** |

**WorkBuddy 版本不是原因，token 失效才是。**

### 循环安全

重试**只做一次**。实测：

```
401 → 刷新 → 重试成功        refreshes=1  PASS
刷新后仍是坏 token → 上报     refreshes=1  PASS: no loop
```

### 兼容性

peer 范围不变（`>=0.1.7-rc.1 <0.4.0-0`），DSH 0.2.x / 0.3.x 均适用。
身份补丁 `normalizeSystemIdentity` 保留完好。

### 用户感知

WorkBuddy 升级后第一次发消息，插件静默刷新并重试，**用户无感知**。
仅当 refresh token 也被作废时才需要手动重新登录一次。

### 附带修复：心跳版本号不再写死

`WORKBUDDY_CONNECT_VERSION` 原先是硬编码的 `"0.7.9"`，在上游 0.7.9 时代留下，
之后每次发版都没跟着改——插件装在 0.10.0，心跳却上报 0.7.9。

心跳是新装上唯一能直接读到的版本信号，写错会让排障时误判装的是哪个版本。
改为在加载时从 `package.json` 读取，读取失败回退 `"0.0.0"`，心跳永不抛错。

---

## 0.9.0 — 2026-12-14

### 目标

使插件兼容 DSH **0.3.0**（当前最新 `0.3.0-rc.1`）。

### 改动

**仅 `package.json` 的 7 个值，源码零改动。**

| 字段 | 原值 | 新值 |
|---|---|---|
| `version` | `0.8.0` | `0.9.0` |
| 6 个 `@deepseek-ai/dsh-*` peer | `>=0.1.7-rc.1 <0.3.0-0` | `>=0.1.7-rc.1 <0.4.0-0` |

`cordis` / `schemastery` / `react` 三个不受版本门管辖，保持原值。

### 为什么必须改

DSH 0.3.0 是**大版本跨越**。`<0.3.0-0` 的上限把 `0.3.0-rc.1` 排除在外，
实测升级后插件被直接拒绝：

```
Plugin dsh-workbuddy-connect@0.8.0 is incompatible with dsh 0.3.0-rc.1
```

### 兼容性验证（实机）

用真实的 0.3.0-rc.1 测试：

| 检查项 | 结果 |
|---|---|
| 版本门（0.9.0 → 0.3.0-rc.1） | ✅ 放行，拒绝数 0 |
| bundle 挂载 | ✅ `llm-workbuddy` 正常进入组合 |
| 插件依赖的 4 个符号 | ✅ 全部存在 |
| `PiAiAdapter` 基类 | ✅ 无方法删除，仅新增 `imageRequestPricing` |
| 身份句（补丁依赖） | ✅ 仍存在 |

**唯一发现的 API 变化**：`dsh-llm-pi-ai` 的导出少了 `recordKeyFor`，
但插件从未使用它，不影响。

### 版本兼容矩阵

| 插件版本 | 支持 DSH |
|---|---|
| 0.8.0 | 0.2.x（< 0.3.0） |
| **0.9.0** | **0.2.x 和 0.3.x**（< 0.4.0） |

### 升级前的注意事项

DSH 0.3.0 会拒绝其他未适配的插件。检查你 profile 里的 bundle：

- 有 `engines.dsh` 的看该范围是否包含 0.3.0
- 否则看所有 `@deepseek-ai/dsh-*` peer 范围是否都匹配

实测本机 20 个 bundle 中有 4 个会被 0.3.0 拒绝（壁纸引擎、dsh-ops、dsh-oil-ui、人设插件）。
它们不加载**不影响 DSH 启动**，只是对应功能缺失。

---

## 0.8.0 — 2026-10-28

### 目标

使插件兼容 DSH **0.2.1-rc.3 及以后版本**。

上游 0.7.9 的 `peerDependencies` 精确锁定为 `0.2.1-rc.2`，
安装到 rc.3+ 时 DSH 直接拒绝导入，报「已安装，与当前 dsh 不兼容」。

### 改动

**仅 `package.json` 的 7 个值，源码零改动。**

| 字段 | 原值 | 新值 |
|---|---|---|
| `version` | `0.7.9` | `0.8.0` |
| `@deepseek-ai/dsh-attachment` | `0.2.1-rc.2` | `>=0.1.7-rc.1 <0.3.0-0` |
| `@deepseek-ai/dsh-home-paths` | `0.2.1-rc.2` | `>=0.1.7-rc.1 <0.3.0-0` |
| `@deepseek-ai/dsh-host-webserver` | `0.2.1-rc.2` | `>=0.1.7-rc.1 <0.3.0-0` |
| `@deepseek-ai/dsh-llm` | `0.2.1-rc.2` | `>=0.1.7-rc.1 <0.3.0-0` |
| `@deepseek-ai/dsh-llm-pi-ai` | `0.2.1-rc.2` | `>=0.1.7-rc.1 <0.3.0-0` |
| `@deepseek-ai/dsh-settings` | `0.2.1-rc.2` | `>=0.1.7-rc.1 <0.3.0-0` |

**未改动**：`@deepseek-ai/cordis`（`^4.0.5`）、`@deepseek-ai/schemastery`（`^3.18.5`）、`react`（`^18.2.0`）。
这三个不受 DSH 版本门管辖。

### 构建产物完整性

`lib/host-heartbeat-SJaZ33tR.js` 保留了 `normalizeSystemIdentity()` 身份句补丁（2 处命中），
用于规避 WorkBuddy 上游的 HTTP 400 code 11128。

---

## 验证记录

全部为**实机验证**。

### 版本门

| 目标 | 原版 0.7.9 | 改造 0.8.0 |
|---|---|---|
| rc.2 | 放行 | 放行（回归通过） |
| rc.3 | **拒绝** | 放行 |
| rc.4 | **拒绝** | 放行 |
| rc.5 | **拒绝** | 放行 |
| 0.3.0 | 拒绝 | 拒绝（符合预期，属下一个大版本） |

验证方式：用目标版本自带的 headless CLI（`dsh --dump-config`）配合隔离 `DSH_HOME`，
由 DSH 自身准入代码裁决。原版作为对照组，确认被拒，排除「假绿灯」。

### 真实对话

| DSH 版本 | 结果 |
|---|---|
| rc.2 | ✅ 模型列表正常、对话与流式输出正常 |
| rc.5 | ✅ 模型目录自动刷新、对话与流式输出正常 |

### API 面比对（rc.3 → rc.5）

插件直接依赖的 6 个受管模块，逐文件 SHA-256 比对：

| 模块 | 文件数 | 相同 | 不同 |
|---|---|---|---|
| dsh-llm | 23 | 22 | 1（`package.json`） |
| dsh-llm-pi-ai | 8 | 7 | 1（`package.json`） |
| dsh-host-webserver | 17 | 16 | 1（`package.json`） |
| dsh-settings | 12 | 11 | 1（`package.json`） |
| dsh-home-paths | 6 | 5 | 1（`package.json`） |
| dsh-attachment | 12 | 11 | 1（`package.json`） |

**唯一变化是 `package.json` 的版本号字符串，所有 `lib/*.js` 逐字节相同。**

最高风险点 `PiAiAdapter`（插件继承的基类）：
rc.3 与 rc.5 的 `dsh-llm-pi-ai/lib/index.js` **sha256 完全相同**（125,589 字节）。

### 身份句

该句在 rc.2 / rc.3 / rc.5 的 `dsh-system-prompt/lib/index.js` 中均为原文，补丁持续有效。

---

## 已知限制

1. **无源码**。上游发布到 npm 的包即为打包后的 `lib/`，本分支无法获取 `src/`。
   如需修改业务逻辑，只能基于产物做补丁。
2. **`devDependencies` 仍锁定 `0.2.1-rc.2`**（18 项）。
   不影响安装使用（DSH 版本门只读 `peerDependencies`/`engines.dsh`，且 pnpm 安装依赖包时不装其 devDependencies），
   但若要进入目录重新构建，需另行放宽。
3. **0.3.0 起需重新适配**。当前范围为 `<0.3.0-0`，跨大版本时需重新验证。

---

## 后续升级到新 DSH 版本时

当前范围 `>=0.1.7-rc.1 <0.3.0-0` 覆盖 0.2.x 全系列（含 rc.6、rc.7…）。
只要不跨到 0.3.0，**无需改动插件**。

若某天 DSH 发布 0.3.0，需要：
1. 放宽范围上限；
2. 重新做一次 API 面比对（重点仍是 `PiAiAdapter` 基类与身份句）；
3. 实机验证版本门与真实对话。