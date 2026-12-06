import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  CheckSquare,
  Database,
  FileText,
  Inbox,
  RefreshCw,
  Sparkles,
  Users,
  Workflow,
} from 'lucide-react';
import type {
  Client,
  Conversation,
  DailyBriefing,
  DocumentRecord,
  GmailThreadSummary,
  InternalRole,
  Meeting,
  Organization,
  Task,
  WorkflowRule,
  WorkflowRun,
  WorkspaceView,
} from '../types/workflow';

interface DashboardViewProps {
  organization: Organization | null;
  role: InternalRole;
  clients: Client[];
  conversations: Conversation[];
  gmailThreads: GmailThreadSummary[];
  meetings: Meeting[];
  tasks: Task[];
  documents: DocumentRecord[];
  workflows: WorkflowRule[];
  workflowRuns: WorkflowRun[];
  workspaceConnected: boolean;
  onConnectWorkspace: () => void;
  onNavigate: (view: WorkspaceView, presetFilter?: string) => void;
  onLoadSampleData: () => Promise<void>;
  onGenerateBriefing: (snapshot: Record<string, unknown>) => Promise<DailyBriefing>;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  organization,
  role,
  clients,
  conversations,
  gmailThreads,
  meetings,
  tasks,
  documents,
  workflows,
  workflowRuns,
  workspaceConnected,
  onConnectWorkspace,
  onNavigate,
  onLoadSampleData,
  onGenerateBriefing,
}) => {
  const [briefing, setBriefing] = useState<DailyBriefing | null>(null);
  const [briefingTime, setBriefingTime] = useState<string | null>(null);
  const [briefingLoading, setBriefingLoading] = useState(false);
  const [briefingError, setBriefingError] = useState<string | null>(null);
  const [loadingSample, setLoadingSample] = useState(false);

  const todayDateStr = new Date().toISOString().slice(0, 10);

  const metrics = useMemo(() => {
    const gmailConvCount = conversations.filter((c) => c.channel === 'gmail').length;
    const totalIncomingEmails = Math.max(gmailThreads.length, gmailConvCount);
    const unreadEmails =
      gmailThreads.filter((t) => t.unread).length +
      conversations.filter((c) => c.channel === 'gmail' && c.unread && !c.externalThreadId).length;
    const unreadWhatsapp = conversations.filter((c) => c.channel === 'whatsapp' && c.unread).length;
    const importantConversations =
      conversations.filter((c) => c.important).length +
      gmailThreads.filter((t) => t.important).length;
    const pendingClientResponses = conversations.filter((c) => c.status === 'waiting_client').length;
    const urgentCommunication = conversations.filter(
      (c) => c.priority === 'urgent' || c.status === 'waiting_team'
    ).length;

    const activeClients = clients.filter((c) => c.status === 'active').length;
    const newInquiries = clients.filter((c) => c.status === 'inquiry').length;
    const clientsFollowUp = clients.filter((c) => c.status === 'follow_up').length;
    const recentlyContacted = clients.filter((c) => {
      if (!c.lastInteractionAt) return false;
      const diff = Date.now() - new Date(c.lastInteractionAt).getTime();
      return diff <= 7 * 24 * 60 * 60 * 1000;
    }).length;

    const overdueTasks = tasks.filter(
      (t) => t.status !== 'completed' && Boolean(t.dueDate) && (t.dueDate || '') < todayDateStr
    );
    const clientsWithOverdue = new Set(overdueTasks.map((t) => t.clientId).filter(Boolean)).size;

    const openTasks = tasks.filter((t) => t.status !== 'completed').length;
    const tasksDueToday = tasks.filter(
      (t) => t.status !== 'completed' && t.dueDate === todayDateStr
    ).length;
    const tasksAwaitingApproval = tasks.filter(
      (t) => t.status === 'awaiting_approval' || t.approvalStatus === 'pending'
    ).length;
    const completedTasks = tasks.filter((t) => t.status === 'completed').length;

    const todaysMeetings = meetings.filter(
      (m) => m.status !== 'cancelled' && m.startAt.slice(0, 10) === todayDateStr
    );
    const upcomingMeetings = meetings.filter(
      (m) => m.status === 'scheduled' && m.startAt.slice(0, 10) >= todayDateStr
    );
    const prepMeetings = meetings.filter((m) => m.status === 'scheduled' && m.prepRequired);
    const awaitingSummaryMeetings = meetings.filter(
      (m) => m.status === 'completed' && !m.clientSafeSummary
    );
    const meetingActionItems = tasks.filter(
      (t) => t.sourceType === 'meeting' && t.status !== 'completed'
    ).length;

    const docsAwaitingApproval = documents.filter(
      (d) => d.status === 'awaiting_client_approval'
    ).length;
    const missingClientDocs = documents.filter((d) => d.status === 'missing_requested').length;
    const campaignFolders = new Set(documents.map((d) => d.campaignFolder).filter(Boolean)).size;

    const activeWorkflows = workflows.filter((w) => w.enabled).length;
    const completedRuns = workflowRuns.filter((r) => r.status === 'completed').length;
    const failedRuns = workflowRuns.filter((r) => r.status === 'failed').length;
    const pendingWorkflowApprovals = workflowRuns.filter(
      (r) => r.status === 'pending_approval'
    ).length;

    return {
      totalIncomingEmails,
      unreadEmails,
      unreadWhatsapp,
      importantConversations,
      pendingClientResponses,
      urgentCommunication,
      activeClients,
      newInquiries,
      clientsFollowUp,
      recentlyContacted,
      clientsWithOverdue,
      openTasks,
      tasksDueToday,
      overdueTasksCount: overdueTasks.length,
      tasksAwaitingApproval,
      completedTasks,
      todaysMeetingsCount: todaysMeetings.length,
      upcomingMeetingsCount: upcomingMeetings.length,
      prepMeetingsCount: prepMeetings.length,
      awaitingSummaryCount: awaitingSummaryMeetings.length,
      meetingActionItems,
      recentFilesCount: documents.length,
      docsAwaitingApproval,
      missingClientDocs,
      campaignFolders,
      activeWorkflows,
      completedRuns,
      failedRuns,
      pendingWorkflowApprovals,
      overdueTasksList: overdueTasks,
      todaysMeetingsList: todaysMeetings,
    };
  }, [clients, conversations, documents, gmailThreads, meetings, tasks, todayDateStr, workflowRuns, workflows]);

  const handleRunBriefing = async () => {
    setBriefingLoading(true);
    setBriefingError(null);
    try {
      const snapshot = {
        organizationName: organization?.name || 'WorkFlow AI',
        metrics: {
          unreadEmails: metrics.unreadEmails,
          unreadWhatsapp: metrics.unreadWhatsapp,
          urgentCommunication: metrics.urgentCommunication,
          activeClients: metrics.activeClients,
          openTasks: metrics.openTasks,
          overdueTasks: metrics.overdueTasksCount,
          todaysMeetings: metrics.todaysMeetingsCount,
          pendingApprovals: metrics.tasksAwaitingApproval + metrics.pendingWorkflowApprovals,
        },
        waitingConversations: conversations
          .filter((c) => c.status === 'waiting_team' || c.priority === 'urgent')
          .slice(0, 6)
          .map((c) => ({
            client: c.clientName,
            company: c.companyName,
            channel: c.channel,
            subject: c.subject,
            priority: c.priority,
            pendingAction: c.pendingAction,
          })),
        todaysMeetings: metrics.todaysMeetingsList.map((m) => ({
          title: m.title,
          client: m.clientName,
          startAt: m.startAt,
          prepRequired: m.prepRequired,
        })),
        urgentTasks: metrics.overdueTasksList.slice(0, 6).map((t) => ({
          title: t.title,
          client: t.clientName,
          dueDate: t.dueDate,
          assignee: t.assigneeName,
          priority: t.priority,
        })),
        pendingApprovals: [
          ...tasks
            .filter((t) => t.approvalStatus === 'pending')
            .map((t) => `Task approval: ${t.title} (${t.clientName || 'Internal'})`),
          ...documents
            .filter((d) => d.status === 'awaiting_client_approval')
            .map((d) => `Document approval: ${d.name} (${d.clientName || d.campaignFolder})`),
          ...workflowRuns
            .filter((r) => r.status === 'pending_approval')
            .map((r) => `Workflow approval: ${r.workflowName} — ${r.summary}`),
        ],
      };
      const result = await onGenerateBriefing(snapshot);
      setBriefing(result);
      setBriefingTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    } catch (err) {
      setBriefingError(err instanceof Error ? err.message : 'Unable to generate daily briefing.');
    } finally {
      setBriefingLoading(false);
    }
  };

  const handleSampleClick = async () => {
    setLoadingSample(true);
    try {
      await onLoadSampleData();
    } finally {
      setLoadingSample(false);
    }
  };

  const isFreshEmpty =
    clients.length === 0 &&
    conversations.length === 0 &&
    tasks.length === 0 &&
    meetings.length === 0;

  return (
    <div className="space-y-8">
      {/* First-run onboarding strip for clean Super Admin start */}
      {isFreshEmpty && !organization?.sampleDataLoaded && role === 'super_admin' && (
        <div className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center dark:border-slate-800 dark:bg-[#0F1D32]">
          <div>
            <h2 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
              Your WorkFlow AI workspace is ready
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
              Start by syncing Gmail, Google Calendar, and Drive, adding your first client, or
              loading a curated sample dataset to explore Client 360 and approvals immediately.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleSampleClick}
              disabled={loadingSample}
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-[#0B192C] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#162C4A] disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Database className="h-4 w-4 text-cyan-400 dark:text-white" />
              {loadingSample ? 'Loading Sample Data...' : 'Load Sample Data'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('clients')}
              className="whitespace-nowrap rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Add First Client
            </button>
          </div>
        </div>
      )}

      {/* AI Daily Briefing Focal Anchor */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0F1D32]">
        <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-center dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-cyan-700 dark:text-cyan-400">
              <Sparkles className="h-3.5 w-3.5" />
              <span>AI Daily Briefing</span>
              {briefingTime && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Updated {briefingTime}
                  </span>
                </>
              )}
            </div>
            <h2 className="mt-1 font-display text-xl font-semibold text-[#0B192C] dark:text-white">
              {briefing ? briefing.headline : 'Daily Operations Command Summary'}
            </h2>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {!workspaceConnected && (
              <button
                type="button"
                onClick={onConnectWorkspace}
                className="whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Reconnect Google Workspace
              </button>
            )}
            <button
              type="button"
              onClick={handleRunBriefing}
              disabled={briefingLoading}
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${briefingLoading ? 'animate-spin' : ''}`} />
              {briefingLoading ? 'Synthesizing Briefing...' : briefing ? 'Refresh Briefing' : 'Generate AI Briefing'}
            </button>
          </div>
        </div>

        {briefingError && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            {briefingError}
          </div>
        )}

        {briefing ? (
          <div className="mt-5 space-y-6">
            <p className="max-w-4xl text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              {briefing.executiveSummary}
            </p>
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
              <BriefingColumn title="Priority Communications" items={briefing.priorityCommunications} />
              <BriefingColumn title="Today’s Meetings" items={briefing.meetingPrep} />
              <BriefingColumn title="Deadlines & Overdue" items={briefing.deadlinesAndActions} />
              <BriefingColumn title="Pending Approvals" items={briefing.pendingApprovals} />
            </div>
            {briefing.recommendedNextSteps.length > 0 && (
              <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Recommended First Actions
                </p>
                <ol className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-3">
                  {briefing.recommendedNextSteps.map((step, i) => (
                    <li
                      key={i}
                      className="text-sm leading-relaxed text-slate-700 dark:text-slate-200"
                    >
                      <span className="mr-1.5 font-mono text-xs font-semibold text-cyan-700 dark:text-cyan-400">
                        0{i + 1}.
                      </span>
                      {step}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <p className="max-w-3xl text-sm text-slate-600 dark:text-slate-400">
              Click <strong>Generate AI Briefing</strong> to analyze live client threads, waiting
              responses, today’s calendar schedule, overdue tasks, and pending approvals using
              Gemini.
            </p>
            <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              <span>{metrics.urgentCommunication} urgent threads</span>
              <span aria-hidden="true">·</span>
              <span>{metrics.overdueTasksCount} overdue tasks</span>
              <span aria-hidden="true">·</span>
              <span>{metrics.todaysMeetingsCount} meetings today</span>
            </div>
          </div>
        )}
      </section>

      {/* Six Real-Data Operational Overview Bands */}
      <section className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
        {/* 1. Communication Overview */}
        <OverviewSection
          icon={<Inbox className="h-4 w-4 text-blue-600 dark:text-cyan-400" />}
          title="Communication Overview"
          actionLabel="Open Inbox"
          onAction={() => onNavigate('inbox')}
          rows={[
            { label: 'Total incoming emails', value: metrics.totalIncomingEmails, onClick: () => onNavigate('inbox', 'gmail') },
            { label: 'Unread emails', value: metrics.unreadEmails, accent: metrics.unreadEmails > 0 ? 'info' : 'neutral', onClick: () => onNavigate('inbox', 'unread') },
            { label: 'Unread WhatsApp messages', value: metrics.unreadWhatsapp, onClick: () => onNavigate('inbox', 'whatsapp') },
            { label: 'Important conversations', value: metrics.importantConversations, onClick: () => onNavigate('inbox', 'important') },
            { label: 'Pending client responses', value: metrics.pendingClientResponses, onClick: () => onNavigate('inbox', 'waiting_client') },
            { label: 'Urgent communication', value: metrics.urgentCommunication, accent: metrics.urgentCommunication > 0 ? 'danger' : 'neutral', onClick: () => onNavigate('inbox', 'urgent') },
          ]}
        />

        {/* 2. Client Overview */}
        <OverviewSection
          icon={<Users className="h-4 w-4 text-blue-600 dark:text-cyan-400" />}
          title="Client Overview"
          actionLabel="View Clients"
          onAction={() => onNavigate('clients')}
          rows={[
            { label: 'Total active clients', value: metrics.activeClients, accent: 'success' },
            { label: 'New client inquiries', value: metrics.newInquiries },
            { label: 'Clients requiring follow-up', value: metrics.clientsFollowUp, accent: metrics.clientsFollowUp > 0 ? 'warning' : 'neutral' },
            { label: 'Recently contacted (7d)', value: metrics.recentlyContacted },
            { label: 'Clients with overdue commitments', value: metrics.clientsWithOverdue, accent: metrics.clientsWithOverdue > 0 ? 'danger' : 'neutral' },
          ]}
        />

        {/* 3. Task Overview */}
        <OverviewSection
          icon={<CheckSquare className="h-4 w-4 text-blue-600 dark:text-cyan-400" />}
          title="Task Overview"
          actionLabel="Manage Tasks"
          onAction={() => onNavigate('tasks')}
          rows={[
            { label: 'Total open tasks', value: metrics.openTasks },
            { label: 'Tasks due today', value: metrics.tasksDueToday, accent: metrics.tasksDueToday > 0 ? 'warning' : 'neutral' },
            { label: 'Overdue tasks', value: metrics.overdueTasksCount, accent: metrics.overdueTasksCount > 0 ? 'danger' : 'neutral', onClick: () => onNavigate('tasks', 'overdue') },
            { label: 'Tasks awaiting approval', value: metrics.tasksAwaitingApproval, accent: metrics.tasksAwaitingApproval > 0 ? 'warning' : 'neutral', onClick: () => onNavigate('tasks', 'awaiting_approval') },
            { label: 'Completed tasks', value: metrics.completedTasks, accent: 'success' },
          ]}
        />

        {/* 4. Meeting Overview */}
        <OverviewSection
          icon={<Calendar className="h-4 w-4 text-blue-600 dark:text-cyan-400" />}
          title="Meeting Overview"
          actionLabel="Open Calendar"
          onAction={() => onNavigate('meetings')}
          rows={[
            { label: "Today's meetings", value: metrics.todaysMeetingsCount, accent: metrics.todaysMeetingsCount > 0 ? 'info' : 'neutral' },
            { label: 'Upcoming meetings', value: metrics.upcomingMeetingsCount },
            { label: 'Meetings requiring preparation', value: metrics.prepMeetingsCount, accent: metrics.prepMeetingsCount > 0 ? 'warning' : 'neutral' },
            { label: 'Meetings awaiting summaries', value: metrics.awaitingSummaryCount },
            { label: 'Outstanding meeting action items', value: metrics.meetingActionItems },
          ]}
        />

        {/* 5. Document Overview */}
        <OverviewSection
          icon={<FileText className="h-4 w-4 text-blue-600 dark:text-cyan-400" />}
          title="Document Overview"
          actionLabel="Drive Hub"
          onAction={() => onNavigate('documents')}
          rows={[
            { label: 'Tracked campaign files', value: metrics.recentFilesCount },
            { label: 'Documents awaiting client approval', value: metrics.docsAwaitingApproval, accent: metrics.docsAwaitingApproval > 0 ? 'warning' : 'neutral' },
            { label: 'Missing client documents', value: metrics.missingClientDocs, accent: metrics.missingClientDocs > 0 ? 'danger' : 'neutral' },
            { label: 'Active campaign folders', value: metrics.campaignFolders },
          ]}
        />

        {/* 6. Automation Overview */}
        <OverviewSection
          icon={<Workflow className="h-4 w-4 text-blue-600 dark:text-cyan-400" />}
          title="Automation Overview"
          actionLabel="Automations"
          onAction={() => onNavigate('automations')}
          rows={[
            { label: 'Active workflows', value: metrics.activeWorkflows, accent: 'success' },
            { label: 'Completed workflow runs', value: metrics.completedRuns },
            { label: 'Failed workflow runs', value: metrics.failedRuns, accent: metrics.failedRuns > 0 ? 'danger' : 'neutral' },
            { label: 'Pending human approvals', value: metrics.pendingWorkflowApprovals, accent: metrics.pendingWorkflowApprovals > 0 ? 'warning' : 'neutral' },
          ]}
        />
      </section>

      {/* Immediate Attention Tables (Clients waiting + Upcoming commitments) */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0F1D32]">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <h3 className="font-display text-sm font-semibold text-[#0B192C] dark:text-white">
              Clients Waiting for Response
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('inbox', 'waiting_team')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-cyan-400"
            >
              View all <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {conversations.filter((c) => c.status === 'waiting_team' || c.unread).slice(0, 5)
              .length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No conversations waiting on the internal team right now.
              </p>
            ) : (
              conversations
                .filter((c) => c.status === 'waiting_team' || c.unread)
                .slice(0, 5)
                .map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onNavigate('inbox')}
                    className="flex w-full items-start justify-between gap-4 px-5 py-3.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                        {c.subject}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                        {c.clientName}
                        {c.companyName ? ` · ${c.companyName}` : ''} · {c.channel.toUpperCase()}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 text-xs font-medium capitalize ${
                        c.priority === 'urgent'
                          ? 'text-red-600 dark:text-red-400'
                          : c.priority === 'high'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {c.priority}
                    </span>
                  </button>
                ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0F1D32]">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
            <h3 className="font-display text-sm font-semibold text-[#0B192C] dark:text-white">
              Overdue & Pending Approval Tasks
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-cyan-400"
            >
              View board <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {tasks
              .filter(
                (t) =>
                  t.status !== 'completed' &&
                  (t.approvalStatus === 'pending' || (t.dueDate && t.dueDate < todayDateStr))
              )
              .slice(0, 5).length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No overdue commitments or pending task approvals.
              </p>
            ) : (
              tasks
                .filter(
                  (t) =>
                    t.status !== 'completed' &&
                    (t.approvalStatus === 'pending' || (t.dueDate && t.dueDate < todayDateStr))
                )
                .slice(0, 5)
                .map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onNavigate('tasks')}
                    className="flex w-full items-start justify-between gap-4 px-5 py-3.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                        {t.title}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                        {t.clientName || 'Internal'} · {t.assigneeName || 'Unassigned'}
                        {t.dueDate ? ` · Due ${t.dueDate}` : ''}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 text-xs font-medium ${
                        t.approvalStatus === 'pending'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {t.approvalStatus === 'pending' ? 'Needs Approval' : 'Overdue'}
                    </span>
                  </button>
                ))
            )}
          </div>
        </div>
      </section>
    </div>
  );
};

interface OverviewRow {
  label: string;
  value: number;
  accent?: 'neutral' | 'info' | 'success' | 'warning' | 'danger';
  onClick?: () => void;
}

const OverviewSection: React.FC<{
  icon: React.ReactNode;
  title: string;
  actionLabel: string;
  onAction: () => void;
  rows: OverviewRow[];
}> = ({ icon, title, actionLabel, onAction, rows }) => {
  const accentClass = (accent?: OverviewRow['accent']) => {
    switch (accent) {
      case 'danger':
        return 'text-red-600 dark:text-red-400';
      case 'warning':
        return 'text-amber-600 dark:text-amber-400';
      case 'success':
        return 'text-emerald-600 dark:text-emerald-400';
      case 'info':
        return 'text-blue-600 dark:text-cyan-400';
      default:
        return 'text-slate-900 dark:text-slate-100';
    }
  };

  return (
    <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0F1D32]">
      <div>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            {icon}
            <h3 className="font-display text-sm font-semibold text-[#0B192C] dark:text-white">
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onAction}
            className="whitespace-nowrap text-xs font-medium text-blue-600 transition-colors hover:text-blue-700 dark:text-cyan-400"
          >
            {actionLabel}
          </button>
        </div>
        <div className="divide-y divide-slate-100 px-5 dark:divide-slate-800/70">
          {rows.map((row) => (
            <div
              key={row.label}
              onClick={row.onClick}
              className={`flex items-center justify-between py-2.5 text-sm ${
                row.onClick ? 'cursor-pointer hover:text-blue-600 dark:hover:text-cyan-400' : ''
              }`}
            >
              <span className="text-slate-600 dark:text-slate-300">{row.label}</span>
              <span className={`font-mono font-semibold tabular-nums ${accentClass(row.accent)}`}>
                {row.value}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

const BriefingColumn: React.FC<{ title: string; items: string[] }> = ({ title, items }) => (
  <div>
    <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400">{title}</h4>
    {items.length === 0 ? (
      <p className="mt-2 text-xs text-slate-400 dark:text-slate-500">None flagged right now.</p>
    ) : (
      <ul className="mt-2 space-y-2">
        {items.map((item, idx) => (
          <li key={idx} className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
            {item}
          </li>
        ))}
      </ul>
    )}
  </div>
);
