# WorkBuddy 5.13 认证变化与回退方案

> 适用版本：WorkBuddy 5.13.0+ / dsh-workbuddy-connect 0.9.0
> 记录时间：2026-12-14
> 状态：**5.13 尚未适配**，临时方案是回退到 5.12.3

---

## 一、问题现象

WorkBuddy 自动升级到 **5.13.1** 后，DSH 里的 WorkBuddy 模型：

- 模型列表**能正常显示**（17 个）
- 但发消息**必然失败**：

```
本轮运行失败 502: {"message":"workbuddy upstream server (http 0):
transport error: TypeError: fetch failed","type":"server","code":"server"}
```

新开会话则提示「API 密钥无效」。

---

## 二、根因（实测证据）

用**同一个 token** 请求两个端点：

| 端点 | 5.13.1 | 5.12.3 |
|---|---|---|
| `GET /v3/config`（拉模型） | **200** ✅ | **200** ✅ |
| `POST /v2/chat/completions`（对话） | **401** ❌ | **200** ✅ |

401 返回的是网关 HTML，不是业务错误：

```html
<html><head><title>401 Authorization Required</title></head>
<body><center><h1>401 Authorization Required</h1></center>
<hr><center>openresty</center>
```

`server: APISIX/3.9.1`

**结论：token 有效，是服务端在网关层拒绝了对话请求。**

### 不是插件请求头的问题

用 5.12.3 实测三种请求头组合，**全部返回 200**：

```
minimal（插件0.9.0实际发送的）  -> 200  text/event-stream
full gateway headers            -> 200  text/event-stream
official WorkBuddy UA           -> 200  text/event-stream
```

说明插件的请求构造**完全正确**，问题在服务端策略。

---

## 三、5.13 里发现了什么

从 5.13.1 的 `app.asar` 中提取到这些机制：

### ACP 会话认证

```js
async function buildHeaders(){
  let e={...i}, t = await resolveAcpAuthToken(r,n);
  return t && (e.Authorization = `Bearer ${t}`), e
}

// 响应头下发会话令牌，后续请求必须带上
P && (a['acp-session-token'] = P)
```

配合 `acp-connection-id` 使用。响应头里必须存在 `Acp-Connection-Id`，否则报错：

```js
if (!y) throw Error('Server did not return Acp-Connection-Id header')
```

### 网关请求头

```js
var gM = [
  ['X-IDE-Type','WorkBuddy'],
  ['X-IDE-Name','WorkBuddy'],
  ['X-IDE-Version','0.0.0'],
  ['X-Private-Data','true'],
  ['X-Product','SaaS']
];
```

外加 `X-Agent-Intent: craft`、`X-Agent-Purpose: conversation`、`x-codebuddy-request: 1`。

> **注意**：这些头在 5.12.3 里**同样存在**。所以它们不是 5.13 的新增项，
> 也不是 401 的原因。真正的差异在服务端判定，客户端代码看不出来。

---

## 四、临时方案：回退到 5.12.3

### 为什么要卸载重装

直接运行安装包会返回 **exit code 2**——NSIS 的降级保护，检测到已装更高版本就拒绝。

### 完整步骤

```powershell
# 1. 备份整个安装目录
Copy-Item "E:\WorkBuddy" "F:\backup\WorkBuddy-5131" -Recurse

# 2. 退出 WorkBuddy（含托盘）

# 3. 卸载
& "E:\WorkBuddy\Uninstall WorkBuddy.exe" /S

# 4. 装回 5.12.3（指定 E 盘，否则会装到 %LOCALAPPDATA%）
& "E:\wb-5.12.3-setup.exe" /S /D=E:\WorkBuddy

# 5. 验证
Get-Content "E:\WorkBuddy\activation.record"
# 应显示 5.12.3
```

> ⚠️ `/D=` 必须放**最后**且**不加引号**，这是 NSIS 的规矩。

### 安装后要做的

**1. 重新登录 WorkBuddy**

卸载会清除登录态（`workbuddy-desktop.info` 变成 `logged-out`）。

**2. 重设环境变量**

```powershell
[Environment]::SetEnvironmentVariable(
  "WORKBUDDY_ELECTRON_BIN",
  "E:\WorkBuddy\versions\5.12.3\WorkBuddy-app.exe",
  "User")
```

**3. 完全退出 DSH（含托盘）再启动**

环境变量只在进程启动时读取。

---

## 五、阻止自动更新

WB 会自己下载新版本。实测日志：

```
[2026-12-14T04:29:18] State changed: downloading | progress=27.2%
```

安装包暂存在：

```
%LOCALAPPDATA%\@genieworkbuddy-desktop-updater\installer.exe
```

### 拦截方法

```powershell
$dir = "$env:LOCALAPPDATA\@genieworkbuddy-desktop-updater"

# 删掉已下载的安装包
Get-ChildItem $dir -File | Remove-Item -Force

# 加 deny-write ACL，阻止再次下载
$me = "$env:USERDOMAIN\$env:USERNAME"
$acl = Get-Acl $dir
$rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
  $me, "CreateFiles,WriteData,CreateDirectories,AppendData",
  "ContainerInherit,ObjectInherit", "None", "Deny")
$acl.AddAccessRule($rule)
Set-Acl -Path $dir -AclObject $acl
```

验证：

```powershell
try { Set-Content "$dir\test.txt" "x" -ErrorAction Stop; "未生效" }
catch { "已拦截" }
```

### 撤销

```powershell
$acl = Get-Acl $dir
$acl.Access | Where-Object { $_.AccessControlType -eq 'Deny' } | ForEach-Object { $acl.RemoveAccessRule($_) }
Set-Acl $dir $acl
```

