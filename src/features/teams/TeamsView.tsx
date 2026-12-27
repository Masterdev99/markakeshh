/**
 * TeamsView — a Microsoft-Teams-like client over Microsoft Graph.
 *
 * Layout: a left rail that toggles between Teams and Chat, a middle list
 * (teams→channels, or chats), and a main message pane with a composer.
 */

import { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAccountsStore } from '../../store/accounts';
import { useToast } from '../../app/providers/ToastProvider';
import { getInitials, getAvatarColor } from '../../utils/avatar';
import { sanitizeHtml } from '../../utils/sanitize';
import {
  fetchJoinedTeams,
  fetchChannels,
  fetchChannelMessages,
  fetchChats,
  fetchChatMessages,
  sendChannelMessage,
  sendChatMessage,
  fetchPresence,
  chatTitle,
  type Channel,
  type Chat,
  type TeamsMessage,
  type Presence,
} from '../../services/graph/teams';
import './teams.css';

type Mode = 'teams' | 'chat';

const SCOPE_NOTE =
  'This usually means the signed-in token lacks the required Graph scope. ' +
  'Teams needs Team.ReadBasic.All, Channel.ReadBasic.All, ChannelMessage.Read.All, ' +
  'ChannelMessage.Send, Chat.Read, Chat.ReadWrite and Presence.Read — many tenants ' +
  'gate these behind admin consent.';

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function formatTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function presenceColor(availability?: string): string {
  switch (availability) {
    case 'Available':
      return 'var(--success)';
    case 'Busy':
    case 'DoNotDisturb':
      return 'var(--error)';
    case 'Away':
    case 'BeRightBack':
      return 'var(--primary)';
    default:
      return 'var(--text-muted)';
  }
}

function presenceLabel(p?: Presence): string {
  if (!p || !p.availability) return 'Offline';
  const a = p.availability.replace(/([a-z])([A-Z])/g, '$1 $2');
  if (p.activity && p.activity !== p.availability) {
    const act = p.activity.replace(/([a-z])([A-Z])/g, '$1 $2');
    return `${a} · ${act}`;
  }
  return a;
}

function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  return (
    <span
      className="teams-avatar"
      style={{
        width: size,
        height: size,
        background: getAvatarColor(name),
        fontSize: size * 0.4,
      }}
      aria-hidden="true"
    >
      {getInitials(name)}
    </span>
  );
}

function ErrorNote({ label, error }: { label: string; error: unknown }) {
  return (
    <div className="teams-state teams-state-error">
      <div className="teams-state-title">{label}</div>
      <div className="teams-state-detail">{errText(error)}</div>
      <div className="teams-state-hint">{SCOPE_NOTE}</div>
    </div>
  );
}

