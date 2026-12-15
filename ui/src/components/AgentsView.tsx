import React, { useState } from 'react';
import { Copy, Terminal, Bot } from 'lucide-react';
import type { AgentIntegrationConfigs } from '../types.js';

interface Props {
  configs: AgentIntegrationConfigs;
  onNotify: (msg: string, isError?: boolean) => void;
}

type AgentTab = 'codex' | 'claudeCode' | 'claudeDesktop' | 'antigravity' | 'cursor' | 'cli';

export const AgentsView: React.FC<Props> = ({ configs, onNotify }) => {
  const [tab, setTab] = useState<AgentTab>('codex');

  const snippets: Record<AgentTab, { title: string; subtitle: string; code: string }> = {
    codex: {
      title: 'Codex CLI (~/.codex/config.toml)',
      subtitle: '将以下配置添加到 ~/.codex/config.toml，Codex 即可直接调用 mail-hub 全部邮件工具。',
      code: configs.codexToml,
    },
    claudeCode: {
      title: 'Claude Code CLI',
      subtitle: '在终端执行以下命令即可注册 mail-hub MCP Server：',
      code: configs.claudeCode,
    },
    claudeDesktop: {
      title: 'Claude Desktop (claude_desktop_config.json)',
      subtitle: '将以下 MCP 服务片段添加到 Claude Desktop 的 mcpServers 中：',
      code: configs.claudeDesktop,
    },
    antigravity: {
      title: 'Antigravity (已随插件自动挂载)',
      subtitle: '当前已通过 ~/.gemini/config/plugins/mail-hub 自动注册，也可手动写入全局 mcp_config.json：',
      code: configs.antigravity,
    },
    cursor: {
      title: 'Cursor (~/.cursor/mcp.json)',
      subtitle: '在 Cursor MCP 配置中添加以下条目即可使用：',
      code: configs.cursor,
    },
    cli: {
      title: '本地 CLI 常用命令 (mail-hub)',
      subtitle: '所有 Agent 与桌面 App 共享同一套本地加密库 ~/.config/mail-hub/，CLI 可直接脚本化调用：',
      code: `# 打开独立 Web UI\nmail-hub ui\n\n# 启动桌面 App\nmail-hub desktop\n\n# 跨所有账号搜索未读邮件（支持 --json 给脚本或 Agent 调用）\nmail-hub search --all --unseen --json\n\n# 读取指定邮件\nmail-hub read 163_main 1024\n\n# 查看已配置账号\nmail-hub account list`,
    },
  };

  const current = snippets[tab];

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(current.code);
      onNotify('已复制到剪贴板');
    } catch {
      onNotify('当前视图受限，请手动选中文本复制', true);
    }
  };

  return (
    <div className="page-scroll">
      <div className="page-container">
        <div className="card-header">
          <div>
            <h2 style={{ margin: 0, fontSize: 19 }}>AI Agent 与 CLI 统一接入中心</h2>
            <div style={{ color: 'var(--text-secondary)', fontSize: 12.5, marginTop: 2 }}>
              底层 MCP 入口：{configs.mcpCommand}
            </div>
          </div>
        </div>

        <div className="card">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {(
              [
                ['codex', 'Codex CLI'],
                ['claudeCode', 'Claude Code'],
                ['claudeDesktop', 'Claude Desktop'],
                ['antigravity', 'Antigravity'],
                ['cursor', 'Cursor'],
                ['cli', 'CLI 命令'],
              ] as Array<[AgentTab, string]>
            ).map(([k, label]) => (
              <button
                key={k}
                className={`btn btn-sm ${tab === k ? 'btn-primary' : ''}`}
                onClick={() => setTab(k)}
              >
                {k === 'cli' ? <Terminal size={13} /> : <Bot size={13} />}
                {label}
              </button>
            ))}
          </div>

          <div className="card-header" style={{ marginTop: 4 }}>
            <div>
              <div style={{ fontWeight: 650 }}>{current.title}</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{current.subtitle}</div>
            </div>
            <button className="btn btn-sm" onClick={copyCode}>
              <Copy size={13} /> 复制配置
            </button>
          </div>

          <pre className="code-block">{current.code}</pre>
        </div>

        <div className="card">
          <h3 className="card-title">Agent MCP 工具与 CLI 能力清单</h3>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
            <div>
              <strong>MCP Tools：</strong>
              <code>list_accounts</code>、<code>list_mailboxes</code>、<code>sync_mailbox</code>、
              <code>get_sync_status</code>、<code>search_emails</code>（支持 <code>mailbox</code> 与{' '}
              <code>source: auto/cache/server</code>）、<code>read_email</code>（支持{' '}
              <code>format: text/html/both</code>）、<code>get_attachment</code>、<code>cache_stats</code>、
              <code>create_draft</code>、<code>send_email</code>（支持附件与转发带原附件）、
              <code>mark_email</code>、<code>move_email</code>（支持 <code>@archive</code> /{' '}
              <code>@junk</code>）、<code>delete_email</code>。
            </div>
            <div style={{ marginTop: 6 }}>
              <strong>CLI 命令（均支持 <code>--json</code>）：</strong>
              <code>mail-hub sync</code>、<code>mail-hub mailboxes</code>、
              <code>mail-hub search --offline/--server/--mailbox</code>、
              <code>mail-hub read --format text|html|both</code>、
              <code>mail-hub attachment list/save</code>、
              <code>mail-hub cache stats/prune/vacuum/clear/config</code>、
              <code>mail-hub send/draft --attach &lt;path&gt;</code>。
            </div>
          </div>
        </div>

        <div className="card">
          <h3 className="card-title">安全边界说明</h3>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
            <div>• 所有邮箱授权码、App Password、OAuth2 Refresh Token 仅在「账号与密钥」界面或终端 CLI 中写入本地加密库 / 1Password，AI Agent 只能调用脱敏后的账号别名。</div>
            <div>• `app_*` 系列密钥与配置写入工具标记了 `visibility: ["app"]`，Antigravity 中的 LLM 模型不可见也不可调用。</div>
            <div>• 其他 AI Agent（Codex / Claude）接入 Stdio MCP 时，同样受 `accounts.json` 中的逐账号策略（`allowSend` / `allowDelete` / `allowMove`）保护。</div>
          </div>
        </div>
      </div>
    </div>
  );
};
