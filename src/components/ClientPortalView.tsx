import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Calendar,
  CheckCircle2,
  CheckSquare,
  ExternalLink,
  FileText,
  LogOut,
  MessageSquare,
  Moon,
  Send,
  ShieldCheck,
  Sun,
  Upload,
} from 'lucide-react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db } from '../lib/firebase';
import {
  appendConversationMessage,
  createConversationWithMessage,
  createDocumentRecord,
} from '../lib/firestoreService';
import type {
  Client,
  Conversation,
  DocumentRecord,
  Meeting,
  NotificationItem,
  Organization,
  PortalView,
  Task,
} from '../types/workflow';

interface ClientPortalViewProps {
  orgId: string;
  user: User;
  organization: Organization | null;
  client: Client;
  conversations: Conversation[];
  meetings: Meeting[];
  tasks: Task[];
  documents: DocumentRecord[];
  notifications: NotificationItem[];
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSignOut: () => void;
  isPreviewMode?: boolean;
  onExitPreview?: () => void;
  onToast: (tone: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export const ClientPortalView: React.FC<ClientPortalViewProps> = ({
  orgId,
  user,
  organization,
  client,
  conversations,
  meetings,
  tasks,
  documents,
  notifications,
  darkMode,
  onToggleDarkMode,
  onSignOut,
  isPreviewMode = false,
  onExitPreview,
  onToast,
}) => {
  const [view, setView] = useState<PortalView>('overview');
  const [requestSubject, setRequestSubject] = useState('');
  const [requestBody, setRequestBody] = useState('');
  const [replyTargetId, setReplyTargetId] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');

  // Upload requested document metadata/link
  const [uploadDocName, setUploadDocName] = useState('');
  const [uploadDocLink, setUploadDocLink] = useState('');

  // Strict client-side projection reinforcing database security rules:
  // ONLY records explicitly marked sharedWithClient === true for this client are shown.
  const clientEmailLower = (client.portalEmail || client.email).toLowerCase();

  const sharedConversations = useMemo(
    () =>
      conversations.filter(
        (c) =>
          c.sharedWithClient &&
          ((c.clientEmail || '').toLowerCase() === clientEmailLower || c.clientId === client.id)
      ),
    [client.id, clientEmailLower, conversations]
  );

  const sharedMeetings = useMemo(
    () =>
      meetings.filter(
        (m) =>
          m.sharedWithClient &&
          ((m.clientEmail || '').toLowerCase() === clientEmailLower || m.clientId === client.id)
      ),
    [client.id, clientEmailLower, meetings]
  );

  const sharedTasks = useMemo(
    () =>
      tasks.filter(
        (t) =>
          t.sharedWithClient &&
          ((t.clientEmail || '').toLowerCase() === clientEmailLower || t.clientId === client.id)
      ),
    [client.id, clientEmailLower, tasks]
  );

  const sharedDocs = useMemo(
    () =>
      documents.filter(
        (d) =>
          d.sharedWithClient &&
          ((d.clientEmail || '').toLowerCase() === clientEmailLower || d.clientId === client.id)
      ),
    [client.id, clientEmailLower, documents]
  );

  const clientNotifications = useMemo(
    () =>
      notifications.filter((n) => n.recipientEmail.toLowerCase() === clientEmailLower),
    [clientEmailLower, notifications]
  );

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requestSubject.trim() || !requestBody.trim()) return;
    await createConversationWithMessage(
      orgId,
      {
        channel: 'portal',
        externalThreadId: '',
        clientId: client.id,
        clientName: client.fullName,
        clientEmail: client.portalEmail || client.email,
        companyName: client.companyName,
        subject: requestSubject.trim(),
        preview: requestBody.trim().slice(0, 200),
        assignedToUid: client.assignedManagerUid || '',
        assignedToName: client.assignedManagerName || 'Relationship Manager',
        priority: 'medium',
        status: 'waiting_team',
        unread: true,
        important: false,
        pendingAction: 'Client submitted portal request',
        aiCategory: 'Existing Client',
        aiIntent: '',
        aiSuggestedNextStep: '',
        sharedWithClient: true,
        lastInteractionAt: new Date().toISOString(),
      },
      {
        direction: 'inbound',
        senderName: client.fullName,
        senderAddress: client.portalEmail || client.email,
        body: requestBody.trim(),
        deliveryStatus: 'received',
        authorUid: user.uid,
      }
    );
    setRequestSubject('');
    setRequestBody('');
    onToast('success', 'Request Submitted', 'Your relationship manager has been notified.');
  };

