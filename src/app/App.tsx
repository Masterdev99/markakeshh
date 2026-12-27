/**
 * Root App — providers, shell layout, and app routing.
 * Mirrors switchApp() at lines 13446–13511.
 */

import { useState, useEffect } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { ToastProvider, useToast } from './providers/ToastProvider';
import { AppHeader } from '../components/AppHeader';
import { NavRail } from '../components/NavRail';
import type { AppId } from '../components/AppLauncher';
import { useAccountsStore } from '../store/accounts';
import { refreshAllTokens } from '../services/graph/auth';
import { startFeedSyncLoop } from '../features/feed/feedSync';
import { startBackgroundRuleSyncLoop } from '../features/mail/backgroundRuleSync';
import { syncToWorkerBestEffort } from '../services/workerSyncClient';
import { fetchMyRoles } from '../services/graph/admin';
import '../styles/global.css';

// Lazy feature views (Phase 2+ fill these in)
import { MailView } from '../features/mail/MailView';
import { CalendarView } from '../features/calendar/CalendarView';
import { OneDriveView } from '../features/onedrive/OneDriveView';
import { TeamsView } from '../features/teams/TeamsView';
import { SharePointView } from '../features/sharepoint/SharePointView';
import { ContactsView } from '../features/contacts/ContactsView';
import { OneNoteView } from '../features/onenote/OneNoteView';
import { PlannerView } from '../features/planner/PlannerView';
import { TodoView } from '../features/todo/TodoView';
import { MyAccountView } from '../features/my-account/MyAccountView';
import { AdminView } from '../features/admin/AdminView';
import { LockPrompt, LockedGate } from '../features/lock/LockPrompt';
import { useFeatureUnlocked, withUnlock } from '../features/lock/featureLock';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
      // A background refetch on window focus was silently replacing the
      // currently-rendered message body (and its already-patched CID images)
      // out from under the reader — see useCidImagePatch's regression notes.
      refetchOnWindowFocus: false,
    },
  },
});

