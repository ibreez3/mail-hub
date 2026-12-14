import type { AccountPolicy, ImapConfig, ProviderType, SmtpConfig } from '../types.js';

export interface ProviderPreset {
  provider: ProviderType;
  displayName: string;
  imap: ImapConfig;
  smtp: SmtpConfig;
  notes: string;
}

export const DEFAULT_POLICY: AccountPolicy = {
  allowRead: true,
  allowDraft: true,
  allowMarkRead: true,
  allowMove: false,
  allowSend: false,
  allowDelete: false,
};

export const PROVIDER_PRESETS: Record<ProviderType, ProviderPreset> = {
  '163': {
    provider: '163',
    displayName: '网易 163 邮箱',
    imap: { host: 'imap.163.com', port: 993, secure: true, sendId: true },
    smtp: { host: 'smtp.163.com', port: 465, secure: true },
    notes: '使用网页端开启 IMAP/SMTP 后生成的「客户端授权码」，系统会自动发送 RFC 2971 IMAP ID 握手以避免 Unsafe Login。',
  },
  '126': {
    provider: '126',
    displayName: '网易 126 邮箱',
    imap: { host: 'imap.126.com', port: 993, secure: true, sendId: true },
    smtp: { host: 'smtp.126.com', port: 465, secure: true },
    notes: '使用网易客户端授权码，自动发送 RFC 2971 IMAP ID。',
  },
  yeah: {
    provider: 'yeah',
    displayName: '网易 Yeah 邮箱',
    imap: { host: 'imap.yeah.net', port: 993, secure: true, sendId: true },
    smtp: { host: 'smtp.yeah.net', port: 465, secure: true },
    notes: '使用网易客户端授权码，自动发送 RFC 2971 IMAP ID。',
  },
  gmail: {
    provider: 'gmail',
    displayName: 'Gmail',
    imap: { host: 'imap.gmail.com', port: 993, secure: true, sendId: false },
    smtp: { host: 'smtp.gmail.com', port: 465, secure: true },
    notes: '支持 Google 应用专用密码（App Password）或 OAuth2；若本机需代理访问，可按账号单独配置 --proxy。',
  },
  qq: {
    provider: 'qq',
    displayName: 'QQ 邮箱',
    imap: { host: 'imap.qq.com', port: 993, secure: true, sendId: false },
    smtp: { host: 'smtp.qq.com', port: 465, secure: true },
    notes: '使用 QQ 邮箱独立授权码。',
  },
  custom: {
    provider: 'custom',
    displayName: '自定义 IMAP/SMTP',
    imap: { host: '', port: 993, secure: true, sendId: false },
    smtp: { host: '', port: 465, secure: true },
    notes: '手动指定 IMAP 与 SMTP 主机端口。',
  },
};

export function getProviderPreset(provider: ProviderType): ProviderPreset {
  const preset = PROVIDER_PRESETS[provider];
  if (!preset) {
    throw new Error(`Unsupported provider: ${provider}`);
  }
  return {
    ...preset,
    imap: { ...preset.imap },
    smtp: { ...preset.smtp },
  };
}