---

## 六、常见坑

### 环境变量污染

测试密钥时如果设置过 `ELECTRON_RUN_AS_NODE=1`，**必须清掉**再启动 WorkBuddy：

```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
```

否则 WB 会被当成 Node 解释器运行，秒退，报错形如：

```
WorkBuddy-app.exe: bad option: --enable-logging
```

（这个报错格式就是 Node 的特征，看到它就该想到变量污染。）

### 复制版本目录行不通

手动把 `versions\5.12.3` 复制进安装目录**会被自动删除**——WB 启动时会清理非当前版本的目录。

必须走「卸载 → 重装」。

### 静默安装默认装到 C 盘

不加 `/D=` 参数时，会装到：

```
%LOCALAPPDATA%\Programs\WorkBuddy
```

不是原来的 `E:\WorkBuddy`。务必显式指定。

---

## 七、待办：适配 5.13

要彻底解决，需要搞清 5.13 服务端到底加了什么校验。已知线索：

1. ACP 机制在 5.12.3 里**已经存在**，但服务端没强制
2. 5.13 下 `/v2/chat/completions` 在**网关层**就被拒（APISIX）
3. 可能的方向：
   - 客户端版本白名单（`X-IDE-Version` 被服务端校验）
   - ACP 握手成为强制
   - 某个新增的签名头

**下一步**：抓 5.13 客户端自己的真实请求，逐字段对比。

---

## 八、给其他用户的建议

如果用户的 WB 自动升到了 5.13：

1. **先确认现象**——模型能列出但对话 502/401
2. **不要急着重装**，先确认是不是这个原因
3. **回退到 5.12.3**（按上面步骤）
4. **装完拦截自动更新**，否则过几天又升上去

长期方案要等插件适配 5.13。
---

## 九、进一步研究结论（2026-12-14 补充）

### 已排除的假设

本鱼做了多组对照实验，逐个排除：

| 假设 | 实验 | 结果 |
|---|---|---|
| `X-IDE-Version` 被校验 | 分别发 `5.12.3` / `5.13.1` / `0.0.0` / `99.0.0` | **全部 200**，完全不影响 |
| 缺少网关请求头 | 对比最小头 vs 完整 5.13 网关头 | **都是 200** |
| User-Agent 不对 | 用官方 `WorkBuddy/5.12.3` UA | **200** |
| 域名不对 | 测 `copilot.tencent.com` / `www.codebuddy.cn` / `www.workbuddy.cn` | **全 200** |
| 插件请求构造有误 | 最小头（插件实际发送的） | **200** |

**结论：插件的请求构造完全正确，问题不在客户端。**

### ACP 机制的真实定位

ACP 在 **5.12.3 里就已经存在**，不是 5.13 新增：

```js
// 5.12.3 的代码
async function buildHeaders(){
  let n=e.headers, o=await t.Y(i,r);
  return o&&(a.Authorization=`Bearer ${o}`), M&&(a['acp-session-token']=M), a
}
if (!y) throw Error('Server did not return Acp-Connection-Id header')
```

它服务于 **`/acp` 长连接通道**（`/acp/bootstrap` 建立会话），
和 `/v2/chat/completions` 是**两条独立通道**。

所以 ACP **不是** 5.13 对话 401 的直接原因。

### 当前 token 的结构

```
iss:   https://www.workbuddy.cn/auth/realms/copilot
aud:   account
scope: acr offline_access profile basic roles email web-origins
typ:   Bearer
```

**scope 里没有任何 ACP 相关权限**——但这个 token 在 5.12.3 下工作正常。

### 剩下的可能性

按可能性排序：

1. **5.13 登录流程换发的 token 权限不同**
   升级后强制重新登录，新 token 的 `sessionState` / `aud` 可能变了。
   旧的加密 token 文件在新版本里可能被判定为「需要重新授权」，
   而 `/v3/config` 是弱校验端点所以还能通。

2. **服务端按 `sessionState` 做了灰度**
   token payload 里有 `sessionState: c9041a97-...`，服务端可能对这个会话
   标记了「必须升级」。

3. **5.13 走了不同的 chat 通道**
   可能 5.13 默认不再用 `/v2/chat/completions`，而是走 ACP `/acp` 长连接。
   那样旧路径被服务端废弃也是合理的。

### 下一步验证方法

要确认，需要抓 **5.13 客户端自己的真实请求**：

```powershell
# 用 mitmproxy / Fiddler 抓包，或在 5.13 里开 devtools Network
# 重点看：POST 到哪个 URL、带了哪些头、Authorization 是不是同一个 token
```

对比抓到的请求和插件发的请求，差异点就是答案。

### 给维护者的建议

**短期**：维持 5.12.3 + 拦截更新（本文档第四、五节）。

**中期**：等 5.13 普及后，抓包确定真实差异，再改插件。

**注意**：不要盲目放宽 peer 范围到支持 5.13——版本门能过不代表能用，
用户升级后会遇到 401 而不知道原因。**宁可让版本门拦住，也不要静默失败。**

---

## 十、重要提醒：版本门的作用

插件的 peer 范围当前是 `>=0.1.7-rc.1 <0.4.0-0`，涵盖 DSH 0.3.x。

**但 DSH 版本门管不到 WorkBuddy 的版本。**

WorkBuddy 升级是独立事件，插件无法预知。所以：

- DSH 升级 → 版本门会拦（可预测）
- WorkBuddy 升级 → **没有任何拦截**（不可预测）

这也是为什么要有本文档——让用户遇到问题时能快速定位。
