# 改造说明（Changelog）

本项目是 [corrinehu/dsh-workbuddy-connect](https://github.com/corrinehu/dsh-workbuddy-connect) 的兼容性维护分支。
上游已于 2026-10-19 停止更新并下架，无法等待官方适配，故由本分支接管版本兼容。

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
