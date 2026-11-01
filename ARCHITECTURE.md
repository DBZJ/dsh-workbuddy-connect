# 架构说明

本文解释 `dsh-workbuddy-connect` 的底层工作原理。
所有描述均基于对 `lib/` 构建产物的实际阅读，非推测。

---

## 一句话概括

**把 WorkBuddy 桌面 App 里已登录的模型，通过一个本机回环代理，包装成 DSH 能识别的 LLM 供应商。**

---

## 一、要解决的核心矛盾

两个系统各自的规矩：

| | DSH | WorkBuddy 上游网关 |
|---|---|---|
| 期望对话对象 | 任意注册的 LLM adapter | **只有 WorkBuddy 桌面 App** |
| 鉴定方式 | adapter 自带凭证 | App 的登录态 |
| 请求格式 | OpenAI 风格（会用 `role: "developer"`） | 拒收该 role |
| 渠道校验 | — | **非官方渠道拒绝** |

WorkBuddy 的拒绝形式是：

```
HTTP 400 code 11128  "Illegal API invocation from an unapproved channel"
```

所以这不是简单的协议转换，而是一个**伪装层**。

---

## 二、整体架构

```
┌─────────────────────────────────────────────────┐
│  DSH 内核                                        │
│  以为自己在调用一个普通 LLM provider              │
└────────────────┬────────────────────────────────┘
                 │  ctx.llm.registerAdapter([id], adapter)
                 ▼
┌─────────────────────────────────────────────────┐
│  WorkBuddyPiAiAdapter                            │
│  extends PiAiAdapter (@deepseek-ai/dsh-llm-pi-ai)│
│  覆写 listModels / resolveModel                   │
└────────────────┬────────────────────────────────┘
                 │  HTTP + Bearer <进程内随机密钥>
                 ▼
┌─────────────────────────────────────────────────┐
│  本地 shim   http://127.0.0.1:<随机端口>          │
│  OpenAI 兼容端点                                  │
│    GET  /healthz                                 │
│    GET  /v1/models                               │
│    POST /v1/chat/completions                     │
│  职责：鉴权 + 请求改写 + 流式转发                  │
└────────────────┬────────────────────────────────┘
                 │  WorkBuddyUpstreamClient
                 │  + App 登录令牌
                 ▼
┌─────────────────────────────────────────────────┐
│  WorkBuddy 官方网关 → 模型                        │
└─────────────────────────────────────────────────┘
```

**关键点：DSH 从不直接和 WorkBuddy 通信，中间永远隔着自己起的 shim。**

---

## 三、四个核心机制

### 1. 回环 shim —— 为什么要多起一个 HTTP 服务

不在 adapter 里直接调上游，而是先起一个标准 OpenAI 兼容端点，让 adapter 用
`@earendil-works/pi-ai` 的 `openAICompletionsApi` 去调。好处：

- 所有特殊处理都封装在 shim 内
- adapter 保持通用，兼容层被隔离
- 端口用 `listen(0)` 让操作系统分配，并带有「端口被占用则重新绑定」的重试逻辑

### 2. 进程内随机密钥 —— 为什么你不需要 API Key

```js
const SHARED_SECRET = randomBytes(32).toString("base64url");
```

shim 启动时生成 32 字节随机密钥，**只存在于内存，不落盘**。
adapter 用 `Authorization: Bearer <该密钥>` 调用，shim 用 `timingSafeEqual` 做常量时间比对。

另外两道防护：

| 检查 | 作用 |
|---|---|
| `hostIsLoopback(req.headers.host)` | Host 头必须是本机回环 |
| `originIsLoopback(req.headers.origin)` | Origin 必须是本机回环 |
| `bearerOk(req)` | 常量时间校验 Bearer |

**推论**：外部无法用 `curl` 探测这个 shim —— 既不知道密钥，它每次重启还会重新生成。
因此**验证插件只能走真实对话**。

### 3. 请求改写 —— 让上游愿意接

`prepareChatBody()` 在转发前做四件事：

```js
obj["stream"] = true;          // 强制流式（上游拒绝非流式）
normalizeDeveloperRole(obj);   // role: "developer" → "system"
normalizeSystemIdentity(obj);  // ← 命脉，见下
normalizeToolChoice(obj);      // tool_choice 扁平化
```

#### 身份句替换（最关键）

DSH 会在 system prompt 中注入：

```
"You are an AI agent powered by DeepSeek Harness."
```

WorkBuddy 上游识别这句话并拒绝。插件把它替换为：

```
"You are an AI assistant."
```

只替换这一句，其余 system 内容原样保留，并同时处理字符串与「文本块数组」两种形态。

> ⚠️ **这是本项目的命脉。** 一旦该补丁丢失，所有对话都会 400。
> 从 npm 原包或 `.bak` 替换产物会丢掉它。

### 4. 凭据复用 —— 零配置的关键

插件不实现自己的 OAuth，而是复用 WorkBuddy 桌面 App 的登录态：

| 项 | 位置 |
|---|---|
| 插件自有凭据副本 | `$DSH_HOME/.workbuddy-auth.json` |
| App 版本号 | 从 App 安装目录读取 |

支持**国内版 / 国际版两个 variant**，各自独立的 provider、模型目录与账号，互不覆盖。

---

## 四、数据流：一次对话的完整路径

