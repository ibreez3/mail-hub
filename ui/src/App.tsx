import React, { useCallback, useEffect, useState } from 'react';
import { Bot, Inbox, KeyRound, Mail } from 'lucide-react';
import { bridge } from './bridge.js';
import { AccountsView } from './components/AccountsView.js';
import { AgentsView } from './components/AgentsView.js';
import { MailView } from './components/mail/MailView.js';
import type { BootstrapPayload, ViewTab } from './types.js';

export const App: React.FC = () => {
  const [tab, setTab] = useState<ViewTab>('inbox');
  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  const showNotify = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
    setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 3500);
  }, []);

  const loadBootstrap = useCallback(async () => {
    try {
      const data = await bridge.callTool<BootstrapPayload>('app_get_bootstrap', {});
      setBootstrap(data);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsub = bridge.onInitialData((initial) => {
      if (initial && typeof initial === 'object' && 'accounts' in initial) {
        const payload = initial as BootstrapPayload;
        setBootstrap(payload);
        if (payload.initialView) {
          setTab(payload.initialView);
        }
        setLoading(false);
      }
    });

    bridge
      .init()
      .then(() => loadBootstrap())
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });

    return unsub;
  }, [loadBootstrap]);

  return (
    <div className="app-shell">
      <nav className="nav-rail">
        <div className="brand-badge" title="Mail Hub">
          <Mail size={20} />
        </div>

        <button
          className={`rail-btn ${tab === 'inbox' ? 'active' : ''}`}
          onClick={() => setTab('inbox')}
        >
          <Inbox size={18} />
          <span>收件箱</span>
        </button>

        <button
          className={`rail-btn ${tab === 'accounts' ? 'active' : ''}`}
          onClick={() => setTab('accounts')}
        >
          <KeyRound size={18} />
          <span>账号密钥</span>
        </button>

        <button
          className={`rail-btn ${tab === 'agents' ? 'active' : ''}`}
          onClick={() => setTab('agents')}
        >
          <Bot size={18} />
          <span>Agent</span>
        </button>

        <div className="rail-spacer" />

        <div className="mode-pill" title={`运行模式: ${bridge.getMode()}`}>
          {bridge.getMode() === 'desktop' ? 'Desktop' : 'MCP App'}
        </div>
      </nav>

      <main className="main-area">
        {loading && !bootstrap ? (
          <div className="empty-state">正在加载 Mail Hub...</div>
        ) : errorMsg && !bootstrap ? (
          <div className="empty-state">
            <div style={{ color: 'var(--danger)', fontWeight: 600 }}>{errorMsg}</div>
            <button className="btn btn-primary" onClick={loadBootstrap}>
              重试
            </button>
          </div>
        ) : bootstrap ? (
          <>
            {tab === 'inbox' && (
              <MailView
                accounts={bootstrap.accounts}
                onNotify={showNotify}
                onGoAccounts={() => setTab('accounts')}
              />
            )}
            {tab === 'accounts' && (
              <AccountsView
                bootstrap={bootstrap}
                onRefresh={loadBootstrap}
                onNotify={showNotify}
              />
            )}
            {tab === 'agents' && (
              <AgentsView configs={bootstrap.agentConfigs} onNotify={showNotify} />
            )}
          </>
        ) : null}
      </main>

      {toast && (
        <div className={`toast ${toast.isError ? 'error' : ''}`}>{toast.text}</div>
      )}
    </div>
  );
};
