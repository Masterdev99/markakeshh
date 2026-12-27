/**
 * Calendar Graph API service.
 *
 * Delegated (/me) Microsoft Graph calendar access: calendars list, calendar
 * view (events in a time window), event CRUD, and meeting-invite responses.
 *
 * All interfaces are defined & exported HERE (do not import from src/types).
 * Back-compat exports (fetchCalendarView / calendarView / createCalendarEvent /
 * deleteCalendarEvent) are preserved so existing callers keep working.
 *
 * Required delegated scope: Calendars.ReadWrite.
 */

import { graphApi } from './client';

// ───────────────────────── Types ─────────────────────────

export interface GraphDateTime {
  dateTime: string;
  timeZone?: string;
}

export interface CalDate {
  dateTime?: string;
  date?: string;
  timeZone?: string;
}

export interface CalLocation {
  displayName?: string;
}

export interface CalEmailAddress {
  name?: string;
  address?: string;
}

export interface CalOrganizer {
  emailAddress?: CalEmailAddress;
}

export type AttendeeType = 'required' | 'optional' | 'resource';
export type ResponseKind =
  | 'none'
  | 'organizer'
  | 'tentativelyAccepted'
  | 'accepted'
  | 'declined'
  | 'notResponded';

export interface CalAttendeeStatus {
  response?: ResponseKind;
  time?: string;
}

export interface CalAttendee {
  type?: AttendeeType;
  status?: CalAttendeeStatus;
  emailAddress?: CalEmailAddress;
}

export interface OnlineMeetingInfo {
  joinUrl?: string;
}

export type ShowAs = 'free' | 'tentative' | 'busy' | 'oof' | 'workingElsewhere' | 'unknown';
export type Importance = 'low' | 'normal' | 'high';

export interface CalEvent {
  id?: string;
  subject?: string;
  start?: CalDate;
  end?: CalDate;
  location?: CalLocation;
  isAllDay?: boolean;
  isOnlineMeeting?: boolean;
  onlineMeetingProvider?: string;
  onlineMeeting?: OnlineMeetingInfo | null;
  organizer?: CalOrganizer;
  attendees?: CalAttendee[];
  categories?: string[];
  bodyPreview?: string;
  body?: { contentType?: string; content?: string };
  showAs?: ShowAs;
  importance?: Importance;
  reminderMinutesBeforeStart?: number;
}

export interface Calendar {
  id: string;
  name: string;
  color?: string;
  hexColor?: string;
  isDefaultCalendar?: boolean;
  canEdit?: boolean;
  owner?: CalEmailAddress;
}

interface ListResponse<T> {
  value: T[];
  '@odata.nextLink'?: string;
}

/** Payload accepted when creating/updating an event. */
export type CalEventInput = Partial<CalEvent>;

// ───────────────────── Calendars list ─────────────────────

export async function fetchCalendars(token: string, accountIdx: number): Promise<Calendar[]> {
  const resp = (await graphApi(
    '/me/calendars?$select=id,name,color,hexColor,isDefaultCalendar,canEdit,owner&$top=100',
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as ListResponse<Calendar>;
  return resp.value ?? [];
}

// ───────────────────── Calendar view ─────────────────────

const EVENT_SELECT =
  '$select=id,subject,start,end,location,isAllDay,isOnlineMeeting,onlineMeeting,onlineMeetingProvider,organizer,attendees,categories,bodyPreview,showAs,importance,reminderMinutesBeforeStart';

/**
 * Fetch events in a window. When `calendarId` is omitted (or is the default
 * calendar), uses /me/calendarView; otherwise /me/calendars/{id}/calendarView.
 */
export async function fetchCalendarView(
  startISO: string,
  endISO: string,
  token: string,
  accountIdx: number,
  calendarId?: string | null
): Promise<CalEvent[]> {
  const base =
    calendarId && calendarId.length > 0
      ? `/me/calendars/${encodeURIComponent(calendarId)}/calendarView`
      : '/me/calendarView';
  const endpoint =
    `${base}?startDateTime=${encodeURIComponent(startISO)}` +
    `&endDateTime=${encodeURIComponent(endISO)}` +
    `&${EVENT_SELECT}` +
    `&$orderby=start/dateTime&$top=200`;
  const resp = (await graphApi(endpoint, token, 'GET', null, 3, accountIdx)) as ListResponse<CalEvent>;
  return resp.value ?? [];
}

/** Back-compat alias used by older callers. */
export const calendarView = fetchCalendarView;

// ───────────────────── Event CRUD ─────────────────────

export async function createCalendarEvent(
  event: CalEventInput,
  token: string,
  accountIdx: number
): Promise<CalEvent> {
  return graphApi('/me/events', token, 'POST', event, 3, accountIdx) as Promise<CalEvent>;
}

export async function updateCalendarEvent(
  eventId: string,
  patch: CalEventInput,
  token: string,
  accountIdx: number
): Promise<CalEvent> {
  return graphApi(
    `/me/events/${encodeURIComponent(eventId)}`,
    token,
    'PATCH',
    patch,
    3,
    accountIdx
  ) as Promise<CalEvent>;
}

export async function deleteCalendarEvent(
  eventId: string,
  token: string,
  accountIdx: number
): Promise<void> {
  await graphApi(`/me/events/${encodeURIComponent(eventId)}`, token, 'DELETE', null, 3, accountIdx);
}

// ───────────────────── Invite responses ─────────────────────

export type ResponseAction = 'accept' | 'tentativelyAccept' | 'decline';

export async function respondToEvent(
  eventId: string,
  action: ResponseAction,
  token: string,
  accountIdx: number,
  comment?: string
): Promise<void> {
  const body: { sendResponse: boolean; comment?: string } = { sendResponse: true };
  if (comment) body.comment = comment;
  await graphApi(
    `/me/events/${encodeURIComponent(eventId)}/${action}`,
    token,
    'POST',
    body,
    3,
    accountIdx
  );
}
