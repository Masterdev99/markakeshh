/**
 * OneDriveView — Microsoft OneDrive-style file browser.
 *
 * Left nav (My files / Recent / Shared with me) + storage quota bar.
 * Main area: toolbar (Upload, New folder, Search), breadcrumb, and a
 * resizable file table with a per-row kebab menu (Download / Rename /
 * Share link / Delete). Every action calls Microsoft Graph.
 *
 * Scope: Files.ReadWrite.All (or Files.Read.All for read-only).
 */

import { useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAccountsStore } from '../../store/accounts';
import { useToast } from '../../app/providers/ToastProvider';
import { Modal } from '../../components/Modal';
import {
  type DriveItem,
  type DriveQuota,
  fetchDriveChildren,
  fetchDriveRecent,
  fetchSharedWithMe,
  fetchDriveQuota,
  searchOneDrive,
  fetchDownloadUrl,
  createDriveFolder,
  renameDriveItem,
  deleteDriveItem,
  uploadDriveFile,
  createDriveShareLink,
} from '../../services/graph/onedrive';
import './onedrive.css';

type NavKey = 'myfiles' | 'recent' | 'shared';

interface Crumb {
  id: string;
  name: string;
}

// ── helpers ──────────────────────────────────────────────────────────────────

function humanSize(bytes?: number): string {
  if (bytes === undefined || bytes === null) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let n = bytes;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(i > 0 ? 1 : 0)} ${units[i]}`;
}

function humanDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

type IconKind = 'folder' | 'image' | 'pdf' | 'doc' | 'sheet' | 'slide' | 'zip' | 'code' | 'video' | 'audio' | 'file';

function iconKind(item: DriveItem): IconKind {
  if (item.folder || item.remoteItem) return 'folder';
  const e = extOf(item.name);
  if (['png', 'jpg', 'jpeg', 'gif', 'bmp', 'svg', 'webp', 'heic', 'tiff'].includes(e)) return 'image';
  if (e === 'pdf') return 'pdf';
  if (['doc', 'docx', 'rtf', 'txt', 'odt'].includes(e)) return 'doc';
  if (['xls', 'xlsx', 'csv', 'ods'].includes(e)) return 'sheet';
  if (['ppt', 'pptx', 'odp'].includes(e)) return 'slide';
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(e)) return 'zip';
  if (['js', 'ts', 'tsx', 'jsx', 'json', 'html', 'css', 'py', 'java', 'c', 'cpp', 'go', 'rs', 'sh'].includes(e)) return 'code';
  if (['mp4', 'mov', 'avi', 'mkv', 'webm'].includes(e)) return 'video';
  if (['mp3', 'wav', 'flac', 'aac', 'm4a'].includes(e)) return 'audio';
  return 'file';
}

function FileGlyph({ kind }: { kind: IconKind }) {
  const common = { viewBox: '0 0 24 24', width: 20, height: 20 } as const;
  if (kind === 'folder') {
    return (
      <svg {...common} className="od-glyph od-glyph-folder">
        <path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
      </svg>
    );
  }
  return (
    <svg {...common} className={`od-glyph od-glyph-${kind}`}>
      <path d="M6 2c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6H6z" />
      <path d="M13 3.5V9h5.5" fill="none" stroke="var(--surface)" strokeWidth="1" />
    </svg>
  );
}

// ── component ─────────────────────────────────────────────────────────────────

export function OneDriveView() {
  const { accounts, currentAccountIdx } = useAccountsStore();
  const account = currentAccountIdx >= 0 ? accounts[currentAccountIdx] : null;
  const { toast } = useToast();
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [nav, setNav] = useState<NavKey>('myfiles');
  const [crumbs, setCrumbs] = useState<Crumb[]>([{ id: 'root', name: 'My files' }]);
  const [searchText, setSearchText] = useState('');
  const [activeSearch, setActiveSearch] = useState('');

  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<DriveItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<DriveItem | null>(null);
  const [shareLink, setShareLink] = useState<{ name: string; url: string } | null>(null);

  const currentFolderId = crumbs[crumbs.length - 1]?.id ?? 'root';
  const token = account?.accessToken ?? '';

  // Main listing query — branches on nav + search.
  const {
    data: items = [],
    isLoading,
    isError,
    error,
  } = useQuery<DriveItem[]>({
    queryKey: ['onedrive', account?.id, nav, currentFolderId, activeSearch],
    queryFn: () => {
      if (!account) return [];
      if (activeSearch.trim()) return searchOneDrive(activeSearch.trim(), token, currentAccountIdx);
      if (nav === 'recent') return fetchDriveRecent(token, currentAccountIdx);
      if (nav === 'shared') return fetchSharedWithMe(token, currentAccountIdx);
      return fetchDriveChildren(currentFolderId, token, currentAccountIdx);
    },
    enabled: !!account,
    staleTime: 30_000,
  });

  const { data: quota } = useQuery<DriveQuota | null>({
    queryKey: ['onedrive-quota', account?.id],
    queryFn: () => (account ? fetchDriveQuota(token, currentAccountIdx) : null),
    enabled: !!account,
    staleTime: 5 * 60_000,
  });

  function invalidateListing() {
    if (account) qc.invalidateQueries({ queryKey: ['onedrive', account.id] });
  }

  // ── mutations ────────────────────────────────────────────────────────────
  const uploadMut = useMutation({
    mutationFn: async (files: File[]) => {
      for (const f of files) {
        await uploadDriveFile(currentFolderId, f, token, currentAccountIdx);
      }
    },
    onSuccess: (_d, files) => {
      toast(`Uploaded ${files.length} file${files.length === 1 ? '' : 's'}`, 'success');
      invalidateListing();
    },
    onError: (e: Error) => toast('Upload failed: ' + e.message, 'error'),
  });

  const newFolderMut = useMutation({
    mutationFn: (name: string) => createDriveFolder(currentFolderId, name, token, currentAccountIdx),
    onSuccess: () => {
      toast('Folder created', 'success');
      setNewFolderOpen(false);
      setNewFolderName('');
      invalidateListing();
    },
    onError: (e: Error) => toast('Create failed: ' + e.message, 'error'),
  });

  const renameMut = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      renameDriveItem(id, name, token, currentAccountIdx),
    onSuccess: () => {
      toast('Renamed', 'success');
      setRenameTarget(null);
      invalidateListing();
    },
    onError: (e: Error) => toast('Rename failed: ' + e.message, 'error'),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => deleteDriveItem(id, token, currentAccountIdx),
    onSuccess: () => {
      toast('Deleted', 'success');
      setDeleteTarget(null);
      invalidateListing();
    },
    onError: (e: Error) => toast('Delete failed: ' + e.message, 'error'),
  });

  const shareMut = useMutation({
    mutationFn: (item: DriveItem) => createDriveShareLink(item.id, token, currentAccountIdx),
    onSuccess: (res, item) => setShareLink({ name: item.name, url: res.link.webUrl }),
    onError: (e: Error) => toast('Share failed: ' + e.message, 'error'),
  });

  // ── navigation / open ──────────────────────────────────────────────────────
  function goNav(key: NavKey) {
    setNav(key);
    setActiveSearch('');
    setSearchText('');
    if (key === 'myfiles') setCrumbs([{ id: 'root', name: 'My files' }]);
  }

  function openFolder(item: DriveItem) {
    // Shared/recent folders may live on another drive; only My-files folders
    // support breadcrumb drill-down here.
    if (item.remoteItem) {
      if (item.webUrl) window.open(item.webUrl, '_blank', 'noopener');
      return;
    }
    setNav('myfiles');
    setActiveSearch('');
    setSearchText('');
    setCrumbs((prev) => {
      const base = nav === 'myfiles' && !activeSearch ? prev : [{ id: 'root', name: 'My files' }];
      return [...base, { id: item.id, name: item.name }];
    });
  }

  function crumbTo(idx: number) {
    setCrumbs((prev) => prev.slice(0, idx + 1));
    setActiveSearch('');
    setSearchText('');
  }

  async function openFile(item: DriveItem) {
    const kind = iconKind(item);
    const direct = item['@microsoft.graph.downloadUrl'];
    if (kind === 'image' || kind === 'pdf') {
      try {
        const url = direct ?? (await fetchDownloadUrl(item.id, token, currentAccountIdx));
        if (url) {
          window.open(url, '_blank', 'noopener');
          return;
        }
      } catch {
        /* fall through to webUrl */
      }
    }
    if (item.webUrl) window.open(item.webUrl, '_blank', 'noopener');
    else toast('No preview available for this item', 'info');
  }

  async function doDownload(item: DriveItem) {
    setMenuOpenId(null);
    try {
      const url = item['@microsoft.graph.downloadUrl'] ?? (await fetchDownloadUrl(item.id, token, currentAccountIdx));
      if (url) window.open(url, '_blank', 'noopener');
      else toast('No download URL for this item', 'info');
    } catch (e) {
      toast('Download failed: ' + (e as Error).message, 'error');
    }
  }

  function onPickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (files && files.length) uploadMut.mutate(Array.from(files));
    e.target.value = '';
  }

  const showBreadcrumb = nav === 'myfiles' && !activeSearch;
  const quotaPct = quota && quota.total ? Math.min(100, Math.round((quota.used / quota.total) * 100)) : 0;

  // ── render ───────────────────────────────────────────────────────────────
  return (
    <div className="onedrive-view">
      <div className="od-shell">
        {/* ── Left nav ── */}
        <aside className="od-nav">
          <div className="od-nav-title">
            <svg viewBox="0 0 24 24" width={20} height={20} className="od-cloud">
              <path d="M6.5 19q-2.28 0-3.89-1.57Q1 15.86 1 13.58q0-1.96 1.18-3.49Q3.36 8.56 5.25 8.13q.5-2.3 2.3-3.72Q9.35 3 11.75 3q2.78 0 4.7 1.96 1.93 1.96 2 4.79 1.63.19 2.69 1.42Q22.2 13.4 22.2 15q0 1.65-1.17 2.82Q19.85 19 18.2 19z" />
            </svg>
            OneDrive
          </div>
          <nav className="od-nav-list">
            <button className={`od-nav-item ${nav === 'myfiles' ? 'active' : ''}`} onClick={() => goNav('myfiles')}>
              <svg viewBox="0 0 24 24" width={18} height={18}><path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" /></svg>
              My files
            </button>
            <button className={`od-nav-item ${nav === 'recent' ? 'active' : ''}`} onClick={() => goNav('recent')}>
              <svg viewBox="0 0 24 24" width={18} height={18}><path d="M13 3a9 9 0 0 0-9 9H1l3.9 3.9.07.14L9 12H6a7 7 0 1 1 7 7c-1.9 0-3.6-.76-4.84-2L6.74 18.4A9 9 0 1 0 13 3zm-1 5v5l4.3 2.5.7-1.2-3.5-2.1V8z" /></svg>
              Recent
            </button>
            <button className={`od-nav-item ${nav === 'shared' ? 'active' : ''}`} onClick={() => goNav('shared')}>
              <svg viewBox="0 0 24 24" width={18} height={18}><path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z" /></svg>
              Shared with me
            </button>
          </nav>

          {/* Quota */}
          <div className="od-quota">
            <div className="od-quota-head">
              <svg viewBox="0 0 24 24" width={15} height={15}><path d="M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
              Storage
            </div>
            <div className="od-quota-bar">
              <div className={`od-quota-fill ${quotaPct >= 90 ? 'danger' : ''}`} style={{ width: `${quotaPct}%` }} />
            </div>
            <div className="od-quota-text">
              {quota
                ? `${humanSize(quota.used)} of ${humanSize(quota.total)} used`
                : 'Loading storage…'}
            </div>
          </div>
        </aside>

        {/* ── Main ── */}
        <section className="od-main">
          {/* Toolbar */}
          <div className="od-toolbar">
            <button className="od-btn od-btn-primary" onClick={() => fileInputRef.current?.click()} disabled={!account}>
              <svg viewBox="0 0 24 24" width={16} height={16}><path d="M9 16h6v-6h4l-7-7-7 7h4zM5 18h14v2H5z" /></svg>
              Upload
            </button>
            <input ref={fileInputRef} type="file" multiple hidden onChange={onPickFiles} />
            <button className="od-btn" onClick={() => setNewFolderOpen(true)} disabled={!account || nav !== 'myfiles'}>
              <svg viewBox="0 0 24 24" width={16} height={16}><path d="M20 6h-8l-2-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2zm-3 7h-2v2h-2v-2h-2v-2h2V9h2v2h2z" /></svg>
              New folder
            </button>
            <div className="od-toolbar-spacer" />
            <div className="od-search">
              <svg viewBox="0 0 24 24" width={16} height={16}><path d="M15.5 14h-.79l-.28-.27a6.5 6.5 0 1 0-.7.7l.27.28v.79l5 5 1.5-1.5zm-6 0A4.5 4.5 0 1 1 14 9.5 4.5 4.5 0 0 1 9.5 14z" /></svg>
              <input
                type="text"
                placeholder="Search OneDrive"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') setActiveSearch(searchText);
                  if (e.key === 'Escape') {
                    setSearchText('');
                    setActiveSearch('');
                  }
                }}
              />
              {activeSearch && (
                <button
                  className="od-search-clear"
                  onClick={() => {
                    setSearchText('');
                    setActiveSearch('');
                  }}
                  aria-label="Clear search"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {/* Breadcrumb / context line */}
          <div className="od-crumbs">
            {activeSearch ? (
              <span className="od-crumb-cur">Search results for “{activeSearch}”</span>
            ) : showBreadcrumb ? (
              crumbs.map((c, i) => (
                <span key={c.id} className="od-crumb-seg">
                  {i > 0 && <span className="od-crumb-sep">›</span>}
                  {i < crumbs.length - 1 ? (
                    <button className="od-crumb-link" onClick={() => crumbTo(i)}>
                      {c.name}
                    </button>
                  ) : (
                    <span className="od-crumb-cur">{c.name}</span>
                  )}
                </span>
              ))
            ) : (
              <span className="od-crumb-cur">{nav === 'recent' ? 'Recent' : 'Shared with me'}</span>
            )}
          </div>

          {/* Table */}
          <div className="od-table-wrap">
            <div className="od-row od-row-head">
              <div className="od-col od-col-name">Name</div>
              <div className="od-col od-col-modified">Modified</div>
              <div className="od-col od-col-size">Size</div>
              <div className="od-col od-col-menu" />
            </div>

            <div className="od-rows">
              {!account && <div className="od-state">No account selected.</div>}
              {account && isLoading && (
                <div className="od-state">
                  <span className="od-spinner" /> Loading…
                </div>
              )}
              {account && isError && (
                <div className="od-state od-state-error">
                  Couldn’t load files. The signed-in token likely lacks the Files.Read.All /
                  Files.ReadWrite.All Graph scope.
                  <div className="od-state-detail">{(error as Error)?.message}</div>
                </div>
              )}
              {account && !isLoading && !isError && items.length === 0 && (
                <div className="od-state">
                  {activeSearch
                    ? `No results for “${activeSearch}”.`
                    : nav === 'recent'
                      ? 'No recent files.'
                      : nav === 'shared'
                        ? 'Nothing shared with you.'
                        : 'This folder is empty.'}
                </div>
              )}

              {account &&
                !isLoading &&
                !isError &&
                items.map((item) => {
                  const kind = iconKind(item);
                  const isFolder = kind === 'folder';
                  return (
                    <div className="od-row od-row-file" key={item.id}>
                      <div className="od-col od-col-name">
                        <button
                          className="od-name-btn"
                          onClick={() => (isFolder ? openFolder(item) : openFile(item))}
                          title={item.name}
                        >
                          <FileGlyph kind={kind} />
                          <span className="od-name-text">{item.name}</span>
                        </button>
                      </div>
                      <div className="od-col od-col-modified">{humanDate(item.lastModifiedDateTime)}</div>
                      <div className="od-col od-col-size">
                        {isFolder
                          ? `${item.folder?.childCount ?? 0} item${(item.folder?.childCount ?? 0) === 1 ? '' : 's'}`
                          : humanSize(item.size)}
                      </div>
                      <div className="od-col od-col-menu">
                        <button
                          className="od-kebab"
                          aria-label="More actions"
                          onClick={() => setMenuOpenId((cur) => (cur === item.id ? null : item.id))}
                        >
                          <svg viewBox="0 0 24 24" width={18} height={18}><path d="M12 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z" /></svg>
                        </button>
                        {menuOpenId === item.id && (
                          <>
                            <div className="od-menu-backdrop" onClick={() => setMenuOpenId(null)} />
                            <div className="od-menu" role="menu">
                              {!isFolder && (
                                <button className="od-menu-item" onClick={() => doDownload(item)}>
                                  <svg viewBox="0 0 24 24" width={16} height={16}><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2z" /></svg>
                                  Download
                                </button>
                              )}
                              <button
                                className="od-menu-item"
                                onClick={() => {
                                  setMenuOpenId(null);
                                  setRenameTarget(item);
                                  setRenameValue(item.name);
                                }}
                              >
                                <svg viewBox="0 0 24 24" width={16} height={16}><path d="M3 17.25V21h3.75L17.8 9.94l-3.75-3.75zM20.7 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75z" /></svg>
                                Rename
                              </button>
                              <button
                                className="od-menu-item"
                                onClick={() => {
                                  setMenuOpenId(null);
                                  shareMut.mutate(item);
                                }}
                              >
                                <svg viewBox="0 0 24 24" width={16} height={16}><path d="M18 16a3 3 0 0 0-2.3 1.1l-7-4.07a3 3 0 0 0 0-2.06l7-4.07A3 3 0 1 0 15 5c0 .24.03.47.09.7L8.1 9.76a3 3 0 1 0 0 4.48l7 4.08c-.06.22-.09.45-.09.68a3 3 0 1 0 3-3z" /></svg>
                                Share link
                              </button>
                              <div className="od-menu-sep" />
                              <button
                                className="od-menu-item od-menu-danger"
                                onClick={() => {
                                  setMenuOpenId(null);
                                  setDeleteTarget(item);
                                }}
                              >
                                <svg viewBox="0 0 24 24" width={16} height={16}><path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z" /></svg>
                                Delete
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        </section>
      </div>

      {/* ── New folder modal ── */}
      {newFolderOpen && (
        <Modal onClose={() => setNewFolderOpen(false)} className="od-modal">
          <div className="od-modal-title">New folder</div>
          <input
            className="od-modal-input"
            autoFocus
            placeholder="Folder name"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newFolderName.trim()) newFolderMut.mutate(newFolderName.trim());
              if (e.key === 'Escape') setNewFolderOpen(false);
            }}
          />
          <div className="od-modal-actions">
            <button className="od-btn" onClick={() => setNewFolderOpen(false)}>Cancel</button>
            <button
              className="od-btn od-btn-primary"
              disabled={!newFolderName.trim() || newFolderMut.isPending}
              onClick={() => newFolderMut.mutate(newFolderName.trim())}
            >
              {newFolderMut.isPending ? 'Creating…' : 'Create'}
            </button>
          </div>
        </Modal>
      )}

      {/* ── Rename modal ── */}
      {renameTarget && (
        <Modal onClose={() => setRenameTarget(null)} className="od-modal">
          <div className="od-modal-title">Rename</div>
          <input
            className="od-modal-input"
            autoFocus
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && renameValue.trim())
                renameMut.mutate({ id: renameTarget.id, name: renameValue.trim() });
              if (e.key === 'Escape') setRenameTarget(null);
            }}
          />
          <div className="od-modal-actions">
            <button className="od-btn" onClick={() => setRenameTarget(null)}>Cancel</button>
            <button
              className="od-btn od-btn-primary"
              disabled={!renameValue.trim() || renameMut.isPending}
              onClick={() => renameMut.mutate({ id: renameTarget.id, name: renameValue.trim() })}
            >
              {renameMut.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </Modal>
      )}

      {/* ── Delete confirm modal ── */}
      {deleteTarget && (
        <Modal onClose={() => setDeleteTarget(null)} className="od-modal">
          <div className="od-modal-title">Delete item</div>
          <p className="od-modal-text">
            Delete <strong>{deleteTarget.name}</strong>? It will be moved to the OneDrive recycle bin.
          </p>
          <div className="od-modal-actions">
            <button className="od-btn" onClick={() => setDeleteTarget(null)}>Cancel</button>
            <button
              className="od-btn od-btn-danger"
              disabled={deleteMut.isPending}
              onClick={() => deleteMut.mutate(deleteTarget.id)}
            >
              {deleteMut.isPending ? 'Deleting…' : 'Delete'}
            </button>
          </div>
        </Modal>
      )}

      {/* ── Share link modal ── */}
      {shareLink && (
        <Modal onClose={() => setShareLink(null)} className="od-modal">
          <div className="od-modal-title">Share link</div>
          <p className="od-modal-text">
            Organization view-only link for <strong>{shareLink.name}</strong>:
          </p>
          <input className="od-modal-input" readOnly value={shareLink.url} onFocus={(e) => e.target.select()} />
          <div className="od-modal-actions">
            <button className="od-btn" onClick={() => setShareLink(null)}>Close</button>
            <button
              className="od-btn od-btn-primary"
              onClick={() => {
                navigator.clipboard?.writeText(shareLink.url).then(
                  () => toast('Link copied', 'success'),
                  () => toast('Copy failed', 'error')
                );
              }}
            >
              Copy link
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
