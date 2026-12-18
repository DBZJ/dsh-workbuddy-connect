# DSH WorkBuddy Connect

将已登录的 **WorkBuddy / WorkBuddy AI** 桌面应用中可用的模型接入 **DeepSeek Harness（DSH）**。
两版分别显示各自的模型分组，并沿用各自的账号登录与积分。

> **本仓库是兼容性维护分支。**
> 上游项目：[corrinehu/dsh-workbuddy-connect](https://github.com/corrinehu/dsh-workbuddy-connect)（作者 Corrine Hu，MIT 协议，2026-10-19 起停止更新并下架）。
> 本分支对其做最小改造，使插件兼容 DSH **0.2.1-rc.3 及以后版本**。

---

## 版本兼容性

| 插件版本 | 适用 DSH | 说明 |
|---|---|---|
| **0.12.3**（本仓库） | **\>=0.1.7-rc.1 <0.4.0-0**，即 0.2.x 与 0.3.x | 注册表输出用 OEM 代码页本地解码，不再回退 PowerShell；发现预算 10s→25s |
| 0.12.2 | \>=0.1.7-rc.1 <0.4.0-0，即 0.2.x 与 0.3.x | 凭据候选路径加上 ~/.workbuddy/auth；doctor 实调上游 |
| 0.12.1 | \>=0.1.7-rc.1 <0.4.0-0，即 0.2.x 与 0.3.x | 同 0.12.0；另含 rc.4 兼容确认与 tools/doctor.mjs |
| 0.12.0 | \>=0.1.7-rc.1 <0.4.0-0，即 0.2.x 与 0.3.x | WorkBuddy 升级后自动发现新版 Electron |
| 0.11.0 | \>=0.1.7-rc.1 <0.4.0-0，即 0.2.x 与 0.3.x | 修复贴图必报错；心跳版本号不再恒为 0.0.0 |
| 0.10.0 | \>=0.1.7-rc.1 <0.4.0-0，即 0.2.x 与 0.3.x | 401 自动刷新重试，WorkBuddy 升级后无需手动重新登录 |
| 0.9.0 | \>=0.1.7-rc.1 <0.4.0-0，即 0.2.x 与 0.3.x | 新增 0.3.0 支持，已验证 0.2.2-rc.5 / 0.3.0-rc.1 |
| 0.8.0 | \>=0.1.7-rc.1 <0.3.0-0，即 0.2.x 全系列 | 放宽 peer 范围，已验证 rc.2 / rc.3 / rc.5 |
| 0.7.9（上游） | 仅 `0.2.1-rc.2`（精确锁定） | 装到 rc.3+ 会报「与当前 dsh 不兼容」 |

### 本分支改了什么

0.8.0 时**只改 `package.json` 的 7 个值，源码零改动**；
此后 0.9.0 放宽 peer 范围、0.10.0 加 401 自动刷新、0.11.0 修贴图与心跳版本号，
逐版记录见 **[CHANGELOG.md](./CHANGELOG.md)**。下面这段是 0.8.0 的原始改动：

```diff
- "version": "0.7.9"
+ "version": "0.8.0"

  "peerDependencies": {
-   "@deepseek-ai/dsh-attachment": "0.2.1-rc.2",
-   "@deepseek-ai/dsh-home-paths": "0.2.1-rc.2",
-   "@deepseek-ai/dsh-host-webserver": "0.2.1-rc.2",
-   "@deepseek-ai/dsh-llm": "0.2.1-rc.2",
-   "@deepseek-ai/dsh-llm-pi-ai": "0.2.1-rc.2",
-   "@deepseek-ai/dsh-settings": "0.2.1-rc.2",
+   以上 6 项全部放宽为 ">=0.1.7-rc.1 <0.3.0-0"
  }
```

`@deepseek-ai/cordis`（`^4.0.5`）、`@deepseek-ai/schemastery`（`^3.18.5`）、`react`（`^18.2.0`）
**保持原值** —— 它们不受 DSH 版本门管辖。

### 为什么这样改就能兼容

DSH 装载插件时的规则（从 rc.2 的 `app.asar` 中读出）：

> 清单声明了 `engines.dsh` 时，只由该范围决定，忽略 `peerDependencies`；
> 否则 `peerDependencies` 中对 `@deepseek-ai/dsh` 和 `@deepseek-ai/dsh-*` 的**每个范围都必须匹配**运行时版本。
> 预发布版本参与范围匹配。

上游把 6 个 peer 精确锁死在 `0.2.1-rc.2`，只要运行时不是该版本，整个插件就被拒绝导入。
放宽为 `>=0.1.7-rc.1 <0.3.0-0` 后，0.1.7-rc.1 到 0.3.0 之间的所有版本都能通过。

---

## 重要：身份句补丁

本仓库的构建产物**已内置** `normalizeSystemIdentity()` 补丁。

WorkBuddy 上游会拒绝 DSH 注入的身份句，返回 **HTTP 400 code 11128（Illegal API invocation from an unapproved channel）**。
该补丁在请求发出前把那句话改写掉：

```js
const HARNESS_IDENTITY = "You are an AI agent powered by DeepSeek Harness.";
const HARNESS_IDENTITY_REPLACEMENT = "You are an AI assistant.";
```

**如果你从 npm 原包或上游仓库重新取源，务必重新应用这个补丁**，否则上游会返回 400。

已验证：该身份句在 DSH **rc.2 / rc.3 / rc.5** 中均未变化，补丁持续有效。

---

## 安装

**前置**：本机已安装并登录 WorkBuddy（国内版）或 WorkBuddy AI 桌面 App。插件复用 App 的登录状态。

### 方式一：使用仓库内 tarball

```powershell
git clone https://github.com/DBZJ/dsh-workbuddy-connect.git
cd dsh-workbuddy-connect

$P    = "$env:USERPROFILE\.dsh\profiles\desktop"
$RT   = "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime"
$NODE = "$RT\dependencies\node\bin\node.exe"
$PNPM = "$RT\dependencies\pnpm\bin\pnpm.mjs"

cd $P
& $NODE $PNPM add "$OLDPWD\dsh-workbuddy-connect-0.12.3.tgz"
```

> ⚠️ **必须传 `.tgz` 文件路径**，不要传文件夹路径。
> 传文件夹会被 pnpm 写成软链 `link:`，且 peer 依赖无法解析，装出来是坏的。

### 方式二：交给本机 Agent

把下面这段话发给你本机的 Agent：

```text
请帮我安装并验证 DSH 插件 dsh-workbuddy-connect 0.12.3
（仓库：https://github.com/DBZJ/dsh-workbuddy-connect）：
1. 先备份本机 DSH profile 的 package.json 与 pnpm-lock.yaml
2. 用仓库内的 dsh-workbuddy-connect-0.12.3.tgz 安装，命令用 DSH 自带的 node + pnpm
3. 装完验证四项：版本为 0.12.3、host-heartbeat 含 normalizeSystemIdentity、
   依赖写法是 file: 而非 link:、dsh.profile.bundles 含 dsh-workbuddy-connect
4. 重启 DSH，确认模型选择器出现 WorkBuddy 分组，并陪我完成一次对话
```

### 安装后验证

```powershell
$M = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-workbuddy-connect"

# 1. 版本应为 0.12.3
(Get-Content "$M\package.json" -Raw | ConvertFrom-Json).version

# 2. 身份补丁应为 2
(Select-String -Path "$M\lib\host-heartbeat-*.js" -Pattern "normalizeSystemIdentity" -SimpleMatch).Count
```

---

## DSH 0.3.0-rc.4 兼容性

**0.12.3 可直接用在 0.3.0-rc.4 上**。

下载 rc.4 安装包解包后与 rc.3 逐字节比对：插件依赖的 4 个模块
（`dsh-home-paths`、`dsh-llm`、`dsh-llm-pi-ai`、`dsh-host-webserver`）
**只有 `package.json` 的版本号变了，代码一行没动**；依赖的 8 个符号全部还在。

详见 **[DSH-0.3.0-rc.4-COMPAT.md](./DSH-0.3.0-rc.4-COMPAT.md)**。

---

## 兼容性验证记录

以下均为**实机验证**，非静态推测：

| 目标 DSH | 版本门 | 插件加载 | 真实对话 |
|---|---|---|---|
| 0.2.1-rc.2 | ✅ 放行 | ✅ 正常 | ✅ 已验证 |
| 0.2.1-rc.3 | ✅ 放行 | ✅ 正常 | ✅ 已验证 |
| **0.2.1-rc.5** | ✅ 放行 | ✅ 正常 | ✅ 已验证 |

**验证方法**：用目标版本的 headless CLI（`dsh --dump-config`）配合隔离的 `DSH_HOME`，
让 DSH 自身的准入代码裁决；同时以原版 0.7.9 作对照组，确认其被拒绝，排除「假绿灯」。

**rc.3 → rc.5 的 API 面比对**：6 个受管模块的 `lib/*.js` **逐字节相同**，
仅 `package.json` 版本号变化；`PiAiAdapter` 基类文件 sha256 完全一致。

---

## 已修复：WorkBuddy 升级后自动找到新版 Electron（0.12.0）

WorkBuddy 升级会删掉旧版本目录，而 `WORKBUDDY_ELECTRON_BIN` 里写的还是旧路径。
0.12.0 起，**失效的环境变量会自动回退到发现逻辑**，并且发现逻辑认得版本化布局
（`versions\<ver>\WorkBuddy-app.exe`）。

**升级 WorkBuddy 后不需要任何手动操作。**

详见 **[WORKBUDDY-ELECTRON-AUTODISCOVERY.md](./WORKBUDDY-ELECTRON-AUTODISCOVERY.md)**。

---

## 已修复：WorkBuddy 升级后对话 401

**0.10.0 起自动恢复，无需任何手动操作。**

WorkBuddy 升级会在服务端作废 token，而 JWT 的过期时间仍在未来，导致插件
误判"不需要刷新"并一直使用废 token。0.10.0 在收到 401 时强制刷新一次并重试一次。

如果你用的是 0.9.0 或更早版本，遇到此问题请升级到 0.10.0。

详见 **[WORKBUDDY-401-AUTO-RECOVER.md](./WORKBUDDY-401-AUTO-RECOVER.md)**。

---

## 已修复：带图片的消息必报错（0.11.0）

**0.11.0 起修复。** 之前 workbuddy 路由下任何带图的请求都失败：

```
Image request maxImageBytes must be a positive integer.   (INVALID_ATTACHMENT_REF)
```

纯文字正常；但图片一旦进了历史，该会话**后面每一轮都复发**。

根因是插件手工拼 provider profile、不走宿主 `resolveProfiles()`，少带了
`requestImageBudgetCount`（宿主拿它做除数，缺失得 `NaN`），
且把每图上限写成了宿主不读的 `requestImageMaxBytes`。0.11.0 补齐并改名。

**实机已验证**（2026-12-15）：workbuddy 路由下贴一张 1422×985、1.83 MB 的 PNG，正常回应。

---

## 已修复：心跳版本号恒为 `0.0.0`（0.11.0）

0.10.0 改成读 `package.json` 时用了 ESM 里不存在的 `__dirname`，于是永远落到兜底
`0.0.0`。心跳文件只是排障用的信号，功能无影响，但会让人误判安装版本。0.11.0 改用
`import.meta.url`。

---

## 已知问题：WorkBuddy 5.12+ 模型列表变空

WorkBuddy 升级到 5.12.x 后，如果 DSH 里的 WorkBuddy 模型分组整个消失，这是
**插件找不到 WorkBuddy 真正的 Electron 程序**导致的（5.12 起 token 加密存储，
插件需要借 Electron 取密钥，但注册表 `DisplayIcon` 指向的是启动器而非 Electron）。

**修复运行 `WorkBuddyRepair.ps1` 即可**，无需降级 WorkBuddy，也无需改插件代码。

详见 **[WORKBUDDY-5.12-FIX.md](./WORKBUDDY-5.12-FIX.md)**。

---

## 深入了解

架构说明见 **[ARCHITECTURE.md](./ARCHITECTURE.md)** —— 包括回环代理、请求改写、流式转发、
模型目录与版本门机制。改造记录见 **[CHANGELOG.md](./CHANGELOG.md)**。

---

## 目录结构

| 路径 | 内容 |
|---|---|
| `lib/` | 构建产物（打包后代码） |
| `dsh-workbuddy-connect-0.12.3.tgz` | 可直接安装的 tarball |
| `package.json` | 清单（已放宽 peer 范围） |
| `cordis.patch.yml` | Cordis 组合补丁 |
| `tools/sizes.mjs` | 磁盘占用统计脚本 |
| `LICENSE` | MIT，Copyright (c) 2026 Corrine Hu |

> **注意**：本仓库只有构建产物，**没有 `src/` 源码**。
> 上游发布到 npm 的包即为打包后的 `lib/`，本分支在上游停更后无法获取源码，故保持产物形态。

---

## 维护：磁盘占用管理

排查 WorkBuddy 兼容性问题时，很容易在本地堆下大量临时产物——解包的安装包、测试沙箱、反复下载的镜像。一次完整的排查过程实测能堆到 **7.8 GB**。

### 什么该留

| 保留 | 原因 | 典型大小 |
|---|---|---|
| `repo/` | 源码与已发布 tarball，唯一真相来源 | 2 MB |
| 已安装的插件目录 | DSH 正在使用 | — |
| WorkBuddy 安装包（当前版本） | **出问题时的恢复手段**，不用再等 WB 自己下载 | ~554 MB |
| 登录态备份 | 出问题可回滚，很小 | < 20 KB |

### 什么可删

| 删除 | 说明 |
|---|---|
| `sandbox/` | 解包的测试环境，几个 GB，用完即弃 |
| 旧版本安装包 | 已升级上去的版本 |
| 一次性调试脚本 | 排查完就没用了 |

### 实操

统计当前占用（Node 脚本，避免中文路径在 PowerShell 里被编码破坏）：

```bash
node tools/sizes.mjs
```

清理：

```bash
# 测试沙箱（通常最大）
rm -rf sandbox/

# 旧版本安装包
rm -f WorkBuddy-win32-x64-user-<旧版本>.exe
```

### 一个踩过的坑

**不要只用 PowerShell 的 `Test-Path` 判断中文路径的文件是否存在。**

实测中，路径含中文时 PowerShell 可能因编码问题返回 `False`，让人误判文件丢失。判断关键文件是否存在，用 `ls` 或 Node 更可靠：

```bash
ls repo/.git            # 可靠
node -e "console.log(require('fs').existsSync('repo/.git'))"   # 可靠
```

---

## 许可

MIT License，原著作权归 **Corrine Hu** 所有（见 `LICENSE`）。
本分支的兼容性改造同样以 MIT 协议发布。