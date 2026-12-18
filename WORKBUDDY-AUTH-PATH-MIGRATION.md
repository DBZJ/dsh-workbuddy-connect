# WorkBuddy 5.13.1 迁移了 auth 文件（0.12.2）

日期：2026-12-18
适用：dsh-workbuddy-connect 0.12.2+

---

## 一、现象

别的机器上插件突然报「API 密钥无效」/ 401，并且**那边刚刚重新登录过 WorkBuddy**。

---

## 二、根因

### WorkBuddy 5.13.1 把登录态文件搬了家

```
旧  %LOCALAPPDATA%\CodeBuddyExtension\Data\Public\auth\workbuddy-desktop.info
新  ~/.workbuddy/auth/workbuddy-desktop.info
```

新目录旁边有 `.migrated` 标记：

```json
{"version":1,"result":"copied","migratedAt":"...","appVersion":"5.13.1"}
```

### 插件只认旧路径

`defaultDesktopAuthCandidates()` 的 win32 分支只有两处：

```js
if (process.platform === "win32") return [
  join(home, "AppData", "Local", "CodeBuddyExtension", "Data", "Public", "auth", "workbuddy-desktop.info"),
  join(home, "AppData", "Roaming", "CodeBuddyExtension", "Data", "Public", "auth", "workbuddy-desktop.info")
];
```

所以它**一直在读搬走留下的旧文件**。而旧文件里的 token 已被服务端吊销：

```
invalid_grant: refresh token revoked
```

插件拿这个废 token 去请求 → 401 → DSH 显示「API 密钥无效」。

> 注意：旧文件**仍然存在**，只是内容过期了。所以「文件存在」不等于「能用」。

---

## 三、修复（0.12.2）

### 1. win32 候选路径加上新目录（并排在最前）

```js
if (process.platform === "win32") return [
  join(home, ".workbuddy", "auth", "workbuddy-desktop.info"),
  join(home, "AppData", "Local", ...),
  join(home, "AppData", "Roaming", ...)
];
```

- CN 与 AI 两个变体都覆盖（`desktopAuthCandidatesFor` 会替换文件名）
- 新路径排在第一位：迁移完成后新文件才是权威的

### 2. doctor.mjs 不再误报

原来的 doctor 有两个问题：

- 硬编码旧的 `AppData\Local` 路径，**不看 `WORKBUDDY_AUTH_FILE` 也不看新目录**
- 解出 token 就报「健康」，**从不真的发一次上游请求**

所以它可能读着旧文件还告诉你一切正常——这比没有诊断更糟。

现在：

- 候选顺序与插件完全一致
- 打印**全部**候选的存在情况
- 真的解密 token，真的调 `/v3/config` 与 `/v2/chat/completions`
- 上游 401 时明确报「token 被拒」

---

## 四、验证

```
6. auth file
   candidates, in probe order:
     EXISTS 11875B  ...\.workbuddy\auth\workbuddy-desktop.info
     EXISTS 11875B  ...\AppData\Local\CodeBuddyExtension\...\workbuddy-desktop.info
     missing        ...\AppData\Roaming\...\workbuddy-desktop.info
   [ OK ] using C:\Users\...\.workbuddy\auth\workbuddy-desktop.info

7. upstream call with that file's token
   [ OK ] token decrypted (1655 chars)
   access token expires: 2027-01-15T00:51:38.613Z (27.8 days)
   GET /v3/config -> 200 (18 models)
   [ OK ] token accepted by upstream
   POST /v2/chat/completions -> 200 text/event-stream
```

另外，加载打过补丁的 store，它选中的凭据 `expiresAtMs` 是 **2027-01-15**，
对得上新文件的过期时间（旧文件是 2027-01-11）—— 说明确实读了新路径。

---

## 五、用户要不要设环境变量

**不用。** 0.12.2 起自动找到新路径。

如果之前为了绕过而设过 `WORKBUDDY_AUTH_FILE`，可以删掉：

```powershell
[Environment]::SetEnvironmentVariable('WORKBUDDY_AUTH_FILE', $null, 'User')
```

顺带：`WORKBUDDY_ELECTRON_BIN` 现在也不需要了——0.12.0 起自动发现。
不设反而更稳（设了且路径失效时还会先试它）。

---

## 六、以后还会不会重演

**可能会。** 只要 WorkBuddy 继续改变它写文件的位置，插件就得跟着改假设。
不过 0.12.2 把 auth 文件也纳入了「多候选探测」，与 Electron 的处理方式一致了。

新增一个路径时，只改 `defaultDesktopAuthCandidates()` 一处即可。
