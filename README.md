# 月度账单助手（Android 离线版）

由微信小程序工程 `E:\workplace\monthly-bill-assistant` 独立迁移而来的原生 Android 工程（原小程序目录未做任何改动）。

- **完整保留小程序功能**：密码保护锁、月度概览与趋势、手动记账、AI 文本 JSON 导入（含低精度日期确认、去重、跨月提示）、账单筛选与分类跳转、统计分析、自定义专项账单（总账关联、整理排序、合并/还原、长图与单笔图片导出相册）、垃圾桶恢复、开发者模式、剪贴板/TXT 全量备份与恢复。
- **纯本机离线存储**：不申请网络权限，所有数据保存在 Android 应用私有 `SharedPreferences`，与微信小程序导出备份 JSON 格式完全互通。
- **原生能力桥接**：
  - 本地存储 → Android `SharedPreferences`
  - 剪贴板复制/粘贴 → Android `ClipboardManager`
  - 备份/AI 文本 TXT 导入导出 → Android 系统文件选择器（SAF `ACTION_OPEN_DOCUMENT` / `ACTION_CREATE_DOCUMENT`，无需存储权限）
  - 专项长图 / 单笔账单图片保存 → 系统相册 `Pictures/月度账单助手`（Android 10+ 通过 `MediaStore` 免权限写入）
  - 系统返回键 → 优先关闭弹窗/返回页面栈

---

## 从原微信小程序迁移数据（完全兼容）

原微信小程序的「我的」页面自带数据导出功能，导出的备份（含全部账单、专项账单、垃圾桶、月度预算、开发者模式与密码配置）可直接导入到本 Android App，且两者格式 100% 双向互通：

1. **方式 1（剪贴板导入，最快）**：
   - 在原小程序「我的」→ 点击 **「复制完整备份」**；
   - 打开本 App →「我的」→ 点击 **「从剪贴板导入备份」** → 确认覆盖导入即可。
2. **方式 2（微信内直接打开备份 TXT，免找文件路径）**：
   - 在原小程序「我的」→ 点击 **「导出备份 TXT」** 并发送到微信「文件传输助手」；
   - 在微信里点开该 `月度账单助手备份_xxx.txt` → 右上角 **「用其他应用打开」** → 选择 **「月度账单助手」** → 确认覆盖导入即可。
3. **方式 3（文件选择器导入 TXT）**：
   - 将导出的 `.txt` 备份保存到手机本地后，在本 App「我的」→ 点击 **「导入备份 TXT」** 选中导入。

> 注意：导入会覆盖原密码配置（导入后使用原小程序的密码即可解锁）。

---

## 安装到手机

成品签名 APK 位于：`dist\monthly-bill-assistant.apk`

- **方式 1（直接安装）**：将 `dist\monthly-bill-assistant.apk` 发送到手机，点击安装（允许安装未知来源应用）。
- **方式 2（ADB 安装）**：手机开启 USB 调试连接电脑后执行：
  ```powershell
  E:\Android\android-sdk\platform-tools\adb.exe install -r E:\workplace\monthly_bill_android\dist\monthly-bill-assistant.apk
  ```

---

## 重新编译打包

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File E:\workplace\monthly_bill_android\scripts\build_apk.ps1
```

若后续更新了原小程序工程 `E:\workplace\monthly-bill-assistant`，可先同步源码到本工程的 `miniprogram/` 目录（不改原工程），再执行编译脚本：

```powershell
robocopy E:\workplace\monthly-bill-assistant E:\workplace\monthly_bill_android\miniprogram /MIR /XD .git node_modules tests /XF .gitignore
powershell -NoProfile -ExecutionPolicy Bypass -File E:\workplace\monthly_bill_android\scripts\build_apk.ps1
```

---

## GitHub Actions 自动构建与发布（CI/CD）

已配置 [.github/workflows/android-release.yml](.github/workflows/android-release.yml)：
- 每次向 `main` 分支推送代码改动（或推送 `v*` 标签、或在 Actions 页面手动点击 `Run workflow`），都会自动编译小程序资源、打包签名 APK，并发布到 GitHub Releases（附带 `monthly-bill-assistant.apk`）。
- **配置固定签名（推荐，用于后续新版本直接覆盖安装）**：
  1. 在本机执行以下命令复制签名密钥 Base64：
     ```powershell
     [Convert]::ToBase64String([IO.File]::ReadAllBytes("E:\workplace\monthly_bill_android\keystore\monthly-bill.jks")) | Set-Clipboard
     ```
  2. 打开仓库 `Settings → Secrets and variables → Actions → New repository secret`，新增：
     - `ANDROID_KEYSTORE_BASE64`：粘贴上面的 Base64 字符串
     - （可选，若改过默认口令）`ANDROID_KEYSTORE_PASS`、`ANDROID_KEY_ALIAS`

---

## 目录结构

- `miniprogram/`：微信小程序业务源码副本（与原工程隔离）
- `tools/build-www.js`：将 `miniprogram/` 的 JS / WXML / WXSS 编译打包到 `assets/www/`
- `www_src/`：小程序运行时适配层（`runtime.js` / `runtime.css` / `index.html`）
- `src/com/kearcer/monthlybill/MainActivity.java`：Android WebView 宿主与原生桥接
- `res/`、`AndroidManifest.xml`：Android 资源、应用图标与清单配置
- `scripts/build_apk.ps1`：一键编译、DEX、对齐并签名生成 `dist/monthly-bill-assistant.apk`
- `tools/cdp-test.js`、`tools/scenarios/flow.js`：无头浏览器全流程自动化回归测试
