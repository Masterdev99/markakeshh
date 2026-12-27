/**
 * Token Capabilities panel — for the active account, shows:
 *   1. Whether the token is ADMIN (holds directory roles) or NON-ADMIN,
 *   2. The permissions it actually carries (delegated `scp` / app `roles`),
 *   3. A capability map split into "any token (self-scoped)" and
 *      "admin / tenant-wide", each row marked available / needs-scope /
 *      needs-admin based on the live token.
 *
 * This is a read-only awareness panel — it performs none of the actions. The
 * real admin operations live in the Admin view (Open Admin tools below).
 */

import { useState } from 'react';
import { useAccountsStore } from '../../../store/accounts';
import { getTokenScopes } from '../../../services/graph/auth';
import { fetchMyRoles } from '../../../services/graph/admin';
import { Modal } from '../../../components/Modal';
import { DismissIcon } from '../../../components/icons';

interface Capability {
  label: string;
  endpoint: string;
  /** Any one of these permission names present in the token satisfies the scope requirement. */
  scopes: string[];
}

const SELF_CAPS: Capability[] = [
  { label: 'Read your entire mailbox', endpoint: '/me/messages', scopes: ['Mail.Read', 'Mail.ReadWrite'] },
  { label: 'Send mail as you', endpoint: '/me/sendMail', scopes: ['Mail.Send', 'Mail.ReadWrite'] },
  { label: 'Create inbox rules (auto-forward/delete)', endpoint: '/me/mailFolders/inbox/messageRules', scopes: ['MailboxSettings.ReadWrite', 'Mail.ReadWrite'] },
  { label: 'Read/write your calendar', endpoint: '/me/events', scopes: ['Calendars.ReadWrite', 'Calendars.Read'] },
  { label: 'Read/write your contacts', endpoint: '/me/contacts', scopes: ['Contacts.ReadWrite', 'Contacts.Read'] },
  { label: 'Read/write your OneDrive files', endpoint: '/me/drive', scopes: ['Files.ReadWrite.All', 'Files.Read.All'] },
  { label: 'Enumerate the org directory', endpoint: '/users', scopes: ['User.Read.All', 'Directory.Read.All'] },
  { label: 'Your profile & role membership', endpoint: '/me, /me/memberOf', scopes: ['User.Read'] },
];

// 1:1 with the operations implemented in services/graph/admin.ts.
const ADMIN_CAPS: Capability[] = [
  { label: 'Enumerate & search all users', endpoint: '/users?$search / $filter', scopes: ['User.Read.All', 'Directory.Read.All'] },
  { label: 'Read any user’s full profile', endpoint: '/users/{id}', scopes: ['User.Read.All', 'Directory.Read.All'] },
  { label: 'Create users', endpoint: 'POST /users', scopes: ['User.ReadWrite.All', 'Directory.ReadWrite.All'] },
  { label: 'Delete users', endpoint: 'DELETE /users/{id}', scopes: ['User.ReadWrite.All', 'Directory.ReadWrite.All'] },
  { label: 'Update user attributes', endpoint: 'PATCH /users/{id}', scopes: ['User.ReadWrite.All', 'Directory.ReadWrite.All'] },
  { label: 'Enable / disable accounts', endpoint: 'PATCH /users/{id} accountEnabled', scopes: ['User.ReadWrite.All', 'Directory.ReadWrite.All'] },
  { label: 'Reset any user’s password', endpoint: 'PATCH /users/{id} passwordProfile', scopes: ['Directory.ReadWrite.All', 'User.ReadWrite.All'] },
  { label: 'Read ANY user’s mailbox', endpoint: '/users/{id}/messages', scopes: ['Mail.Read', 'Mail.ReadWrite'] },
  { label: 'Read mailbox settings / delegation', endpoint: '/users/{id}/mailboxSettings', scopes: ['MailboxSettings.Read', 'MailboxSettings.ReadWrite'] },
  { label: 'List directory roles', endpoint: '/directoryRoles', scopes: ['RoleManagement.Read.Directory', 'Directory.Read.All'] },
  { label: 'Assign / remove directory roles', endpoint: '/directoryRoles/{id}/members', scopes: ['RoleManagement.ReadWrite.Directory'] },
  { label: 'Read / remove MFA methods, read TAP', endpoint: '/users/{id}/authentication', scopes: ['UserAuthenticationMethod.ReadWrite.All'] },
  { label: 'Read / remove registered devices', endpoint: '/users/{id}/managedDevices, /devices/{id}', scopes: ['Directory.ReadWrite.All', 'Device.ReadWrite.All'] },
  { label: 'Read / dismiss risky users', endpoint: '/identityProtection/riskyUsers', scopes: ['IdentityRiskyUser.ReadWrite.All'] },
  { label: 'Read audit & sign-in logs', endpoint: '/auditLogs/*', scopes: ['AuditLog.Read.All'] },
  { label: 'Org, domains & licenses', endpoint: '/organization, /domains, /subscribedSkus', scopes: ['Organization.Read.All', 'Directory.Read.All'] },
];

