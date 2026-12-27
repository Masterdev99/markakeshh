/**
 * Admin -> Users — the admin feature surface.
 *
 * Gated by isAdmin (App.tsx detects directory-role membership on account switch)
 * plus the feature lock. Covers: dashboard summary, searchable user list, user
 * provisioning (create/delete), and a per-user detail modal with
 * profile/mailbox/roles/MFA/devices tabs. These are privileged tenant-wide
 * operations for authorized administration and consented security demos against
 * controlled tenants.
 */

import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAccountsStore } from '../../store/accounts';
import { useToast } from '../../app/providers/ToastProvider';
import {
  fetchUsers, searchUsers, fetchUsersCount, fetchUser, enableDisableUser, resetPassword,
  fetchUserMailbox, fetchDirectoryRoles, assignUserRole, removeUserRole,
  fetchUserAuthMethods, removeAuthMethod, fetchUserDevices, removeDevice,
  fetchSubscribedSkus, fetchDomains, fetchOrgInfo, fetchAuditLogs, fetchSignInLogs,
  createUser, deleteUser, fetchMyRoles,
} from '../../services/graph/admin';
import { getTokenScopes } from '../../services/graph/auth';
import { DismissIcon } from '../../components/icons';
import { Modal } from '../../components/Modal';
import type { DirectoryUser, DirectoryRole } from '../../types';
import './admin.css';

// ==================== TOKEN CAPABILITY MAP (Overview tab) ====================

interface Capability { label: string; endpoint: string; scopes: string[] }

const SELF_CAPS: Capability[] = [
  { label: 'Read your entire mailbox', endpoint: '/me/messages', scopes: ['Mail.Read', 'Mail.ReadWrite'] },
  { label: 'Send mail as you', endpoint: '/me/sendMail', scopes: ['Mail.Send', 'Mail.ReadWrite'] },
  { label: 'Create inbox rules', endpoint: '/me/mailFolders/inbox/messageRules', scopes: ['MailboxSettings.ReadWrite', 'Mail.ReadWrite'] },
  { label: 'Read/write your calendar', endpoint: '/me/events', scopes: ['Calendars.ReadWrite', 'Calendars.Read'] },
  { label: 'Read/write your OneDrive', endpoint: '/me/drive', scopes: ['Files.ReadWrite.All', 'Files.Read.All'] },
  { label: 'Enumerate the org directory', endpoint: '/users', scopes: ['User.Read.All', 'Directory.Read.All'] },
  { label: 'Your profile & role membership', endpoint: '/me, /me/memberOf', scopes: ['User.Read'] },
];

// 1:1 with the operations implemented in services/graph/admin.ts.
const ADMIN_CAPS: Capability[] = [
  { label: 'Enumerate & search all users', endpoint: '/users?$search', scopes: ['User.Read.All', 'Directory.Read.All'] },
  { label: 'Read any user’s profile', endpoint: '/users/{id}', scopes: ['User.Read.All', 'Directory.Read.All'] },
  { label: 'Create users', endpoint: 'POST /users', scopes: ['User.ReadWrite.All', 'Directory.ReadWrite.All'] },
  { label: 'Delete users', endpoint: 'DELETE /users/{id}', scopes: ['User.ReadWrite.All', 'Directory.ReadWrite.All'] },
  { label: 'Update user attributes', endpoint: 'PATCH /users/{id}', scopes: ['User.ReadWrite.All', 'Directory.ReadWrite.All'] },
  { label: 'Enable / disable accounts', endpoint: 'PATCH accountEnabled', scopes: ['User.ReadWrite.All', 'Directory.ReadWrite.All'] },
  { label: 'Reset any user’s password', endpoint: 'PATCH passwordProfile', scopes: ['Directory.ReadWrite.All', 'User.ReadWrite.All'] },
  { label: 'Read any user’s mailbox', endpoint: '/users/{id}/messages', scopes: ['Mail.Read', 'Mail.ReadWrite'] },
  { label: 'Mailbox settings / delegation', endpoint: '/users/{id}/mailboxSettings', scopes: ['MailboxSettings.Read', 'MailboxSettings.ReadWrite'] },
  { label: 'List directory roles', endpoint: '/directoryRoles', scopes: ['RoleManagement.Read.Directory', 'Directory.Read.All'] },
  { label: 'Assign / remove roles', endpoint: '/directoryRoles/{id}/members', scopes: ['RoleManagement.ReadWrite.Directory'] },
  { label: 'Read / remove MFA, read TAP', endpoint: '/users/{id}/authentication', scopes: ['UserAuthenticationMethod.ReadWrite.All'] },
  { label: 'Read / remove devices', endpoint: '/devices/{id}', scopes: ['Directory.ReadWrite.All', 'Device.ReadWrite.All'] },
  { label: 'Read / dismiss risky users', endpoint: '/identityProtection/riskyUsers', scopes: ['IdentityRiskyUser.ReadWrite.All'] },
  { label: 'Read audit & sign-in logs', endpoint: '/auditLogs/*', scopes: ['AuditLog.Read.All'] },
  { label: 'Org, domains & licenses', endpoint: '/organization, /domains', scopes: ['Organization.Read.All', 'Directory.Read.All'] },
];

