import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

declare global {
  interface Window {
    __MAIL_HUB_HTTP__?: {
      token: string;
    };
  }
}

export type RuntimeMode = 'desktop' | 'mcp-app';

type InitialResultListener = (data: unknown) => void;

class MailHubBridge {
  private mcpApp: App | null = null;
  private connectPromise: Promise<void> | null = null;
  private listeners = new Set<InitialResultListener>();
  private lastInitialData: unknown = null;
  private canPromptAi = false;

  getMode(): RuntimeMode {
    return window.__MAIL_HUB_HTTP__ ? 'desktop' : 'mcp-app';
  }

  canSendMessageToAi(): boolean {
    return this.canPromptAi;
  }

  onInitialData(cb: InitialResultListener): () => void {
    this.listeners.add(cb);
    if (this.lastInitialData !== null) {
      cb(this.lastInitialData);
    }
    return () => {
      this.listeners.delete(cb);
    };
  }

  async init(): Promise<void> {
    if (this.getMode() === 'desktop') {
      const darkMq = window.matchMedia?.('(prefers-color-scheme: dark)');
      const applySystemTheme = () => {
        document.documentElement.dataset.theme = darkMq?.matches ? 'dark' : 'light';
      };
      applySystemTheme();
      darkMq?.addEventListener?.('change', applySystemTheme);
      return;
    }

    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.connectPromise = (async () => {
      const app = new App({ name: 'Mail Hub', version: '0.3.0' }, {});
      this.mcpApp = app;

      // Register handlers BEFORE connect()
      app.ontoolresult = (result) => {
        if (result?.structuredContent) {
          this.lastInitialData = result.structuredContent;
          for (const listener of this.listeners) {
            listener(result.structuredContent);
          }
        }
      };

      app.onhostcontextchanged = (ctx) => {
        if (ctx?.theme) {
          applyDocumentTheme(ctx.theme);
          document.documentElement.dataset.theme = ctx.theme;
        }
        if (ctx?.styles?.variables) {
          applyHostStyleVariables(ctx.styles.variables);
        }
      };

      await app.connect();
      const ctx = app.getHostContext();
      if (ctx?.theme) {
        applyDocumentTheme(ctx.theme);
        document.documentElement.dataset.theme = ctx.theme;
      }
      if (ctx?.styles?.variables) {
        applyHostStyleVariables(ctx.styles.variables);
      }

      const caps = app.getHostCapabilities();
      this.canPromptAi = Boolean(caps && 'message' in caps && caps.message);
    })();

    return this.connectPromise;
  }

  async callTool<T = unknown>(
    name: string,
    args: Record<string, unknown> = {}
  ): Promise<T> {
    if (this.getMode() === 'desktop') {
      const token = window.__MAIL_HUB_HTTP__?.token || '';
      const res = await fetch(`/api/tool/${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Mail-Hub-Token': token,
        },
        body: JSON.stringify(args),
      });
      const json = (await res.json()) as { ok: boolean; data?: T; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Tool '${name}' failed (${res.status}).`);
      }
      return json.data as T;
    }

    await this.init();
    if (!this.mcpApp) {
      throw new Error('MCP App host not connected.');
    }

    const res = await this.mcpApp.callServerTool({
      name,
      arguments: args,
    });

    if (res.isError) {
      const msg =
        res.content?.find((c) => c.type === 'text')?.text || `Tool '${name}' failed.`;
      throw new Error(msg.replace(/^Error:\s*/, ''));
    }

    if (res.structuredContent !== undefined) {
      return res.structuredContent as T;
    }
    const text = res.content?.find((c) => c.type === 'text')?.text;
    if (text) {
      return JSON.parse(text) as T;
    }
    return {} as T;
  }

  async sendMessageToConversation(text: string): Promise<void> {
    if (!this.mcpApp || !this.canPromptAi) {
      throw new Error('Current host view does not support sending messages to conversation.');
    }
    await this.mcpApp.sendMessage({
      role: 'user',
      content: [{ type: 'text', text }],
    });
  }

  async openLink(url: string): Promise<void> {
    if (this.getMode() === 'desktop') {
      await this.callTool('app_open_external', { url });
      return;
    }
    if (this.mcpApp) {
      try {
        const res = await this.mcpApp.openLink({ url });
        if (!res?.isError) return;
      } catch {
        // Fallback below
      }
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export const bridge = new MailHubBridge();
