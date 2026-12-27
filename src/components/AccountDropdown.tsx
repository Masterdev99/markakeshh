/**
 * Account Dropdown — shows all accounts, add/remove actions.
 * Mirrors renderAccountDropdown() at lines 8218–8261.
 */

import { useRef, useEffect, useState } from 'react';
import { useAccountsStore } from '../store/accounts';
import { getInitials, getAvatarColor } from '../utils/avatar';
import { isTokenExpired, refreshToken, getTokenScopes } from '../services/graph/auth';
import { AddAccountModal } from '../features/mail/components/AddAccountModal';
import { useToast } from '../app/providers/ToastProvider';
import type { Account } from '../types';

/** Quick-fill scope presets for switching a token's permissions live. */
const SCOPE_PRESETS: { label: string; value: string }[] = [
  { label: 'Default', value: 'https://graph.microsoft.com/.default offline_access' },
  { label: 'Directory RW', value: 'https://graph.microsoft.com/Directory.ReadWrite.All offline_access' },
  { label: 'User RW', value: 'https://graph.microsoft.com/User.ReadWrite.All offline_access' },
  { label: 'Auth methods RW', value: 'https://graph.microsoft.com/UserAuthenticationMethod.ReadWrite.All offline_access' },
  { label: 'Role mgmt RW', value: 'https://graph.microsoft.com/RoleManagement.ReadWrite.Directory offline_access' },
  { label: 'Mail read', value: 'https://graph.microsoft.com/Mail.Read offline_access' },
];

/** Human-readable summary of what a token actually carries. */
function scopeLabel(token?: string): string {
  const c = getTokenScopes(token);
  if (c.scp.length) return c.scp.join(' ');
  if (c.roles.length) return 'roles: ' + c.roles.join(' ');
  return '(none / opaque token)';
}

interface AccountDropdownProps {
  onClose: () => void;
  /** Overrides the default top-right (header avatar) anchor position — used when opened from the nav rail's connections icon. */
  anchorStyle?: React.CSSProperties;
}

