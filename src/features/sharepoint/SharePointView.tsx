/**
 * SharePointView — a Microsoft SharePoint start-page-style UI over Microsoft
 * Graph.
 *
 * Left/top: a site search box + the user's followed sites as cards.
 * Main: the selected site's content across three tabs:
 *   - Documents — document libraries (drives) with folder browsing.
 *   - Lists — site lists rendered as field tables.
 *   - Pages — site pages (best-effort; hidden when the tenant blocks it).
 *
 * Everything calls Graph. Scope: Sites.Read.All.
 */

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAccountsStore } from '../../store/accounts';
import { useToast } from '../../app/providers/ToastProvider';
import {
  searchSites,
  fetchFollowedSites,
  fetchSiteDrives,
  fetchDriveRootChildren,
  fetchDriveItemChildren,
  fetchSiteLists,
  fetchListItems,
  fetchSitePages,
} from '../../services/graph/sharepoint';
import type {
  SharePointSite,
  SharePointDriveItem,
  SharePointListItem,
} from '../../services/graph/sharepoint';
import './sharepoint.css';

const SCOPE_HINT = 'This token likely lacks the required Graph scope (Sites.Read.All).';

type Tab = 'documents' | 'lists' | 'pages';

interface FolderCrumb {
  id: string;
  name: string;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

function formatDate(iso: string | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function siteLabel(site: SharePointSite): string {
  return site.displayName || site.name || site.webUrl || site.id;
}

// ── Root ─────────────────────────────────────────────────────────────────────

export function SharePointView() {
  const { accounts, currentAccountIdx } = useAccountsStore();
  const account = currentAccountIdx >= 0 ? accounts[currentAccountIdx] : null;

  const [rawQuery, setRawQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedSite, setSelectedSite] = useState<SharePointSite | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(rawQuery.trim()), 350);
    return () => clearTimeout(t);
  }, [rawQuery]);

  const followedQuery = useQuery({
    queryKey: ['sp-followed', account?.id],
    queryFn: () => fetchFollowedSites(account!.accessToken, currentAccountIdx),
    enabled: !!account,
    staleTime: 5 * 60_000,
    retry: false,
  });

  const searchQuery = useQuery({
    queryKey: ['sp-search', account?.id, debouncedQuery],
    queryFn: () => searchSites(debouncedQuery, account!.accessToken, currentAccountIdx),
    enabled: !!account && debouncedQuery.length > 0,
    staleTime: 60_000,
    retry: false,
  });

  // Fallback catalogue when the user follows no sites and isn't searching.
  const hasFollowed = (followedQuery.data?.length ?? 0) > 0;
  const fallbackQuery = useQuery({
    queryKey: ['sp-fallback', account?.id],
    queryFn: () => searchSites('*', account!.accessToken, currentAccountIdx),
    enabled: !!account && !followedQuery.isLoading && !hasFollowed && debouncedQuery.length === 0,
    staleTime: 5 * 60_000,
    retry: false,
  });

  if (!account) {
    return (
      <div className="sharepoint-view">
        <div className="sp-empty">No account selected. Sign in to browse SharePoint.</div>
      </div>
    );
  }

  const isSearching = debouncedQuery.length > 0;

  let listMode: 'search' | 'followed' | 'fallback';
  let sites: SharePointSite[];
  let listLoading: boolean;
  let listError: unknown;

  if (isSearching) {
    listMode = 'search';
    sites = searchQuery.data ?? [];
    listLoading = searchQuery.isLoading;
    listError = searchQuery.error;
  } else if (hasFollowed) {
    listMode = 'followed';
    sites = followedQuery.data ?? [];
    listLoading = followedQuery.isLoading;
    listError = followedQuery.error;
  } else {
    listMode = 'fallback';
    sites = fallbackQuery.data ?? [];
    listLoading = followedQuery.isLoading || fallbackQuery.isLoading;
    listError = followedQuery.error ?? fallbackQuery.error;
  }

  const headingText =
    listMode === 'search'
      ? `Results for "${debouncedQuery}"`
      : listMode === 'followed'
        ? 'Followed sites'
        : 'Suggested sites';

  return (
    <div className="sharepoint-view">
      <div className="sp-header">
        <div className="sp-title">
          <svg viewBox="0 0 24 24" className="sp-title-icon" aria-hidden="true">
            <path d="M12 2a5 5 0 0 1 4.9 4h.1a4 4 0 0 1 .8 7.94A4.5 4.5 0 0 1 14 22H7a5 5 0 0 1-1-9.9A5 5 0 0 1 12 2z" />
          </svg>
          <span>SharePoint</span>
        </div>
        <div className="sp-search">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15.5 14h-.79l-.28-.27a6.5 6.5 0 1 0-.7.7l.27.28v.79l5 5 1.5-1.5-5-5zm-6 0A4.5 4.5 0 1 1 14 9.5 4.5 4.5 0 0 1 9.5 14z" />
          </svg>
          <input
            type="text"
            value={rawQuery}
            placeholder="Search sites"
            onChange={(e) => setRawQuery(e.target.value)}
            aria-label="Search sites"
          />
          {rawQuery && (
            <button className="sp-search-clear" onClick={() => setRawQuery('')} aria-label="Clear search">
              ×
            </button>
          )}
        </div>
      </div>

      <div className="sp-body">
        <aside className="sp-sidebar">
          <div className="sp-section-label">{headingText}</div>
          {listLoading && <div className="sp-loading">Loading sites…</div>}
          {!listLoading && listError != null && (
            <div className="sp-error">
              <strong>Couldn't load sites.</strong>
              <span>{SCOPE_HINT}</span>
              <code>{errorMessage(listError)}</code>
            </div>
          )}
          {!listLoading && listError == null && sites.length === 0 && (
            <div className="sp-empty">
              {listMode === 'search' ? 'No sites matched your search.' : 'No sites to show.'}
            </div>
          )}
          {!listLoading && listError == null && sites.length > 0 && (
            <div className="sp-site-cards">
              {sites.map((site) => (
                <button
                  key={site.id}
                  className={`sp-site-card${selectedSite?.id === site.id ? ' sp-active' : ''}`}
                  onClick={() => setSelectedSite(site)}
                >
                  <div className="sp-site-card-icon">
                    {siteLabel(site).charAt(0).toUpperCase()}
                  </div>
                  <div className="sp-site-card-text">
                    <div className="sp-site-card-name">{siteLabel(site)}</div>
                    {site.description && (
                      <div className="sp-site-card-desc">{site.description}</div>
                    )}
                    {!site.description && site.webUrl && (
                      <div className="sp-site-card-desc">{site.webUrl.replace(/^https?:\/\//, '')}</div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </aside>

        <main className="sp-main">
          {selectedSite ? (
            <SiteDetail
              key={selectedSite.id}
              site={selectedSite}
              token={account.accessToken}
              accountIdx={currentAccountIdx}
            />
          ) : (
            <div className="sp-placeholder">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 2a5 5 0 0 1 4.9 4h.1a4 4 0 0 1 .8 7.94A4.5 4.5 0 0 1 14 22H7a5 5 0 0 1-1-9.9A5 5 0 0 1 12 2z" />
              </svg>
              <p>Select a site to browse its documents, lists and pages.</p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

// ── Site detail ──────────────────────────────────────────────────────────────

interface SiteDetailProps {
  site: SharePointSite;
  token: string;
  accountIdx: number;
}

function SiteDetail({ site, token, accountIdx }: SiteDetailProps) {
  const [tab, setTab] = useState<Tab>('documents');

  return (
    <div className="sp-detail">
      <div className="sp-detail-head">
        <div className="sp-detail-icon">{siteLabel(site).charAt(0).toUpperCase()}</div>
        <div className="sp-detail-titles">
          <h2>{siteLabel(site)}</h2>
          {site.webUrl && (
            <a href={site.webUrl} target="_blank" rel="noreferrer" className="sp-detail-url">
              {site.webUrl}
            </a>
          )}
        </div>
      </div>

      <div className="sp-tabs" role="tablist">
        {(['documents', 'lists', 'pages'] as Tab[]).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={`sp-tab${tab === t ? ' sp-active' : ''}`}
            onClick={() => setTab(t)}
          >
            {t === 'documents' ? 'Documents' : t === 'lists' ? 'Lists' : 'Pages'}
          </button>
        ))}
      </div>

      <div className="sp-tab-panel">
        {tab === 'documents' && <DocumentsTab siteId={site.id} token={token} accountIdx={accountIdx} />}
        {tab === 'lists' && <ListsTab siteId={site.id} token={token} accountIdx={accountIdx} />}
        {tab === 'pages' && <PagesTab siteId={site.id} token={token} accountIdx={accountIdx} />}
      </div>
    </div>
  );
}

// ── Documents tab ────────────────────────────────────────────────────────────

interface TabProps {
  siteId: string;
  token: string;
  accountIdx: number;
}

function DocumentsTab({ siteId, token, accountIdx }: TabProps) {
  const { toast } = useToast();
  const [driveId, setDriveId] = useState<string | null>(null);
  const [path, setPath] = useState<FolderCrumb[]>([{ id: 'root', name: 'Root' }]);

  const drivesQuery = useQuery({
    queryKey: ['sp-drives', siteId],
    queryFn: () => fetchSiteDrives(siteId, token, accountIdx),
    staleTime: 5 * 60_000,
    retry: false,
  });

  const drives = useMemo(() => drivesQuery.data ?? [], [drivesQuery.data]);
  const activeDriveId = driveId ?? drives[0]?.id ?? null;
  const currentFolder = path[path.length - 1];
  const atRoot = currentFolder.id === 'root';

  const itemsQuery = useQuery({
    queryKey: ['sp-drive-items', siteId, activeDriveId, currentFolder.id],
    queryFn: () => {
      if (atRoot) return fetchDriveRootChildren(siteId, activeDriveId!, token, accountIdx);
      return fetchDriveItemChildren(siteId, activeDriveId!, currentFolder.id, token, accountIdx);
    },
    enabled: !!activeDriveId,
    staleTime: 60_000,
    retry: false,
  });

  function openItem(item: SharePointDriveItem) {
    if (item.folder) {
      setPath((prev) => [...prev, { id: item.id, name: item.name || 'Folder' }]);
    } else if (item.webUrl) {
      window.open(item.webUrl, '_blank', 'noopener,noreferrer');
    } else {
      toast('This item has no open link.', 'info');
    }
  }

  function goToCrumb(idx: number) {
    setPath((prev) => prev.slice(0, idx + 1));
  }

  if (drivesQuery.isLoading) return <div className="sp-loading">Loading document libraries…</div>;
  if (drivesQuery.error) {
    return (
      <div className="sp-error">
        <strong>Couldn't load document libraries.</strong>
        <span>{SCOPE_HINT}</span>
        <code>{errorMessage(drivesQuery.error)}</code>
      </div>
    );
  }
  if (drives.length === 0) return <div className="sp-empty">This site has no document libraries.</div>;

  const items = itemsQuery.data ?? [];

  return (
    <div className="sp-documents">
      <div className="sp-toolbar">
        <label className="sp-drive-select">
          <span>Library</span>
          <select
            value={activeDriveId ?? ''}
            onChange={(e) => {
              setDriveId(e.target.value);
              setPath([{ id: 'root', name: 'Root' }]);
            }}
          >
            {drives.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name || 'Documents'}
              </option>
            ))}
          </select>
        </label>
        <nav className="sp-breadcrumb" aria-label="Folder path">
          {path.map((crumb, idx) => (
            <span key={crumb.id} className="sp-crumb">
              {idx > 0 && <span className="sp-crumb-sep">/</span>}
              <button
                className="sp-crumb-btn"
                disabled={idx === path.length - 1}
                onClick={() => goToCrumb(idx)}
              >
                {crumb.name}
              </button>
            </span>
          ))}
        </nav>
      </div>

      {itemsQuery.isLoading && <div className="sp-loading">Loading items…</div>}
      {!itemsQuery.isLoading && itemsQuery.error != null && (
        <div className="sp-error">
          <strong>Couldn't load items.</strong>
          <span>{SCOPE_HINT}</span>
          <code>{errorMessage(itemsQuery.error)}</code>
        </div>
      )}
      {!itemsQuery.isLoading && itemsQuery.error == null && items.length === 0 && (
        <div className="sp-empty">This folder is empty.</div>
      )}
      {!itemsQuery.isLoading && itemsQuery.error == null && items.length > 0 && (
        <div className="sp-table-wrap">
          <table className="sp-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Modified</th>
                <th className="sp-num">Size</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="sp-row" onClick={() => openItem(item)}>
                  <td>
                    <span className={`sp-item-icon${item.folder ? ' sp-folder' : ''}`} aria-hidden="true">
                      {item.folder ? (
                        <svg viewBox="0 0 24 24"><path d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2z" /></svg>
                      ) : (
                        <svg viewBox="0 0 24 24"><path d="M6 2a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6H6zm7 1.5L18.5 9H13V3.5z" /></svg>
                      )}
                    </span>
                    <span className="sp-item-name">{item.name || '(unnamed)'}</span>
                  </td>
                  <td className="sp-muted">{formatDate(item.lastModifiedDateTime)}</td>
                  <td className="sp-num sp-muted">
                    {item.folder
                      ? `${item.folder.childCount ?? 0} item${item.folder.childCount === 1 ? '' : 's'}`
                      : formatBytes(item.size)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── Lists tab ────────────────────────────────────────────────────────────────

const INTERNAL_FIELD_KEYS = new Set([
  'id',
  'ContentType',
  '@odata.etag',
  '@odata.type',
  '@odata.context',
]);

function listItemColumns(items: SharePointListItem[]): string[] {
  const first = items.find((it) => it.fields && Object.keys(it.fields).length > 0);
  if (!first || !first.fields) return [];
  return Object.keys(first.fields).filter(
    (k) => !k.startsWith('@odata') && !INTERNAL_FIELD_KEYS.has(k)
  );
}

function cellValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.LookupValue === 'string') return obj.LookupValue;
    if (typeof obj.DisplayName === 'string') return obj.DisplayName;
    if (typeof obj.Title === 'string') return obj.Title;
    if (typeof obj.Url === 'string') return obj.Url;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

function ListsTab({ siteId, token, accountIdx }: TabProps) {
  const [listId, setListId] = useState<string | null>(null);

  const listsQuery = useQuery({
    queryKey: ['sp-lists', siteId],
    queryFn: () => fetchSiteLists(siteId, token, accountIdx),
    staleTime: 5 * 60_000,
    retry: false,
  });

  const lists = useMemo(() => listsQuery.data ?? [], [listsQuery.data]);
  const activeListId = listId ?? lists[0]?.id ?? null;

  const itemsQuery = useQuery({
    queryKey: ['sp-list-items', siteId, activeListId],
    queryFn: () => fetchListItems(siteId, activeListId!, token, accountIdx),
    enabled: !!activeListId,
    staleTime: 60_000,
    retry: false,
  });

  if (listsQuery.isLoading) return <div className="sp-loading">Loading lists…</div>;
  if (listsQuery.error) {
    return (
      <div className="sp-error">
        <strong>Couldn't load lists.</strong>
        <span>{SCOPE_HINT}</span>
        <code>{errorMessage(listsQuery.error)}</code>
      </div>
    );
  }
  if (lists.length === 0) return <div className="sp-empty">This site has no visible lists.</div>;

  const items = itemsQuery.data ?? [];
  const columns = listItemColumns(items);

  return (
    <div className="sp-lists">
      <div className="sp-toolbar">
        <label className="sp-drive-select">
          <span>List</span>
          <select value={activeListId ?? ''} onChange={(e) => setListId(e.target.value)}>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.displayName || l.name || 'List'}
              </option>
            ))}
          </select>
        </label>
      </div>

      {itemsQuery.isLoading && <div className="sp-loading">Loading list items…</div>}
      {!itemsQuery.isLoading && itemsQuery.error != null && (
        <div className="sp-error">
          <strong>Couldn't load list items.</strong>
          <span>{SCOPE_HINT}</span>
          <code>{errorMessage(itemsQuery.error)}</code>
        </div>
      )}
      {!itemsQuery.isLoading && itemsQuery.error == null && items.length === 0 && (
        <div className="sp-empty">This list has no items.</div>
      )}
      {!itemsQuery.isLoading && itemsQuery.error == null && items.length > 0 && columns.length === 0 && (
        <div className="sp-empty">This list's items expose no readable fields.</div>
      )}
      {!itemsQuery.isLoading && itemsQuery.error == null && items.length > 0 && columns.length > 0 && (
        <div className="sp-table-wrap">
          <table className="sp-table">
            <thead>
              <tr>
                {columns.map((col) => (
                  <th key={col}>{col}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="sp-row-static">
                  {columns.map((col) => (
                    <td key={col} className="sp-muted">
                      {cellValue(item.fields ? item.fields[col] : undefined)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── Pages tab ────────────────────────────────────────────────────────────────

function PagesTab({ siteId, token, accountIdx }: TabProps) {
  const pagesQuery = useQuery({
    queryKey: ['sp-pages', siteId],
    queryFn: () => fetchSitePages(siteId, token, accountIdx),
    staleTime: 5 * 60_000,
    retry: false,
  });

  if (pagesQuery.isLoading) return <div className="sp-loading">Loading pages…</div>;
  if (pagesQuery.error) {
    return (
      <div className="sp-error">
        <strong>Pages aren't available for this site.</strong>
        <span>The tenant may block Sites page access, or {SCOPE_HINT.toLowerCase()}</span>
        <code>{errorMessage(pagesQuery.error)}</code>
      </div>
    );
  }

  const pages = pagesQuery.data ?? [];
  if (pages.length === 0) return <div className="sp-empty">This site has no pages.</div>;

  return (
    <div className="sp-pages">
      {pages.map((page) => (
        <a
          key={page.id}
          className="sp-page-card"
          href={page.webUrl || '#'}
          target="_blank"
          rel="noreferrer"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 2a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6H6zm7 1.5L18.5 9H13V3.5z" />
          </svg>
          <span>{page.title || page.name || 'Untitled page'}</span>
        </a>
      ))}
    </div>
  );
}