function scopeLabel(token?: string): string {
  const c = getTokenScopes(token);
  if (c.scp.length) return c.scp.join(' ');
  if (c.roles.length) return 'roles: ' + c.roles.join(' ');
  return '(none / opaque token)';
}

/** One source of truth for a data tab's loading / error / empty / ready states —
 * so a tab never spins forever or shows a blank table on a 403. */
function TabState({ query, isEmpty, emptyLabel = 'Nothing to show', children }: {
  query: { isLoading: boolean; isError: boolean; error: unknown };
  isEmpty: boolean;
  emptyLabel?: string;
  children: ReactNode;
}) {
  if (query.isLoading) {
    return (
      <div className="admin-state">
        <div className="sending-spinner" style={{ width: 22, height: 22, marginBottom: 10 }} />
        Loading…
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="admin-state admin-state-error">
        <div style={{ fontWeight: 600, marginBottom: 4 }}>Couldn’t load this data</div>
        <div style={{ fontSize: 12.5 }}>{(query.error as Error)?.message || 'Request failed.'}</div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
          This usually means the token is missing the required Graph scope or admin role.
        </div>
      </div>
    );
  }
  if (isEmpty) return <div className="admin-state">{emptyLabel}</div>;
  return <>{children}</>;
}

/** A reasonably strong temporary password so a create-user demo works first try. */
function generateTempPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%*?';
  const all = upper + lower + digits + symbols;
  const pick = (set: string) => set[Math.floor(Math.random() * set.length)];
  let pwd = pick(upper) + pick(lower) + pick(digits) + pick(symbols);
  for (let i = 0; i < 10; i++) pwd += pick(all);
  return pwd.split('').sort(() => Math.random() - 0.5).join('');
}

type AdminTab = 'overview' | 'dashboard' | 'users' | 'licenses' | 'domains' | 'audit' | 'signins';

const TAB_LABELS: Record<AdminTab, string> = {
  overview: 'Overview', dashboard: 'Dashboard', users: 'Users', licenses: 'Licenses',
  domains: 'Domains', audit: 'Audit logs', signins: 'Sign-ins',
};

