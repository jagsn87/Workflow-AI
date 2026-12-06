import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Bell,
  Calendar,
  CheckSquare,
  FolderOpen,
  Inbox,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Settings,
  ShieldAlert,
  Sun,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import {
  db,
  handleFirestoreError,
  initAuthListener,
  OperationType,
  signInWithGoogleWorkspace,
  signOutUser,
  testFirestoreConnection,
} from './lib/firebase';
import {
  createConversationWithMessage,
  DEFAULT_ORG_ID,
  loadSampleWorkspaceData,
  recordAuditLog,
  resolveUserSession,
} from './lib/firestoreService';
import {
  fetchCalendarEvents,
  fetchDriveFiles,
  fetchGmailThreads,
  fetchWhatsAppEvents,
  fetchWhatsAppStatus,
  requestDailyBriefing,
} from './lib/workspaceApi';
import type {
  AuditLog,
  CalendarEventItem,
  Client,
  ConfirmDialogOptions,
  Conversation,
  DailyBriefing,
  DocumentRecord,
  DriveFileItem,
  GmailThreadSummary,
  InternalRole,
  Meeting,
  Member,
  NotificationItem,
  Organization,
  Task,
  UserEnvironment,
  WhatsAppStatus,
  WorkflowRule,
  WorkflowRun,
  WorkspaceView,
} from './types/workflow';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ConfirmModal } from './components/ui/ConfirmModal';
import { ToastStack, type ToastMessage } from './components/ui/ToastStack';
import { LoginScreen } from './components/LoginScreen';
import { DashboardView } from './components/DashboardView';
import { InboxView } from './components/InboxView';
import { ClientsView } from './components/ClientsView';
import { MeetingsView } from './components/MeetingsView';
import { TasksView } from './components/TasksView';
import { DocumentsView } from './components/DocumentsView';
import { AutomationsView } from './components/AutomationsView';
import { SettingsView } from './components/SettingsView';
import { ClientPortalView } from './components/ClientPortalView';

const NAV_ITEMS: Array<{
  id: WorkspaceView;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'inbox', label: 'Unified Inbox', icon: Inbox },
  { id: 'clients', label: 'Clients', icon: Users },
  { id: 'meetings', label: 'Meetings', icon: Calendar },
  { id: 'tasks', label: 'Tasks & Approvals', icon: CheckSquare },
  { id: 'documents', label: 'Campaign Drive', icon: FolderOpen },
  { id: 'automations', label: 'Automations', icon: Workflow },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const ROLE_LABELS: Record<InternalRole, string> = {
  super_admin: 'Super Administrator',
  admin: 'Administrator',
  manager: 'Manager',
  team_member: 'Team Member',
};

function formatRoleLabel(role: InternalRole): string {
  return ROLE_LABELS[role] || 'Team Member';
}

function getViewTitle(view: WorkspaceView): string {
  return NAV_ITEMS.find((item) => item.id === view)?.label || 'Dashboard';
}

function sortByUpdatedDesc<T extends { updatedAt?: { toMillis?: () => number }; createdAt?: { toMillis?: () => number } }>(
  items: T[]
): T[] {
  return [...items].sort((a, b) => {
    const aMs = a.updatedAt?.toMillis?.() ?? a.createdAt?.toMillis?.() ?? 0;
    const bMs = b.updatedAt?.toMillis?.() ?? b.createdAt?.toMillis?.() ?? 0;
    return bMs - aMs;
  });
}

