/**
 * MyAccountView — a Microsoft-365 "My Account" portal-like dashboard.
 *
 * A responsive grid of cards, each independently fetching from Microsoft
 * Graph via ../../services/graph/account so that one failing scope (e.g.
 * Directory.Read.All or Device.Read not consented) degrades to a single
 * card-level error note rather than blanking the whole page.
 *
 * Cards: Profile (+ edit modal), Organization (manager / direct reports),
 * Subscriptions (licenses), Devices, Security info (auth methods), Group
 * memberships, and Settings (mailbox + automatic replies modal).
 */

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAccountsStore } from '../../store/accounts';
import { useToast } from '../../app/providers/ToastProvider';
import { Modal } from '../../components/Modal';
import {
  getProfile,
  getProfilePhotoUrl,
  updateProfile,
  getManager,
  getDirectReports,
  getLicenseDetails,
  getOwnedDevices,
  getAuthMethods,
  getMemberOf,
  getMailboxSettings,
  updateAutomaticReplies,
} from '../../services/graph/account';
import type {
  UserProfile,
  ProfileUpdate,
  AutomaticRepliesSetting,
} from '../../services/graph/account';
import './my-account.css';

const SCOPE_HINT = 'The sign-in token likely lacks the required Graph scope.';

// ── Small presentational helpers ───────────────────────────────────────────────

interface CardProps {
  title: string;
  icon: string;
  action?: ReactNode;
  children: ReactNode;
}

function Card({ title, icon, action, children }: CardProps) {
  return (
    <section className="acct-card">
      <header className="acct-card-head">
        <span className="acct-card-icon" aria-hidden="true">{icon}</span>
        <h2 className="acct-card-title">{title}</h2>
        {action ? <div className="acct-card-action">{action}</div> : null}
      </header>
      <div className="acct-card-body">{children}</div>
    </section>
  );
}

interface CardStateProps {
  isLoading: boolean;
  error: unknown;
  isEmpty: boolean;
  emptyText?: string;
  children: ReactNode;
}

function CardState({ isLoading, error, isEmpty, emptyText, children }: CardStateProps) {
  if (isLoading) {
    return (
      <div className="acct-state acct-state-loading">
        <span className="acct-spinner" aria-hidden="true" />
        <span>Loading…</span>
      </div>
    );
  }
  if (error) {
    return (
      <div className="acct-state acct-state-error">
        <div className="acct-error-msg">{(error as Error).message}</div>
        <div className="acct-error-hint">{SCOPE_HINT}</div>
      </div>
    );
  }
  if (isEmpty) {
    return <div className="acct-state acct-state-empty">{emptyText ?? 'Nothing to show.'}</div>;
  }
  return <>{children}</>;
}

function Field({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="acct-field">
      <span className="acct-field-label">{label}</span>
      <span className="acct-field-value">{value && value.trim() ? value : '—'}</span>
    </div>
  );
}

function initialsOf(name?: string): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// ── Edit profile modal ──────────────────────────────────────────────────────────

interface EditProfileModalProps {
  profile: UserProfile;
  onClose: () => void;
  onSaved: () => void;
}