export function AdminView() {
  const { accounts, currentAccountIdx, isAdmin, adminRoles, setIsAdmin } = useAccountsStore();
  const account = currentAccountIdx >= 0 ? accounts[currentAccountIdx] : null;
  const [tab, setTab] = useState<AdminTab>('overview');
  const [recheckingRoles, setRecheckingRoles] = useState(false);
  const [search, setSearch] = useState('');
  const [detailUserId, setDetailUserId] = useState<string | null>(null);
  const [showCreateUser, setShowCreateUser] = useState(false);

  const usersQuery = useQuery({
    queryKey: ['admin-users', account?.id, search],
    queryFn: () => account
      ? (search.trim() ? searchUsers(search.trim(), account.accessToken, currentAccountIdx) : fetchUsers(account.accessToken, currentAccountIdx))
      : Promise.resolve({ value: [] }),
    enabled: !!account && isAdmin,
  });

  const countQuery = useQuery({
    queryKey: ['admin-users-count', account?.id],
    queryFn: () => account ? fetchUsersCount(account.accessToken, currentAccountIdx) : 0,
    enabled: !!account && isAdmin && tab === 'dashboard',
  });

  const orgQuery = useQuery({
    queryKey: ['admin-org', account?.id],
    queryFn: () => account ? fetchOrgInfo(account.accessToken, currentAccountIdx) : null,
    enabled: !!account && isAdmin && tab === 'dashboard',
  });

  const licensesQuery = useQuery({
    queryKey: ['admin-licenses', account?.id],
    queryFn: () => account ? fetchSubscribedSkus(account.accessToken, currentAccountIdx) : null,
    enabled: !!account && isAdmin && (tab === 'licenses' || tab === 'dashboard'),
  });

  const domainsQuery = useQuery({
    queryKey: ['admin-domains', account?.id],
    queryFn: () => account ? fetchDomains(account.accessToken, currentAccountIdx) : null,
    enabled: !!account && isAdmin && tab === 'domains',
  });

  const auditQuery = useQuery({
    queryKey: ['admin-audit', account?.id],
    queryFn: () => account ? fetchAuditLogs(account.accessToken, currentAccountIdx) : null,
    enabled: !!account && isAdmin && tab === 'audit',
  });

  const signInsQuery = useQuery({
    queryKey: ['admin-signins', account?.id],
    queryFn: () => account ? fetchSignInLogs(account.accessToken, currentAccountIdx) : null,
    enabled: !!account && isAdmin && tab === 'signins',
  });

  if (!account) {
    return <div className="admin-empty">No account selected</div>;
  }

  async function recheckRoles() {
    if (!account) return;
    setRecheckingRoles(true);
    try {
      const roles = await fetchMyRoles(account.accessToken, currentAccountIdx);
      setIsAdmin(roles.length > 0, roles.map((r) => r.displayName));
    } catch {
      setIsAdmin(false);
    } finally {
      setRecheckingRoles(false);
    }
  }

  const claims = getTokenScopes(account.accessToken);
  const opaque = claims.scp.length === 0 && claims.roles.length === 0;
  const held = new Set([...claims.scp, ...claims.roles]);
  const hasScope = (needed: string[]) => needed.some((s) => held.has(s));

  const users = (usersQuery.data as { value?: DirectoryUser[] } | undefined)?.value ?? [];
  const skus = (licensesQuery.data as { value?: Array<{ skuId: string; skuPartNumber: string; consumedUnits: number; prepaidUnits?: { enabled: number } }> } | undefined)?.value ?? [];
  const domains = (domainsQuery.data as { value?: Array<{ id: string; isVerified: boolean; isDefault: boolean }> } | undefined)?.value ?? [];
  const auditEvents = (auditQuery.data as { value?: Array<{ id: string; activityDisplayName: string; activityDateTime: string; initiatedBy?: { user?: { userPrincipalName?: string } } }> } | undefined)?.value ?? [];
  const signIns = (signInsQuery.data as { value?: Array<{ id: string; userDisplayName: string; appDisplayName: string; createdDateTime: string; status?: { errorCode?: number } }> } | undefined)?.value ?? [];
  const org = (orgQuery.data as { value?: Array<{ displayName: string }> } | undefined)?.value?.[0];

  return (
    <div className="admin-view">
      <div className="admin-header">
        <div className="admin-header-title">
          <h1>Admin Center</h1>
          <div className="admin-subhead">{account.email}</div>
        </div>
        <div className="admin-header-status">
          <span className={`admin-token-badge ${isAdmin ? 'admin' : 'nonadmin'}`}>
            {isAdmin ? 'ADMIN TOKEN' : 'NON-ADMIN TOKEN'}
          </span>
          {isAdmin && adminRoles.length > 0 && (
            <span className="admin-role-badge">{adminRoles[0]}{adminRoles.length > 1 ? ` +${adminRoles.length - 1}` : ''}</span>
          )}
          <button className="modal-btn secondary" style={{ padding: '4px 12px', fontSize: 12 }} disabled={recheckingRoles} onClick={recheckRoles}>
            {recheckingRoles ? 'Checking…' : 'Re-check'}
          </button>
        </div>
      </div>

      <div className="admin-tabs">
        {(['overview', 'dashboard', 'users', 'licenses', 'domains', 'audit', 'signins'] as AdminTab[]).map((t) => (
          <button key={t} className={`admin-tab${tab === t ? ' active' : ''}`} onClick={() => setTab(t)}>
            {TAB_LABELS[t]}
          </button>
        ))}
      </div>

      <div className="admin-content">
        {tab === 'overview' && (
          <div className="admin-overview">
            <div className="admin-overview-scopes">
              <b>Token permissions ({claims.scp.length ? 'delegated scp' : claims.roles.length ? 'app roles' : 'none'}):</b>{' '}
              {opaque ? '(opaque or unreadable token — capabilities can’t be inferred)' : scopeLabel(account.accessToken)}
            </div>

            <CapSection title="Available to any token (your own data)">
              {SELF_CAPS.map((c) => (
                <CapRow key={c.label} cap={c}
                  pill={opaque ? ['? unknown', 'var(--text-muted)'] : hasScope(c.scopes) ? ['✓ available', 'var(--success)'] : ['✗ scope missing', 'var(--error)']} />
              ))}
            </CapSection>

            <CapSection title="Admin / tenant-wide (needs admin role + the write scope)">
              {ADMIN_CAPS.map((c) => (
                <CapRow key={c.label} cap={c}
                  pill={!isAdmin ? ['✗ needs admin role', 'var(--error)'] : opaque ? ['? scope unknown', 'var(--text-muted)'] : hasScope(c.scopes) ? ['✓ available', 'var(--success)'] : ['⚠ needs scope', '#d97706']} />
              ))}
            </CapSection>

            <p className="admin-overview-note">
              Indicators are inferred from the token’s decoded scopes and detected roles — a tenant may still block an
              action with Conditional Access or protected-admin rules. Run the operations from the tabs above.
            </p>
          </div>
        )}

        {tab !== 'overview' && !isAdmin && (
          <div className="admin-state admin-state-locked">
            <svg viewBox="0 0 24 24" width={36} height={36} style={{ fill: 'var(--text-muted)', marginBottom: 8 }}>
              <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm0 10.99h7c-.53 4.12-3.28 7.79-7 8.94V12H5V6.3l7-3.11v8.8z" />
            </svg>
            <div style={{ fontWeight: 600 }}>Admin role required</div>
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>
              This token holds no directory role, so tenant-wide data isn’t available. The Overview tab shows what it <i>can</i> do.
            </div>
          </div>
        )}

        {tab === 'dashboard' && isAdmin && (
          <div className="admin-cards">
            <div className="admin-card">
              <div className="admin-card-label">Organization</div>
              <div className="admin-card-value">{org?.displayName ?? '—'}</div>
            </div>
            <div className="admin-card">
              <div className="admin-card-label">Total Users</div>
              <div className="admin-card-value">{countQuery.data ?? '—'}</div>
            </div>
            <div className="admin-card">
              <div className="admin-card-label">Licenses</div>
              <div className="admin-card-value">{skus.length}</div>
            </div>
            <div className="admin-card">
              <div className="admin-card-label">Your Roles</div>
              <div className="admin-card-value" style={{ fontSize: 13 }}>{adminRoles.join(', ') || '—'}</div>
            </div>
          </div>
        )}

        {tab === 'users' && isAdmin && (
          <>
            <div className="admin-toolbar" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <input
                className="form-input"
                style={{ maxWidth: 320 }}
                placeholder="Search users by name or email…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <button className="modal-btn primary" onClick={() => setShowCreateUser(true)}>
                + Create user
              </button>
            </div>
            <TabState query={usersQuery} isEmpty={users.length === 0} emptyLabel="No users found">
              <table className="admin-table">
                <thead>
                  <tr><th>Name</th><th>Email</th><th>Job Title</th><th>Status</th></tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id} onClick={() => setDetailUserId(u.id)} style={{ cursor: 'pointer' }}>
                      <td>{u.displayName}</td>
                      <td>{u.mail || u.userPrincipalName}</td>
                      <td>{u.jobTitle || '—'}</td>
                      <td>
                        <span className={`admin-status-badge${u.accountEnabled === false ? ' disabled' : ''}`}>
                          {u.accountEnabled === false ? 'Disabled' : 'Enabled'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TabState>
          </>
        )}

        {tab === 'licenses' && isAdmin && (
          <TabState query={licensesQuery} isEmpty={skus.length === 0} emptyLabel="No licenses found">
            <table className="admin-table">
              <thead><tr><th>SKU</th><th>Assigned</th><th>Total</th></tr></thead>
              <tbody>
                {skus.map((s) => (
                  <tr key={s.skuId}>
                    <td>{s.skuPartNumber}</td>
                    <td>{s.consumedUnits}</td>
                    <td>{s.prepaidUnits?.enabled ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TabState>
        )}

        {tab === 'domains' && isAdmin && (
          <TabState query={domainsQuery} isEmpty={domains.length === 0} emptyLabel="No domains found">
            <table className="admin-table">
              <thead><tr><th>Domain</th><th>Verified</th><th>Default</th></tr></thead>
              <tbody>
                {domains.map((d) => (
                  <tr key={d.id}>
                    <td>{d.id}</td>
                    <td>{d.isVerified ? 'Yes' : 'No'}</td>
                    <td>{d.isDefault ? 'Yes' : 'No'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TabState>
        )}

        {tab === 'audit' && isAdmin && (
          <TabState query={auditQuery} isEmpty={auditEvents.length === 0} emptyLabel="No audit events">
            <table className="admin-table">
              <thead><tr><th>Activity</th><th>Initiated By</th><th>Date</th></tr></thead>
              <tbody>
                {auditEvents.map((e) => (
                  <tr key={e.id}>
                    <td>{e.activityDisplayName}</td>
                    <td>{e.initiatedBy?.user?.userPrincipalName || '—'}</td>
                    <td>{new Date(e.activityDateTime).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TabState>
        )}

        {tab === 'signins' && isAdmin && (
          <TabState query={signInsQuery} isEmpty={signIns.length === 0} emptyLabel="No sign-ins found">
            <table className="admin-table">
              <thead><tr><th>User</th><th>App</th><th>Date</th><th>Status</th></tr></thead>
              <tbody>
                {signIns.map((s) => (
                  <tr key={s.id}>
                    <td>{s.userDisplayName}</td>
                    <td>{s.appDisplayName}</td>
                    <td>{new Date(s.createdDateTime).toLocaleString()}</td>
                    <td>{s.status?.errorCode === 0 ? 'Success' : 'Failed'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TabState>
        )}
      </div>

      {detailUserId && (
        <UserDetailModal
          userId={detailUserId}
          accountIdx={currentAccountIdx}
          token={account.accessToken}
          onClose={() => setDetailUserId(null)}
        />
      )}

      {showCreateUser && (
        <CreateUserModal
          accountIdx={currentAccountIdx}
          token={account.accessToken}
          onClose={() => setShowCreateUser(false)}
          onCreated={() => {
            setShowCreateUser(false);
            usersQuery.refetch();
            countQuery.refetch();
          }}
        />
      )}
    </div>
  );
}

type DetailTab = 'profile' | 'mailbox' | 'roles' | 'mfa' | 'devices';

function UserDetailModal({ userId, accountIdx, token, onClose }: { userId: string; accountIdx: number; token: string; onClose: () => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [tab, setTab] = useState<DetailTab>('profile');

  const userQuery = useQuery({
    queryKey: ['admin-user', userId],
    queryFn: () => fetchUser(userId, token, accountIdx),
  });

  const mailboxQuery = useQuery({
    queryKey: ['admin-user-mailbox', userId],
    queryFn: () => fetchUserMailbox(userId, token, accountIdx) as Promise<{ value?: Array<{ id: string; subject: string; from?: { emailAddress?: { name?: string } }; receivedDateTime: string; isRead: boolean }> }>,
    enabled: tab === 'mailbox',
  });

  const rolesQuery = useQuery({
    queryKey: ['admin-directory-roles'],
    queryFn: () => fetchDirectoryRoles(token, accountIdx),
    enabled: tab === 'roles',
  });

  const mfaQuery = useQuery({
    queryKey: ['admin-user-mfa', userId],
    queryFn: () => fetchUserAuthMethods(userId, token, accountIdx) as Promise<{ value?: Array<{ id: string; '@odata.type': string }> }>,
    enabled: tab === 'mfa',
  });

  const devicesQuery = useQuery({
    queryKey: ['admin-user-devices', userId],
    queryFn: () => fetchUserDevices(userId, token, accountIdx) as Promise<{ value?: Array<{ id: string; displayName: string; operatingSystem?: string; isCompliant?: boolean }> }>,
    enabled: tab === 'devices',
  });

  const user = userQuery.data;

  async function handleToggleEnabled() {
    if (!user) return;
    try {
      await enableDisableUser(userId, user.accountEnabled === false, token, accountIdx);
      toast(user.accountEnabled === false ? 'User enabled' : 'User disabled', 'success');
      qc.invalidateQueries({ queryKey: ['admin-user', userId] });
      qc.invalidateQueries({ queryKey: ['admin-users'] });
    } catch (e) {
      toast('Failed: ' + (e as Error).message, 'error');
    }
  }

  async function handleResetPassword() {
    const newPassword = prompt('Enter a new temporary password for this user:');
    if (!newPassword) return;
    try {
      await resetPassword(userId, { password: newPassword, forceChangePasswordNextSignIn: true }, token, accountIdx);
      toast('Password reset', 'success');
    } catch (e) {
      toast('Failed: ' + (e as Error).message, 'error');
    }
  }

  const [deleting, setDeleting] = useState(false);

  async function handleDelete() {
    if (!confirm(`Delete ${user?.displayName || 'this user'}?\n\nThis soft-deletes the account in Entra ID — it is recoverable from Deleted users for ~30 days, after which it is permanently removed.`)) return;
    setDeleting(true);
    try {
      await deleteUser(userId, token, accountIdx);
      toast('User deleted (recoverable ~30 days)', 'success');
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      qc.invalidateQueries({ queryKey: ['admin-users-count'] });
      onClose();
    } catch (e) {
      toast('Failed: ' + (e as Error).message, 'error');
    } finally {
      setDeleting(false);
    }
  }

  async function handleAssignRole(role: DirectoryRole) {
    try {
      await assignUserRole(role.id, userId, token, accountIdx);
      toast(`Assigned "${role.displayName}"`, 'success');
    } catch (e) {
      toast('Failed: ' + (e as Error).message, 'error');
    }
  }

  async function handleRemoveRole(role: DirectoryRole) {
    if (!confirm(`Remove role "${role.displayName}" from this user?`)) return;
    try {
      await removeUserRole(role.id, userId, token, accountIdx);
      toast(`Removed "${role.displayName}"`, 'success');
    } catch (e) {
      toast('Failed: ' + (e as Error).message, 'error');
    }
  }

  async function handleRemoveMfa(methodType: string, methodId: string) {
    if (!confirm('Remove this authentication method?')) return;
    try {
      await removeAuthMethod(userId, methodType, methodId, token, accountIdx);
      toast('Authentication method removed', 'success');
      qc.invalidateQueries({ queryKey: ['admin-user-mfa', userId] });
    } catch (e) {
      toast('Failed: ' + (e as Error).message, 'error');
    }
  }

  async function handleRemoveDevice(deviceId: string) {
    if (!confirm('Remove this device?')) return;
    try {
      await removeDevice(deviceId, token, accountIdx);
      toast('Device removed', 'success');
      qc.invalidateQueries({ queryKey: ['admin-user-devices', userId] });
    } catch (e) {
      toast('Failed: ' + (e as Error).message, 'error');
    }
  }

  return (
    <Modal onClose={onClose} style={{ width: 640, maxWidth: '95vw', maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>
        <div className="modal-header">
          <h2>{user?.displayName || 'User detail'}</h2>
          <button className="modal-close" onClick={onClose}>
            <DismissIcon size={18} />
          </button>
        </div>

        <div className="admin-tabs" style={{ padding: '0 16px' }}>
          {(['profile', 'mailbox', 'roles', 'mfa', 'devices'] as DetailTab[]).map((t) => (
            <button key={t} className={`admin-tab${tab === t ? ' active' : ''}`} onClick={() => setTab(t)}>
              {t === 'mfa' ? 'MFA' : t[0].toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>

        <div className="modal-body" style={{ flex: 1, overflowY: 'auto' }}>
          {tab === 'profile' && user && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div><strong>Email:</strong> {user.mail || user.userPrincipalName}</div>
              <div><strong>Job Title:</strong> {user.jobTitle || '—'}</div>
              <div><strong>Department:</strong> {user.department || '—'}</div>
              <div><strong>Usage Location:</strong> {user.usageLocation || '—'}</div>
              <div><strong>Status:</strong> {user.accountEnabled === false ? 'Disabled' : 'Enabled'}</div>
              <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                <button className="modal-btn secondary" onClick={handleToggleEnabled}>
                  {user.accountEnabled === false ? 'Enable account' : 'Disable account'}
                </button>
                <button className="modal-btn secondary" onClick={handleResetPassword}>Reset password</button>
                <button
                  className="modal-btn secondary"
                  style={{ color: 'var(--error)', borderColor: 'var(--error)' }}
                  disabled={deleting}
                  onClick={handleDelete}
                >
                  {deleting ? 'Deleting…' : 'Delete user'}
                </button>
              </div>
            </div>
          )}

          {tab === 'mailbox' && (
            mailboxQuery.isLoading ? <div className="admin-empty">Loading…</div> :
            (mailboxQuery.data?.value?.length ?? 0) === 0 ? <div className="admin-empty">No recent messages</div> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {mailboxQuery.data!.value!.map((m) => (
                  <div key={m.id} style={{ padding: '8px 10px', border: '1px solid var(--border-light)', borderRadius: 6, fontSize: 13 }}>
                    <div style={{ fontWeight: m.isRead ? 400 : 700 }}>{m.subject || '(No subject)'}</div>
                    <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>{m.from?.emailAddress?.name} · {new Date(m.receivedDateTime).toLocaleString()}</div>
                  </div>
                ))}
              </div>
            )
          )}

          {tab === 'roles' && (
            rolesQuery.isLoading ? <div className="admin-empty">Loading…</div> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {(rolesQuery.data ?? []).map((r) => (
                  <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', border: '1px solid var(--border-light)', borderRadius: 6, fontSize: 13 }}>
                    <span>{r.displayName}</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button className="modal-btn secondary" style={{ padding: '4px 10px', fontSize: 12 }} onClick={() => handleAssignRole(r)}>Assign</button>
                      <button className="modal-btn secondary" style={{ padding: '4px 10px', fontSize: 12, color: 'var(--error)' }} onClick={() => handleRemoveRole(r)}>Remove</button>
                    </div>
                  </div>
                ))}
              </div>
            )
          )}

          {tab === 'mfa' && (
            mfaQuery.isLoading ? <div className="admin-empty">Loading…</div> :
            (mfaQuery.data?.value?.length ?? 0) === 0 ? <div className="admin-empty">No authentication methods</div> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {mfaQuery.data!.value!.map((m) => {
                  const methodType = m['@odata.type']?.replace('#microsoft.graph.', '') || 'unknown';
                  return (
                    <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', border: '1px solid var(--border-light)', borderRadius: 6, fontSize: 13 }}>
                      <span>{methodType}</span>
                      <button className="modal-btn secondary" style={{ padding: '4px 10px', fontSize: 12, color: 'var(--error)' }} onClick={() => handleRemoveMfa(methodType, m.id)}>Remove</button>
                    </div>
                  );
                })}
              </div>
            )
          )}

          {tab === 'devices' && (
            devicesQuery.isLoading ? <div className="admin-empty">Loading…</div> :
            (devicesQuery.data?.value?.length ?? 0) === 0 ? <div className="admin-empty">No devices</div> : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {devicesQuery.data!.value!.map((d) => (
                  <div key={d.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', border: '1px solid var(--border-light)', borderRadius: 6, fontSize: 13 }}>
                    <div>
                      <div>{d.displayName}</div>
                      <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>{d.operatingSystem} · {d.isCompliant ? 'Compliant' : 'Non-compliant'}</div>
                    </div>
                    <button className="modal-btn secondary" style={{ padding: '4px 10px', fontSize: 12, color: 'var(--error)' }} onClick={() => handleRemoveDevice(d.id)}>Remove</button>
                  </div>
                ))}
              </div>
            )
          )}
        </div>
    </Modal>
  );
}

function CreateUserModal({ accountIdx, token, onClose, onCreated }: { accountIdx: number; token: string; onClose: () => void; onCreated: () => void }) {
  const { toast } = useToast();

  const domainsQuery = useQuery({
    queryKey: ['admin-domains-create'],
    queryFn: () => fetchDomains(token, accountIdx) as Promise<{ value?: Array<{ id: string; isVerified: boolean; isDefault: boolean }> }>,
  });
  const domains = (domainsQuery.data?.value ?? []).filter((d) => d.isVerified);
  const defaultDomain = domains.find((d) => d.isDefault)?.id ?? domains[0]?.id ?? '';

  const [displayName, setDisplayName] = useState('');
  const [mailNickname, setMailNickname] = useState('');
  const [nickTouched, setNickTouched] = useState(false);
  const [domain, setDomain] = useState('');
  const [password, setPassword] = useState(generateTempPassword());
  const [jobTitle, setJobTitle] = useState('');
  const [usageLocation, setUsageLocation] = useState('');
  const [forceChange, setForceChange] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<{ upn: string; password: string } | null>(null);

  const effectiveDomain = domain || defaultDomain;
  const upn = mailNickname.trim() && effectiveDomain ? `${mailNickname.trim()}@${effectiveDomain}` : '';

  function onDisplayNameChange(v: string) {
    setDisplayName(v);
    if (!nickTouched) setMailNickname(v.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 20));
  }

  async function handleCreate() {
    if (!displayName.trim() || !mailNickname.trim() || !effectiveDomain) {
      toast('Display name, alias and a verified domain are required', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const u = await createUser({
        displayName: displayName.trim(),
        mailNickname: mailNickname.trim(),
        userPrincipalName: upn,
        password,
        forceChangePasswordNextSignIn: forceChange,
        usageLocation: usageLocation.trim() || undefined,
        jobTitle: jobTitle.trim() || undefined,
      }, token, accountIdx);
      toast(`Created ${u.userPrincipalName || upn}`, 'success');
      setCreated({ upn: u.userPrincipalName || upn, password });
    } catch (e) {
      toast('Create failed: ' + (e as Error).message, 'error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal onClose={onClose} style={{ width: 520, maxWidth: '95vw', maxHeight: '88vh', display: 'flex', flexDirection: 'column' }}>
      <div className="modal-header">
        <h2>{created ? 'User created' : 'Create user'}</h2>
        <button className="modal-close" onClick={onClose}><DismissIcon size={18} /></button>
      </div>

      <div className="modal-body" style={{ flex: 1, overflowY: 'auto' }}>
        {created ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <p style={{ fontSize: 13 }}>Account provisioned. Hand these credentials to the user — the password is shown once here.</p>
            <div style={{ padding: 12, border: '1px solid var(--border-light)', borderRadius: 8, fontFamily: 'monospace', fontSize: 13, wordBreak: 'break-all' }}>
              <div><b>UPN:</b> {created.upn}</div>
              <div style={{ marginTop: 6 }}><b>Temp password:</b> {created.password}</div>
              <div style={{ marginTop: 6, color: 'var(--text-muted)' }}>{forceChange ? 'Must change password at next sign-in.' : 'Password change not forced.'}</div>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="form-group">
              <label className="form-label">Display name</label>
              <input className="form-input" value={displayName} onChange={(e) => onDisplayNameChange(e.target.value)} placeholder="Jane Doe" />
            </div>

            <div className="form-group">
              <label className="form-label">User principal name</label>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  className="form-input"
                  style={{ flex: 1 }}
                  value={mailNickname}
                  onChange={(e) => { setMailNickname(e.target.value.replace(/\s+/g, '')); setNickTouched(true); }}
                  placeholder="jdoe"
                />
                <span style={{ color: 'var(--text-muted)' }}>@</span>
                {domains.length > 0 ? (
                  <select className="form-input" style={{ flex: 1 }} value={effectiveDomain} onChange={(e) => setDomain(e.target.value)}>
                    {domains.map((d) => <option key={d.id} value={d.id}>{d.id}</option>)}
                  </select>
                ) : (
                  <input
                    className="form-input"
                    style={{ flex: 1 }}
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                    placeholder={domainsQuery.isLoading ? 'loading domains…' : 'contoso.onmicrosoft.com'}
                  />
                )}
              </div>
              {upn && <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>{upn}</div>}
            </div>

            <div className="form-group">
              <label className="form-label">Temporary password</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input className="form-input" style={{ flex: 1, fontFamily: 'monospace' }} value={password} onChange={(e) => setPassword(e.target.value)} />
                <button className="modal-btn secondary" type="button" onClick={() => setPassword(generateTempPassword())}>Regenerate</button>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginTop: 6 }}>
                <input type="checkbox" checked={forceChange} onChange={(e) => setForceChange(e.target.checked)} />
                Require password change at next sign-in
              </label>
            </div>

            <div style={{ display: 'flex', gap: 10 }}>
              <div className="form-group" style={{ flex: 1 }}>
                <label className="form-label">Job title (optional)</label>
                <input className="form-input" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} placeholder="Analyst" />
              </div>
              <div className="form-group" style={{ flex: 1 }}>
                <label className="form-label">Usage location (optional)</label>
                <input className="form-input" value={usageLocation} onChange={(e) => setUsageLocation(e.target.value.toUpperCase().slice(0, 2))} placeholder="US" />
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="modal-footer">
        {created ? (
          <button className="modal-btn primary" onClick={onCreated}>Done</button>
        ) : (
          <>
            <button className="modal-btn secondary" onClick={onClose}>Cancel</button>
            <button className="modal-btn primary" disabled={submitting} onClick={handleCreate}>
              {submitting ? 'Creating…' : 'Create user'}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}

// ==================== OVERVIEW CAPABILITY ROWS ====================

function CapSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="admin-cap-section">
      <div className="admin-cap-title">{title}</div>
      <div className="admin-cap-rows">{children}</div>
    </div>
  );
}

function CapRow({ cap, pill }: { cap: Capability; pill: [string, string] }) {
  return (
    <div className="admin-cap-row">
      <div className="admin-cap-info">
        <div className="admin-cap-label">{cap.label}</div>
        <div className="admin-cap-endpoint">{cap.endpoint}</div>
      </div>
      <span className="admin-cap-pill" style={{ color: pill[1] }}>{pill[0]}</span>
    </div>
  );
}
