# WorkBuddy 升级后自动找到新版 Electron（0.12.0）

> 适用版本：dsh-workbuddy-connect 0.12.0+
> 相关：WorkBuddy 5.12 起的版本化安装布局

---

## 一、问题现象

WorkBuddy 自动升级后（5.13.1 → 5.13.2、5.12.3 → 5.13.1），DSH 里的 WorkBuddy
模型突然又接不上了。表现和「token 失效」一样：拿不到密钥、判定未登录。

**每次都一样** —— 本机已经踩过两次。

---

## 二、根因

### WorkBuddy 的版本化安装布局

自 5.12 起，WorkBuddy 装在版本化目录里：

```
E:\WorkBuddy\
├── WorkBuddy.exe                         545 KB   启动器（不是 Electron）
├── activation.record                    当前生效的版本
└── versions\
    └── 5.13.2\
        └── WorkBuddy-app.exe             204 MB  真正的 Electron
```

**升级时，旧版本目录会被删掉。**

### 环境变量指向的路径随之消失

插件读环境变量 `WORKBUDDY_ELECTRON_BIN` 来定位 Electron：

```
WORKBUDDY_ELECTRON_BIN = E:\WorkBuddy\versions\5.13.1\WorkBuddy-app.exe
                                                            ↑ 升级后被删
```

旧代码遇到这种情况会**直接抛错**，不会去找新版本：

```js
if (this.explicitPath !== void 0) {
  if (!isExecutable(this.explicitPath)) throw new ...;   // 不再继续
  return this.explicitPath;
}
```

于是拿不到密钥 → 判定未登录 → 模型列表空。

### 注册表也给不出答案

即使在没设环境变量的机器上，自动发现这条路也走不通：

1. 注册表 `DisplayIcon` 指向 `E:\WorkBuddy\WorkBuddy.exe`
2. 那是个 **545 KB 的启动器**，不是 Electron
3. `inspectWindowsElectronCandidate` 只认 `WorkBuddy.exe` 这个名字
   （`exeBasename = "workbuddy.exe"`），而真程序叫 `WorkBuddy-app.exe`

**所以：指向启动器 → 拿不到密钥。**

---

## 三、修复（0.12.0）

改了两处，都在 `lib/host-heartbeat-*.js`。

### 1. 失效的环境变量不再致命，改为回退到自动发现

```js
async resolveElectronPath() {
  if (this.explicitPath !== void 0 && isExecutable(this.explicitPath)) return this.explicitPath;
  if (this.discovery === "none") { /* 原来的两条 throw 移到这里 */ }
  ...
  // 显式路径失效时继续走 defaultPath / discoverWindowsApp()
}
```

**语义的变化**：只有「显式路径存在、但不可执行」才算错误——
「路径已经不存在」现在意味着**去找新的**。

### 2. 自动发现认得版本化布局

```js
for (const registered of parsed.candidates) {
  candidates.push(...versionedElectronCandidates(registered, this.product.windows.exeBasename));
}
```

新增的 `versionedElectronCandidates()`：

- 从注册表路径推出根目录 → 扫 `<root>\versions\*`
- 跳过 `.5.13.2.stub` / `.staging` 这类点开头的暂存目录
- **按版本号从新到旧**排序（升级间隙可能新旧并存）
- 同时尝试 `WorkBuddy.exe` 和 `WorkBuddy-app.exe`

并放宽了 `inspectWindowsElectronCandidate` 的文件名判断：

```js
const appBaseName = exeBasename.toLowerCase().replace(/\.exe$/u, "-app.exe");
if (baseName !== exeBasename && baseName !== appBaseName) return void 0;
```

---

## 四、验证

**关键测试：把环境变量指回已删除的 5.13.1，看插件能不能自己救回来。**

```
env var (stale): E:\WorkBuddy\versions\5.13.1\WorkBuddy-app.exe

resolved: E:\WorkBuddy\versions\5.13.2\workbuddy-app.exe
PASS - auto-discovered the new version
PASS - key helper works (44 chars)
```

还测了**环境变量完全没设**的情形：

```
env var: (unset)
resolved: E:\WorkBuddy\versions\5.13.2\workbuddy-app.exe
PASS - discovery works without the env var too
```

> 测试用的是**真正装好的 0.12.0**，不是源码副本。

---

## 五、用户会遇到什么

**WorkBuddy 升级后，插件自动切到新版本，用户无感知。**

不需要：
- 重设环境变量
- 重装插件
- 重新登录
- 重启 DSH

> 环境变量里那个失效路径**可以留着**——现在它只是一条优先提示，
> 路径不存在就自动走发现逻辑。
>
> 想彻底清掉也行：`[Environment]::SetEnvironmentVariable('WORKBUDDY_ELECTRON_BIN', $null, 'User')`

---

## 六、给维护者

**为什么之前一直没人修**：这个 bug 只在 WorkBuddy 升级后才出现，而升级是
偶发事件。第一次遇到会以为是「token 失效」($WORKBUDDY-401-AUTO-RECOVER.md)、
第二次才发现是环境变量。

**现在的兜底顺序**（Windows CN 版）：

1. 环境变量 `WORKBUDDY_ELECTRON_BIN`（若可执行）
2. `%LOCALAPPDATA%\Programs\WorkBuddy\WorkBuddy.exe`（默认安装位置，若存在）
3. 注册表发现 → 版本化目录展开 → 按版本降序 → 逐个校验

**macOS 未改**：那边用 Spotlight、没有版本化目录这个概念。