  const handlePortalReply = async (conv: Conversation) => {
    if (!replyText.trim()) return;
    await appendConversationMessage(
      orgId,
      conv.id,
      {
        direction: 'inbound',
        senderName: client.fullName,
        senderAddress: client.portalEmail || client.email,
        body: replyText.trim(),
        channel: 'portal',
        deliveryStatus: 'received',
        sharedWithClient: true,
        authorUid: user.uid,
      },
      !isPreviewMode
    );
    setReplyText('');
    setReplyTargetId(null);
    onToast('success', 'Message Sent');
  };

  const handleApproveDocument = async (docItem: DocumentRecord) => {
    await updateDoc(doc(db, `organizations/${orgId}/documents/${docItem.id}`), {
      status: 'approved',
      updatedAt: serverTimestamp(),
    });
    onToast('success', 'Document Approved', docItem.name);
  };

  const handleClientUploadDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadDocName.trim()) return;
    await createDocumentRecord(orgId, user.uid, client.fullName, {
      name: uploadDocName.trim(),
      campaignFolder: 'Client Uploads',
      driveFileId: '',
      driveWebViewLink: uploadDocLink.trim(),
      mimeType: 'application/octet-stream',
      clientId: client.id,
      clientName: client.fullName,
      clientEmail: client.portalEmail || client.email,
      status: 'uploaded',
      sharedWithClient: true,
    });
    setUploadDocName('');
    setUploadDocLink('');
    onToast('success', 'Document Submitted to Team');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#08101D] dark:text-slate-100">
      {isPreviewMode && onExitPreview && (
        <div className="flex items-center justify-between bg-[#0B192C] px-6 py-2.5 text-xs text-white">
          <span className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-cyan-400" />
            Admin Preview Mode — Viewing exact isolated External Client Portal for{' '}
            <strong>{client.fullName}</strong> ({client.companyName}). Internal notes & private
            records are hidden.
          </span>
          <button
            type="button"
            onClick={onExitPreview}
            className="inline-flex items-center gap-1 rounded-md bg-white/15 px-3 py-1 font-medium text-white hover:bg-white/25"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to Internal Workspace
          </button>
        </div>
      )}

      {/* Clean 3-zone Portal Header */}
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0F1D32]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          <span className="font-display text-lg font-bold tracking-tight text-[#0B192C] whitespace-nowrap shrink-0 dark:text-white">
            {organization?.name || 'WorkFlow AI'} · Client Portal
          </span>

          <nav className="hidden items-center gap-6 text-sm font-medium md:flex">
            {(
              [
                ['overview', 'Overview'],
                ['messages', 'Messages'],
                ['meetings', 'Meetings'],
                ['deliverables', 'Deliverables'],
                ['documents', 'Documents'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={`whitespace-nowrap transition-colors ${
                  view === id
                    ? 'font-semibold text-blue-600 dark:text-cyan-400'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
              aria-label="Toggle theme"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            {!isPreviewMode && (
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        {/* Mobile nav selector */}
        <div className="flex items-center gap-1 overflow-x-auto md:hidden">
          {(['overview', 'messages', 'meetings', 'deliverables', 'documents'] as const).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium capitalize ${
                view === id
                  ? 'bg-[#0B192C] text-white dark:bg-blue-600'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {id}
            </button>
          ))}
        </div>

        {/* Portal Overview */}
        {view === 'overview' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-2 dark:border-slate-800 dark:bg-[#0F1D32]">
                <p className="text-xs font-medium text-cyan-700 dark:text-cyan-400">
                  Client Workspace · {client.clientCode}
                </p>
                <h1 className="mt-1 font-display text-2xl font-bold text-[#0B192C] dark:text-white">
                  Welcome, {client.fullName}
                </h1>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  {client.companyName} · {client.category}
                </p>

                <div className="mt-6 grid grid-cols-2 gap-4 border-t border-slate-200 pt-5 sm:grid-cols-4 dark:border-slate-800">
                  <PortalStat label="Shared Messages" value={sharedConversations.length} />
                  <PortalStat label="Meetings" value={sharedMeetings.length} />
                  <PortalStat label="Deliverables" value={sharedTasks.length} />
                  <PortalStat label="Documents" value={sharedDocs.length} />
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0F1D32]">
                <h2 className="font-display text-sm font-semibold text-[#0B192C] dark:text-white">
                  Assigned Relationship Manager
                </h2>
                <p className="mt-3 text-base font-semibold text-slate-900 dark:text-white">
                  {client.assignedManagerName || 'Client Operations Team'}
                </p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {client.assignedManagerEmail || 'Available via Portal Messages'}
                </p>
                <button
                  type="button"
                  onClick={() => setView('messages')}
                  className="mt-5 w-full rounded-lg bg-[#0B192C] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600"
                >
                  Send Message or Request
                </button>
              </div>
            </div>

            {clientNotifications.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0F1D32]">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#0B192C] dark:text-white">
                  <Bell className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                  Notifications
                </div>
                <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
                  {clientNotifications.slice(0, 5).map((n) => (
                    <div key={n.id} className="py-2.5">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        {n.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{n.body}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Messages & Requests */}
        {view === 'messages' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <form
              onSubmit={handleSubmitRequest}
              className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5 dark:border-slate-800 dark:bg-[#0F1D32]"
            >
              <div className="flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
                <h2 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
                  Submit Question or Request
                </h2>
              </div>
              <div className="mt-4 space-y-3">
                <input
                  type="text"
                  required
                  value={requestSubject}
                  onChange={(e) => setRequestSubject(e.target.value)}
                  placeholder="Subject"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                />
                <textarea
                  rows={5}
                  required
                  value={requestBody}
                  onChange={(e) => setRequestBody(e.target.value)}
                  placeholder="Write your message for your account team..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B192C] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600"
                >
                  <Send className="h-3.5 w-3.5" />
                  Send to Team
                </button>
              </div>
            </form>

            <div className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7 dark:border-slate-800 dark:bg-[#0F1D32]">
              <h2 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
                Shared Conversations ({sharedConversations.length})
              </h2>
              <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800">
                {sharedConversations.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">
                    No shared conversations yet. Submit a question on the left to start one.
                  </p>
                ) : (
                  sharedConversations.map((c) => (
                    <div key={c.id} className="py-4">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-medium text-[#0B192C] dark:text-white">{c.subject}</p>
                        <span className="text-xs capitalize text-slate-500">
                          {c.status.replace('_', ' ')}
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{c.preview}</p>
                      {replyTargetId === c.id ? (
                        <div className="mt-3 flex gap-2">
                          <input
                            type="text"
                            value={replyText}
                            onChange={(e) => setReplyText(e.target.value)}
                            placeholder="Write reply..."
                            className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-[#08101D]"
                          />
                          <button
                            type="button"
                            onClick={() => handlePortalReply(c)}
                            className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white"
                          >
                            Send
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setReplyTargetId(c.id)}
                          className="mt-2 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-cyan-400"
                        >
                          Reply
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* Meetings & Approved Summaries */}
        {view === 'meetings' && (
          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0F1D32]">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
              <h2 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
                Scheduled Meetings & Approved Summaries
              </h2>
            </div>
            <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800">
              {sharedMeetings.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  No meetings shared with your account yet.
                </p>
              ) : (
                sharedMeetings.map((m) => (
                  <div key={m.id} className="py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[#0B192C] dark:text-white">{m.title}</p>
                        <p className="font-mono text-xs text-slate-500 tabular-nums">
                          {new Date(m.startAt).toLocaleString()} · {m.status}
                        </p>
                      </div>
                      {m.meetLink && m.status === 'scheduled' && (
                        <a
                          href={m.meetLink}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                        >
                          Join Meeting <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                    {m.agenda && (
                      <p className="mt-2 whitespace-pre-wrap text-xs text-slate-600 dark:text-slate-300">
                        <strong>Agenda:</strong> {m.agenda}
                      </p>
                    )}
                    {m.summaryApprovedForClient && m.clientSafeSummary && (
                      <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-[#08101D]">
                        <p className="font-semibold text-cyan-700 dark:text-cyan-400">
                          Approved Meeting Summary
                        </p>
                        <p className="mt-1 leading-relaxed text-slate-700 dark:text-slate-300">
                          {m.clientSafeSummary}
                        </p>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Agreed Deliverables & Milestones */}
        {view === 'deliverables' && (
          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0F1D32]">
            <div className="flex items-center gap-2">
              <CheckSquare className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
              <h2 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
                Agreed Tasks & Deliverable Progress
              </h2>
            </div>
            <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800">
              {sharedTasks.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  No shared deliverables available yet.
                </p>
              ) : (
                sharedTasks.map((t) => (
                  <div key={t.id} className="py-4">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <p className="font-medium text-[#0B192C] dark:text-white">{t.title}</p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          Target {t.dueDate || 'TBD'} ·{' '}
                          <span className="capitalize">{t.status.replace('_', ' ')}</span>
                        </p>
                      </div>
                      <span className="font-mono text-sm font-semibold tabular-nums text-blue-600 dark:text-cyan-400">
                        {t.milestoneProgress}%
                      </span>
                    </div>
                    <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        className="h-full rounded-full bg-blue-600 transition-all dark:bg-cyan-400"
                        style={{ width: `${t.milestoneProgress}%` }}
                      />
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Shared & Requested Documents */}
        {view === 'documents' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-8 dark:border-slate-800 dark:bg-[#0F1D32]">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
                <h2 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
                  Shared & Requested Documents
                </h2>
              </div>
              <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-800">
                {sharedDocs.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">
                    No documents shared with your account yet.
                  </p>
                ) : (
                  sharedDocs.map((d) => (
                    <div
                      key={d.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                    >
                      <div>
                        <p className="font-medium text-[#0B192C] dark:text-white">{d.name}</p>
                        <p className="text-xs text-slate-500">
                          {d.campaignFolder} ·{' '}
                          <span className="capitalize">{d.status.replace(/_/g, ' ')}</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {d.driveWebViewLink && (
                          <a
                            href={d.driveWebViewLink}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                          >
                            View <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                        {d.status === 'awaiting_client_approval' && (
                          <button
                            type="button"
                            onClick={() => handleApproveDocument(d)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Approve Document
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <form
              onSubmit={handleClientUploadDocument}
              className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-4 dark:border-slate-800 dark:bg-[#0F1D32]"
            >
              <div className="flex items-center gap-2">
                <Upload className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
                <h2 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
                  Submit Requested Document
                </h2>
              </div>
              <div className="mt-4 space-y-3">
                <input
                  type="text"
                  required
                  value={uploadDocName}
                  onChange={(e) => setUploadDocName(e.target.value)}
                  placeholder="File / document name"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                />
                <input
                  type="url"
                  value={uploadDocLink}
                  onChange={(e) => setUploadDocLink(e.target.value)}
                  placeholder="Shared file URL (Google Drive, Doc, etc.)"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                />
                <button
                  type="submit"
                  className="w-full rounded-lg bg-[#0B192C] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600"
                >
                  Submit Document
                </button>
              </div>
            </form>
          </div>
        )}
      </main>
    </div>
  );
};

const PortalStat: React.FC<{ label: string; value: number }> = ({ label, value }) => (
  <div>
    <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
    <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#0B192C] dark:text-white">
      {value}
    </p>
  </div>
);