function AppShell() {
  // Theme (Light mode default per user selection)
  const [darkMode, setDarkMode] = useState(false);

  // Auth & session state
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [workspaceAccessToken, setWorkspaceAccessToken] = useState<string | null>(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [environment, setEnvironment] = useState<UserEnvironment>('unassigned');
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [currentMember, setCurrentMember] = useState<Member | null>(null);
  const [portalClient, setPortalClient] = useState<Client | null>(null);

  // Navigation & UI state
  const [activeView, setActiveView] = useState<WorkspaceView>('dashboard');
  const [inboxPresetFilter, setInboxPresetFilter] = useState<string | undefined>(undefined);
  const [tasksPresetFilter, setTasksPresetFilter] = useState<string | undefined>(undefined);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [previewClient, setPreviewClient] = useState<Client | null>(null);

  // Firestore real-time collections
  const [members, setMembers] = useState<Member[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowRule[]>([]);
  const [workflowRuns, setWorkflowRuns] = useState<WorkflowRun[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  // Live Google Workspace & Meta WhatsApp state
  const [gmailThreads, setGmailThreads] = useState<GmailThreadSummary[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventItem[]>([]);
  const [driveFiles, setDriveFiles] = useState<DriveFileItem[]>([]);
  const [whatsappStatus, setWhatsappStatus] = useState<WhatsAppStatus | null>(null);
  const [workspaceSyncing, setWorkspaceSyncing] = useState(false);

  // Global confirm modal & toast queue
  const [confirmState, setConfirmState] = useState<{
    options: ConfirmDialogOptions;
    action: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const initialWorkspaceSyncDoneRef = useRef<string | null>(null);
  const conversationsRef = useRef<Conversation[]>([]);
  conversationsRef.current = conversations;

  const orgId = DEFAULT_ORG_ID;

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  // Startup Firestore connectivity check
  useEffect(() => {
    void testFirestoreConnection();
  }, []);

  const addToast = useCallback(
    (tone: 'success' | 'error' | 'info', title: string, description?: string) => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, tone, title, description }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 5000);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const requestConfirm = useCallback(
    (options: ConfirmDialogOptions, action: () => Promise<void>) => {
      setConfirmState({ options, action });
    },
    []
  );

  const handleConfirmExecute = useCallback(async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      await confirmState.action();
      setConfirmState(null);
    } catch (err) {
      addToast(
        'error',
        'Action failed',
        err instanceof Error ? err.message : 'Unable to complete the requested action.'
      );
    } finally {
      setConfirmBusy(false);
    }
  }, [confirmState, addToast]);

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsubscribe = initAuthListener((nextUser, accessToken) => {
      setUser(nextUser);
      setWorkspaceAccessToken(accessToken);
      setAuthReady(true);
      if (!nextUser) {
        setEnvironment('unassigned');
        setOrganization(null);
        setCurrentMember(null);
        setPortalClient(null);
        setPreviewClient(null);
        setGmailThreads([]);
        setCalendarEvents([]);
        setDriveFiles([]);
        setWhatsappStatus(null);
        initialWorkspaceSyncDoneRef.current = null;
      }
    });
    return () => unsubscribe();
  }, []);

  // Resolve internal member vs external client portal session
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setSessionLoading(true);
    resolveUserSession(user, orgId)
      .then(({ organization: org, member, portalClient: client }) => {
        if (cancelled) return;
        setOrganization(org);
        setCurrentMember(member);
        setPortalClient(client);
        if (member) {
          setEnvironment('internal');
        } else if (client) {
          setEnvironment('client');
        } else {
          setEnvironment('unassigned');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setAuthError(
          err instanceof Error ? err.message : 'Unable to resolve workspace permissions.'
        );
      })
      .finally(() => {
        if (!cancelled) setSessionLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, orgId]);

  // Real-time Firestore listeners (strictly gated by Auth + Role/Environment)
  useEffect(() => {
    if (!user || sessionLoading || environment === 'unassigned') return;

    const unsubscribers: Array<() => void> = [];

    // Shared organization document
    const orgPath = `organizations/${orgId}`;
    unsubscribers.push(
      onSnapshot(
        doc(db, orgPath),
        (snap) => {
          if (snap.exists()) {
            setOrganization({ id: snap.id, ...(snap.data() as Omit<Organization, 'id'>) });
          }
        },
        (err) => handleFirestoreError(err, OperationType.GET, orgPath)
      )
    );

    // Recipient-scoped notifications (valid for both internal & client portal)
    if (user.email) {
      const notifPath = `organizations/${orgId}/notifications`;
      unsubscribers.push(
        onSnapshot(
          query(collection(db, notifPath), where('recipientEmail', '==', user.email), limit(25)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<NotificationItem, 'id'>),
            }));
            setNotifications(sortByUpdatedDesc(list));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, notifPath)
        )
      );
    }

    if (environment === 'internal' && currentMember) {
      const membersPath = `organizations/${orgId}/members`;
      unsubscribers.push(
        onSnapshot(
          query(collection(db, membersPath), limit(50)),
          (snap) => {
            setMembers(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Member, 'id'>) }))
            );
          },
          (err) => handleFirestoreError(err, OperationType.LIST, membersPath)
        )
      );

      const clientsPath = `organizations/${orgId}/clients`;
      unsubscribers.push(
        onSnapshot(
          query(collection(db, clientsPath), limit(60)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<Client, 'id'>),
            }));
            setClients(sortByUpdatedDesc(list));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, clientsPath)
        )
      );

      const convPath = `organizations/${orgId}/conversations`;
      unsubscribers.push(
        onSnapshot(
          query(collection(db, convPath), limit(60)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<Conversation, 'id'>),
            }));
            setConversations(sortByUpdatedDesc(list));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, convPath)
        )
      );

      const meetingsPath = `organizations/${orgId}/meetings`;
      unsubscribers.push(
        onSnapshot(
          query(collection(db, meetingsPath), limit(60)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<Meeting, 'id'>),
            }));
            setMeetings(
              list.sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime())
            );
          },
          (err) => handleFirestoreError(err, OperationType.LIST, meetingsPath)
        )
      );

      const tasksPath = `organizations/${orgId}/tasks`;
      unsubscribers.push(
        onSnapshot(
          query(collection(db, tasksPath), limit(60)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<Task, 'id'>),
            }));
            setTasks(sortByUpdatedDesc(list));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, tasksPath)
        )
      );

      const docsPath = `organizations/${orgId}/documents`;
      unsubscribers.push(
        onSnapshot(
          query(collection(db, docsPath), limit(60)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<DocumentRecord, 'id'>),
            }));
            setDocuments(sortByUpdatedDesc(list));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, docsPath)
        )
      );

      const workflowsPath = `organizations/${orgId}/workflows`;
      unsubscribers.push(
        onSnapshot(
          query(collection(db, workflowsPath), limit(50)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<WorkflowRule, 'id'>),
            }));
            setWorkflows(sortByUpdatedDesc(list));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, workflowsPath)
        )
      );

      const runsPath = `organizations/${orgId}/workflowRuns`;
      unsubscribers.push(
        onSnapshot(
          query(collection(db, runsPath), limit(50)),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<WorkflowRun, 'id'>),
            }));
            setWorkflowRuns(sortByUpdatedDesc(list));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, runsPath)
        )
      );

      if (currentMember.role === 'super_admin' || currentMember.role === 'admin') {
        const auditPath = `organizations/${orgId}/auditLogs`;
        unsubscribers.push(
          onSnapshot(
            query(collection(db, auditPath), orderBy('createdAt', 'desc'), limit(50)),
            (snap) => {
              setAuditLogs(
                snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }))
              );
            },
            (err) => handleFirestoreError(err, OperationType.LIST, auditPath)
          )
        );
      } else {
        setAuditLogs([]);
      }
    } else if (environment === 'client' && portalClient && user.email) {
      // Strictly client-scoped queries matching Firestore Security Rules
      const convPath = `organizations/${orgId}/conversations`;
      unsubscribers.push(
        onSnapshot(
          query(
            collection(db, convPath),
            where('sharedWithClient', '==', true),
            where('clientEmail', '==', user.email),
            limit(30)
          ),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<Conversation, 'id'>),
            }));
            setConversations(sortByUpdatedDesc(list));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, convPath)
        )
      );

      const meetingsPath = `organizations/${orgId}/meetings`;
      unsubscribers.push(
        onSnapshot(
          query(
            collection(db, meetingsPath),
            where('sharedWithClient', '==', true),
            where('clientEmail', '==', user.email),
            limit(30)
          ),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<Meeting, 'id'>),
            }));
            setMeetings(
              list.sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime())
            );
          },
          (err) => handleFirestoreError(err, OperationType.LIST, meetingsPath)
        )
      );

      const tasksPath = `organizations/${orgId}/tasks`;
      unsubscribers.push(
        onSnapshot(
          query(
            collection(db, tasksPath),
            where('sharedWithClient', '==', true),
            where('clientEmail', '==', user.email),
            limit(30)
          ),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<Task, 'id'>),
            }));
            setTasks(sortByUpdatedDesc(list));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, tasksPath)
        )
      );

      const docsPath = `organizations/${orgId}/documents`;
      unsubscribers.push(
        onSnapshot(
          query(
            collection(db, docsPath),
            where('sharedWithClient', '==', true),
            where('clientEmail', '==', user.email),
            limit(30)
          ),
          (snap) => {
            const list = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<DocumentRecord, 'id'>),
            }));
            setDocuments(sortByUpdatedDesc(list));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, docsPath)
        )
      );
    }

    return () => {
      for (const unsub of unsubscribers) {
        unsub();
      }
    };
  }, [user, sessionLoading, environment, currentMember, portalClient, orgId]);

  // Auth handlers
  const handleSignIn = useCallback(async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const { user: signedInUser, accessToken } = await signInWithGoogleWorkspace();
      setUser(signedInUser);
      setWorkspaceAccessToken(accessToken);
      if (accessToken) {
        addToast(
          'success',
          'Google Workspace connected',
          'Gmail, Google Calendar, and Google Drive permissions are active.'
        );
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to sign in with Google Workspace.';
      setAuthError(message);
      addToast('error', 'Sign-in failed', message);
    } finally {
      setAuthLoading(false);
    }
  }, [addToast]);

  const handleSignOut = useCallback(async () => {
    try {
      await signOutUser();
      addToast('info', 'Signed out', 'Your session and Workspace access token have been cleared.');
    } catch (err) {
      addToast('error', 'Sign-out failed', err instanceof Error ? err.message : 'Please try again.');
    }
  }, [addToast]);

  // Live Google Workspace & Meta WhatsApp sync handlers
  const handleSyncGmail = useCallback(
    async (q?: string) => {
      if (!workspaceAccessToken) {
        addToast(
          'info',
          'Google Workspace token required',
          'Click Reconnect Google Workspace to load live Gmail threads.'
        );
        return;
      }
      const threads = await fetchGmailThreads(workspaceAccessToken, q, 18);
      setGmailThreads(threads);
    },
    [workspaceAccessToken, addToast]
  );

  const handleSyncCalendar = useCallback(async () => {
    if (!workspaceAccessToken) {
      addToast(
        'info',
        'Google Workspace token required',
        'Click Reconnect Google Workspace to sync Google Calendar.'
      );
      return;
    }
    const events = await fetchCalendarEvents(workspaceAccessToken, 20);
    setCalendarEvents(events);
  }, [workspaceAccessToken, addToast]);

  const handleSyncDrive = useCallback(
    async (q?: string) => {
      if (!workspaceAccessToken) {
        addToast(
          'info',
          'Google Workspace token required',
          'Click Reconnect Google Workspace to browse Google Drive.'
        );
        return;
      }
      const files = await fetchDriveFiles(workspaceAccessToken, q);
      setDriveFiles(files);
    },
    [workspaceAccessToken, addToast]
  );

  const handleRefreshWhatsAppStatus = useCallback(async () => {
    if (!user) return;
    try {
      const idToken = await user.getIdToken();
      const status = await fetchWhatsAppStatus(idToken);
      setWhatsappStatus(status);
    } catch (err) {
      console.error('WhatsApp status check failed:', err);
    }
  }, [user]);

  const handleSyncWhatsAppEvents = useCallback(async () => {
    if (!user) return;
    const idToken = await user.getIdToken();
    const { events } = await fetchWhatsAppEvents(idToken);
    const incomingMessages = events.filter((ev) => ev.type === 'message' && ev.text);
    const existingExternalIds = new Set(
      conversationsRef.current
        .map((c) => c.externalThreadId)
        .filter((id): id is string => Boolean(id))
    );

    let importedCount = 0;
    for (const ev of incomingMessages) {
      const extId = ev.messageId || ev.id;
      if (existingExternalIds.has(extId)) continue;
      const senderName = ev.contactName || ev.from || 'WhatsApp Contact';
      await createConversationWithMessage(
        orgId,
        {
          channel: 'whatsapp',
          externalThreadId: extId,
          clientName: senderName,
          subject: `WhatsApp message from ${senderName}`,
          preview: ev.text || '',
          priority: 'medium',
          status: 'waiting_team',
          unread: true,
          important: false,
          sharedWithClient: false,
          lastInteractionAt: ev.timestamp || new Date().toISOString(),
        },
        {
          direction: 'inbound',
          senderName,
          senderAddress: ev.from,
          body: ev.text || '',
          deliveryStatus: 'received',
          authorUid: user.uid,
        }
      );
      importedCount += 1;
    }

    if (importedCount > 0) {
      addToast(
        'success',
        `Imported ${importedCount} WhatsApp message${importedCount === 1 ? '' : 's'}`,
        'Incoming Meta webhook events were added to your Unified Inbox.'
      );
    } else {
      addToast(
        'info',
        'No new WhatsApp webhook messages',
        whatsappStatus?.connected
          ? 'All received webhook events are already synced.'
          : 'Configure Meta WhatsApp Business API secrets in Settings to receive live webhook messages.'
      );
    }
  }, [user, orgId, addToast, whatsappStatus]);

  // Initial sync of WhatsApp status for internal users
  useEffect(() => {
    if (!user || environment !== 'internal') return;
    void handleRefreshWhatsAppStatus();
  }, [user, environment, handleRefreshWhatsAppStatus]);

  // Auto-sync live Gmail, Calendar, and Drive once when Workspace token is obtained
  useEffect(() => {
    if (!user || environment !== 'internal' || !workspaceAccessToken) return;
    if (initialWorkspaceSyncDoneRef.current === workspaceAccessToken) return;
    initialWorkspaceSyncDoneRef.current = workspaceAccessToken;

    let cancelled = false;
    setWorkspaceSyncing(true);
    Promise.allSettled([
      fetchGmailThreads(workspaceAccessToken, undefined, 15),
      fetchCalendarEvents(workspaceAccessToken, 20),
      fetchDriveFiles(workspaceAccessToken),
    ])
      .then(([gmailRes, calRes, driveRes]) => {
        if (cancelled) return;
        if (gmailRes.status === 'fulfilled') setGmailThreads(gmailRes.value);
        if (calRes.status === 'fulfilled') setCalendarEvents(calRes.value);
        if (driveRes.status === 'fulfilled') setDriveFiles(driveRes.value);
      })
      .finally(() => {
        if (!cancelled) setWorkspaceSyncing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, environment, workspaceAccessToken]);

  const handleAudit = useCallback(
    (action: string, resourceType: string, resourceId: string, details: string) => {
      if (!user || !currentMember) return;
      void recordAuditLog(orgId, user, currentMember.role, action, resourceType, resourceId, details);
    },
    [orgId, user, currentMember]
  );

  const handleNavigate = useCallback((view: WorkspaceView, presetFilter?: string) => {
    setActiveView(view);
    if (view === 'inbox') {
      setInboxPresetFilter(presetFilter);
    } else if (view === 'tasks') {
      setTasksPresetFilter(presetFilter);
    }
    setMobileNavOpen(false);
  }, []);

  const handleLoadSampleData = useCallback(async () => {
    if (!user) return;
    try {
      await loadSampleWorkspaceData(orgId, user);
      handleAudit(
        'workspace.sample_data_loaded',
        'organization',
        orgId,
        'Loaded starter clients, conversations, meetings, tasks, documents, and workflow rules.'
      );
      addToast(
        'success',
        'Sample workspace data loaded',
        'Starter clients, inbox threads, meetings, deliverables, and automations are ready.'
      );
    } catch (err) {
      addToast(
        'error',
        'Failed to load sample data',
        err instanceof Error ? err.message : 'Unable to seed sample workspace records.'
      );
    }
  }, [orgId, user, handleAudit, addToast]);

  const handleGenerateBriefing = useCallback(
    async (snapshot: Record<string, unknown>): Promise<DailyBriefing> => {
      if (!user) throw new Error('You must be signed in to generate an AI briefing.');
      const idToken = await user.getIdToken();
      const { briefing } = await requestDailyBriefing(idToken, snapshot);
      handleAudit(
        'ai.daily_briefing_generated',
        'dashboard',
        orgId,
        'Generated executive AI daily operational briefing.'
      );
      return briefing;
    },
    [user, orgId, handleAudit]
  );

  const handleMarkNotificationRead = useCallback(
    async (notificationId: string) => {
      const path = `organizations/${orgId}/notifications/${notificationId}`;
      try {
        await updateDoc(doc(db, path), { read: true });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [orgId]
  );

  const unreadNotificationCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const inboxUnreadCount = useMemo(
    () =>
      conversations.filter((c) => c.unread && c.status !== 'archived').length +
      gmailThreads.filter((t) => t.unread).length,
    [conversations, gmailThreads]
  );

  const pendingApprovalsCount = useMemo(
    () => tasks.filter((t) => t.approvalStatus === 'pending').length,
    [tasks]
  );

  // Admin preview of External Client Portal (strictly filters to client-shared records)
  const previewScopedData = useMemo(() => {
    if (!previewClient) return null;
    const matchEmail = (email?: string) => {
      if (!email) return false;
      const normalized = email.toLowerCase();
      return (
        normalized === previewClient.email.toLowerCase() ||
        (previewClient.portalEmail && normalized === previewClient.portalEmail.toLowerCase())
      );
    };
    return {
      conversations: conversations.filter(
        (c) => c.sharedWithClient && (c.clientId === previewClient.id || matchEmail(c.clientEmail))
      ),
      meetings: meetings.filter(
        (m) => m.sharedWithClient && (m.clientId === previewClient.id || matchEmail(m.clientEmail))
      ),
      tasks: tasks.filter(
        (t) => t.sharedWithClient && (t.clientId === previewClient.id || matchEmail(t.clientEmail))
      ),
      documents: documents.filter(
        (d) => d.sharedWithClient && (d.clientId === previewClient.id || matchEmail(d.clientEmail))
      ),
      notifications: notifications.filter((n) => matchEmail(n.recipientEmail)),
    };
  }, [previewClient, conversations, meetings, tasks, documents, notifications]);

  // 1. Auth bootstrapping state
  if (!authReady || (user && sessionLoading)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-slate-700 dark:bg-[#08101D] dark:text-slate-200">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-300 border-t-blue-600 dark:border-slate-700 dark:border-t-cyan-400" />
          <p className="text-sm font-medium">Loading WorkFlow AI workspace...</p>
        </div>
      </div>
    );
  }

  // 2. Signed-out landing / Google Workspace sign-in screen
  if (!user) {
    return (
      <>
        <LoginScreen
          onSignIn={handleSignIn}
          loading={authLoading}
          errorMessage={authError}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((prev) => !prev)}
        />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  // 3. Unassigned account gate (neither internal member nor invited external client)
  if (environment === 'unassigned') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 dark:bg-[#08101D]">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0F1D32]">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <h1 className="mt-4 font-display text-lg font-semibold text-slate-900 dark:text-white">
            Workspace Invitation Required
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Signed in as <span className="font-mono text-slate-900 dark:text-slate-100">{user.email}</span>.
            This account has not been added to the internal team directory or invited to the External Client Portal yet.
          </p>
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
            Ask your organization Administrator to grant your role in Settings or enable External Client Portal access on your client profile.
          </p>
          <div className="mt-6 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-[#0B192C] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <LogOut className="h-4 w-4" />
              Sign Out
            </button>
          </div>
        </div>
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </div>
    );
  }

  // 4. External Client Portal environment (database-isolated)
  if (environment === 'client' && portalClient) {
    return (
      <>
        <ClientPortalView
          orgId={orgId}
          user={user}
          organization={organization}
          client={portalClient}
          conversations={conversations}
          meetings={meetings}
          tasks={tasks}
          documents={documents}
          notifications={notifications}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((prev) => !prev)}
          onSignOut={handleSignOut}
          onToast={addToast}
        />
        <ConfirmModal
          options={confirmState?.options || null}
          onConfirm={handleConfirmExecute}
          onCancel={() => !confirmBusy && setConfirmState(null)}
          busy={confirmBusy}
        />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  // 5. Internal Admin/Team previewing External Client Portal
  if (previewClient && previewScopedData) {
    return (
      <>
        <ClientPortalView
          orgId={orgId}
          user={user}
          organization={organization}
          client={previewClient}
          conversations={previewScopedData.conversations}
          meetings={previewScopedData.meetings}
          tasks={previewScopedData.tasks}
          documents={previewScopedData.documents}
          notifications={previewScopedData.notifications}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((prev) => !prev)}
          onSignOut={handleSignOut}
          isPreviewMode
          onExitPreview={() => setPreviewClient(null)}
          onToast={addToast}
        />
        <ConfirmModal
          options={confirmState?.options || null}
          onConfirm={handleConfirmExecute}
          onCancel={() => !confirmBusy && setConfirmState(null)}
          busy={confirmBusy}
        />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  // 6. Internal Team Workspace (Desktop-first fixed 248px sidebar + contextual header)
  const role: InternalRole = currentMember?.role || 'team_member';

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#0B192C] text-slate-200">
      <div className="flex h-16 items-center justify-between border-b border-white/10 px-5">
        <div className="min-w-0">
          <div className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap">
            WorkFlow AI
          </div>
          <div className="truncate text-[11px] text-slate-400">
            {organization?.name || 'Operations Workspace'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Workspace navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          const count =
            item.id === 'inbox'
              ? inboxUnreadCount
              : item.id === 'tasks'
                ? pendingApprovalsCount
                : 0;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavigate(item.id)}
              className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-blue-600/20 text-white ring-1 ring-inset ring-cyan-400/30'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-cyan-400' : 'text-slate-400'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </span>
              {count > 0 && (
                <span className="font-mono text-xs font-medium tabular-nums text-cyan-300">
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="border-t border-white/10 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-white">
              {currentMember?.displayName || user.displayName || user.email}
            </p>
            <p className="truncate text-xs text-slate-400">{formatRoleLabel(role)}</p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="shrink-0 rounded-md p-2 text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#08101D] dark:text-slate-100">
      {/* Desktop fixed left sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] border-r border-slate-200 dark:border-slate-800 lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile / tablet slide-over sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 w-[264px] max-w-[85vw]">{sidebarContent}</aside>
        </div>
      )}

      {/* Main workspace area */}
      <div className="flex min-h-screen flex-col lg:pl-[248px]">
        {/* Contextual top header bar */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-sm sm:px-6 dark:border-slate-800 dark:bg-[#0B1526]/95">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 lg:hidden dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-slate-400 sm:inline">WorkFlow AI</span>
              <span className="hidden text-slate-300 sm:inline dark:text-slate-600">/</span>
              <h1 className="truncate font-display text-base font-semibold text-slate-900 dark:text-white">
                {getViewTitle(activeView)}
              </h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            {workspaceAccessToken ? (
              <button
                type="button"
                onClick={async () => {
                  setWorkspaceSyncing(true);
                  try {
                    await Promise.allSettled([
                      handleSyncGmail(),
                      handleSyncCalendar(),
                      handleSyncDrive(),
                    ]);
                    addToast(
                      'success',
                      'Workspace synced',
                      'Gmail, Google Calendar, and Google Drive are up to date.'
                    );
                  } finally {
                    setWorkspaceSyncing(false);
                  }
                }}
                disabled={workspaceSyncing}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${workspaceSyncing ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">
                  {workspaceSyncing ? 'Syncing Workspace...' : 'Sync Workspace'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                disabled={authLoading}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0B192C] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#162C4A] dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                Reconnect Google Workspace
              </button>
            )}

            {/* Notifications popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotificationsOpen((prev) => !prev)}
                className="relative rounded-lg border border-slate-200 p-2 text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadNotificationCount > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 font-mono text-[10px] font-semibold text-white">
                    {unreadNotificationCount}
                  </span>
                )}
              </button>

              {notificationsOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-[#0F1D32]">
                  <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      Notifications
                    </span>
                    <span className="font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                      {unreadNotificationCount} unread
                    </span>
                  </div>
                  <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                    {notifications.length === 0 ? (
                      <div className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                        No notifications yet.
                      </div>
                    ) : (
                      notifications.map((item) => (
                        <div
                          key={item.id}
                          className={`px-4 py-3 text-left ${
                            item.read ? 'opacity-70' : 'bg-blue-50/40 dark:bg-blue-950/20'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {item.title}
                            </p>
                            {!item.read && (
                              <button
                                type="button"
                                onClick={() => void handleMarkNotificationRead(item.id)}
                                className="shrink-0 text-[11px] font-medium text-blue-600 hover:underline dark:text-cyan-400"
                              >
                                Mark read
                              </button>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                            {item.body}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Light / Dark mode toggle */}
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              title={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Active module content */}
        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-[1440px]">
            {activeView === 'dashboard' && (
              <DashboardView
                organization={organization}
                role={role}
                clients={clients}
                conversations={conversations}
                gmailThreads={gmailThreads}
                meetings={meetings}
                tasks={tasks}
                documents={documents}
                workflows={workflows}
                workflowRuns={workflowRuns}
                workspaceConnected={Boolean(workspaceAccessToken)}
                onConnectWorkspace={handleSignIn}
                onNavigate={handleNavigate}
                onLoadSampleData={handleLoadSampleData}
                onGenerateBriefing={handleGenerateBriefing}
              />
            )}

            {activeView === 'inbox' && (
              <InboxView
                orgId={orgId}
                user={user}
                clients={clients}
                members={members}
                conversations={conversations}
                gmailThreads={gmailThreads}
                workspaceAccessToken={workspaceAccessToken}
                whatsappStatus={whatsappStatus}
                presetFilter={inboxPresetFilter}
                onSyncGmail={handleSyncGmail}
                onSyncWhatsAppEvents={handleSyncWhatsAppEvents}
                onReconnectWorkspace={handleSignIn}
                onGoToSettings={() => handleNavigate('settings')}
                onConfirm={requestConfirm}
                onToast={addToast}
                onAudit={handleAudit}
              />
            )}

            {activeView === 'clients' && (
              <ClientsView
                orgId={orgId}
                user={user}
                role={role}
                clients={clients}
                members={members}
                conversations={conversations}
                meetings={meetings}
                tasks={tasks}
                documents={documents}
                onPreviewPortal={(client) => setPreviewClient(client)}
                onConfirm={requestConfirm}
                onToast={addToast}
                onAudit={handleAudit}
              />
            )}

            {activeView === 'meetings' && (
              <MeetingsView
                orgId={orgId}
                user={user}
                clients={clients}
                meetings={meetings}
                calendarEvents={calendarEvents}
                workspaceAccessToken={workspaceAccessToken}
                onSyncCalendar={handleSyncCalendar}
                onReconnectWorkspace={handleSignIn}
                onConfirm={requestConfirm}
                onToast={addToast}
                onAudit={handleAudit}
              />
            )}

            {activeView === 'tasks' && (
              <TasksView
                orgId={orgId}
                user={user}
                role={role}
                clients={clients}
                members={members}
                tasks={tasks}
                presetFilter={tasksPresetFilter}
                onConfirm={requestConfirm}
                onToast={addToast}
                onAudit={handleAudit}
              />
            )}

            {activeView === 'documents' && (
              <DocumentsView
                orgId={orgId}
                user={user}
                clients={clients}
                documents={documents}
                driveFiles={driveFiles}
                workspaceAccessToken={workspaceAccessToken}
                onSyncDrive={handleSyncDrive}
                onReconnectWorkspace={handleSignIn}
                onConfirm={requestConfirm}
                onToast={addToast}
                onAudit={handleAudit}
              />
            )}

            {activeView === 'automations' && (
              <AutomationsView
                orgId={orgId}
                user={user}
                role={role}
                workflows={workflows}
                workflowRuns={workflowRuns}
                auditLogs={auditLogs}
                onConfirm={requestConfirm}
                onToast={addToast}
                onAudit={handleAudit}
              />
            )}

            {activeView === 'settings' && (
              <SettingsView
                orgId={orgId}
                user={user}
                role={role}
                organization={organization}
                members={members}
                workspaceConnected={Boolean(workspaceAccessToken)}
                whatsappStatus={whatsappStatus}
                onReconnectWorkspace={handleSignIn}
                onRefreshWhatsAppStatus={handleRefreshWhatsAppStatus}
                onToast={addToast}
                onAudit={handleAudit}
              />
            )}
          </div>
        </main>
      </div>

      <ConfirmModal
        options={confirmState?.options || null}
        onConfirm={handleConfirmExecute}
        onCancel={() => !confirmBusy && setConfirmState(null)}
        busy={confirmBusy}
      />
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
