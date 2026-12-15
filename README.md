# mail-hub — 人类友好的多邮箱桌面客户端 + AI Agent 专用 CLI / MCP 工具引擎

[![CI](https://github.com/ibreez3/mail-hub/actions/workflows/ci.yml/badge.svg)](https://github.com/ibreez3/mail-hub/actions/workflows/ci.yml)
[![Release](https://github.com/ibreez3/mail-hub/actions/workflows/release.yml/badge.svg)](https://github.com/ibreez3/mail-hub/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

`mail-hub` 既是一款参照 macOS 原生「邮件」体验打造的**多邮箱统一桌面客户端**（支持个人收藏、智能邮箱、账号文件夹自由展开/折叠、安全沙盒 HTML 与内联图片/附件预览），也是一套专门为 **AI Agent 提供 CLI（`--json`）与标准 MCP 能力**的本地邮件工具引擎。支持统一管理多个 **网易 163 / 126 / Yeah 邮箱**、**Gmail（支持一键 OAuth2 登录与独立代理）** 以及自定义 IMAP/SMTP 账号。

- 官方网站与隐私条款：https://mail-hub.ibreez3.top
- GitHub Releases（DMG 安装包）：https://github.com/ibreez3/mail-hub/releases

---

## 核心特性与双定位架构

一套本地配置与本地存储（`~/.config/mail-hub/`）同时服务**人**与 **AI Agent**：

1. **原生 macOS 桌面应用（DMG 安装包）**：内置 Node.js 24 运行时与前端资源，拖入「应用程序」即可双击运行，无需手动配置开发环境。
2. **Mac 邮件风格交互界面**：
   - 三栏布局：侧边栏（个人收藏 + 智能邮箱 + 可自由展开/收起的逐账号文件夹树，点击可反复切换折叠状态并记忆状态）、邮件列表（摘要预览 + 过滤 + 键盘上下键导航）、阅读器与回复/转发编辑器。
   - **富文本与 HTML 完整渲染**：使用 `DOMPurify` + 沙盒 `<iframe sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox">` + CSP 安全隔离渲染复杂 HTML 邮件，自动解析 `cid:` 内联图片并默认拦截远程图片/追踪像素（支持单封放行或全局偏好），支持图片/PDF/纯文本/EML 附件应用内预览、系统默认程序打开与一键保存到本地，支持外链点击直接用系统浏览器打开。
3. **本地 SQLite 压缩缓存 + 增量同步**：
   - 使用 Node.js 原生 `node:sqlite` + FTS5（支持中文 trigram 索引）将信头、文件夹游标与正文/附件持久化到本地 `~/.config/mail-hub/cache/mail-cache.db`，彻底避免每次打开客户端全量拉取。
   - 采用 **UID / UIDVALIDITY / HIGHESTMODSEQ 增量同步**与无变化文件夹秒级跳过策略，支持向后加载历史页与 60 秒后台自动同步。
   - **Brotli 高压缩率 + SHA-256 附件去重**：邮件文本与 HTML 正文采用 Brotli（TEXT 模式）压缩，附件按 SHA-256 去重与条件压缩，配合按天数过期清理、`maxCacheMB` LRU 裁剪与 `PRAGMA auto_vacuum = INCREMENTAL` / `VACUUM` 控制磁盘占用。
   - **安全与权限说明**：邮箱密钥/授权码/Refresh Token 仍加密存放在 `~/.config/mail-hub/vault.enc`（AES-256-GCM + scrypt）或由 macOS 钥匙串 / 1Password 托管；SQLite 缓存库存储已解密的正文与信头以便极速检索与离线浏览，**未单独加密，仅通过本机 `0600` 文件权限与 `0700` 目录权限保护**。
4. **AI Agent 专用 CLI 与 Stdio MCP / MCP App**：所有读、搜、同步、附件提取、草稿/发送（含附件与转发带原附件）及缓存运维均提供结构化 MCP Tool 与 CLI `--json` 命令，同时密钥配置严格停留在本地进程与 `visibility: ["app"]` 边界内，**永不暴露给 AI 模型**。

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

环境要求：**Node.js >= 22.13**（推荐 Node 24，包含稳定支持 FTS5 Trigram 的 `node:sqlite`）、macOS 桌面构建需 Xcode Command Line Tools（`xcode-select --install`）。

```bash
git clone https://github.com/ibreez3/mail-hub.git
cd mail-hub

# 安装依赖并编译前端 UI 与后端 TypeScript
npm ci
npm run build

# 可选：运行单元测试（测试会自动隔离 MAIL_HUB_HOME 并禁用真实 Keychain 写入）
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
4. **管理缓存与空间配额**
   - 在「账号密钥 → 存储与缓存」卡片可查看数据库路径、已缓存信头/正文/附件块数量与 Brotli 压缩率，修改保留天数与上限（MB），或执行「清理过期 / 压缩整理 / 清空缓存」。

---

## AI Agent 能力清单（MCP Tools + CLI）

| 能力领域 | MCP Tool | CLI 命令（均支持 `--json`） | 说明 |
| --- | --- | --- | --- |
| 账号与连通性 | `list_accounts` / `test_account` | `mail-hub account list` / `test` | 查看脱敏账号列表、权限策略与测试 IMAP/SMTP |
| 邮箱树与状态 | `list_mailboxes` / `list_folders` | `mail-hub mailboxes` / `folders` | `list_mailboxes` 零网络读取缓存概览与未读/旗标/今日数 |
| 增量同步 | `sync_mailbox` / `get_sync_status` | `mail-hub sync [account] [--older]` | 按 UID / MODSEQ 增量拉取新信头与最近正文 |
| 检索与离线查询 | `search_emails` | `mail-hub search [--mailbox] [--offline\|--server]` | 默认走缓存+按需增量同步；`--offline` 纯离线秒查；`--server` 查 IMAP 全文 |
| 富正文与 HTML | `read_email` | `mail-hub read <acct> <uid> [--format text\|html\|both]` | 优先读压缩缓存，返回文本、HTML 与附件元数据 |
| 附件查看与提取 | `get_attachment` | `mail-hub attachment list` / `save` | 列出附件并保存到指定目录（默认 `~/Downloads/Mail Hub`） |
| 撰写、发送与转发 | `create_draft` / `send_email` | `mail-hub draft` / `send [--attach <path>]` | 支持多附件及转发携带原邮件附件，受 `allowSend` 策略保护 |
| 标记、移动与删除 | `mark_email` / `move_email` / `delete_email` | `mail-hub mark` / `move` / `delete` | 已读/未读/旗标/归档（`@archive`）/垃圾邮件（`@junk`）/废纸篓，同步更新缓存 |
| 缓存压缩运维 | `cache_stats` | `mail-hub cache stats\|prune\|vacuum\|clear\|config` | 查询磁盘占比、Brotli 压缩率，清理过期与执行 `VACUUM` |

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
# 增量同步全部账号，或查看缓存汇总
mail-hub sync
mail-hub mailboxes --json

# 离线极速搜索缓存邮件 / 指定智能邮箱（today, flagged, unread, inbox, sent, drafts...）
mail-hub search --all --offline --mailbox today --json
mail-hub search --all --query "阿里云" --offline

# 读取 HTML 正文并保存附件
mail-hub read 163_main 1024 --format both
mail-hub attachment save 163_main 1024 --index 0 --out ~/Downloads

# 发送带附件邮件
mail-hub send 163_main --to colleague@company.com --subject "报告" --text "见附件" --attach ./report.pdf

# 缓存压缩统计与空间整理
mail-hub cache stats
mail-hub cache prune
mail-hub cache vacuum
```

---

## CI/CD 流水线

仓库已配置两条 GitHub Actions 工作流（Node 24）：

- **`.github/workflows/ci.yml`**：每次推送 `main` 或发起 PR 时，在 `ubuntu-latest` 与 `macos-15` 上运行构建、单元测试、官网脚本校验，并在 `macos-15` 上自动试构建 DMG 镜像与无全局 Node 依赖启动冒烟测试。
- **`.github/workflows/release.yml`**：推送 `v*` 标签或手动触发后，并行构建 `macos-arm64` 与 `macos-x64` 两个架构的自包含 `.dmg` 安装包（含 `SHA256SUMS.txt`）并自动创建 GitHub Release；支持配置 Apple Developer ID Secrets 无缝升级为正式签名与公证，详细说明见 [docs/RELEASE.md](docs/RELEASE.md)。

---

## 开源协议

[MIT License](LICENSE)
