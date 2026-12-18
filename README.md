# 月度账单助手（Android 离线版）

由原微信小程序迁移而来的纯离线 Android 工程。

- **完整功能**：
  - **离线直导农行 PDF 流水**：纯本机 Java 解析农行活期交易明细 PDF（支持微信内点开 PDF「用其他应用打开 → 月度账单助手」直导），数据不出手机；自动逐笔余额勾稽校验、唯一日志号精准去重、常见企业主体名转品牌与智能分类。
  - **隐私脱敏 AI 补分类 + 商户自动记忆**：陌生商户可一键导出“零金额/零卡号/零日期”的纯商户名清单给 AI 补分类，并在导入预览或编辑时自动记住商户规则，以后每次导入自动套用。
  - **精细账目口径**：支持 `支出 / 退款 / 收入 / 不计入` 4 种类型与 9 大分类（餐饮/交通/购物/居家/娱乐/房贷/转账/健康/其他）、自动识别 1 对 1 与拆分全额原路退单、支持「不计入月度预算」与「日常/全部」双口径趋势与分析。
  - **专项与隐私**：密码保护锁、自定义专项账单（整理排序、合并/还原、长图及单笔图片保存相册）、垃圾桶恢复、剪贴板/TXT 全量备份（含记忆规则）双向互通。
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
  E:\Android\android-sdk\platform-tools\adb.exe install -r E:\workplace\monthly-bill-assistant\dist\monthly-bill-assistant.apk
  ```

---

## 重新编译打包

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File E:\workplace\monthly-bill-assistant\scripts\build_apk.ps1
```

---

## GitHub Actions 自动构建与发布（CI/CD）

已配置 [.github/workflows/android-release.yml](.github/workflows/android-release.yml)：
- 每次向 `main` 分支推送代码改动（或推送 `v*` 标签、或在 Actions 页面手动点击 `Run workflow`），都会自动编译小程序资源、打包签名 APK，并发布到 GitHub Releases（附带 `monthly-bill-assistant.apk`）。
- **配置固定签名（推荐，用于后续新版本直接覆盖安装）**：
  1. 在本机执行以下命令复制签名密钥 Base64：
     ```powershell
     [Convert]::ToBase64String([IO.File]::ReadAllBytes("E:\workplace\monthly-bill-assistant\keystore\monthly-bill.jks")) | Set-Clipboard
     ```
  2. 打开仓库 `Settings → Secrets and variables → Actions → New repository secret`，新增：
     - `ANDROID_KEYSTORE_BASE64`：粘贴上面的 Base64 字符串
     - （可选，若改过默认口令）`ANDROID_KEYSTORE_PASS`、`ANDROID_KEY_ALIAS`

---

## 目录结构

- `miniprogram/`：核心页面与账单业务逻辑源码
- `tools/build-www.js`：将 `miniprogram/` 的 JS / WXML / WXSS 编译打包到 `assets/www/`
- `www_src/`：小程序运行时适配层（`runtime.js` / `runtime.css` / `index.html`）
- `src/com/kearcer/monthlybill/MainActivity.java`：Android WebView 宿主与原生桥接
- `res/`、`AndroidManifest.xml`：Android 资源、应用图标与清单配置
- `scripts/build_apk.ps1`：一键编译、DEX、对齐并签名生成 `dist/monthly-bill-assistant.apk`
- `tools/cdp-test.js`、`tools/scenarios/flow.js`：无头浏览器全流程自动化回归测试
