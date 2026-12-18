# DSH 0.3.0-rc.4 兼容性确认

日期：2026-12-18
结论：**插件 0.12.0 可直接用在 DSH 0.3.0-rc.4 上，无需改动。**

---

## 版本范围

| 项 | 值 |
|---|---|
| 最新 DSH | 0.3.0-rc.4（2026-12-17 发布） |
| 插件 peer 范围 | `>=0.1.7-rc.1 <0.4.0-0` |
| 版本门结果 | **PASS** |

版本门：所有 `@deepseek-ai/dsh-*` peer 范围都覆盖 0.3.0-rc.4。

---

## API 层面：rc.4 没动插件依赖的模块

下载 0.3.0-rc.4 安装包（312,770,288 字节）解包后，与 rc.3 逐字节比对：

| 模块 | 文件数 | 变化 |
|---|---|---|
| `dsh-home-paths` | 7 | 仅 `package.json`（版本号），**代码相同** |
| `dsh-llm` | 42 | 仅 `package.json` |
| `dsh-llm-pi-ai` | 42 | 仅 `package.json` |
| `dsh-host-webserver` | 25 | 仅 `package.json` |

插件依赖的符号全部还在：

```
PiAiAdapter                   yes
Config                        yes
apply                         yes
inject                        yes
name                          yes
supportedProtocols            yes
resolveImageAttachmentAccess  yes
resolveDshHome                yes

pi-ai export lines equal: true
```

---

## 其他 bundle 的版本门

rc.3 → rc.4 没有新增被拒的插件，都是同样 2 个：

| 插件 | 版本 | 状态 |
|---|---|---|
| `dsh-ops` | 0.5.7 | REJECT（`engines.dsh` 上限 <0.2.3） |
| `dsh-oil-ui` | 0.4.18-dev.0 | REJECT（`engines.dsh` 上限 <0.3.0） |

其余 16 个（包括本插件）在 rc.4 下全部 OK。

---

## 顺带：DSH 把任何 401 都显示成「API 密钥无效」

在 DSH 的 asar 里查到分类逻辑：

```js
if (status === 401 || status === 403 || ["authentication_error","permission_error"].includes(type)) code = "AUTH";
// ...
return code === "AUTH" ? t("message.failure.auth") : message   // → "API 密钥无效"
```

而插件会返回 401 的只有两处：

1. 本机 loopback 的 bearer 校验失败 → `unauthorized`
2. `store.resolve()` 抛错 → `not_signed_in`

**所以「API 密钥无效」不一定是 token 真失效**，也可能是「找不到凭据」或「凭据读不出来」。

排查时用 `tools/doctor.mjs`（见下）能看出是哪一步。

---

## 新增：`tools/doctor.mjs`

给别的机器用的独立自检脚本。对方跑：

```bash
node tools/doctor.mjs
```

它会按插件真实的顺序走一遍并报告卡在哪：

1. 插件版本（低于 0.12.0 会提示：那个版本没有自动发现）
2. `WORKBUDDY_ELECTRON_BIN` 是否存在、路径是否还在
3. WorkBuddy 安装（版本化布局 / 扁平布局）
4. Electron 二进制
5. at-rest 密钥是否取得到
6. 桌面凭据文件与插件自有副本

只打印大小和状态，**不打印任何 token**。
