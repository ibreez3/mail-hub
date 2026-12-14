# mail-hub — 本地多邮箱统一客户端（macOS App + MCP + CLI）

[![CI](https://github.com/ibreez3/mail-hub/actions/workflows/ci.yml/badge.svg)](https://github.com/ibreez3/mail-hub/actions/workflows/ci.yml)
[![Release](https://github.com/ibreez3/mail-hub/actions/workflows/release.yml/badge.svg)](https://github.com/ibreez3/mail-hub/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

`mail-hub` 是一个完全运行在本地、密钥绝不上传云端也不经过 AI 模型的多邮箱管理客户端与 Agent 工具引擎，统一管理多个 **网易 163 / 126 / Yeah 邮箱**、**Gmail（支持一键 OAuth2 登录与独立代理）** 以及自定义 IMAP/SMTP 账号。

- 官方网站与隐私条款：https://mail-hub.ibreez3.top
- GitHub Releases（DMG 安装包）：https://github.com/ibreez3/mail-hub/releases

---

## 核心特性与运行形态

一套本地配置与加密存储（`~/.config/mail-hub/`）同时支持四种运行形态：

1. **原生 macOS 桌面应用（DMG 安装包）**：内置 Node.js 运行时与前端资源，拖入「应用程序」即可双击运行，无需手动配置开发环境。
2. **本地 Web 客户端**：执行 `mail-hub ui` 启动仅监听 `127.0.0.1` + 随机 Token 鉴权的本地 Web 界面。
3. **Antigravity MCP App**：可直接作为嵌入式交互窗格挂载到 Antigravity 侧边栏/会话中。
4. **标准 Stdio MCP + CLI**：支持接入 **Codex CLI**、**Claude Code**、**Claude Desktop**、**Cursor** 及 Shell 脚本自动化。

---

## 安装教程

### 方式一：macOS DMG 安装包（推荐，零依赖开箱即用）

1. 前往 [Releases 页面](https://github.com/ibreez3/mail-hub/releases/latest) 下载对应芯片架构的安装包：
   - **Apple Silicon（M1 / M2 / M3 / M4 等）**：下载 `Mail-Hub-*-macos-arm64.dmg`
   - **Intel Mac**：下载 `Mail-Hub-*-macos-x64.dmg`
   - （可选）校验文件完整性：
     ```bash
     shasum -a 256 -c Mail-Hub-*-macos-*.dmg.sha256
     ```
2. 双击打开 `.dmg` 镜像，将 **`Mail Hub.app`** 拖入右侧 **`Applications`（应用程序）** 文件夹。
3. **首次打开（测试签名 / Gatekeeper 放行）**：
   当前发布包采用测试签名（ad-hoc），尚未经过 Apple 公证。首次打开如果系统提示「无法验证开发者」或「已损坏，无法打开」，请任选以下一种方式放行：
   - **方法 A（推荐，一条命令）**：在终端执行后即可正常双击启动：
     ```bash
     xattr -cr "/Applications/Mail Hub.app"
     ```
   - **方法 B（系统设置图形界面）**：先尝试打开一次并在弹窗点击「完成 / 取消」，然后进入「**系统设置 → 隐私与安全性**」，在底部点击「**仍要打开**」并输入开机密码确认。

> 如需使用本地自定义自签名证书或正式的 Apple Developer ID 证书构建与签名，请参考 [发布与签名指南](docs/RELEASE.md)。

---

### 方式二：从源码安装（开发 / 自定义打包 / 全局 CLI）

环境要求：**Node.js >= 20**、macOS 桌面构建需 Xcode Command Line Tools（`xcode-select --install`）。

```bash
git clone https://github.com/ibreez3/mail-hub.git
cd mail-hub

# 安装依赖并编译前端 UI 与后端 TypeScript
npm ci
npm run build

# 可选：运行单元测试（测试会自动禁用真实 Keychain 写入）
npm test

# 可选：全局安装 mail-hub / mail-hub-mcp 命令
npm link

# 可选：本地构建 Mail Hub.app（自动安装到 ~/Applications/Mail Hub.app）
npm run build:desktop

# 可选：本地构建 DMG 安装包（输出至 release/ 目录）
npm run build:dmg
```

启动桌面端或浏览器 UI：

```bash
# 打开独立 macOS 桌面应用
mail-hub desktop

# 或在默认浏览器打开本地 Web UI
mail-hub ui
```

---

## 首次账号配置指引

启动 **Mail Hub** 后，点击左侧「**账号密钥**」：

1. **初始化本地加密库（AES-256-GCM + scrypt）**
   - 点击初始化即可生成本地加密仓库 `~/.config/mail-hub/vault.enc`（支持 macOS 钥匙串自动解锁、本地 `0600` 密钥文件或环境变量，亦兼容 1Password CLI `op://` 引用）。
2. **添加网易 163 / 126 / Yeah 邮箱**
   - 在网易邮箱网页端开启 IMAP/SMTP 服务并获取「客户端授权密码」；
   - 点击「**添加邮箱账号**」，选择 `163`（自动填入 `imap.163.com:993` / `smtp.163.com:465` 并默认开启 RFC 2971 IMAP ID 握手），填入授权码即可。
3. **添加 Gmail（支持一键浏览器 OAuth2 登录）**
   - 在 Google Cloud Console 创建 **Desktop app（桌面应用）** OAuth2 客户端并下载 `client_secret_*.json`；
   - 在「Google 一键 OAuth2 登录」卡片导入该 JSON；
   - 如网络需要代理，填写如 `socks5://127.0.0.1:7890`；
   - 点击「**使用 Google 浏览器一键登录**」，在浏览器授权后自动将 `refresh_token` 加密写入 `vault.enc` 并注册账号（多个 Gmail 可重复点击登录）。
4. **按账号配置权限策略与连通性测试**
   - 支持逐账号独立控制 6 项权限：`允许读信`、`允许存草稿`、`允许标记`、`允许移动`、`允许发信`、`允许删除`（写操作默认关闭）；
   - 点击「**测试连接**」即可验证 IMAP/SMTP。

> **安全边界**：所有授权码、App Password 与 OAuth2 Refresh Token 仅通过 `127.0.0.1` 随机 Token 接口或隐藏工具直达本地进程并加密存储，**不会经过任何 AI 模型**。

---

## 接入 AI Agent（Codex CLI / Claude Code / Cursor / Antigravity）

如果你通过 **DMG** 安装到 `/Applications/Mail Hub.app`，底层内置了开箱即用的 MCP 启动入口：

```text
/Applications/Mail Hub.app/Contents/Resources/app/scripts/run-mcp.sh
```

（若通过源码安装，入口为 `<仓库路径>/scripts/run-mcp.sh`；在 App 内左侧「**Agent**」页也可直接一键复制准确路径的配置片段。）

- **Codex CLI**（`~/.codex/config.toml`）：
  ```toml
  [mcp_servers.mail-hub]
  command = "/Applications/Mail Hub.app/Contents/Resources/app/scripts/run-mcp.sh"
  args = []
  ```
- **Claude Code**：
  ```bash
  claude mcp add mail-hub -- "/Applications/Mail Hub.app/Contents/Resources/app/scripts/run-mcp.sh"
  ```
- **Claude Desktop / Cursor / Antigravity**（`mcpServers`）：
  ```json
  {
    "mcpServers": {
      "mail-hub": {
        "command": "/Applications/Mail Hub.app/Contents/Resources/app/scripts/run-mcp.sh",
        "args": []
      }
    }
  }
  ```

---

## 终端 CLI 速查

```bash
# 密钥库初始化与账号管理
mail-hub vault init --keychain
mail-hub account add 163_main --provider 163 --email your@163.com --save-secret-to-vault

# Gmail OAuth2 一键浏览器登录（先导入 Google Desktop 凭证 JSON，再登录）
mail-hub gmail import-oauth ~/Downloads/client_secret_*.json
mail-hub gmail login --proxy socks5://127.0.0.1:7890

# Gmail 也可以使用 App Password + 独立代理
mail-hub account add gmail_work --provider gmail --email work@gmail.com --proxy socks5://127.0.0.1:7890 --save-secret-to-vault
mail-hub account test 163_main

# 搜索、阅读、草稿与权限开关
mail-hub search --all --unseen --limit 20
mail-hub read 163_main 1024
mail-hub draft 163_main --to colleague@company.com --subject "周报草稿" --text "..."
mail-hub account policy 163_main --allow-send true
```

---

## CI/CD 流水线

仓库已配置两条 GitHub Actions 工作流：

- **`.github/workflows/ci.yml`**：每次推送 `main` 或发起 PR 时，在 `ubuntu-latest` 与 `macos-15` 上运行构建、单元测试、官网脚本校验，并在 `macos-15` 上自动试构建 DMG 镜像与无全局 Node 依赖启动冒烟测试。
- **`.github/workflows/release.yml`**：推送 `v*` 标签（例如 `v0.2.0`）或手动触发后，并行构建 `macos-arm64` 与 `macos-x64` 两个架构的自包含 `.dmg` 安装包（含 `SHA256SUMS.txt`）并自动创建 GitHub Release；支持配置 Apple Developer ID Secrets 无缝升级为正式签名与公证，详细说明见 [docs/RELEASE.md](docs/RELEASE.md)。

---

## 开源协议

[MIT License](LICENSE)
