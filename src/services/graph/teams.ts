/**
 * Microsoft Teams Graph API service.
 *
 * All calls go through graphApi(). Endpoints are relative to
 * https://graph.microsoft.com/v1.0.
 *
 * Scopes typically required (many tenants gate these behind admin consent):
 *   Team.ReadBasic.All, Channel.ReadBasic.All, ChannelMessage.Read.All,
 *   ChannelMessage.Send, Chat.Read, Chat.ReadWrite, Presence.Read
 */

import { graphApi } from './client';

export interface Team {
  id: string;
  displayName: string;
  description?: string;
}

export interface Channel {
  id: string;
  displayName: string;
  description?: string;
  membershipType?: string;
}

export interface ChatMember {
  displayName?: string;
}

export interface Chat {
  id: string;
  topic?: string | null;
  chatType?: string;
  members?: ChatMember[];
}

export interface MessageBody {
  content: string;
  contentType: string;
}

export interface MessageUser {
  displayName?: string;
}

export interface MessageFrom {
  user?: MessageUser | null;
}

export interface TeamsMessage {
  id: string;
  subject?: string | null;
  body?: MessageBody;
  from?: MessageFrom | null;
  createdDateTime?: string;
}

export interface Presence {
  availability?: string;
  activity?: string;
}

interface ListResponse<T> {
  value?: T[];
  '@odata.nextLink'?: string;
}

/** GET /me/joinedTeams */
export async function fetchJoinedTeams(
  token: string,
  accountIdx: number
): Promise<Team[]> {
  const resp = (await graphApi(
    '/me/joinedTeams',
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as ListResponse<Team>;
  return resp.value ?? [];
}

/** GET /teams/{teamId}/channels */
export async function fetchChannels(
  teamId: string,
  token: string,
  accountIdx: number
): Promise<Channel[]> {
  const resp = (await graphApi(
    `/teams/${teamId}/channels`,
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as ListResponse<Channel>;
  return resp.value ?? [];
}

/** GET /teams/{teamId}/channels/{channelId}/messages?$top=25 */
export async function fetchChannelMessages(
  teamId: string,
  channelId: string,
  token: string,
  accountIdx: number
): Promise<TeamsMessage[]> {
  const resp = (await graphApi(
    `/teams/${teamId}/channels/${channelId}/messages?$top=25`,
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as ListResponse<TeamsMessage>;
  return resp.value ?? [];
}

/** GET /me/chats?$expand=members&$top=25 */
export async function fetchChats(
  token: string,
  accountIdx: number
): Promise<Chat[]> {
  const resp = (await graphApi(
    '/me/chats?$expand=members&$top=25',
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as ListResponse<Chat>;
  return resp.value ?? [];
}

/** GET /me/chats/{chatId}/messages?$top=25 */
export async function fetchChatMessages(
  chatId: string,
  token: string,
  accountIdx: number
): Promise<TeamsMessage[]> {
  const resp = (await graphApi(
    `/me/chats/${chatId}/messages?$top=25`,
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as ListResponse<TeamsMessage>;
  return resp.value ?? [];
}

/** POST /teams/{teamId}/channels/{channelId}/messages */
export async function sendChannelMessage(
  teamId: string,
  channelId: string,
  content: string,
  token: string,
  accountIdx: number
): Promise<TeamsMessage> {
  return (await graphApi(
    `/teams/${teamId}/channels/${channelId}/messages`,
    token,
    'POST',
    { body: { contentType: 'html', content } },
    3,
    accountIdx
  )) as TeamsMessage;
}

/** POST /me/chats/{chatId}/messages */
export async function sendChatMessage(
  chatId: string,
  content: string,
  token: string,
  accountIdx: number
): Promise<TeamsMessage> {
  return (await graphApi(
    `/me/chats/${chatId}/messages`,
    token,
    'POST',
    { body: { contentType: 'html', content } },
    3,
    accountIdx
  )) as TeamsMessage;
}

/** GET /me/presence */
export async function fetchPresence(
  token: string,
  accountIdx: number
): Promise<Presence> {
  return (await graphApi(
    '/me/presence',
    token,
    'GET',
    null,
    3,
    accountIdx
  )) as Presence;
}

/** Derive a readable title for a chat (topic, else joined member names). */
export function chatTitle(chat: Chat): string {
  if (chat.topic && chat.topic.trim()) return chat.topic;
  const names = (chat.members ?? [])
    .map((m) => m.displayName)
    .filter((n): n is string => !!n);
  if (names.length) return names.join(', ');
  if (chat.chatType === 'oneOnOne') return 'One-on-one chat';
  if (chat.chatType === 'group') return 'Group chat';
  return 'Chat';
}