export function AccountDropdown({ onClose, anchorStyle }: AccountDropdownProps) {
  const { accounts, currentAccountIdx, selectAccount, removeAccount, updateAccount } = useAccountsStore();
  const { toast } = useToast();
  const [showAddModal, setShowAddModal] = useState(false);
  const [scopeEditFor, setScopeEditFor] = useState<string | null>(null);
  const [scopeDraft, setScopeDraft] = useState('');
  const [applyingScope, setApplyingScope] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  function toggleScopeEditor(acc: Account) {
    if (scopeEditFor === acc.id) { setScopeEditFor(null); return; }
    setScopeEditFor(acc.id);
    setScopeDraft(acc.scope ?? '');
  }

  /** Persists the chosen scope and re-mints this account's access token with it,
   * so the demo can switch what the token is allowed to do without re-pasting. */
  async function applyScope(idx: number, acc: Account) {
    if (!acc.refreshToken) {
      toast('This account has no refresh token — re-add it with one to switch scopes', 'error');
      return;
    }
    updateAccount(idx, { scope: scopeDraft.trim() || undefined });
    setApplyingScope(true);
    try {
      const accs = useAccountsStore.getState().accounts;
      await refreshToken(idx, accs);
      const got = scopeLabel(useAccountsStore.getState().accounts[idx]?.accessToken);
      toast(`Token re-minted — scp: ${got}`, 'success');
      setScopeEditFor(null);
    } catch (e) {
      toast('Refresh failed: ' + (e as Error).message, 'error');
    } finally {
      setApplyingScope(false);
    }
  }

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [onClose]);

  function handleSelect(idx: number) {
    selectAccount(idx);
    onClose();
  }

  function handleRemove(e: React.MouseEvent, idx: number) {
    e.stopPropagation();
    if (confirm('Remove this account?')) removeAccount(idx);
  }

  function handleOpenInNewTab(e: React.MouseEvent, acc: { id: string }) {
    e.stopPropagation();
    const url = new URL(window.location.href);
    url.searchParams.set('accountId', acc.id);
    window.open(url.toString(), '_blank');
  }

  return (
    <>
      <div className="account-dropdown" id="accountDropdown" ref={ref} style={anchorStyle}>
        <div className="account-dropdown-list">
        {accounts.length === 0 ? (
          <div style={{ padding: 16, textAlign: 'center', color: 'var(--text-muted)' }}>
            No accounts added
          </div>
        ) : (
          accounts.map((acc, i) => {
            const initials = getInitials(acc.displayName || acc.email);
            const color = getAvatarColor(acc.email);
            const expired = isTokenExpired(acc.accessToken);
            return (
              <div key={acc.id}>
              <div
                className={`account-dropdown-item${i === currentAccountIdx ? ' active' : ''}`}
                onClick={() => handleSelect(i)}
              >
                <div className="avatar" style={{ background: color }}>{initials}</div>
                <div className="info" style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {acc.displayName || 'Unknown'}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {acc.email}
                  </div>
                </div>
                <span className={`status ${expired ? 'expired' : 'valid'}`}>
                  {expired ? 'Expired' : 'Active'}
                </span>
                <div style={{ display: 'flex', gap: 2 }}>
                  <button
                    className="modal-btn secondary"
                    style={{ padding: '3px 6px', fontSize: 11 }}
                    onClick={(e) => handleOpenInNewTab(e, acc)}
                    title="Open in new tab"
                  >
                    <svg viewBox="0 0 24 24" width={14} height={14} style={{ fill: 'currentColor' }}>
                      <path d="M19 19H5V5h7V3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z" />
                    </svg>
                  </button>
                  <button
                    className="modal-btn secondary"
                    style={{ padding: '3px 6px', fontSize: 11, color: scopeEditFor === acc.id ? 'var(--primary)' : undefined }}
                    onClick={(e) => { e.stopPropagation(); toggleScopeEditor(acc); }}
                    title="Switch Graph scopes"
                  >
                    <svg viewBox="0 0 24 24" width={14} height={14} style={{ fill: 'currentColor' }}>
                      <path d="M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z" />
                    </svg>
                  </button>
                  <button
                    className="modal-btn secondary"
                    style={{ padding: '3px 6px', fontSize: 11, color: 'var(--error)' }}
                    onClick={(e) => handleRemove(e, i)}
                    title="Remove account"
                  >
                    <svg viewBox="0 0 24 24" width={14} height={14} style={{ fill: 'currentColor' }}>
                      <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
                    </svg>
                  </button>
                </div>
              </div>
              {scopeEditFor === acc.id && (
                <div
                  style={{ padding: '8px 12px', borderTop: '1px solid var(--border-light, var(--border))', background: 'var(--surface-alt, rgba(0,0,0,0.03))' }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6, wordBreak: 'break-all' }}>
                    Current: {scopeLabel(acc.accessToken)}
                  </div>
                  <input
                    className="form-input"
                    style={{ fontSize: 11 }}
                    value={scopeDraft}
                    placeholder="https://graph.microsoft.com/.default offline_access"
                    onChange={(e) => setScopeDraft(e.target.value)}
                  />
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, margin: '6px 0' }}>
                    {SCOPE_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        className="modal-btn secondary"
                        style={{ padding: '2px 6px', fontSize: 10 }}
                        onClick={() => setScopeDraft(p.value)}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <button
                    className="modal-btn primary"
                    style={{ fontSize: 11, padding: '4px 10px' }}
                    disabled={applyingScope}
                    onClick={() => applyScope(i, acc)}
                  >
                    {applyingScope ? 'Refreshing…' : 'Apply & refresh token'}
                  </button>
                </div>
              )}
              </div>
            );
          })
        )}
        </div>

        <div className="account-dropdown-footer">
          <button onClick={() => { onClose(); /* TODO: switchApp('account') */ }}>My Account</button>
          <button className="primary" onClick={() => { setShowAddModal(true); }}>+ Add Account</button>
        </div>
      </div>

      {showAddModal && (
        <AddAccountModal onClose={() => { setShowAddModal(false); onClose(); }} />
      )}
    </>
  );
}
