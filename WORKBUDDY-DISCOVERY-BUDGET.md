# 发现预算耗尽：中文输出导致整段回退 PowerShell（0.12.3）

日期：2026-12-18
适用：dsh-workbuddy-connect 0.12.3+

---

## 一、现象

一台机器上，**没有设置 `WORKBUDDY_ELECTRON_BIN`** 时插件读不出 at-rest 密钥 →
模型用不了。设回环境变量就正常。

---

## 二、根因

### reg.exe 的输出里有中文

中文 Windows 上，`reg query <root> /s` 的 `DisplayName` 里有中文字符
（例如 "腾讯文档"）。而插件对 `reg.exe` 的输出的处理是：

```js
const raw = await runTool(root, signal);
if (isAsciiOnly(raw)) return raw.toString("utf8");
return await runFallback(root, signal);   // ← 只要有一个非 ASCII 字节，整段改走 PowerShell
```

### 三个根 × 一次 PowerShell = 超过预算

- Windows 的 uninstall 根有 **3 个**（HKCU、HKLM、WOW6432Node）
- 每个根的 reg 输出都含中文 → **每个都要启动一次 PowerShell**
- 那边机器上三次 PowerShell 加起来 ≈ **13.6 秒**
- 而发现预算 `discoveryBudgetMs` 只有 **10 秒**

于是每处都卡在 10.0 秒整超时 → `electron-discovery-incomplete`。

> 这是源码注释里自己写过的边界情况：
> "a machine where every root is both slow *and* non-ASCII, needing more than
> the budget in total — still ends as a safe 'we could not check'"。
> 那台机器正是这种。

---

## 三、修复

### 1. 本地用系统 OEM 代码页解码

`reg.exe` 写的是**控制台代码页**（OEMCP），不是 UTF-8。所以不用猜，直接问系统：

```js
// 从注册表读 OEMCP（不启动进程）
HKLM\SYSTEM\CurrentControlSet\Control\Nls\CodePage → OEMCP

// 用 TextDecoder 解码
new TextDecoder(label).decode(bytes)   // 936 → gbk
```

**安全网**：解码结果若含 `\uFFFD`（替换字符），说明代码页不可靠 → 仍然走原来的
PowerShell 兜底。所以只是「多了一条更快的路」，不会取代最终的兜底。

映射表覆盖常见代码页：437 / 850 / 852 / 866 / 874 / 932 / 936 / 949 / 950 /
1250–1258。读不到 OEMCP 或代码页不在表里时，行为与以前完全一致。

### 2. 预算放宽

| 常量 | 原值 | 新值 |
|---|---|---|
| `discoveryBudgetMs` | 10s | **25s** |
| `WINDOWS_REGISTRY_STEP_TIMEOUT_MS` | 10s | **15s** |

即使某台机器仍要走 PowerShell 兜底，25 秒也够用完了。

---

## 四、验证（本机，OEMCP 936 / GBK）

```
改前（走 PowerShell）： resolved in 3019ms
改后（本地解码）    ： resolved in 1076ms，0 次 PowerShell
```

三个根的解码结果都不含 `\uFFFD`，HKCU 那根正确解出 `WorkBuddy 5.12.3`。

---

## 五、用户要不要设环境变量

**不需要。** 不要设 `WORKBUDDY_ELECTRON_BIN` —— 让插件自动发现即可。

设了也能用，但一旦那个路径被升级删掉就会先撞上失效路径（虽然 0.12.0+
会回退到发现）。不设更干净。

---

## 六、给其他机器

如果那边之前为了绕过设了环境变量，装 0.12.3 后可以删掉：

```powershell
[Environment]::SetEnvironmentVariable('WORKBUDDY_ELECTRON_BIN', $null, 'User')
[Environment]::SetEnvironmentVariable('WORKBUDDY_AUTH_FILE', $null, 'User')
```

0.12.3 起两条路都能自动走通（Electron 版本目录发现 + auth 多候选探测）。