function EditProfileModal({ profile, onClose, onSaved }: EditProfileModalProps) {
  const { accounts, currentAccountIdx } = useAccountsStore();
  const account = currentAccountIdx >= 0 ? accounts[currentAccountIdx] : null;
  const { toast } = useToast();
  const [mobilePhone, setMobilePhone] = useState(profile.mobilePhone ?? '');
  const [officeLocation, setOfficeLocation] = useState(profile.officeLocation ?? '');

  const mutation = useMutation({
    mutationFn: (patch: ProfileUpdate) => {
      if (!account) throw new Error('No active account');
      return updateProfile(patch, account.accessToken, currentAccountIdx);
    },
    onSuccess: () => {
      toast('Profile updated', 'success');
      onSaved();
      onClose();
    },
    onError: (err) => {
      const msg = (err as Error).message;
      toast(
        msg.includes('403')
          ? 'Not permitted — these fields are read-only for your account.'
          : 'Update failed: ' + msg,
        'error'
      );
    },
  });

  return (
    <Modal onClose={onClose} className="acct-modal">
      <h3 className="acct-modal-title">Edit profile</h3>
      <p className="acct-modal-note">
        Only a few fields are user-writable. Others are managed by your organization and
        may return a permission error.
      </p>
      <label className="acct-input-group">
        <span>Mobile phone</span>
        <input
          className="acct-input"
          value={mobilePhone}
          onChange={(e) => setMobilePhone(e.target.value)}
          placeholder="+1 555 0100"
        />
      </label>
      <label className="acct-input-group">
        <span>Office location</span>
        <input
          className="acct-input"
          value={officeLocation}
          onChange={(e) => setOfficeLocation(e.target.value)}
          placeholder="Building / room"
        />
      </label>
      <div className="acct-modal-actions">
        <button className="acct-btn" onClick={onClose} disabled={mutation.isPending}>
          Cancel
        </button>
        <button
          className="acct-btn acct-btn-primary"
          disabled={mutation.isPending}
          onClick={() =>
            mutation.mutate({
              mobilePhone: mobilePhone.trim() || null,
              officeLocation: officeLocation.trim() || null,
            })
          }
        >
          {mutation.isPending ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </Modal>
  );
}

// ── Automatic replies modal ─────────────────────────────────────────────────────

interface AutoRepliesModalProps {
  current: AutomaticRepliesSetting | undefined;
  onClose: () => void;
  onSaved: () => void;
}

function AutoRepliesModal({ current, onClose, onSaved }: AutoRepliesModalProps) {
  const { accounts, currentAccountIdx } = useAccountsStore();
  const account = currentAccountIdx >= 0 ? accounts[currentAccountIdx] : null;
  const { toast } = useToast();
  const [enabled, setEnabled] = useState((current?.status ?? 'disabled') !== 'disabled');
  const [internal, setInternal] = useState(current?.internalReplyMessage ?? '');
  const [external, setExternal] = useState(current?.externalReplyMessage ?? '');

  const mutation = useMutation({
    mutationFn: (setting: AutomaticRepliesSetting) => {
      if (!account) throw new Error('No active account');
      return updateAutomaticReplies(setting, account.accessToken, currentAccountIdx);
    },
    onSuccess: () => {
      toast('Automatic replies updated', 'success');
      onSaved();
      onClose();
    },
    onError: (err) => {
      const msg = (err as Error).message;
      toast(
        msg.includes('403') ? 'Not permitted — ' + SCOPE_HINT : 'Update failed: ' + msg,
        'error'
      );
    },
  });

  return (
    <Modal onClose={onClose} className="acct-modal">
      <h3 className="acct-modal-title">Automatic replies</h3>
      <label className="acct-checkbox-row">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        <span>Send automatic replies</span>
      </label>
      <label className="acct-input-group">
        <span>Reply to people inside my organization</span>
        <textarea
          className="acct-textarea"
          rows={3}
          value={internal}
          disabled={!enabled}
          onChange={(e) => setInternal(e.target.value)}
        />
      </label>
      <label className="acct-input-group">
        <span>Reply to people outside my organization</span>
        <textarea
          className="acct-textarea"
          rows={3}
          value={external}
          disabled={!enabled}
          onChange={(e) => setExternal(e.target.value)}
        />
      </label>
      <div className="acct-modal-actions">
        <button className="acct-btn" onClick={onClose} disabled={mutation.isPending}>
          Cancel
        </button>
        <button
          className="acct-btn acct-btn-primary"
          disabled={mutation.isPending}
          onClick={() =>
            mutation.mutate({
              status: enabled ? 'alwaysEnabled' : 'disabled',
              internalReplyMessage: internal,
              externalReplyMessage: external,
            })
          }
        >
          {mutation.isPending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </Modal>
  );
}

// ── Main view ────────────────────────────────────────────────────────────────────

export function MyAccountView() {
  const { accounts, currentAccountIdx } = useAccountsStore();
  const account = currentAccountIdx >= 0 ? accounts[currentAccountIdx] : null;
  const qc = useQueryClient();
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [showEdit, setShowEdit] = useState(false);
  const [showAutoReplies, setShowAutoReplies] = useState(false);

  const token = account?.accessToken ?? '';
  const enabled = !!account;

  const profileQ = useQuery({
    queryKey: ['acct-profile', account?.id],
    queryFn: () => getProfile(token, currentAccountIdx),
    enabled,
    staleTime: 5 * 60_000,
  });

  const managerQ = useQuery({
    queryKey: ['acct-manager', account?.id],
    queryFn: () => getManager(token, currentAccountIdx),
    enabled,
    staleTime: 5 * 60_000,
  });

  const reportsQ = useQuery({
    queryKey: ['acct-reports', account?.id],
    queryFn: () => getDirectReports(token, currentAccountIdx),
    enabled,
    staleTime: 5 * 60_000,
  });

  const licensesQ = useQuery({
    queryKey: ['acct-licenses', account?.id],
    queryFn: () => getLicenseDetails(token, currentAccountIdx),
    enabled,
    staleTime: 5 * 60_000,
  });

  const devicesQ = useQuery({
    queryKey: ['acct-devices', account?.id],
    queryFn: () => getOwnedDevices(token, currentAccountIdx),
    enabled,
    staleTime: 5 * 60_000,
  });

  const authQ = useQuery({
    queryKey: ['acct-auth', account?.id],
    queryFn: () => getAuthMethods(token, currentAccountIdx),
    enabled,
    staleTime: 5 * 60_000,
  });

  const groupsQ = useQuery({
    queryKey: ['acct-groups', account?.id],
    queryFn: () => getMemberOf(token, currentAccountIdx),
    enabled,
    staleTime: 5 * 60_000,
  });

  const settingsQ = useQuery({
    queryKey: ['acct-settings', account?.id],
    queryFn: () => getMailboxSettings(token, currentAccountIdx),
    enabled,
    staleTime: 5 * 60_000,
  });

  // Profile photo — object URL, revoked on change/unmount to avoid leaks.
  useEffect(() => {
    if (!account) return;
    let url: string | null = null;
    let cancelled = false;
    getProfilePhotoUrl(account.accessToken).then((u) => {
      if (cancelled) {
        if (u) URL.revokeObjectURL(u);
        return;
      }
      url = u;
      setPhotoUrl(u);
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [account]);

  if (!account) {
    return (
      <div className="account-view">
        <div className="acct-state acct-state-empty acct-empty-page">
          No account is signed in. Add or select an account to view My Account.
        </div>
      </div>
    );
  }

  const profile = profileQ.data;

  return (
    <div className="account-view">
      <div className="acct-scroll">
        {/* Profile header */}
        <section className="acct-profile-header">
          <CardState
            isLoading={profileQ.isLoading}
            error={profileQ.error}
            isEmpty={!profile}
            emptyText="No profile data."
          >
            {profile ? (
              <div className="acct-profile-inner">
                <div className="acct-avatar">
                  {photoUrl ? (
                    <img src={photoUrl} alt={profile.displayName ?? 'Profile'} />
                  ) : (
                    <span className="acct-avatar-initials">
                      {initialsOf(profile.displayName)}
                    </span>
                  )}
                </div>
                <div className="acct-profile-meta">
                  <h1 className="acct-profile-name">{profile.displayName ?? 'Unknown'}</h1>
                  <div className="acct-profile-upn">{profile.userPrincipalName}</div>
                  {(profile.jobTitle || profile.department) && (
                    <div className="acct-profile-role">
                      {[profile.jobTitle, profile.department].filter(Boolean).join(' · ')}
                    </div>
                  )}
                </div>
                <button
                  className="acct-btn acct-btn-primary acct-profile-edit"
                  onClick={() => setShowEdit(true)}
                >
                  Edit profile
                </button>
              </div>
            ) : null}
          </CardState>
        </section>

        {/* Cards grid */}
        <div className="acct-grid">
          {/* Contact details */}
          <Card title="Contact details" icon="📇">
            <CardState
              isLoading={profileQ.isLoading}
              error={profileQ.error}
              isEmpty={!profile}
            >
              {profile ? (
                <div className="acct-field-list">
                  <Field label="Email" value={profile.mail ?? profile.userPrincipalName} />
                  <Field label="Mobile phone" value={profile.mobilePhone} />
                  <Field
                    label="Business phone"
                    value={profile.businessPhones?.join(', ')}
                  />
                  <Field label="Office" value={profile.officeLocation} />
                  <Field
                    label="Location"
                    value={[profile.city, profile.country].filter(Boolean).join(', ')}
                  />
                  <Field label="Employee ID" value={profile.employeeId} />
                  <Field label="Language" value={profile.preferredLanguage} />
                </div>
              ) : null}
            </CardState>
          </Card>

          {/* Organization */}
          <Card title="Organization" icon="🏢">
            <CardState
              isLoading={managerQ.isLoading || reportsQ.isLoading}
              error={managerQ.error || reportsQ.error}
              isEmpty={!managerQ.data && (reportsQ.data?.length ?? 0) === 0}
              emptyText="No manager or direct reports."
            >
              <div className="acct-field-list">
                <div className="acct-subhead">Manager</div>
                {managerQ.data ? (
                  <div className="acct-person">
                    <span className="acct-person-avatar">
                      {initialsOf(managerQ.data.displayName)}
                    </span>
                    <div>
                      <div className="acct-person-name">{managerQ.data.displayName}</div>
                      <div className="acct-person-sub">
                        {managerQ.data.jobTitle ?? managerQ.data.mail ?? ''}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="acct-muted">No manager assigned.</div>
                )}
                <div className="acct-subhead">
                  Direct reports ({reportsQ.data?.length ?? 0})
                </div>
                {(reportsQ.data?.length ?? 0) > 0 ? (
                  <ul className="acct-list">
                    {reportsQ.data!.map((r) => (
                      <li key={r.id ?? r.displayName} className="acct-person">
                        <span className="acct-person-avatar">
                          {initialsOf(r.displayName)}
                        </span>
                        <div>
                          <div className="acct-person-name">{r.displayName}</div>
                          <div className="acct-person-sub">{r.jobTitle ?? ''}</div>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="acct-muted">None.</div>
                )}
              </div>
            </CardState>
          </Card>

          {/* Subscriptions / Licenses */}
          <Card title="Subscriptions" icon="🎫">
            <CardState
              isLoading={licensesQ.isLoading}
              error={licensesQ.error}
              isEmpty={(licensesQ.data?.length ?? 0) === 0}
              emptyText="No licenses assigned."
            >
              <ul className="acct-list">
                {licensesQ.data?.map((l) => (
                  <li key={l.id} className="acct-license">
                    <span className="acct-badge">{l.skuPartNumber ?? l.skuId}</span>
                    <span className="acct-muted">
                      {l.servicePlans?.length ?? 0} service plan
                      {(l.servicePlans?.length ?? 0) === 1 ? '' : 's'}
                    </span>
                  </li>
                ))}
              </ul>
            </CardState>
          </Card>

          {/* Devices */}
          <Card title="Devices" icon="💻">
            <CardState
              isLoading={devicesQ.isLoading}
              error={devicesQ.error}
              isEmpty={(devicesQ.data?.length ?? 0) === 0}
              emptyText="No registered devices."
            >
              <ul className="acct-list">
                {devicesQ.data?.map((d) => (
                  <li key={d.id} className="acct-device">
                    <div className="acct-device-main">
                      <div className="acct-person-name">{d.displayName ?? 'Device'}</div>
                      <div className="acct-person-sub">
                        {[d.operatingSystem, d.operatingSystemVersion]
                          .filter(Boolean)
                          .join(' ')}
                      </div>
                    </div>
                    <div className="acct-device-tags">
                      {d.isManaged ? <span className="acct-tag">Managed</span> : null}
                      {d.isCompliant != null ? (
                        <span
                          className={
                            d.isCompliant
                              ? 'acct-tag acct-tag-ok'
                              : 'acct-tag acct-tag-warn'
                          }
                        >
                          {d.isCompliant ? 'Compliant' : 'Non-compliant'}
                        </span>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </CardState>
          </Card>

          {/* Security info */}
          <Card title="Security info" icon="🔐">
            <CardState
              isLoading={authQ.isLoading}
              error={authQ.error}
              isEmpty={(authQ.data?.length ?? 0) === 0}
              emptyText="No sign-in methods registered."
            >
              <ul className="acct-list">
                {authQ.data?.map((m) => (
                  <li key={m.id} className="acct-auth">
                    <span className="acct-badge acct-badge-soft">{m.type}</span>
                    <span className="acct-muted">{m.displayName ?? ''}</span>
                  </li>
                ))}
              </ul>
              <div className="acct-note">Sign-in methods are read-only here.</div>
            </CardState>
          </Card>

          {/* Group memberships */}
          <Card title="Groups & roles" icon="👥">
            <CardState
              isLoading={groupsQ.isLoading}
              error={groupsQ.error}
              isEmpty={(groupsQ.data?.length ?? 0) === 0}
              emptyText="No group or role memberships."
            >
              <ul className="acct-list">
                {groupsQ.data?.map((g) => (
                  <li key={g.id} className="acct-group">
                    <span
                      className={
                        g.kind === 'directoryRole'
                          ? 'acct-tag acct-tag-role'
                          : 'acct-tag'
                      }
                    >
                      {g.kind === 'directoryRole' ? 'Role' : 'Group'}
                    </span>
                    <span className="acct-group-name">{g.displayName ?? g.id}</span>
                  </li>
                ))}
              </ul>
            </CardState>
          </Card>

          {/* Settings */}
          <Card
            title="Settings"
            icon="⚙️"
            action={
              <button
                className="acct-btn acct-btn-link"
                disabled={!settingsQ.data}
                onClick={() => setShowAutoReplies(true)}
              >
                Auto-replies
              </button>
            }
          >
            <CardState
              isLoading={settingsQ.isLoading}
              error={settingsQ.error}
              isEmpty={!settingsQ.data}
            >
              {settingsQ.data ? (
                <div className="acct-field-list">
                  <Field label="Time zone" value={settingsQ.data.timeZone} />
                  <Field
                    label="Language"
                    value={settingsQ.data.language?.displayName}
                  />
                  <Field
                    label="Automatic replies"
                    value={
                      settingsQ.data.automaticRepliesSetting?.status === 'disabled' ||
                      !settingsQ.data.automaticRepliesSetting?.status
                        ? 'Off'
                        : 'On'
                    }
                  />
                </div>
              ) : null}
            </CardState>
          </Card>
        </div>
      </div>

      {showEdit && profile ? (
        <EditProfileModal
          profile={profile}
          onClose={() => setShowEdit(false)}
          onSaved={() => qc.invalidateQueries({ queryKey: ['acct-profile', account.id] })}
        />
      ) : null}

      {showAutoReplies ? (
        <AutoRepliesModal
          current={settingsQ.data?.automaticRepliesSetting}
          onClose={() => setShowAutoReplies(false)}
          onSaved={() => qc.invalidateQueries({ queryKey: ['acct-settings', account.id] })}
        />
      ) : null}
    </div>
  );
}