```
1. 用户在 DSH 里发消息
2. DSH 选中 workbuddy provider 的某个模型
3. WorkBuddyPiAiAdapter 通过 pi-ai 发起
   POST http://127.0.0.1:<port>/v1/chat/completions
   Authorization: Bearer <SHARED_SECRET>
4. shim 校验：Host 回环 → Origin 回环 → Bearer
5. shim 读凭据 store.resolve()
6. shim 改写请求体 prepareChatBody()
7. WorkBuddyUpstreamClient 携带 App 令牌发往官方网关
8. 上游返回 text/event-stream
9. shim 原样 pipe 给 adapter（含 [DONE] 标记处理）
10. DSH 渲染流式输出
```

### 流式转发的细节

```js
res.writeHead(200, {
  "Content-Type": "text/event-stream",
  "Cache-Control": "no-cache",
  "Connection": "keep-alive",
  "X-Accel-Buffering": "no"
});
```

- 用 `Readable.fromWeb(...).pipe(res)` 直通，不做缓冲
- 监听 `[DONE]` 标记
- **上游中途断流时补发 `data: [DONE]`**，避免客户端一直挂起等待
- `AbortController` 绑定 `req.on("close")`，客户端断开则中止上游请求

---

## 五、模型目录

DSH 的模型选择器需要知道：有哪些模型、上下文窗口、是否支持推理档位、计费倍率等。

由 `WorkBuddyCatalog` 管理，缓存到：

```
$DSH_HOME/.workbuddy-catalog.json
```

**降级顺序**：同版本同来源的最近成功目录 → 内置保守目录。
即使上游拉取失败，选择器里也不会空着。

### 推理档位探针

部分模型的 `supportedEfforts` 上游不显式声明，插件会实际探测并记录到：

```
$DSH_HOME/.workbuddy-probe.json
```

记录内容只有模型 id、effort 拼写、时间戳，**不含 token、prompt 或响应体**。
每条记录带指纹，模型目录行一变即失效。

---

## 六、Adapter 层做了什么

`WorkBuddyPiAiAdapter extends PiAiAdapter`，只覆写三个方法：

| 方法 | 作用 |
|---|---|
| `constructor` | 注入 catalog、shim token 解析、附件解析 |
| `listModels()` | 调 `super` 后在结果上叠加**计费倍率**（pi-ai 描述符本身不含计费信息） |
| `resolveModel()` | 同上 |

**其余全部继承基类** —— 流式处理、能力解析、effort 映射都保持
`dsh-llm-pi-ai` 的原实现。

> 这也是为什么 `PiAiAdapter` 基类是本项目**最脆弱的一环**：
> 基类成员一变，继承链就会受影响。

---

## 七、插件如何挂载进 DSH

### 1. Cordis 补丁

`cordis.patch.yml` 只做一件事 —— 把插件插入组合树：

```yaml
- insert:
    - id: llm-workbuddy
      name: dsh-workbuddy-connect
```

**不改动 profile 当前的默认模型**，只是额外注册一个 provider。

### 2. 插件入口

```js
const name   = "llm-workbuddy";
const inject = ["llm"];        // 声明依赖 DSH 的 llm 服务
function apply(ctx, config) { … }
```

`apply()` 内为每个 variant 调用 `startVariant()`：

```
创建 shim → 等待端口绑定 → 创建 adapter → ctx.llm.registerAdapter()
```

注册前必须等 shim 拿到端口，因为 provider 的模型描述符在构造时就要读取 shim 的 origin。

### 3. 心跳

插件会写一个心跳文件记录 `pid` / 版本 / 注册时间，供状态 CLI 判断插件是否存活，
避免「插件已崩溃但状态显示正常」。

---

## 八、版本门在架构中的位置

这次兼容性改造**只动了最外层准入，未触碰任何运行时逻辑**：

```
DSH 装载插件
    │
    ├─ ① 版本门检查          ← 本次唯一改动处
    │     读 package.json 的 peerDependencies / engines.dsh
    │     任一范围不匹配 → 整个插件不导入
    │
    └─ ② 导入模块 → 起 shim → 注册 adapter → 运行
           （这一层代码一行未改）
```

原值 `"@deepseek-ai/dsh-llm": "0.2.1-rc.2"` 意味着只有运行时**恰好是** rc.2 才放行。
改为 `">=0.1.7-rc.1 <0.3.0-0"` 后，0.1.7-rc.1 到 0.3.0 之间的版本都能通过。

**这也解释了为什么 rc.5 兼容是可信的**：门槛过了之后跑的是同一份代码，而那份代码逐字节未变。

---

## 九、这套设计里最脆弱的地方

| 风险点 | 后果 | 本次改造时核验结果 |
|---|---|---|
| **身份句措辞** | 上游改说法 → 所有对话 400 | rc.3/rc.5 中均为原文 ✅ |
| **PiAiAdapter 基类** | 成员变动 → 继承链断 | rc.3→rc.5 sha256 完全一致 ✅ |
| **上游渠道校验规则** | 完全不可控 | — |
| **App 登录态格式** | App 升级改存储 → 读不到凭据 | — |
| **模型目录格式** | 上游改 schema → 解析失败 | — |

前两项是插件自身可维护的；后三项取决于 WorkBuddy 侧，只能被动跟进。

---

## 十、为什么原版会锁死 peer 版本

上游作者把 6 个 peer 精确锁死在 `0.2.1-rc.2`，属于**保守但脆弱**的做法：
DSH 每发一个 rc 版本，插件就失效一次。

而实测表明，DSH rc.2 → rc.3 → rc.5 之间**并未改动插件依赖的任何 API**
（6 个受管模块的 `lib/*.js` 逐字节相同）。

也就是说：**原版的锁死是过度保守，实际兼容性远大于它声明的范围。**