export function TeamsView() {
  const { accounts, currentAccountIdx } = useAccountsStore();
  const account = currentAccountIdx >= 0 ? accounts[currentAccountIdx] : null;
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [mode, setMode] = useState<Mode>('teams');
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
  const [selectedChannel, setSelectedChannel] = useState<Channel | null>(null);
  const [selectedChat, setSelectedChat] = useState<Chat | null>(null);
  const [draft, setDraft] = useState('');

  const token = account?.accessToken ?? '';

  // ---- Presence (own) ----
  const presenceQ = useQuery({
    queryKey: ['teams', 'presence', account?.id],
    queryFn: () => fetchPresence(token, currentAccountIdx),
    enabled: !!account,
    staleTime: 60_000,
    retry: false,
  });

  // ---- Teams list ----
  const teamsQ = useQuery({
    queryKey: ['teams', 'joined', account?.id],
    queryFn: () => fetchJoinedTeams(token, currentAccountIdx),
    enabled: !!account && mode === 'teams',
    staleTime: 5 * 60_000,
    retry: false,
  });

  // ---- Channels of selected team ----
  const channelsQ = useQuery({
    queryKey: ['teams', 'channels', account?.id, selectedTeamId],
    queryFn: () => fetchChannels(selectedTeamId as string, token, currentAccountIdx),
    enabled: !!account && mode === 'teams' && !!selectedTeamId,
    staleTime: 5 * 60_000,
    retry: false,
  });

  // ---- Chats list ----
  const chatsQ = useQuery({
    queryKey: ['teams', 'chats', account?.id],
    queryFn: () => fetchChats(token, currentAccountIdx),
    enabled: !!account && mode === 'chat',
    staleTime: 2 * 60_000,
    retry: false,
  });

  // ---- Messages (channel or chat) ----
  const inChannel = mode === 'teams' && !!selectedTeamId && !!selectedChannel;
  const inChat = mode === 'chat' && !!selectedChat;

  const messagesKey: (string | null | undefined)[] = inChannel
    ? ['teams', 'channelMessages', account?.id, selectedTeamId, selectedChannel?.id]
    : ['teams', 'chatMessages', account?.id, selectedChat?.id];

  const messagesQ = useQuery({
    queryKey: messagesKey,
    queryFn: () =>
      inChannel
        ? fetchChannelMessages(
            selectedTeamId as string,
            (selectedChannel as Channel).id,
            token,
            currentAccountIdx
          )
        : fetchChatMessages((selectedChat as Chat).id, token, currentAccountIdx),
    enabled: !!account && (inChannel || inChat),
    staleTime: 30_000,
    retry: false,
  });

  // ---- Send ----
  const sendM = useMutation({
    mutationFn: (content: string) => {
      if (inChannel) {
        return sendChannelMessage(
          selectedTeamId as string,
          (selectedChannel as Channel).id,
          content,
          token,
          currentAccountIdx
        );
      }
      return sendChatMessage((selectedChat as Chat).id, content, token, currentAccountIdx);
    },
    onSuccess: () => {
      setDraft('');
      queryClient.invalidateQueries({ queryKey: messagesKey });
      toast('Message sent', 'success');
    },
    onError: (err) => {
      toast(`Could not send: ${errText(err)}`, 'error');
    },
  });

  // Scroll message pane to bottom when messages change
  const paneRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = paneRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messagesQ.data, selectedChannel?.id, selectedChat?.id]);

  function switchMode(next: Mode) {
    setMode(next);
    setSelectedTeamId(null);
    setSelectedChannel(null);
    setSelectedChat(null);
    setDraft('');
  }

  function send() {
    const content = draft.trim();
    if (!content || sendM.isPending || !(inChannel || inChat)) return;
    sendM.mutate(content);
  }

  if (!account) {
    return (
      <div className="teams-view">
        <div className="teams-state">
          <div className="teams-state-title">No account selected</div>
          <div className="teams-state-detail">
            Add or select a Microsoft account to use Teams.
          </div>
        </div>
      </div>
    );
  }

  // Newest → oldest for display
  const messages: TeamsMessage[] = (messagesQ.data ?? []).slice().sort((a, b) => {
    const ta = a.createdDateTime ? Date.parse(a.createdDateTime) : 0;
    const tb = b.createdDateTime ? Date.parse(b.createdDateTime) : 0;
    return tb - ta;
  });

  const headerTitle = inChannel
    ? (selectedChannel as Channel).displayName
    : inChat
      ? chatTitle(selectedChat as Chat)
      : 'Teams';
  const teamName =
    inChannel && selectedTeamId
      ? (teamsQ.data ?? []).find((t) => t.id === selectedTeamId)?.displayName ?? ''
      : '';

  const canCompose = inChannel || inChat;

  return (
    <div className="teams-view">
      {/* Header */}
      <div className="teams-header">
        <div className="teams-header-title">
          <span className="teams-header-name">{headerTitle}</span>
          {teamName && <span className="teams-header-sub">{teamName}</span>}
          {inChat && (selectedChat as Chat).chatType && (
            <span className="teams-header-sub">{(selectedChat as Chat).chatType}</span>
          )}
        </div>
        <div className="teams-presence" title={presenceLabel(presenceQ.data)}>
          <span
            className="teams-presence-dot"
            style={{ background: presenceColor(presenceQ.data?.availability) }}
          />
          <span className="teams-presence-label">
            {presenceQ.isLoading ? 'Checking…' : presenceLabel(presenceQ.data)}
          </span>
        </div>
      </div>

      <div className="teams-body">
        {/* Left rail */}
        <div className="teams-rail">
          <button
            className={`teams-rail-btn${mode === 'teams' ? ' teams-rail-btn-active' : ''}`}
            onClick={() => switchMode('teams')}
          >
            <span className="teams-rail-icon">👥</span>
            <span>Teams</span>
          </button>
          <button
            className={`teams-rail-btn${mode === 'chat' ? ' teams-rail-btn-active' : ''}`}
            onClick={() => switchMode('chat')}
          >
            <span className="teams-rail-icon">💬</span>
            <span>Chat</span>
          </button>
        </div>

        {/* Middle list */}
        <div className="teams-list">
          {mode === 'teams' ? (
            <>
              <div className="teams-list-header">Your teams</div>
              {teamsQ.isLoading && <div className="teams-muted">Loading teams…</div>}
              {teamsQ.error && <ErrorNote label="Couldn't load teams" error={teamsQ.error} />}
              {!teamsQ.isLoading && !teamsQ.error && (teamsQ.data ?? []).length === 0 && (
                <div className="teams-muted">You're not a member of any teams.</div>
              )}
              {(teamsQ.data ?? []).map((team) => {
                const open = team.id === selectedTeamId;
                return (
                  <div key={team.id}>
                    <button
                      className={`teams-list-item${open ? ' teams-list-item-active' : ''}`}
                      onClick={() => {
                        setSelectedTeamId(open ? null : team.id);
                        setSelectedChannel(null);
                      }}
                    >
                      <Avatar name={team.displayName} size={28} />
                      <span className="teams-list-item-text">
                        <span className="teams-list-item-title">{team.displayName}</span>
                        {team.description && (
                          <span className="teams-list-item-desc">{team.description}</span>
                        )}
                      </span>
                      <span className="teams-chevron">{open ? '▾' : '▸'}</span>
                    </button>
                    {open && (
                      <div className="teams-channels">
                        {channelsQ.isLoading && (
                          <div className="teams-muted teams-indent">Loading channels…</div>
                        )}
                        {channelsQ.error && (
                          <div className="teams-indent">
                            <ErrorNote label="Couldn't load channels" error={channelsQ.error} />
                          </div>
                        )}
                        {!channelsQ.isLoading &&
                          !channelsQ.error &&
                          (channelsQ.data ?? []).length === 0 && (
                            <div className="teams-muted teams-indent">No channels.</div>
                          )}
                        {(channelsQ.data ?? []).map((ch) => (
                          <button
                            key={ch.id}
                            className={`teams-channel${
                              selectedChannel?.id === ch.id ? ' teams-channel-active' : ''
                            }`}
                            onClick={() => setSelectedChannel(ch)}
                          >
                            <span className="teams-channel-hash">#</span>
                            <span className="teams-channel-name">{ch.displayName}</span>
                            {ch.membershipType === 'private' && (
                              <span className="teams-channel-lock" title="Private channel">
                                🔒
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          ) : (
            <>
              <div className="teams-list-header">Recent chats</div>
              {chatsQ.isLoading && <div className="teams-muted">Loading chats…</div>}
              {chatsQ.error && <ErrorNote label="Couldn't load chats" error={chatsQ.error} />}
              {!chatsQ.isLoading && !chatsQ.error && (chatsQ.data ?? []).length === 0 && (
                <div className="teams-muted">No recent chats.</div>
              )}
              {(chatsQ.data ?? []).map((chat) => {
                const title = chatTitle(chat);
                return (
                  <button
                    key={chat.id}
                    className={`teams-list-item${
                      selectedChat?.id === chat.id ? ' teams-list-item-active' : ''
                    }`}
                    onClick={() => setSelectedChat(chat)}
                  >
                    <Avatar name={title} size={28} />
                    <span className="teams-list-item-text">
                      <span className="teams-list-item-title">{title}</span>
                      {chat.chatType && (
                        <span className="teams-list-item-desc">{chat.chatType}</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </>
          )}
        </div>

        {/* Main pane */}
        <div className="teams-main">
          <div className="teams-messages" ref={paneRef}>
            {!canCompose && (
              <div className="teams-state">
                <div className="teams-state-title">
                  {mode === 'teams' ? 'Pick a channel' : 'Pick a chat'}
                </div>
                <div className="teams-state-detail">
                  {mode === 'teams'
                    ? 'Choose a team, then a channel to see its conversation.'
                    : 'Choose a chat to see its messages.'}
                </div>
              </div>
            )}
            {canCompose && messagesQ.isLoading && (
              <div className="teams-muted">Loading messages…</div>
            )}
            {canCompose && messagesQ.error && (
              <ErrorNote label="Couldn't load messages" error={messagesQ.error} />
            )}
            {canCompose &&
              !messagesQ.isLoading &&
              !messagesQ.error &&
              messages.length === 0 && (
                <div className="teams-muted">No messages yet. Say hello 👋</div>
              )}
            {canCompose &&
              !messagesQ.isLoading &&
              messages.map((m) => {
                const sender = m.from?.user?.displayName ?? 'Unknown';
                const html = m.body?.content ?? '';
                const isHtml = (m.body?.contentType ?? 'text') === 'html';
                return (
                  <div key={m.id} className="teams-message">
                    <Avatar name={sender} size={36} />
                    <div className="teams-message-body">
                      <div className="teams-message-meta">
                        <span className="teams-message-sender">{sender}</span>
                        <span className="teams-message-time">
                          {formatTime(m.createdDateTime)}
                        </span>
                      </div>
                      {m.subject && <div className="teams-message-subject">{m.subject}</div>}
                      {isHtml ? (
                        <div
                          className="teams-message-content"
                          dangerouslySetInnerHTML={{ __html: sanitizeHtml(html) }}
                        />
                      ) : (
                        <div className="teams-message-content">{html}</div>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>

          {/* Composer */}
          <form
            className="teams-composer"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <textarea
              className="teams-composer-input"
              placeholder={
                canCompose
                  ? inChannel
                    ? `Message #${(selectedChannel as Channel).displayName}`
                    : 'Type a message'
                  : 'Select a channel or chat to start typing'
              }
              value={draft}
              disabled={!canCompose || sendM.isPending}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              rows={2}
            />
            <button
              type="submit"
              className="teams-send"
              disabled={!canCompose || sendM.isPending || !draft.trim()}
            >
              {sendM.isPending ? 'Sending…' : 'Send'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
