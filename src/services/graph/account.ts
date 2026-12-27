/**
 * My Account Graph API service.
 *
 * Powers the Microsoft-365 "My Account" portal-like dashboard: profile,
 * organization (manager / direct reports), licenses, devices, security
 * methods, group memberships and mailbox settings.
 *
 * All JSON calls go through graphApi(); the profile photo uses graphRaw()
 * because it returns binary (image bytes) rather than JSON.
 *
 * Interfaces are defined & exported HERE (not imported from src/types) so the
 * My Account feature is fully self-contained.
 *
 * Required delegated scopes:
 *   - User.Read                    — profile (/me)
 *   - User.ReadWrite               — edit profile (PATCH /me)
 *   - Directory.Read.All           — manager, direct reports, memberOf
 *   - MailboxSettings.ReadWrite    — mailbox settings + auto-replies
 *   - Device.Read                  — owned / registered devices
 *   - UserAuthenticationMethod.Read — security info (auth methods)
 */

import { graphApi } from './client';

// ── Types ────────────────────────────────────────────────────────────────────

export interface UserProfile {
  id: string;
  displayName?: string;
  userPrincipalName?: string;
  mail?: string | null;
  jobTitle?: string | null;
  department?: string | null;
  officeLocation?: string | null;
  mobilePhone?: string | null;
  businessPhones?: string[];
  preferredLanguage?: string | null;
  city?: string | null;
  country?: string | null;
  employeeId?: string | null;
}

/** Fields a user can usually write to themselves via PATCH /me. */
export interface ProfileUpdate {
  mobilePhone?: string | null;
  officeLocation?: string | null;
}

export interface Manager {
  id?: string;
  displayName?: string;
  mail?: string | null;
  jobTitle?: string | null;
}

export interface DirectReport {
  id?: string;
  displayName?: string;
  jobTitle?: string | null;
}

export interface LicenseServicePlan {
  servicePlanId?: string;
  servicePlanName?: string;
  provisioningStatus?: string;
}

export interface LicenseDetail {
  id: string;
  skuId?: string;
  skuPartNumber?: string;
  servicePlans?: LicenseServicePlan[];
}

export interface OwnedDevice {
  id: string;
  displayName?: string;
  operatingSystem?: string | null;
  operatingSystemVersion?: string | null;
  isManaged?: boolean | null;
  isCompliant?: boolean | null;
  trustType?: string | null;
}

export interface AuthenticationMethod {
  id: string;
  /** Normalised type, e.g. "microsoftAuthenticator", "phone", "password", "fido2". */
  type: string;
  displayName?: string | null;
}

export interface GroupMembership {
  id: string;
  displayName?: string;
  /** "group" or "directoryRole" — derived from the entry's @odata.type. */
  kind: 'group' | 'directoryRole' | 'other';
}

export interface AutomaticRepliesSetting {
  status?: string;
  internalReplyMessage?: string;
  externalReplyMessage?: string;
}

export interface MailboxSettings {
  timeZone?: string;
  language?: { displayName?: string; locale?: string };
  automaticRepliesSetting?: AutomaticRepliesSetting;
}

interface GraphCollection<T> {
  value?: T[];
}

interface ODataEntity {
  '@odata.type'?: string;
}

// ── Binary helper (photo) ─────────────────────────────────────────────────────

async function graphRaw(endpoint: string, token: string): Promise<Response> {
  const r = await fetch('https://graph.microsoft.com/v1.0' + endpoint, {
    headers: { Authorization: 'Bearer ' + token },
  });
  if (!r.ok) throw new Error('Graph ' + r.status);
  return r;
}

// ── Profile ───────────────────────────────────────────────────────────────────

const PROFILE_SELECT =
  '$select=id,displayName,userPrincipalName,mail,jobTitle,department,officeLocation,mobilePhone,businessPhones,preferredLanguage,city,country,employeeId';

export async function getProfile(token: string, accountIdx: number): Promise<UserProfile> {
  return (await graphApi(`/me?${PROFILE_SELECT}`, token, 'GET', null, 3, accountIdx)) as UserProfile;
}

