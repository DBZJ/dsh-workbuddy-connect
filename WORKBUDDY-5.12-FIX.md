# WorkBuddy 5.12+ 模型列表变空的修复

## 现象

WorkBuddy 自动更新到 **5.12.x** 之后，DSH 里的 WorkBuddy 模型分组整个消失，插件像是失效了。
回退到 5.11.x 就恢复正常。

---

## 根因

**不是插件不支持加密，是插件找错了程序。**

### 链路是这样的

WorkBuddy 从 5.6 起就把 `auth.accessToken` / `auth.refreshToken` 加密存盘（AES-256-GCM 信封）：

```json
{
  "accessToken": {
    "$wbEncrypted": 1,
    "envelope": "eyJzdWl0ZSI6MSwia2V5SWQiOi..."
  }
}
```

插件**本来就会解密**。它的办法是：借 WorkBuddy 自己的 Electron 跑一趟，取回 at-rest 密钥。

```js
process.stdout.write(String(
  process._linkedBinding("electron_browser_workbuddy_storage").loggerGet()
));
```

**问题出在"找哪个程序"这一步。** 插件靠注册表 `DisplayIcon` 定位 Electron，而 5.12.3 把它指到了：

```
E:\WorkBuddy\WorkBuddy.exe        ← 545 KB，只是个启动器
```

真正的 Electron 在版本化目录里：

```
E:\WorkBuddy\versions\5.12.3\WorkBuddy-app.exe   ← 195 MB
```

### 实测对比

| 用来跑辅助脚本的程序 | 返回内容 |
|---|---|
| `WorkBuddy.exe`（启动器） | `activation-log launch child-started pid=...` |
| `WorkBuddy-app.exe`（真 Electron） | `{"version":1,"atRestSecretKey":"Sik9U5aX..."}` |

### 完整因果链

```
插件按 DisplayIcon 找到启动器
  → 启动器把参数当启动命令，返回日志而非密钥
  → 解密失败
  → 插件判定「未登录」
  → 模型列表为空
```

> 注意：异常是从 `readDesktop()` 抛出的，而 `current()` 用的是
> `Promise.all([readDesktop(), readOwn()])` —— desktop 一侧抛错会炸掉整条链，
> 所以**光放一份明文凭据副本是没用的**，必须在源头修。

---

## 修复

插件自带一个开关，专门用来指定"该用哪个程序去要钥匙"：

```
WORKBUDDY_ELECTRON_BIN
```

（代码位置：`resolveElectronPath()`，优先读这个环境变量。）

### 一键修复

```powershell
powershell -ExecutionPolicy Bypass -File WorkBuddyRepair.ps1
```

脚本会：

1. **从注册表**发现 WorkBuddy 安装位置（`DisplayIcon` / `UninstallString` / `InstallLocation`）
2. 收集所有候选 exe，按大小降序
3. 逐个检查文件头是否含 `Electron` 标记，**跳过启动器，选中真正的 Electron**
4. 用 `.js` 文件方式跑一次密钥探测，确认能拿到 `atRestSecretKey`
5. 写入用户环境变量 `WORKBUDDY_ELECTRON_BIN`

**然后完全退出 DSH（含托盘图标）再启动。**

> 环境变量只在进程启动时读取，刷新界面无效。

---

## 设计要点

### 不写死盘符

脚本**不假设** WorkBuddy 装在 `E:\`。安装位置全部来自注册表，所以：

- `C:\`、`D:\`、`E:\` 都行
- 自定义路径也行
- 版本化布局（`versions\<ver>\`）和传统平铺布局都支持

### 靠文件内容识别 Electron，不靠文件名

不猜 `WorkBuddy-app.exe` 就一定对，而是**读文件头找 `Electron` 标记**：

| 文件 | 大小 | Electron 标记 |
|---|---|---|
| `WorkBuddy.exe` | 532 KB | 0 处 |
| `WorkBuddy-app.exe` | 195 MB | 117 处 |

这样即使以后 WorkBuddy 改了 exe 命名也能认出来。

### 探测脚本用文件传，不用 `-e`

`--eval` 方式传 JavaScript 会被 shell 的引号规则反复折腾，实测踩过：

```
传过去：process._linkedBinding(electron_browser_workbuddy_storage)
应该是：process._linkedBinding("electron_browser_workbuddy_storage")
```

引号被吃掉，Electron 报语法错误。改成写临时 `.js` 文件后彻底没有引号问题。

---

## 验证方法

修完后手打一枪，确认链路通：

```powershell
# 1. 确认环境变量已写入
[Environment]::GetEnvironmentVariable("WORKBUDDY_ELECTRON_BIN","User")

# 2. 确认密钥能拿到（脚本第 4 步已经做过）
```

正常应该看到 `secret obtained (44 chars)` 和 `DONE`。

---

## 以后的维护

**WorkBuddy 每次大版本升级后**，`versions\` 下会多出新目录。

好消息是：**脚本每次运行都会重新扫描**，所以你不需要改任何东西，重跑一次就行。
它总是挑当前最新的、真正的 Electron。

---

## 相关背景

- WorkBuddy 5.6 起启用了 at-rest 字段加密（CN 版），AI 版从 5.6.2 跟上
- 解密用的 AAD（附加认证数据）格式是 `WB-AAD\0` + `WBEV1` + `sym-v1` + suite + keyId + 尾部标记
- 密钥派生：`protectorKey = sha256(atRestSecretKey, utf8)`
- 这些细节插件源码里都有，见 `host-heartbeat-*.js` 的 `desktop-credential-protection` 段