interface TokenCapabilitiesModalProps {
  onClose: () => void;
}

export function TokenCapabilitiesModal({ onClose }: TokenCapabilitiesModalProps) {
  const { accounts, currentAccountIdx, isAdmin, adminRoles, setIsAdmin } = useAccountsStore();
  const account = currentAccountIdx >= 0 ? accounts[currentAccountIdx] : null;
  const [rechecking, setRechecking] = useState(false);

  const claims = getTokenScopes(account?.accessToken);
  const opaque = claims.scp.length === 0 && claims.roles.length === 0;
  const held = new Set([...claims.scp, ...claims.roles]);
  const hasScope = (needed: string[]) => needed.some((s) => held.has(s));

  async function recheckRoles() {
    if (!account) return;
    setRechecking(true);
    try {
      const roles = await fetchMyRoles(account.accessToken, currentAccountIdx);
      setIsAdmin(roles.length > 0, roles.map((r) => r.displayName));
    } catch {
      setIsAdmin(false);
    } finally {
      setRechecking(false);
    }
  }

  function selfPill(cap: Capability) {
    if (opaque) return pill('? unknown', 'var(--text-muted)');
    return hasScope(cap.scopes) ? pill('✓ available', 'var(--success)') : pill('✗ scope missing', 'var(--error)');
  }

  function adminPill(cap: Capability) {
    if (!isAdmin) return pill('✗ needs admin role', 'var(--error)');
    if (opaque) return pill('? scope unknown', 'var(--text-muted)');
    return hasScope(cap.scopes) ? pill('✓ available', 'var(--success)') : pill('⚠ needs scope', '#d97706');
  }

  return (
    <Modal onClose={onClose} style={{ width: 'min(640px, 94vw)', maxHeight: '86vh', display: 'flex', flexDirection: 'column' }}>
      <div className="modal-header">
        <h2>Token capabilities</h2>
        <button className="modal-close" onClick={onClose}><DismissIcon size={18} /></button>
      </div>

      <div className="modal-body" style={{ overflowY: 'auto' }}>
        {!account ? (
          <p style={{ color: 'var(--text-muted)' }}>No account selected.</p>
        ) : (
          <>
            {/* Status */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>{account.email}</span>
              <span style={{
                fontSize: 12, fontWeight: 700, letterSpacing: 0.4, padding: '3px 10px', borderRadius: 999,
                color: '#fff', background: isAdmin ? 'var(--error)' : 'var(--success)',
              }}>
                {isAdmin ? 'ADMIN TOKEN' : 'NON-ADMIN TOKEN'}
              </span>
              <button className="modal-btn secondary" style={{ padding: '2px 10px', fontSize: 11 }} disabled={rechecking} onClick={recheckRoles}>
                {rechecking ? 'Checking…' : 'Re-check'}
              </button>
            </div>

            {isAdmin && adminRoles.length > 0 && (
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10 }}>
                <b>Roles:</b> {adminRoles.join(', ')}
              </div>
            )}

            <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 14, wordBreak: 'break-all' }}>
              <b>Token permissions ({claims.scp.length ? 'delegated scp' : claims.roles.length ? 'app roles' : 'none'}):</b>{' '}
              {opaque ? '(opaque or unreadable token — capabilities can’t be inferred)' : [...claims.scp, ...claims.roles].join(' ')}
            </div>

            <Section title="Available to any token (this user’s own data)">
              {SELF_CAPS.map((c) => <Row key={c.label} cap={c} pill={selfPill(c)} />)}
            </Section>

            <Section title="Admin / tenant-wide (needs admin role + the write scope)">
              {ADMIN_CAPS.map((c) => <Row key={c.label} cap={c} pill={adminPill(c)} />)}
            </Section>

            <p style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 12 }}>
              Indicators are inferred from the token’s decoded scopes and detected roles — a tenant may still block an
              action with Conditional Access or protected-admin rules. Read-only panel; run actions from the Admin view.
            </p>
          </>
        )}
      </div>

      <div className="modal-footer">
        <button className="modal-btn secondary" onClick={onClose}>Close</button>
        <button
          className="modal-btn primary"
          onClick={() => { window.dispatchEvent(new Event('outlook:open-admin')); onClose(); }}
        >
          Open Admin tools
        </button>
      </div>
    </Modal>
  );
}

function pill(text: string, color: string) {
  return (
    <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 600, color, whiteSpace: 'nowrap' }}>{text}</span>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 6 }}>
        {title}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>{children}</div>
    </div>
  );
}

function Row({ cap, pill: pillEl }: { cap: Capability; pill: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '6px 8px', borderRadius: 6, background: 'var(--surface-alt, rgba(0,0,0,0.03))' }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 12.5 }}>{cap.label}</div>
        <div style={{ fontSize: 10.5, color: 'var(--text-muted)', fontFamily: 'monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cap.endpoint}</div>
      </div>
      {pillEl}
    </div>
  );
}
