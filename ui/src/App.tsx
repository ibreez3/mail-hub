import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, Inbox, KeyRound, Mail } from 'lucide-react';
import { bridge } from './bridge.js';
import { AccountsView, type SettingsSection } from './components/AccountsView.js';
import { AgentsView } from './components/AgentsView.js';
import { MailView } from './components/mail/MailView.js';
import type { BootstrapPayload, UpdateStatus, ViewTab } from './types.js';

export const App: React.FC = () => {
  const [tab, setTab] = useState<ViewTab>('inbox');
  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(null);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | undefined>(undefined);
  const [requestedSettingsSection, setRequestedSettingsSection] =
    useState<SettingsSection | null>(null);
  const [updateCheckNonce, setUpdateCheckNonce] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  const startupCheckDoneRef = useRef(false);
  const prevPhaseRef = useRef<string | undefined>(undefined);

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
      if (data.updateStatus) {
        setUpdateStatus((prev) =>
          prev && (prev.phase === 'downloading' || prev.phase === 'verifying' || prev.phase === 'installing')
            ? prev
            : data.updateStatus
        );
      }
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
        if (payload.updateStatus) {
          setUpdateStatus(payload.updateStatus);
        }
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

  useEffect(() => {
    const onOpenUpdates = (ev: Event) => {
      const detail = (ev as CustomEvent<{ triggerCheck?: boolean }>).detail;
      setTab('accounts');
      setRequestedSettingsSection('updates');
      if (detail?.triggerCheck) {
        setUpdateCheckNonce((n) => n + 1);
      }
    };
    window.addEventListener('mail-hub:open-updates', onOpenUpdates);
    return () => window.removeEventListener('mail-hub:open-updates', onOpenUpdates);
  }, []);

  // Silent startup auto-check
  useEffect(() => {
    if (!bootstrap || startupCheckDoneRef.current) return;
    startupCheckDoneRef.current = true;
    const updSettings = bootstrap.settings?.update;
    if (!updSettings?.autoCheck) return;

    const timer = window.setTimeout(async () => {
      try {
        const res = await bridge.callTool<{ status: UpdateStatus }>('app_update_check', {
          trigger: 'auto',
          force: false,
        });
        setUpdateStatus(res.status);
      } catch {
        // Silent failure on automatic background check
      }
    }, 4000);

    return () => window.clearTimeout(timer);
  }, [bootstrap]);

  // Poll download/verify/install progress
  useEffect(() => {
    const phase = updateStatus?.phase;
    if (phase !== 'downloading' && phase !== 'verifying' && phase !== 'installing') {
      return;
    }
    const timer = window.setInterval(async () => {
      try {
        const res = await bridge.callTool<{ status: UpdateStatus }>('app_update_get_status', {});
        setUpdateStatus(res.status);
      } catch {
        // ignore transient poll errors
      }
    }, 900);
    return () => window.clearInterval(timer);
  }, [updateStatus?.phase]);

  // Notify when background download completes and is ready to install
  useEffect(() => {
    const curr = updateStatus?.phase;
    const prev = prevPhaseRef.current;
    prevPhaseRef.current = curr;
    if ((prev === 'downloading' || prev === 'verifying') && curr === 'ready_to_install') {
      showNotify(
        `Mail Hub v${updateStatus?.latest?.version || ''} 已下载并校验完成，可在「关于与更新」中一键重启更新`
      );
    }
  }, [updateStatus?.phase, updateStatus?.latest?.version, showNotify]);

  const skippedVersion = bootstrap?.settings?.update?.skippedVersion;
  const hasUpdateDot =
    updateStatus?.phase === 'ready_to_install' ||
    (updateStatus?.phase === 'available' &&
      updateStatus?.latest?.version &&
      updateStatus.latest.version !== skippedVersion);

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
          {hasUpdateDot && <span className="rail-dot" title="有可用更新" />}
        </button>

        <button
          className={`rail-btn ${tab === 'agents' ? 'active' : ''}`}
          onClick={() => setTab('agents')}
        >
          <Bot size={18} />
          <span>Agent</span>
        </button>

        <div className="rail-spacer" />

        {updateStatus?.phase === 'ready_to_install' && (
          <button
            type="button"
            className="update-ready-pill"
            title="点击前往「关于与更新」重启并完成更新"
            onClick={() => {
              setTab('accounts');
              setRequestedSettingsSection('updates');
            }}
          >
            更新就绪
          </button>
        )}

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
                updateStatus={updateStatus}
                onUpdateStatusChange={setUpdateStatus}
                requestedSection={requestedSettingsSection}
                onClearRequestedSection={() => setRequestedSettingsSection(null)}
                updateCheckNonce={updateCheckNonce}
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