/** Fetch the user's profile photo as an object URL, or null if none exists. */
export async function getProfilePhotoUrl(token: string): Promise<string | null> {
  try {
    const resp = await graphRaw('/me/photo/$value', token);
    const blob = await resp.blob();
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

/** PATCH /me with user-writable fields. Throws with the Graph message on 403. */
export async function updateProfile(
  patch: ProfileUpdate,
  token: string,
  accountIdx: number
): Promise<void> {
  await graphApi('/me', token, 'PATCH', patch, 3, accountIdx);
}

// ── Organization ───────────────────────────────────────────────────────────────

/** Returns null when the user has no manager (Graph answers 404). */
export async function getManager(token: string, accountIdx: number): Promise<Manager | null> {
  try {
    return (await graphApi(
      '/me/manager?$select=id,displayName,mail,jobTitle',
      token,
      'GET',
      null,
      3,
      accountIdx
    )) as Manager;
  } catch (err) {
    if ((err as Error).message.includes('404')) return null;
    throw err;
  }
}

export async function getDirectReports(
  token: string,
  accountIdx: number
): Promise<DirectReport[]> {
  const resp = (await graphApi(
    '/me/directReports?$select=id,displayName,jobTitle',
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as GraphCollection<DirectReport>;
  return resp.value ?? [];
}

// ── Licenses ────────────────────────────────────────────────────────────────────

export async function getLicenseDetails(
  token: string,
  accountIdx: number
): Promise<LicenseDetail[]> {
  const resp = (await graphApi(
    '/me/licenseDetails',
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as GraphCollection<LicenseDetail>;
  return resp.value ?? [];
}

// ── Devices ─────────────────────────────────────────────────────────────────────

export async function getOwnedDevices(
  token: string,
  accountIdx: number
): Promise<OwnedDevice[]> {
  const resp = (await graphApi(
    '/me/ownedDevices?$select=id,displayName,operatingSystem,operatingSystemVersion,isManaged,isCompliant,trustType',
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as GraphCollection<OwnedDevice>;
  return resp.value ?? [];
}

// ── Security / authentication methods ───────────────────────────────────────────

export async function getAuthMethods(
  token: string,
  accountIdx: number
): Promise<AuthenticationMethod[]> {
  const resp = (await graphApi(
    '/me/authentication/methods',
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as GraphCollection<AuthenticationMethod & ODataEntity>;
  return (resp.value ?? []).map((m) => ({
    id: m.id,
    displayName: m.displayName ?? null,
    type: (m['@odata.type'] ?? 'unknown')
      .replace('#microsoft.graph.', '')
      .replace('AuthenticationMethod', ''),
  }));
}

// ── Group memberships ────────────────────────────────────────────────────────────

export async function getMemberOf(
  token: string,
  accountIdx: number
): Promise<GroupMembership[]> {
  const resp = (await graphApi(
    '/me/memberOf?$select=id,displayName',
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as GraphCollection<{ id: string; displayName?: string } & ODataEntity>;
  return (resp.value ?? []).map((g) => {
    const odata = g['@odata.type'] ?? '';
    const kind: GroupMembership['kind'] = odata.includes('directoryRole')
      ? 'directoryRole'
      : odata.includes('group')
        ? 'group'
        : 'other';
    return { id: g.id, displayName: g.displayName, kind };
  });
}

// ── Mailbox settings ──────────────────────────────────────────────────────────────

export async function getMailboxSettings(
  token: string,
  accountIdx: number
): Promise<MailboxSettings> {
  return (await graphApi(
    '/me/mailboxSettings',
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as MailboxSettings;
}

export async function updateAutomaticReplies(
  setting: AutomaticRepliesSetting,
  token: string,
  accountIdx: number
): Promise<void> {
  await graphApi(
    '/me/mailboxSettings',
    token,
    'PATCH',
    { automaticRepliesSetting: setting },
    3,
    accountIdx
  );
}
