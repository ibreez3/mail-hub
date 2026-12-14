import type { AccountConfig, PolicyAction } from '../types.js';

export class PolicyError extends Error {
  readonly accountId: string;
  readonly action: PolicyAction;

  constructor(accountId: string, action: PolicyAction, message: string) {
    super(message);
    this.name = 'PolicyError';
    this.accountId = accountId;
    this.action = action;
  }
}

const ACTION_FLAG_MAP: Record<
  PolicyAction,
  { key: keyof AccountConfig['policy']; cliFlag: string; label: string }
> = {
  read: { key: 'allowRead', cliFlag: '--allow-read', label: 'reading/searching emails' },
  draft: { key: 'allowDraft', cliFlag: '--allow-draft', label: 'creating drafts' },
  markRead: { key: 'allowMarkRead', cliFlag: '--allow-mark-read', label: 'marking seen/flagged' },
  move: { key: 'allowMove', cliFlag: '--allow-move', label: 'moving emails' },
  send: { key: 'allowSend', cliFlag: '--allow-send', label: 'sending emails' },
  delete: { key: 'allowDelete', cliFlag: '--allow-delete', label: 'deleting emails' },
};

export function assertPolicy(account: AccountConfig, action: PolicyAction): void {
  if (!account.enabled) {
    throw new PolicyError(
      account.id,
      action,
      `Account '${account.id}' is currently disabled.`
    );
  }
  const spec = ACTION_FLAG_MAP[action];
  if (!account.policy[spec.key]) {
    throw new PolicyError(
      account.id,
      action,
      `Permission denied: ${spec.label} is disabled for account '${account.id}'. ` +
        `To enable it, run: mail-hub account policy ${account.id} ${spec.cliFlag} true`
    );
  }
}
