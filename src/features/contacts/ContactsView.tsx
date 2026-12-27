/**
 * ContactsView — Outlook "People" style two-pane contacts app.
 *
 * Left pane : source toggle (My contacts / People), search box, contact list.
 * Right pane: selected contact / person detail (avatar, name, emails, phones).
 *
 * My contacts are backed by /me/contacts with full create / edit / delete.
 * Org People (/me/people) are relevance-ranked and read-only.
 *
 * Everything is a live Microsoft Graph call (see ../../services/graph/contacts).
 * Required delegated scopes: Contacts.ReadWrite, People.Read, User.Read.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAccountsStore } from '../../store/accounts';
import { useToast } from '../../app/providers/ToastProvider';
import { Modal } from '../../components/Modal';
import {
  fetchContacts,
  searchContacts,
  fetchContactFolders,
  fetchPeople,
  createContact,
  updateContact,
  deleteContact,
  fetchContactPhotoUrl,
  primaryContactEmail,
  primaryPersonEmail,
  type Contact,
  type ContactFolder,
  type ContactInput,
  type Person,
} from '../../services/graph/contacts';
import './contacts.css';

// ───────────────────────── Source model ─────────────────────────

type Source = 'contacts' | 'people';

/** Unified row model so the list can render either a contact or a person. */
interface RowModel {
  key: string;
  name: string;
  secondary: string;
  email?: string;
  kind: Source;
}

const SCOPE_HINT = 'This token likely lacks the required Graph scope.';

// ───────────────────── Avatar helpers ─────────────────────

const AVATAR_COLORS = [
  '#0F6CBD', '#C50F1F', '#107C10', '#5C2E91',
  '#CA5010', '#038387', '#8764B8', '#C239B3',
  '#004E8C', '#986F0B',
];

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function colorOf(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function Avatar({ name, size, photoUrl }: { name: string; size: number; photoUrl?: string | null }) {
  const style = {
    width: size,
    height: size,
    fontSize: Math.round(size * 0.38),
    background: photoUrl ? undefined : colorOf(name),
  };
  return (
    <div className="ppl-avatar" style={style} aria-hidden>
      {photoUrl ? <img src={photoUrl} alt="" /> : initialsOf(name)}
    </div>
  );
}

// ───────────────────── Row builders ─────────────────────

function contactToRow(c: Contact): RowModel {
  const email = primaryContactEmail(c);
  const name = c.displayName || [c.givenName, c.surname].filter(Boolean).join(' ') || email || '(no name)';
  const secondary = [c.jobTitle, c.companyName].filter(Boolean).join(' · ') || email || '';
  return { key: c.id, name, secondary, email, kind: 'contacts' };
}

function personToRow(p: Person, idx: number): RowModel {
  const email = primaryPersonEmail(p);
  const name = p.displayName || email || '(no name)';
  const secondary = [p.jobTitle, p.companyName].filter(Boolean).join(' · ') || email || '';
  return { key: p.id || `person-${idx}`, name, secondary, email, kind: 'people' };
}

// ───────────────────── Contact form modal ─────────────────────

interface ContactFormProps {
  initial: Contact | null;
  busy: boolean;
  onClose: () => void;
  onSubmit: (input: ContactInput) => void;
}

function ContactFormModal({ initial, busy, onClose, onSubmit }: ContactFormProps) {
  const [givenName, setGivenName] = useState(initial?.givenName ?? '');
  const [surname, setSurname] = useState(initial?.surname ?? '');
  const [email, setEmail] = useState(initial ? primaryContactEmail(initial) ?? '' : '');
  const [mobilePhone, setMobilePhone] = useState(initial?.mobilePhone ?? '');
  const [businessPhone, setBusinessPhone] = useState(initial?.businessPhones?.[0] ?? '');
  const [jobTitle, setJobTitle] = useState(initial?.jobTitle ?? '');
  const [companyName, setCompanyName] = useState(initial?.companyName ?? '');

  const displayName = [givenName, surname].filter(Boolean).join(' ').trim();
  const canSave = !busy && (givenName.trim().length > 0 || surname.trim().length > 0 || email.trim().length > 0);

  function submit() {
    if (!canSave) return;
    const input: ContactInput = {
      givenName: givenName.trim() || undefined,
      surname: surname.trim() || undefined,
      jobTitle: jobTitle.trim() || null,
      companyName: companyName.trim() || null,
      mobilePhone: mobilePhone.trim() || null,
      businessPhones: businessPhone.trim() ? [businessPhone.trim()] : [],
      emailAddresses: email.trim()
        ? [{ address: email.trim(), name: displayName || email.trim() }]
        : [],
    };
    onSubmit(input);
  }

  return (
    <Modal onClose={onClose} className="ppl-modal">
      <div className="ppl-modal-head">
        <h2>{initial ? 'Edit contact' : 'New contact'}</h2>
        <button type="button" className="ppl-icon-btn" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 24 24"><path d="M18.3 5.7L12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7 4.3 4.3l6.3 6.3L16.9 4.3z" /></svg>
        </button>
      </div>
      <div className="ppl-form">
        <div className="ppl-form-row">
          <label>First name
            <input value={givenName} onChange={(e) => setGivenName(e.target.value)} placeholder="First name" autoFocus />
          </label>
          <label>Last name
            <input value={surname} onChange={(e) => setSurname(e.target.value)} placeholder="Last name" />
          </label>
        </div>
        <label>Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
        </label>
        <div className="ppl-form-row">
          <label>Mobile phone
            <input value={mobilePhone} onChange={(e) => setMobilePhone(e.target.value)} placeholder="Mobile" />
          </label>
          <label>Business phone
            <input value={businessPhone} onChange={(e) => setBusinessPhone(e.target.value)} placeholder="Business" />
          </label>
        </div>
        <div className="ppl-form-row">
          <label>Job title
            <input value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} placeholder="Job title" />
          </label>
          <label>Company
            <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="Company" />
          </label>
        </div>
      </div>
      <div className="ppl-modal-foot">
        <button type="button" className="ppl-btn ghost" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="ppl-btn primary" onClick={submit} disabled={!canSave}>
          {busy ? 'Saving…' : initial ? 'Save' : 'Create'}
        </button>
      </div>
    </Modal>
  );
}

