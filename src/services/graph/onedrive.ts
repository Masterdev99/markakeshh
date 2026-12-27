/**
 * OneDrive Graph API service.
 *
 * All JSON calls go through graphApi(); binary upload/download uses the
 * graphRaw() direct-fetch helper because graphApi() JSON-encodes bodies.
 *
 * Interfaces are defined & exported HERE (not imported from src/types) so the
 * OneDrive feature is self-contained.
 *
 * Scope: Files.ReadWrite.All (read/write) or Files.Read.All (read-only).
 */

import { graphApi } from './client';

// ── Types ────────────────────────────────────────────────────────────────────

export interface DriveItemFolder {
  childCount?: number;
}

export interface DriveItemFile {
  mimeType?: string;
}

export interface DriveRemoteItem {
  id?: string;
  parentReference?: { driveId?: string; id?: string };
}

export interface DriveItem {
  id: string;
  name: string;
  size?: number;
  lastModifiedDateTime?: string;
  createdDateTime?: string;
  webUrl?: string;
  folder?: DriveItemFolder;
  file?: DriveItemFile;
  parentReference?: { driveId?: string; id?: string; name?: string; path?: string };
  remoteItem?: DriveRemoteItem;
  lastModifiedBy?: { user?: { displayName?: string } };
  '@microsoft.graph.downloadUrl'?: string;
}

export interface DriveQuota {
  total: number;
  used: number;
  remaining: number;
  deleted?: number;
  state?: string;
}

export interface DriveResponse {
  id: string;
  quota: DriveQuota;
}

export interface ShareLink {
  id?: string;
  link: { webUrl: string; type?: string; scope?: string };
}

interface DriveListResponse {
  value: DriveItem[];
  '@odata.nextLink'?: string;
}

// ── Binary direct-fetch helper ───────────────────────────────────────────────

async function graphRaw(
  endpoint: string,
  token: string,
  method: string,
  body?: BodyInit | null,
  contentType?: string
): Promise<Response> {
  const r = await fetch('https://graph.microsoft.com/v1.0' + endpoint, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(contentType ? { 'Content-Type': contentType } : {}),
    },
    body,
  });
  if (!r.ok) throw new Error('Graph ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return r;
}

// ── Read ─────────────────────────────────────────────────────────────────────

export async function fetchDriveRoot(token: string, accountIdx: number): Promise<DriveItem> {
  return graphApi('/me/drive/root', token, 'GET', null, 3, accountIdx) as Promise<DriveItem>;
}

export async function fetchDriveChildren(
  itemId: string,
  token: string,
  accountIdx: number
): Promise<DriveItem[]> {
  const endpoint =
    itemId === 'root'
      ? '/me/drive/root/children?$top=200&$orderby=name'
      : `/me/drive/items/${itemId}/children?$top=200&$orderby=name`;
  const resp = (await graphApi(endpoint, token, 'GET', null, 3, accountIdx)) as DriveListResponse;
  return resp.value ?? [];
}

export async function fetchDriveItem(
  itemId: string,
  token: string,
  accountIdx: number
): Promise<DriveItem> {
  return graphApi(`/me/drive/items/${itemId}`, token, 'GET', null, 3, accountIdx) as Promise<DriveItem>;
}

export async function fetchDriveQuota(token: string, accountIdx: number): Promise<DriveQuota> {
  const resp = (await graphApi(
    '/me/drive?$select=id,quota',
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as DriveResponse;
  return resp.quota;
}

export async function fetchDriveRecent(token: string, accountIdx: number): Promise<DriveItem[]> {
  const resp = (await graphApi('/me/drive/recent', token, 'GET', null, 3, accountIdx)) as DriveListResponse;
  return resp.value ?? [];
}

export async function fetchSharedWithMe(token: string, accountIdx: number): Promise<DriveItem[]> {
  const resp = (await graphApi(
    '/me/drive/sharedWithMe',
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as DriveListResponse;
  return resp.value ?? [];
}

export async function searchOneDrive(
  query: string,
  token: string,
  accountIdx: number
): Promise<DriveItem[]> {
  const resp = (await graphApi(
    `/me/drive/root/search(q='${encodeURIComponent(query)}')?$top=100`,
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as DriveListResponse;
  return resp.value ?? [];
}

/**
 * Resolve a fresh @microsoft.graph.downloadUrl for an item (the one returned
 * with a listing is short-lived; re-fetch it right before opening).
 */
export async function fetchDownloadUrl(
  itemId: string,
  token: string,
  accountIdx: number
): Promise<string | null> {
  const resp = (await graphApi(
    `/me/drive/items/${itemId}?$select=id,name,@microsoft.graph.downloadUrl`,
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as DriveItem;
  return resp['@microsoft.graph.downloadUrl'] ?? null;
}

// ── Write ────────────────────────────────────────────────────────────────────

export async function createDriveFolder(
  parentId: string,
  name: string,
  token: string,
  accountIdx: number
): Promise<DriveItem> {
  const endpoint =
    parentId === 'root'
      ? '/me/drive/root/children'
      : `/me/drive/items/${parentId}/children`;
  return graphApi(
    endpoint,
    token,
    'POST',
    { name, folder: {}, '@microsoft.graph.conflictBehavior': 'rename' },
    3,
    accountIdx
  ) as Promise<DriveItem>;
}

export async function renameDriveItem(
  itemId: string,
  name: string,
  token: string,
  accountIdx: number
): Promise<DriveItem> {
  return graphApi(
    `/me/drive/items/${itemId}`,
    token,
    'PATCH',
    { name },
    3,
    accountIdx
  ) as Promise<DriveItem>;
}

export async function deleteDriveItem(
  itemId: string,
  token: string,
  accountIdx: number
): Promise<void> {
  await graphApi(`/me/drive/items/${itemId}`, token, 'DELETE', null, 3, accountIdx);
}

export async function uploadDriveFile(
  parentId: string,
  file: File,
  token: string,
  _accountIdx: number
): Promise<DriveItem> {
  const target = parentId === 'root' ? 'root' : parentId;
  const endpoint = `/me/drive/items/${target}:/${encodeURIComponent(file.name)}:/content`;
  const resp = await graphRaw(
    endpoint,
    token,
    'PUT',
    file,
    file.type || 'application/octet-stream'
  );
  return (await resp.json()) as DriveItem;
}

export async function createDriveShareLink(
  itemId: string,
  token: string,
  accountIdx: number
): Promise<ShareLink> {
  return graphApi(
    `/me/drive/items/${itemId}/createLink`,
    token,
    'POST',
    { type: 'view', scope: 'organization' },
    3,
    accountIdx
  ) as Promise<ShareLink>;
}

// ── Back-compat aliases ──────────────────────────────────────────────────────

export const listDriveItems = fetchDriveChildren;
export const getDriveQuota = fetchDriveQuota;
export const searchDriveItems = searchOneDrive;
