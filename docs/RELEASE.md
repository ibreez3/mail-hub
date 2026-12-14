# 发布与 macOS 签名指南（Release & Code Signing）

本文档说明如何在本地或通过 GitHub Actions 构建 `Mail Hub.app` 与 `.dmg` 安装包，以及如何从当前的**测试签名**平滑升级为 **Apple Developer ID 正式签名与公证（Notarization）**。

---

## 1. 本地打包命令

在仓库根目录执行：

```bash
# 1) 仅编译 .app（默认使用 ad-hoc 测试签名 "-"，内置当前 Node.js，并安装到 ~/Applications/）
npm run build:desktop

# 2) 构建 .app 并打包压缩 DMG（输出至 release/Mail-Hub-<version>-macos-<arch>.dmg）
npm run build:dmg
```

常用环境变量：

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `APP_VERSION` | `package.json` 的 `version` | 指定 `.app` 与 `.dmg` 版本号 |
| `TARGET_ARCH` | `$(uname -m)` | 目标架构：`arm64` 或 `x86_64`（也可传 `x64`） |
| `BUNDLE_NODE` | `1` | `1` 表示将 `NODE_BIN` 内置进 `Contents/Resources/runtime/bin/node` |
| `NODE_BIN` | 当前 `node` 路径 | 指定待打入 `.app` 的目标架构 Node.js 二进制 |
| `CODESIGN_IDENTITY` | `-` | `-` 表示 ad-hoc 测试签名；也可传入钥匙串证书名 |
| `CODESIGN_EXTRA_FLAGS` | 空 | 额外传给 `codesign` 的参数 |
| `INSTALL_TO_USER_APPS` | `1` | 设为 `0` 可跳过复制到 `~/Applications/` |
| `SKIP_NPM_BUILD` | `0` | 设为 `1` 可复用已有 `dist/` 产物，加速打包 |

---

## 2. 本地测试签名（Ad-hoc vs 自签名证书）

### 2.1 默认 Ad-hoc 签名（`CODESIGN_IDENTITY="-"`）
无需任何证书即可完成由内而外（`runtime/bin/node` -> `MailHub` -> `Mail Hub.app` -> `.dmg`）签名，并通过 `codesign --verify --deep --strict`。用户下载后如遇 Gatekeeper 拦截，在「应用程序」安装后执行一次即可：

```bash
xattr -cr "/Applications/Mail Hub.app"
```

### 2.2 使用本地自签名代码证书（可选）
如果你已在「钥匙串访问」创建过本地代码签名证书（例如名称为 `MailHub-Dev`），可用以下方式签名：

```bash
CODESIGN_IDENTITY="MailHub-Dev" CODESIGN_EXTRA_FLAGS="--timestamp=none" npm run build:dmg
```

> 注：本地自签名证书通常不包含苹果官方时间戳服务，因此建议覆盖 `--timestamp=none`。若使用脚本默认逻辑且不想触发时间戳校验，需保证证书由可信根签发或按上式传参。

---

## 3. GitHub Actions 自动发布流水线

### 触发 Release 构建

```bash
git tag -a v0.2.0 -m "Release v0.2.0"
git push origin v0.2.0
```

流水线 `.github/workflows/release.yml` 会自动执行：
1. 在 `ubuntu-latest` 上编译与运行测试；
2. 在 `macos-15` 上并行构建 **`arm64`** 与 **`x64`（Intel）** 两个自包含 DMG（其中 `x64` 自动拉取官方同版本 `darwin-x64` Node.js 并交叉编译 `x86_64` Swift 原生壳）；
3. 汇总生成 `SHA256SUMS.txt` 并自动发布至 GitHub Releases。

---

## 4. 升级至 Apple Developer ID 正式签名与公证（免 Gatekeeper 弹窗）

`release.yml` 已预留正式签名与 `notarytool` 公证步骤。未来拥有 Apple Developer 账号后，只需在 GitHub 仓库 **Settings → Secrets and variables → Actions** 中添加以下 Secrets，无需修改工作流代码即可自动生效：

| Secret 名称 | 说明 |
| --- | --- |
| `APPLE_CERTIFICATE_BASE64` | Developer ID Application 证书导出为 `.p12` 后的 Base64 字符串（`base64 -i cert.p12 \| pbcopy`） |
| `APPLE_CERTIFICATE_PASSWORD` | `.p12` 文件的导出密码 |
| `APPLE_SIGNING_IDENTITY` | 证书完整名称，如 `Developer ID Application: Your Name (TEAMID)` |
| `APPLE_ID` | Apple Developer 登录邮箱（用于公证） |
| `APPLE_TEAM_ID` | 10 位 Apple Team ID |
| `APPLE_APP_PASSWORD` | 在 appleid.apple.com 生成的 App 专用密码（用于 `xcrun notarytool`） |