// ───────────────────── Detail pane ─────────────────────

function DetailField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="ppl-field">
      <span className="ppl-field-label">{label}</span>
      <div className="ppl-field-value">{children}</div>
    </div>
  );
}

function ContactDetail({
  contact,
  photoUrl,
  onEdit,
  onDelete,
}: {
  contact: Contact;
  photoUrl: string | null;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const name = contact.displayName || [contact.givenName, contact.surname].filter(Boolean).join(' ') || '(no name)';
  const emails = (contact.emailAddresses ?? []).filter((e) => e.address);
  const phones = [
    ...(contact.mobilePhone ? [{ label: 'Mobile', value: contact.mobilePhone }] : []),
    ...(contact.businessPhones ?? []).map((p) => ({ label: 'Business', value: p })),
  ];

  return (
    <>
      <div className="ppl-detail-head">
        <Avatar name={name} size={84} photoUrl={photoUrl} />
        <div className="ppl-detail-id">
          <h1>{name}</h1>
          {(contact.jobTitle || contact.companyName) && (
            <p>{[contact.jobTitle, contact.companyName].filter(Boolean).join(' · ')}</p>
          )}
        </div>
        <div className="ppl-detail-actions">
          <button type="button" className="ppl-btn ghost" onClick={onEdit}>Edit</button>
          <button type="button" className="ppl-btn danger" onClick={onDelete}>Delete</button>
        </div>
      </div>
      <div className="ppl-detail-body">
        {emails.length > 0 && (
          <DetailField label="Email">
            {emails.map((e, i) => (
              <a key={i} href={`mailto:${e.address}`} className="ppl-link">{e.address}</a>
            ))}
          </DetailField>
        )}
        {phones.length > 0 && (
          <DetailField label="Phone">
            {phones.map((p, i) => (
              <a key={i} href={`tel:${p.value}`} className="ppl-link">
                {p.value} <span className="ppl-muted">· {p.label}</span>
              </a>
            ))}
          </DetailField>
        )}
        {contact.department && <DetailField label="Department"><span>{contact.department}</span></DetailField>}
        {contact.officeLocation && <DetailField label="Office"><span>{contact.officeLocation}</span></DetailField>}
      </div>
    </>
  );
}

function PersonDetail({ person }: { person: Person }) {
  const name = person.displayName || '(no name)';
  const emails = (person.scoredEmailAddresses ?? []).filter((e) => e.address);

  return (
    <>
      <div className="ppl-detail-head">
        <Avatar name={name} size={84} />
        <div className="ppl-detail-id">
          <h1>{name}</h1>
          {(person.jobTitle || person.companyName) && (
            <p>{[person.jobTitle, person.companyName].filter(Boolean).join(' · ')}</p>
          )}
        </div>
      </div>
      <div className="ppl-detail-body">
        {emails.length > 0 && (
          <DetailField label="Email">
            {emails.map((e, i) => (
              <a key={i} href={`mailto:${e.address}`} className="ppl-link">{e.address}</a>
            ))}
          </DetailField>
        )}
        {person.userPrincipalName && (
          <DetailField label="User principal name"><span>{person.userPrincipalName}</span></DetailField>
        )}
        {person.department && <DetailField label="Department"><span>{person.department}</span></DetailField>}
        <div className="ppl-readonly-note">Directory contact — read-only</div>
      </div>
    </>
  );
}

// ───────────────────── Main view ─────────────────────

export function ContactsView() {
  const { accounts, currentAccountIdx } = useAccountsStore();
  const account = currentAccountIdx >= 0 ? accounts[currentAccountIdx] : null;
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [source, setSource] = useState<Source>('contacts');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Contact | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Contact | null>(null);

  // Debounce the search box so we don't fire a Graph call per keystroke.
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  // Contact folders (optional selector) — only when My contacts is active.
  const foldersQuery = useQuery({
    queryKey: ['contact-folders', account?.id],
    queryFn: () => fetchContactFolders(account!.accessToken, currentAccountIdx),
    enabled: !!account && source === 'contacts',
    staleTime: 5 * 60_000,
  });

  const contactsQuery = useQuery({
    queryKey: ['contacts', account?.id, folderId, debounced],
    queryFn: () =>
      debounced
        ? searchContacts(debounced, account!.accessToken, currentAccountIdx)
        : fetchContacts(account!.accessToken, currentAccountIdx, folderId),
    enabled: !!account && source === 'contacts',
    staleTime: 60_000,
  });

  const peopleQuery = useQuery({
    queryKey: ['people', account?.id],
    queryFn: () => fetchPeople(account!.accessToken, currentAccountIdx),
    enabled: !!account && source === 'people',
    staleTime: 5 * 60_000,
  });

  const activeQuery = source === 'contacts' ? contactsQuery : peopleQuery;

  // Build the unified row list.
  const rows: RowModel[] = useMemo(() => {
    if (source === 'contacts') {
      return (contactsQuery.data ?? []).map(contactToRow);
    }
    const q = search.trim().toLowerCase();
    const people = (peopleQuery.data ?? []).map(personToRow);
    // People has no server-side $search, so filter client-side.
    return q
      ? people.filter((r) => r.name.toLowerCase().includes(q) || r.secondary.toLowerCase().includes(q))
      : people;
  }, [source, contactsQuery.data, peopleQuery.data, search]);

  // Resolve the selected entity.
  const selectedContact = useMemo(
    () => (source === 'contacts' ? (contactsQuery.data ?? []).find((c) => c.id === selectedKey) ?? null : null),
    [source, contactsQuery.data, selectedKey]
  );
  const selectedPerson = useMemo(
    () => (source === 'people' ? (peopleQuery.data ?? []).find((p, i) => (p.id || `person-${i}`) === selectedKey) ?? null : null),
    [source, peopleQuery.data, selectedKey]
  );

  // Keep a valid selection as the list changes.
  useEffect(() => {
    if (rows.length === 0) {
      if (selectedKey !== null) setSelectedKey(null);
      return;
    }
    if (!selectedKey || !rows.some((r) => r.key === selectedKey)) {
      setSelectedKey(rows[0].key);
    }
  }, [rows, selectedKey]);

  // Fetch the selected contact's photo; revoke the previous object URL.
  useEffect(() => {
    let revoked: string | null = null;
    setPhotoUrl(null);
    if (source === 'contacts' && selectedContact && account) {
      let cancelled = false;
      fetchContactPhotoUrl(selectedContact.id, account.accessToken)
        .then((url) => {
          if (cancelled) {
            if (url) URL.revokeObjectURL(url);
            return;
          }
          revoked = url;
          setPhotoUrl(url);
        })
        .catch(() => { /* 404 / no photo — initials fallback */ });
      return () => {
        cancelled = true;
        if (revoked) URL.revokeObjectURL(revoked);
      };
    }
    return undefined;
  }, [source, selectedContact, account]);

  function invalidateContacts() {
    queryClient.invalidateQueries({ queryKey: ['contacts', account?.id] });
  }

  const createMut = useMutation({
    mutationFn: (input: ContactInput) => createContact(input, account!.accessToken, currentAccountIdx),
    onSuccess: (created) => {
      toast('Contact created', 'success');
      setShowForm(false);
      setEditing(null);
      if (created?.id) setSelectedKey(created.id);
      invalidateContacts();
    },
    onError: (e: unknown) => toast(`Create failed: ${(e as Error).message}`, 'error'),
  });

  const updateMut = useMutation({
    mutationFn: (vars: { id: string; input: ContactInput }) =>
      updateContact(vars.id, vars.input, account!.accessToken, currentAccountIdx),
    onSuccess: () => {
      toast('Contact updated', 'success');
      setShowForm(false);
      setEditing(null);
      invalidateContacts();
    },
    onError: (e: unknown) => toast(`Update failed: ${(e as Error).message}`, 'error'),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => deleteContact(id, account!.accessToken, currentAccountIdx),
    onSuccess: () => {
      toast('Contact deleted', 'success');
      setPendingDelete(null);
      setSelectedKey(null);
      invalidateContacts();
    },
    onError: (e: unknown) => toast(`Delete failed: ${(e as Error).message}`, 'error'),
  });

  function openCreate() {
    setEditing(null);
    setShowForm(true);
  }
  function openEdit(c: Contact) {
    setEditing(c);
    setShowForm(true);
  }
  function submitForm(input: ContactInput) {
    if (editing) updateMut.mutate({ id: editing.id, input });
    else createMut.mutate(input);
  }

  // ───── No account ─────
  if (!account) {
    return (
      <div className="contacts-view">
        <div className="ppl-empty-full">
          <p>No account selected.</p>
          <p className="ppl-muted">Add or choose an account to view contacts.</p>
        </div>
      </div>
    );
  }

  const isLoading = activeQuery.isLoading;
  const error = activeQuery.error as Error | undefined;
  const folders: ContactFolder[] = foldersQuery.data ?? [];

  return (
    <div className="contacts-view">
      {/* Toolbar */}
      <div className="ppl-toolbar">
        <div className="ppl-source-toggle" role="tablist" aria-label="Contact source">
          <button
            type="button"
            role="tab"
            aria-selected={source === 'contacts'}
            className={source === 'contacts' ? 'active' : ''}
            onClick={() => { setSource('contacts'); setSelectedKey(null); }}
          >
            My contacts
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={source === 'people'}
            className={source === 'people' ? 'active' : ''}
            onClick={() => { setSource('people'); setSelectedKey(null); setSearch(''); }}
          >
            People
          </button>
        </div>
        {source === 'contacts' && (
          <button type="button" className="ppl-btn primary ppl-new-btn" onClick={openCreate}>
            <svg viewBox="0 0 24 24"><path d="M11 11V5h2v6h6v2h-6v6h-2v-6H5v-2z" /></svg>
            New contact
          </button>
        )}
      </div>

      <div className="ppl-body">
        {/* List pane */}
        <div className="ppl-list-pane">
          <div className="ppl-search">
            <svg viewBox="0 0 24 24" aria-hidden><path d="M15.5 14h-.79l-.28-.27a6.5 6.5 0 10-.7.7l.27.28v.79l5 5 1.5-1.5-5-5zm-6 0A4.5 4.5 0 1114 9.5 4.49 4.49 0 019.5 14z" /></svg>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={source === 'contacts' ? 'Search contacts' : 'Filter people'}
              aria-label="Search"
            />
            {search && (
              <button type="button" className="ppl-icon-btn small" onClick={() => setSearch('')} aria-label="Clear search">
                <svg viewBox="0 0 24 24"><path d="M18.3 5.7L12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7 4.3 4.3l6.3 6.3L16.9 4.3z" /></svg>
              </button>
            )}
          </div>

          {source === 'contacts' && folders.length > 0 && (
            <div className="ppl-folder-row">
              <select
                className="ppl-folder-select"
                value={folderId ?? ''}
                onChange={(e) => { setFolderId(e.target.value || null); setSelectedKey(null); }}
                aria-label="Contact folder"
              >
                <option value="">All contacts</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>{f.displayName}</option>
                ))}
              </select>
            </div>
          )}

          <div className="ppl-list">
            {isLoading && (
              <div className="ppl-list-state">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="ppl-skeleton-row">
                    <div className="ppl-skeleton-avatar" />
                    <div className="ppl-skeleton-lines">
                      <div className="ppl-skeleton-line w60" />
                      <div className="ppl-skeleton-line w40" />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {!isLoading && error && (
              <div className="ppl-list-state ppl-error">
                <p className="ppl-error-title">Couldn't load {source === 'contacts' ? 'contacts' : 'people'}</p>
                <p className="ppl-error-msg">{error.message}</p>
                <p className="ppl-error-hint">{SCOPE_HINT}</p>
                <button type="button" className="ppl-btn ghost" onClick={() => activeQuery.refetch()}>Retry</button>
              </div>
            )}

            {!isLoading && !error && rows.length === 0 && (
              <div className="ppl-list-state ppl-empty">
                <p>{search ? 'No matches.' : source === 'contacts' ? 'No contacts yet.' : 'No people found.'}</p>
                {source === 'contacts' && !search && (
                  <button type="button" className="ppl-btn primary" onClick={openCreate}>New contact</button>
                )}
              </div>
            )}

            {!isLoading && !error && rows.map((r) => (
              <button
                key={r.key}
                type="button"
                className={`ppl-row ${selectedKey === r.key ? 'selected' : ''}`}
                onClick={() => setSelectedKey(r.key)}
              >
                <Avatar name={r.name} size={36} />
                <div className="ppl-row-text">
                  <span className="ppl-row-name">{r.name}</span>
                  {r.secondary && <span className="ppl-row-secondary">{r.secondary}</span>}
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Detail pane */}
        <div className="ppl-detail-pane">
          {isLoading && !selectedContact && !selectedPerson && (
            <div className="ppl-detail-empty"><p className="ppl-muted">Loading…</p></div>
          )}
          {!isLoading && source === 'contacts' && selectedContact && (
            <ContactDetail
              contact={selectedContact}
              photoUrl={photoUrl}
              onEdit={() => openEdit(selectedContact)}
              onDelete={() => setPendingDelete(selectedContact)}
            />
          )}
          {!isLoading && source === 'people' && selectedPerson && (
            <PersonDetail person={selectedPerson} />
          )}
          {!isLoading && !selectedContact && !selectedPerson && !error && (
            <div className="ppl-detail-empty">
              <svg viewBox="0 0 24 24" aria-hidden><path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z" /></svg>
              <p>Select a {source === 'contacts' ? 'contact' : 'person'} to see details</p>
            </div>
          )}
        </div>
      </div>

      {showForm && (
        <ContactFormModal
          initial={editing}
          busy={createMut.isPending || updateMut.isPending}
          onClose={() => { setShowForm(false); setEditing(null); }}
          onSubmit={submitForm}
        />
      )}

      {pendingDelete && (
        <Modal onClose={() => setPendingDelete(null)} className="ppl-modal ppl-confirm">
          <div className="ppl-modal-head"><h2>Delete contact</h2></div>
          <div className="ppl-confirm-body">
            <p>Delete <strong>{pendingDelete.displayName || 'this contact'}</strong>? This can't be undone.</p>
          </div>
          <div className="ppl-modal-foot">
            <button type="button" className="ppl-btn ghost" onClick={() => setPendingDelete(null)} disabled={deleteMut.isPending}>Cancel</button>
            <button type="button" className="ppl-btn danger" onClick={() => deleteMut.mutate(pendingDelete.id)} disabled={deleteMut.isPending}>
              {deleteMut.isPending ? 'Deleting…' : 'Delete'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