function AppShell() {
  const [currentApp, setCurrentApp] = useState<AppId>('mail');
  const featureUnlocked = useFeatureUnlocked();
  const { accounts, currentAccountIdx, initAccounts, setIsAdmin } = useAccountsStore();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Initialise on mount: migrate storage, load accounts, start background tasks
  useEffect(() => {
    initAccounts();
  }, [initAccounts]);

  // Lets the sidebar Token-capabilities panel jump into the Admin view
  // (still through the feature lock).
  useEffect(() => {
    const open = () => withUnlock('Admin', () => setCurrentApp('admin'));
    window.addEventListener('outlook:open-admin', open);
    return () => window.removeEventListener('outlook:open-admin', open);
  }, []);

  // Tab title reflects the active mailbox — "Outlook — Name" (falls back to
  // just "Outlook" when no account is selected).
  useEffect(() => {
    const account = currentAccountIdx >= 0 ? accounts[currentAccountIdx] : null;
    const name = account?.displayName || account?.email;
    document.title = name ? `Outlook — ${name}` : 'Outlook';
  }, [currentAccountIdx, accounts]);

  // Detect admin directory roles for the current account (gates the Admin app/badge)
  useEffect(() => {
    const account = currentAccountIdx >= 0 ? accounts[currentAccountIdx] : null;
    if (!account) { setIsAdmin(false); return; }
    fetchMyRoles(account.accessToken, currentAccountIdx)
      .then((roles) => setIsAdmin(roles.length > 0, roles.map((r) => r.displayName)))
      .catch(() => setIsAdmin(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentAccountIdx, accounts[currentAccountIdx]?.id, setIsAdmin]);

  // Bumped whenever feed settings change (FeedSyncSettings dispatches this)
  // so the loop below restarts immediately instead of requiring a reload.
  const [feedSettingsVersion, setFeedSettingsVersion] = useState(0);
  useEffect(() => {
    const handler = () => setFeedSettingsVersion((v) => v + 1);
    window.addEventListener('outlook:feed-settings-changed', handler);
    return () => window.removeEventListener('outlook:feed-settings-changed', handler);
  }, []);

  // Start token refresh loop (every 5 min), feed sync, and the background
  // rule/Telegram-notification sync once accounts load
  useEffect(() => {
    if (accounts.length === 0) return;

    // Initial token refresh after 60s
    const initialRefresh = setTimeout(() => {
      refreshAllTokens(accounts).catch(() => {});
    }, 60_000);

    // Recurring token refresh every 5 min
    const refreshInterval = setInterval(() => {
      refreshAllTokens(accounts).catch(() => {});
    }, 300_000);

    // Push current accounts/rules/Telegram settings to the optional
    // Cloudflare background-sync Worker, if configured — best-effort,
    // silent no-op if unset. Keeps the Worker's copy reasonably fresh
    // without a dedicated polling loop of its own.
    syncToWorkerBestEffort();

    // Start feed sync if configured
    const stopFeed = startFeedSyncLoop({
      accounts,
      currentAccountIdx,
      onNewAccounts: () => toast('Auto-imported new accounts!', 'success'),
    });

    // Polls every account with an active Telegram rule for new Inbox mail —
    // deliberately independent of currentAccountIdx/currentApp, so accounts
    // you aren't currently viewing still get their rules evaluated and
    // Telegram notifications sent. See backgroundRuleSync.ts.
    const stopRuleSync = startBackgroundRuleSyncLoop({
      accounts,
      onAccountUpdated: (accountId) => {
        // A rule may have moved/deleted/marked-read a message or changed
        // folder counts for this account — refresh it if it's the one on
        // screen right now. Harmless no-op for any account that isn't.
        queryClient.invalidateQueries({ queryKey: ['messages', accountId] });
        queryClient.invalidateQueries({ queryKey: ['folders', accountId] });
      },
      onDegraded: () => toast('Background sync Worker unreachable — rules may briefly double-fire until it recovers', 'info'),
    });

    return () => {
      clearTimeout(initialRefresh);
      clearInterval(refreshInterval);
      stopFeed();
      stopRuleSync();
    };
  }, [accounts, currentAccountIdx, toast, feedSettingsVersion, queryClient]);

  // Admin sits behind the feature lock (see features/lock/featureLock.ts).
  function switchApp(app: AppId) {
    if (app === 'admin') withUnlock('Admin', () => setCurrentApp('admin'));
    else setCurrentApp(app);
  }

  return (
    <div className="app-layout">
      <AppHeader
        currentApp={currentApp}
        onSwitchApp={switchApp}
      />

      <div className="app-body">
        <NavRail currentApp={currentApp} onSwitch={switchApp} />

        {/* Mail */}
        <div className={`app-view${currentApp === 'mail' ? ' active' : ''}`} id="mailView">
          <MailView
            isActive={currentApp === 'mail'}
          />
        </div>

        {/* Calendar */}
        <div className={`app-view${currentApp === 'calendar' ? ' active' : ''}`} id="calendarView">
          {currentApp === 'calendar' && <CalendarView />}
        </div>

        {/* OneDrive */}
        <div className={`app-view${currentApp === 'onedrive' ? ' active' : ''}`} id="onedriveView">
          {currentApp === 'onedrive' && <OneDriveView />}
        </div>

        {/* Teams */}
        <div className={`app-view${currentApp === 'teams' ? ' active' : ''}`} id="teamsView">
          {currentApp === 'teams' && <TeamsView />}
        </div>

        {/* SharePoint */}
        <div className={`app-view${currentApp === 'sharepoint' ? ' active' : ''}`} id="sharepointView">
          {currentApp === 'sharepoint' && <SharePointView />}
        </div>

        {/* Contacts */}
        <div className={`app-view${currentApp === 'contacts' ? ' active' : ''}`} id="contactsView">
          {currentApp === 'contacts' && <ContactsView />}
        </div>

        {/* OneNote */}
        <div className={`app-view${currentApp === 'onenote' ? ' active' : ''}`} id="onenoteView">
          {currentApp === 'onenote' && <OneNoteView />}
        </div>

        {/* Planner */}
        <div className={`app-view${currentApp === 'planner' ? ' active' : ''}`} id="plannerView">
          {currentApp === 'planner' && <PlannerView />}
        </div>

        {/* To Do */}
        <div className={`app-view${currentApp === 'todo' ? ' active' : ''}`} id="todoView">
          {currentApp === 'todo' && <TodoView />}
        </div>

        {/* Admin */}
        <div className={`app-view${currentApp === 'admin' ? ' active' : ''}`} id="adminView">
          {currentApp === 'admin' && (featureUnlocked ? <AdminView /> : <LockedGate label="Admin" />)}
        </div>

        {/* My Account */}
        <div className={`app-view${currentApp === 'account' ? ' active' : ''}`} id="accountView">
          {currentApp === 'account' && <MyAccountView />}
        </div>
      </div>

      <LockPrompt />
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AppShell />
      </ToastProvider>
    </QueryClientProvider>
  );
}
