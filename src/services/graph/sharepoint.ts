/**
 * SharePoint Graph API service.
 *
 * Read-focused wrapper over the Microsoft Graph Sites endpoints used by the
 * SharePoint start-page UI: site search, followed sites, document libraries
 * (drives) + item browsing, lists + list-item fields, and site pages.
 *
 * All requests go through graphApi(endpoint, token, method, body, retries,
 * accountIdx). Relative to https://graph.microsoft.com/v1.0.
 *
 * Scopes: Sites.Read.All (Sites.ReadWrite.All for writes — this service only
 * reads).
 */

import { graphApi } from './client';

// ── Interfaces ───────────────────────────────────────────────────────────────

export interface SharePointSite {
  id: string;
  displayName?: string;
  name?: string;
  webUrl?: string;
  description?: string;
}

export interface SharePointDrive {
  id: string;
  name?: string;
  driveType?: string;
  webUrl?: string;
}

export interface SharePointDriveItem {
  id: string;
  name?: string;
  size?: number;
  webUrl?: string;
  lastModifiedDateTime?: string;
  folder?: { childCount?: number };
  file?: { mimeType?: string };
}

export interface SharePointList {
  id: string;
  displayName?: string;
  name?: string;
  webUrl?: string;
  list?: { template?: string; hidden?: boolean };
}

export interface SharePointListItemFields {
  [key: string]: unknown;
}

export interface SharePointListItem {
  id: string;
  webUrl?: string;
  fields?: SharePointListItemFields;
}

export interface SharePointPage {
  id: string;
  title?: string;
  name?: string;
  webUrl?: string;
}

interface GraphCollection<T> {
  value?: T[];
  '@odata.nextLink'?: string;
}

// ── Site search & followed sites ─────────────────────────────────────────────

export async function searchSites(
  query: string,
  token: string,
  accountIdx: number
): Promise<SharePointSite[]> {
  const q = query.trim() === '' ? '*' : query;
  const resp = (await graphApi(
    `/sites?search=${encodeURIComponent(q)}&$top=50`,
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as GraphCollection<SharePointSite>;
  return resp.value ?? [];
}

export async function fetchFollowedSites(
  token: string,
  accountIdx: number
): Promise<SharePointSite[]> {
  const resp = (await graphApi(
    '/me/followedSites',
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as GraphCollection<SharePointSite>;
  return resp.value ?? [];
}

// ── Document libraries (drives) ──────────────────────────────────────────────

export async function fetchSiteDrives(
  siteId: string,
  token: string,
  accountIdx: number
): Promise<SharePointDrive[]> {
  const resp = (await graphApi(
    `/sites/${siteId}/drives`,
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as GraphCollection<SharePointDrive>;
  return resp.value ?? [];
}

export async function fetchDriveRootChildren(
  siteId: string,
  driveId: string,
  token: string,
  accountIdx: number
): Promise<SharePointDriveItem[]> {
  const resp = (await graphApi(
    `/sites/${siteId}/drives/${driveId}/root/children?$top=100`,
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as GraphCollection<SharePointDriveItem>;
  return resp.value ?? [];
}

export async function fetchDriveItemChildren(
  siteId: string,
  driveId: string,
  itemId: string,
  token: string,
  accountIdx: number
): Promise<SharePointDriveItem[]> {
  const resp = (await graphApi(
    `/sites/${siteId}/drives/${driveId}/items/${itemId}/children?$top=100`,
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as GraphCollection<SharePointDriveItem>;
  return resp.value ?? [];
}

// ── Lists ────────────────────────────────────────────────────────────────────

export async function fetchSiteLists(
  siteId: string,
  token: string,
  accountIdx: number
): Promise<SharePointList[]> {
  const resp = (await graphApi(
    `/sites/${siteId}/lists?$filter=${encodeURIComponent('hidden eq false')}&$top=100`,
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as GraphCollection<SharePointList>;
  return resp.value ?? [];
}

export async function fetchListItems(
  siteId: string,
  listId: string,
  token: string,
  accountIdx: number
): Promise<SharePointListItem[]> {
  const resp = (await graphApi(
    `/sites/${siteId}/lists/${listId}/items?$expand=fields&$top=50`,
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as GraphCollection<SharePointListItem>;
  return resp.value ?? [];
}

// ── Pages (best-effort; may 403 on some tenants) ─────────────────────────────

export async function fetchSitePages(
  siteId: string,
  token: string,
  accountIdx: number
): Promise<SharePointPage[]> {
  const resp = (await graphApi(
    `/sites/${siteId}/pages`,
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as GraphCollection<SharePointPage>;
  return resp.value ?? [];
}
