# 401 自动恢复（0.10.0）

> 解决问题：WorkBuddy 升级后 token 被服务端作废，插件报 401 且不会自愈。

---

## 一、问题现象

WorkBuddy 自动升级后，DSH 里的 WorkBuddy 模型：

- 模型列表**能正常显示**
- 发消息报错：

```
本轮运行失败 502: workbuddy upstream server (http 0):
transport error: TypeError: fetch failed
```

或新会话提示「API 密钥无效」。

**用户唯一的出路是重新登录 WorkBuddy**，但没人知道要这么做。

---

## 二、根因

### WorkBuddy 升级会强制重新登录

升级过程中 WorkBuddy 会：

1. 清除本地登录态（留下 `workbuddy-desktop.info.logged-out`）
2. 服务端**作废旧 token**
3. 要求用户重新授权

### 作废的 token 在插件眼里仍"有效"

JWT 里的 `exp` 还是未来时间：

```
exp: 1799642669  →  2027-01-11（还有 28 天）
```

但服务端已经把它拉黑了。插件的刷新判断只看时钟：

```js
needsRefresh(credential) {
  if (credential.expiresAtMs <= 0) return true;
  return Date.now() + this.refreshMarginMs >= credential.expiresAtMs;
}
```

**28 天后才过期 → 插件认为不需要刷新 → 一直用废 token → 一直 401。**

### 实测证据

同一台机器，5.13.1 版本不变：

| token | `/v3/config` | `/v2/chat/completions` |
|---|---|---|
| 作废的旧 token | 200 | **401** |
| 重新登录后的新 token | 200 | **200** |

**版本不是原因，token 才是。**

> 补充：`/v3/config` 对 token 校验较松，所以模型列表能出来，
> 造成"看起来正常"的假象。

---

## 三、修复（0.10.0）

### 改动点

**收到 401 时强制刷新一次并重试一次。**

`lib/index.js` — `chatCompletions` 里：

```js
let result = await client.chatStream(credential, prepared, controller.signal);
if (!result.ok && result.status === 401 && typeof store.refreshAfterUnauthorized === "function") {
  try {
    credential = await store.refreshAfterUnauthorized(credential);
    result = await client.chatStream(credential, prepared, controller.signal);
  } catch {}
}
```

`lib/host-heartbeat-*.js` — 新增方法：

```js
async refreshAfterUnauthorized(credential) {
  if (credential === void 0 || credential === null) return credential;
  if (typeof credential.accessToken !== "string") return credential;
  if (credential.refreshToken === "") return credential;
  this.inflight ??= this.refreshNow(credential).finally(() => {
    this.inflight = void 0;
  });
  return await this.inflight;
}
```

### 为什么不会无限循环

**重试只做一次。** 如果刷新后的 token 仍被拒，第二次失败会直接上报，
不会再触发刷新。实测验证：

```
case1: 401 → 刷新 → 重试成功
  token sequence : stale -> fresh
  refreshes      : 1
  PASS: exactly one retry

case2: 刷新后仍是坏 token
  case2 refreshes: 1
  case2 final ok : false
  PASS: no loop on persistent 401
```

### 已经并入 inflight

`refreshNow` 被包进 `this.inflight`，和 `resolve()` 的刷新共用同一个去重机制——
并发请求不会触发多次刷新。

### 没有 refreshToken 时不动

如果凭据里没有 `refreshToken`，直接返回原凭据，让 401 正常上报，
不会抛奇怪的错误。

---

## 四、用户会遇到什么

**升级 WorkBuddy 后第一次发消息**，会：

1. 拿到 401
2. 插件自动刷新 token（静默）
3. 重试成功

**用户无感知，不需要手动重新登录。**

前提是本地还有可用的 `refreshToken`。如果 WorkBuddy 把 refresh token 也作废了，
刷新会失败，那时仍需要用户重新登录一次——但插件会正常上报错误，不会卡死。

---

## 五、版本兼容

| 插件版本 | 行为 |
|---|---|
| ≤ 0.9.0 | token 被作废后只能手动重新登录 |
| **0.10.0** | **401 自动刷新并重试** |

peer 范围不变：`>=0.1.7-rc.1 <0.4.0-0`（兼容 DSH 0.2.x 和 0.3.x）。

---

## 六、验证记录

```
环境: WorkBuddy 5.13.1 + DSH 0.2.2-rc.5 + 插件 0.10.0

token 有效期: 2027-01-11（28 天）
/v3/config           -> 200 application/json
/v2/chat/completions -> 200 text/event-stream

语法: node --check 通过
身份补丁 normalizeSystemIdentity: 2 处，保留完好
```
