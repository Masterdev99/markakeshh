/**
 * Contacts / People Graph API service.
 *
 * Delegated (/me) Microsoft Graph access for the Outlook-People-like app:
 *   - Personal contacts  (/me/contacts)       — full CRUD
 *   - Contact folders     (/me/contactFolders) — optional source selector
 *   - Relevant people     (/me/people)         — org directory, read-only
 *   - Contact photo        (/me/contacts/{id}/photo/$value)
 *
 * All interfaces are defined & exported HERE (do NOT import from src/types).
 *
 * Required delegated scopes: Contacts.ReadWrite, People.Read, User.Read.
 */

import { graphApi } from './client';

// ───────────────────────── Types ─────────────────────────

export interface EmailAddress {
  name?: string;
  address?: string;
}

export interface Contact {
  id: string;
  displayName?: string;
  givenName?: string;
  surname?: string;
  emailAddresses?: EmailAddress[];
  businessPhones?: string[];
  mobilePhone?: string | null;
  jobTitle?: string | null;
  companyName?: string | null;
  department?: string | null;
  officeLocation?: string | null;
  parentFolderId?: string;
}

export interface ContactFolder {
  id: string;
  displayName: string;
  parentFolderId?: string;
}

export interface ScoredEmailAddress {
  address?: string;
  relevanceScore?: number;
}

/** A relevant person from /me/people — read-only org directory entry. */
export interface Person {
  id?: string;
  displayName?: string;
  scoredEmailAddresses?: ScoredEmailAddress[];
  jobTitle?: string | null;
  companyName?: string | null;
  department?: string | null;
  userPrincipalName?: string | null;
}

/** Payload accepted when creating / updating a personal contact. */
export interface ContactInput {
  givenName?: string;
  surname?: string;
  emailAddresses?: EmailAddress[];
  mobilePhone?: string | null;
  businessPhones?: string[];
  jobTitle?: string | null;
  companyName?: string | null;
}

interface ListResponse<T> {
  value: T[];
  '@odata.nextLink'?: string;
}

const CONTACT_SELECT =
  '$select=id,displayName,givenName,surname,emailAddresses,businessPhones,mobilePhone,jobTitle,companyName,department,officeLocation,parentFolderId';

// ───────────────────── Personal contacts ─────────────────────

/** List personal contacts, optionally scoped to a contact folder. */
export async function fetchContacts(
  token: string,
  accountIdx: number,
  folderId?: string | null
): Promise<Contact[]> {
  const base =
    folderId && folderId.length > 0
      ? `/me/contactFolders/${encodeURIComponent(folderId)}/contacts`
      : '/me/contacts';
  const endpoint = `${base}?$top=100&$orderby=displayName&${CONTACT_SELECT}`;
  const resp = (await graphApi(endpoint, token, 'GET', null, 3, accountIdx)) as ListResponse<Contact>;
  return resp.value ?? [];
}

/**
 * Search personal contacts. $search needs the eventual-consistency header.
 * The $orderby is intentionally dropped — Graph rejects combining $search
 * with $orderby on the contacts collection.
 */
export async function searchContacts(
  query: string,
  token: string,
  accountIdx: number
): Promise<Contact[]> {
  const endpoint =
    `/me/contacts?$top=100&$search="${encodeURIComponent(query)}"&${CONTACT_SELECT}`;
  const resp = (await graphApi(endpoint, token, 'GET', null, 3, accountIdx, {
    ConsistencyLevel: 'eventual',
  })) as ListResponse<Contact>;
  return resp.value ?? [];
}

export async function fetchContactFolders(
  token: string,
  accountIdx: number
): Promise<ContactFolder[]> {
  const resp = (await graphApi(
    '/me/contactFolders?$select=id,displayName,parentFolderId&$top=100',
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as ListResponse<ContactFolder>;
  return resp.value ?? [];
}

export async function createContact(
  input: ContactInput,
  token: string,
  accountIdx: number
): Promise<Contact> {
  return graphApi('/me/contacts', token, 'POST', input, 3, accountIdx) as Promise<Contact>;
}

export async function updateContact(
  contactId: string,
  patch: ContactInput,
  token: string,
  accountIdx: number
): Promise<Contact> {
  return graphApi(
    `/me/contacts/${encodeURIComponent(contactId)}`,
    token,
    'PATCH',
    patch,
    3,
    accountIdx
  ) as Promise<Contact>;
}

export async function deleteContact(
  contactId: string,
  token: string,
  accountIdx: number
): Promise<void> {
  await graphApi(
    `/me/contacts/${encodeURIComponent(contactId)}`,
    token,
    'DELETE',
    null,
    3,
    accountIdx
  );
}

/**
 * Fetch a contact's photo as an object URL, or null when the contact has no
 * photo (Graph returns 404 / ErrorItemNotFound). The /$value endpoint returns
 * raw image bytes, not JSON, so we go straight to fetch with a bearer token
 * rather than through graphApi (which assumes a JSON/text body).
 */
export async function fetchContactPhotoUrl(
  contactId: string,
  token: string
): Promise<string | null> {
  const resp = await fetch(
    `https://graph.microsoft.com/v1.0/me/contacts/${encodeURIComponent(contactId)}/photo/$value`,
    { headers: { Authorization: 'Bearer ' + token } }
  );
  if (!resp.ok) return null;
  const blob = await resp.blob();
  if (blob.size === 0) return null;
  return URL.createObjectURL(blob);
}

// ───────────────────── Relevant people (org) ─────────────────────

export async function fetchPeople(token: string, accountIdx: number): Promise<Person[]> {
  const resp = (await graphApi(
    '/me/people?$top=50&$select=id,displayName,scoredEmailAddresses,jobTitle,companyName,department,userPrincipalName',
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as ListResponse<Person>;
  return resp.value ?? [];
}

// ───────────────────── Helpers ─────────────────────

/** Primary email for a contact. */
export function primaryContactEmail(c: Contact): string | undefined {
  return c.emailAddresses?.find((e) => e.address)?.address;
}

/** Primary email for an org person (highest-scored first). */
export function primaryPersonEmail(p: Person): string | undefined {
  return p.scoredEmailAddresses?.find((e) => e.address)?.address ?? p.userPrincipalName ?? undefined;
}
