/**
 * OneNote Graph API service.
 *
 * OneNote's data model is Notebooks → Sections → Pages, where page CONTENT is
 * HTML (not JSON). Structural resources (notebooks/sections/pages metadata) go
 * through the shared graphApi() JSON client; page bodies are fetched/created
 * with a direct fetch helper (graphRaw) because the payload is text/html.
 *
 * Scope: Notes.ReadWrite (read-only needs only Notes.Read).
 */

import { graphApi } from './client';

export interface OneNoteNotebook {
  id: string;
  displayName: string;
}

export interface OneNoteSection {
  id: string;
  displayName: string;
}

export interface OneNotePage {
  id: string;
  title: string;
  lastModifiedDateTime: string;
}

interface GraphCollection<T> {
  value: T[];
}

const GRAPH_V1 = 'https://graph.microsoft.com/v1.0';

/**
 * Direct fetch to Graph for endpoints whose request/response body is not JSON
 * (OneNote page content is HTML). Mirrors graphApi's auth header but returns
 * the raw Response so the caller can read text() for HTML content.
 */
async function graphRaw(
  endpoint: string,
  token: string,
  method: string,
  body?: BodyInit | null,
  contentType?: string,
): Promise<Response> {
  const r = await fetch(GRAPH_V1 + endpoint, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(contentType ? { 'Content-Type': contentType } : {}),
    },
    body,
  });
  if (!r.ok) {
    throw new Error('Graph ' + r.status + ' ' + (await r.text()).slice(0, 200));
  }
  return r;
}

export async function fetchNotebooks(
  token: string,
  accountIdx: number,
): Promise<OneNoteNotebook[]> {
  const resp = (await graphApi(
    '/me/onenote/notebooks?$orderby=displayName',
    token,
    'GET',
    null,
    3,
    accountIdx,
  )) as GraphCollection<OneNoteNotebook>;
  return resp.value ?? [];
}

export async function fetchSections(
  notebookId: string,
  token: string,
  accountIdx: number,
): Promise<OneNoteSection[]> {
  const resp = (await graphApi(
    `/me/onenote/notebooks/${notebookId}/sections`,
    token,
    'GET',
    null,
    3,
    accountIdx,
  )) as GraphCollection<OneNoteSection>;
  return resp.value ?? [];
}

export async function fetchPages(
  sectionId: string,
  token: string,
  accountIdx: number,
): Promise<OneNotePage[]> {
  const resp = (await graphApi(
    `/me/onenote/sections/${sectionId}/pages?$top=50&$orderby=lastModifiedDateTime%20desc`,
    token,
    'GET',
    null,
    3,
    accountIdx,
  )) as GraphCollection<OneNotePage>;
  return resp.value ?? [];
}

/** Page content is HTML — fetched raw, returned as a string. */
export async function fetchPageContent(
  pageId: string,
  token: string,
): Promise<string> {
  const r = await graphRaw(`/me/onenote/pages/${pageId}/content`, token, 'GET');
  return r.text();
}

export async function createNotebook(
  displayName: string,
  token: string,
  accountIdx: number,
): Promise<OneNoteNotebook> {
  return graphApi(
    '/me/onenote/notebooks',
    token,
    'POST',
    { displayName },
    3,
    accountIdx,
  ) as Promise<OneNoteNotebook>;
}

export async function createSection(
  notebookId: string,
  displayName: string,
  token: string,
  accountIdx: number,
): Promise<OneNoteSection> {
  return graphApi(
    `/me/onenote/notebooks/${notebookId}/sections`,
    token,
    'POST',
    { displayName },
    3,
    accountIdx,
  ) as Promise<OneNoteSection>;
}

/**
 * Create a page in a section. Body is an HTML document (text/html), so this
 * goes through graphRaw rather than the JSON client.
 */
export async function createPage(
  sectionId: string,
  title: string,
  body: string,
  token: string,
): Promise<void> {
  const html =
    `<!DOCTYPE html><html><head><title>${title}</title></head>` +
    `<body><p>${body}</p></body></html>`;
  await graphRaw(
    `/me/onenote/sections/${sectionId}/pages`,
    token,
    'POST',
    html,
    'text/html',
  );
}
