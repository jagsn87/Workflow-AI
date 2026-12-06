import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckSquare,
  Edit3,
  Eye,
  FileText,
  GitMerge,
  Lock,
  Mail,
  MessageSquare,
  Plus,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { addClientNote, mergeDuplicateClients, saveClient } from '../lib/firestoreService';
import type {
  Client,
  ClientCategory,
  ClientNote,
  ClientStatus,
  ConfirmDialogOptions,
  Conversation,
  DocumentRecord,
  InternalRole,
  Meeting,
  Member,
  Task,
} from '../types/workflow';

type Client360Tab =
  | 'overview'
  | 'email'
  | 'whatsapp'
  | 'meetings'
  | 'tasks'
  | 'documents'
  | 'notes'
  | 'timeline';

interface ClientsViewProps {
  orgId: string;
  user: User;
  role: InternalRole;
  clients: Client[];
  members: Member[];
  conversations: Conversation[];
  meetings: Meeting[];
  tasks: Task[];
  documents: DocumentRecord[];
  onPreviewPortal: (client: Client) => void;
  onConfirm: (opts: ConfirmDialogOptions, action: () => Promise<void>) => void;
  onToast: (tone: 'success' | 'error' | 'info', title: string, description?: string) => void;
  onAudit: (action: string, resourceType: string, resourceId: string, details: string) => void;
}

const CATEGORIES: ClientCategory[] = [
  'Enterprise',
  'Mid-Market',
  'Agency Partner',
  'Retainer',
  'Prospect',
  'VIP',
];

const STATUSES: ClientStatus[] = ['active', 'inquiry', 'follow_up', 'at_risk', 'inactive'];

const TABS: Array<{ id: Client360Tab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'email', label: 'Email History' },
  { id: 'whatsapp', label: 'WhatsApp History' },
  { id: 'meetings', label: 'Meetings' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'documents', label: 'Documents' },
  { id: 'notes', label: 'Notes' },
  { id: 'timeline', label: 'Activity Timeline' },
];

export const ClientsView: React.FC<ClientsViewProps> = ({
  orgId,
  user,
  role,
  clients,
  members,
  conversations,
  meetings,
  tasks,
  documents,
  onPreviewPortal,
  onConfirm,
  onToast,
  onAudit,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Client360Tab>('overview');

  const [clientNotes, setClientNotes] = useState<ClientNote[]>([]);
  const [newNoteText, setNewNoteText] = useState('');

  // Create / Edit Client Modal
  const [showModal, setShowModal] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [formState, setFormState] = useState({
    clientCode: '',
    fullName: '',
    email: '',
    portalEmail: '',
    phone: '',
    whatsappNumber: '',
    whatsappOptIn: true,
    companyName: '',
    designation: '',
    category: 'Enterprise' as ClientCategory,
    assignedManagerUid: user.uid,
    status: 'active' as ClientStatus,
    portalEnabled: false,
    tagsText: '',
  });

  const selectedClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) || null,
    [clients, selectedClientId]
  );

  // Automatic Duplicate Contact Detection
  const duplicatePairs = useMemo(() => {
    const pairs: Array<{ primary: Client; duplicate: Client; reason: string }> = [];
    for (let i = 0; i < clients.length; i += 1) {
      for (let j = i + 1; j < clients.length; j += 1) {
        const a = clients[i];
        const b = clients[j];
        const sameEmail = a.email.toLowerCase() === b.email.toLowerCase();
        const phoneA = (a.phone || a.whatsappNumber || '').replace(/\D/g, '');
        const phoneB = (b.phone || b.whatsappNumber || '').replace(/\D/g, '');
        const samePhone = phoneA.length >= 7 && phoneA === phoneB;
        const samePersonCompany =
          a.fullName.trim().toLowerCase() === b.fullName.trim().toLowerCase() &&
          a.companyName.trim().toLowerCase() === b.companyName.trim().toLowerCase();
        if (sameEmail || samePhone || samePersonCompany) {
          pairs.push({
            primary: a,
            duplicate: b,
            reason: sameEmail
              ? 'Matching email address'
              : samePhone
                ? 'Matching phone / WhatsApp number'
                : 'Matching name & company',
          });
        }
      }
    }
    return pairs;
  }, [clients]);

  // Subscribe to strictly internal Client Notes for selected Client 360
  useEffect(() => {
    if (!selectedClientId) {
      setClientNotes([]);
      return;
    }
    const notesPath = `organizations/${orgId}/clientNotes`;
    const q = query(collection(db, notesPath), where('clientId', '==', selectedClientId), limit(40));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setClientNotes(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClientNote, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, notesPath)
    );
    return unsub;
  }, [orgId, selectedClientId]);

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return clients.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (q) {
        const hay = `${c.clientCode} ${c.fullName} ${c.email} ${c.companyName} ${c.category} ${c.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [clients, search, statusFilter]);

  const openCreateModal = () => {
    setEditingClient(null);
    setFormState({
      clientCode: `CL-${Math.floor(1000 + Math.random() * 9000)}`,
      fullName: '',
      email: '',
      portalEmail: '',
      phone: '',
      whatsappNumber: '',
      whatsappOptIn: true,
      companyName: '',
      designation: '',
      category: 'Enterprise',
      assignedManagerUid: user.uid,
      status: 'active',
      portalEnabled: true,
      tagsText: '',
    });
    setShowModal(true);
  };

  const openEditModal = (client: Client) => {
    setEditingClient(client);
    setFormState({
      clientCode: client.clientCode,
      fullName: client.fullName,
      email: client.email,
      portalEmail: client.portalEmail || client.email,
      phone: client.phone || '',
      whatsappNumber: client.whatsappNumber || '',
      whatsappOptIn: client.whatsappOptIn,
      companyName: client.companyName,
      designation: client.designation || '',
      category: client.category,
      assignedManagerUid: client.assignedManagerUid || user.uid,
      status: client.status,
      portalEnabled: client.portalEnabled,
      tagsText: (client.tags || []).join(', '),
    });
    setShowModal(true);
  };

  const handleSaveClientForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const mgr = members.find((m) => m.uid === formState.assignedManagerUid);
    const id = await saveClient(
      orgId,
      {
        clientCode: formState.clientCode,
        fullName: formState.fullName,
        email: formState.email,
        portalEmail: formState.portalEmail || formState.email,
        phone: formState.phone,
        whatsappNumber: formState.whatsappNumber,
        whatsappOptIn: formState.whatsappOptIn,
        companyName: formState.companyName,
        designation: formState.designation,
        category: formState.category,
        assignedManagerUid: mgr?.uid || user.uid,
        assignedManagerName: mgr?.displayName || user.displayName || user.email || 'Manager',
        assignedManagerEmail: mgr?.email || user.email || '',
        status: formState.status,
        portalEnabled: formState.portalEnabled,
        tags: formState.tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 10),
        lastInteractionAt: editingClient?.lastInteractionAt || new Date().toISOString(),
      },
      editingClient?.id
    );
    onAudit(
      editingClient ? 'update_client' : 'create_client',
      'client',
      id,
      `${editingClient ? 'Updated' : 'Created'} client ${formState.fullName} (${formState.companyName})`
    );
    setShowModal(false);
    setSelectedClientId(id);
    onToast('success', editingClient ? 'Client Profile Updated' : 'Client Profile Created');
  };

  const handleMergePair = (primary: Client, duplicate: Client) => {
    if (role !== 'super_admin' && role !== 'admin') {
      onToast('error', 'Admin Role Required', 'Only Administrators or Super Administrators can merge and delete duplicate client records.');
      return;
    }
    onConfirm(
      {
        title: 'Merge Duplicate Client Records?',
        description: `Consolidate ${duplicate.fullName} (${duplicate.clientCode}) into ${primary.fullName} (${primary.clientCode}) and re-link all conversations, meetings, tasks, and documents.`,
        confirmLabel: 'Merge Records',
        tone: 'danger',
        details: [
          `Primary kept: ${primary.fullName} · ${primary.email}`,
          `Duplicate removed: ${duplicate.fullName} · ${duplicate.email}`,
        ],
      },
      async () => {
        await mergeDuplicateClients(
          orgId,
          primary,
          duplicate,
          conversations,
          tasks,
          meetings,
          documents
        );
        onAudit('merge_clients', 'client', primary.id, `Merged duplicate ${duplicate.id} into ${primary.id}`);
        onToast('success', 'Client Records Merged', 'All linked activity now appears under the primary record.');
      }
    );
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClient || !newNoteText.trim()) return;
    await addClientNote(
      orgId,
      selectedClient.id,
      user.uid,
      user.displayName || user.email || 'Team Member',
      newNoteText.trim()
    );
    setNewNoteText('');
    onToast('success', 'Internal Note Added');
  };

  // =========================================================================
  // CLIENT 360-DEGREE VIEW (8 TABS)
  // =========================================================================
  if (selectedClient) {
    const emailHistory = conversations.filter(
      (c) =>
        c.channel === 'gmail' &&
        (c.clientId === selectedClient.id ||
          (c.clientEmail || '').toLowerCase() === selectedClient.email.toLowerCase())
    );
    const whatsappHistory = conversations.filter(
      (c) =>
        c.channel === 'whatsapp' &&
        (c.clientId === selectedClient.id ||
          (c.clientEmail || '').toLowerCase() === selectedClient.email.toLowerCase())
    );
    const clientMeetings = meetings.filter(
      (m) =>
        m.clientId === selectedClient.id ||
        (m.clientEmail || '').toLowerCase() === selectedClient.email.toLowerCase()
    );
    const clientTasks = tasks.filter(
      (t) =>
        t.clientId === selectedClient.id ||
        (t.clientEmail || '').toLowerCase() === selectedClient.email.toLowerCase()
    );
    const clientDocs = documents.filter(
      (d) =>
        d.clientId === selectedClient.id ||
        (d.clientEmail || '').toLowerCase() === selectedClient.email.toLowerCase()
    );

    // Unified chronological Activity Timeline
    const timelineEvents = [
      ...emailHistory.map((e) => ({
        id: `em-${e.id}`,
        date: e.lastInteractionAt || '',
        type: 'Email',
        title: e.subject,
        detail: e.preview || e.aiIntent || 'Gmail thread',
      })),
      ...whatsappHistory.map((w) => ({
        id: `wa-${w.id}`,
        date: w.lastInteractionAt || '',
        type: 'WhatsApp',
        title: w.subject,
        detail: w.preview || 'WhatsApp Business discussion',
      })),
      ...clientMeetings.map((m) => ({
        id: `mt-${m.id}`,
        date: m.startAt,
        type: 'Meeting',
        title: m.title,
        detail: `${m.status}${m.clientSafeSummary ? ` — ${m.clientSafeSummary}` : ''}`,
      })),
      ...clientTasks.map((t) => ({
        id: `tk-${t.id}`,
        date: t.dueDate || '',
        type: 'Task',
        title: t.title,
        detail: `${t.status.replace('_', ' ')} · Assigned to ${t.assigneeName || 'Unassigned'}`,
      })),
      ...clientDocs.map((d) => ({
        id: `dc-${d.id}`,
        date: d.updatedAt ? d.updatedAt.toDate().toISOString() : '',
        type: 'Document',
        title: d.name,
        detail: `${d.campaignFolder} · ${d.status.replace(/_/g, ' ')}`,
      })),
      ...clientNotes.map((n) => ({
        id: `nt-${n.id}`,
        date: n.createdAt ? n.createdAt.toDate().toISOString() : '',
        type: 'Internal Note',
        title: `Note by ${n.authorName}`,
        detail: n.content,
      })),
    ].sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    return (
      <div className="space-y-5">
        {/* Back + Client Header */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#0F1D32]">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <button
                type="button"
                onClick={() => setSelectedClientId(null)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Client Directory
              </button>
              <div className="mt-2 flex flex-wrap items-baseline gap-3">
                <h2 className="font-display text-2xl font-bold text-[#0B192C] dark:text-white">
                  {selectedClient.fullName}
                </h2>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  {selectedClient.clientCode}
                </span>
              </div>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                {selectedClient.designation ? `${selectedClient.designation} · ` : ''}
                {selectedClient.companyName} · {selectedClient.category} ·{' '}
                <span className="capitalize font-medium text-cyan-700 dark:text-cyan-400">
                  {selectedClient.status.replace('_', ' ')}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedClient.portalEnabled && (role === 'super_admin' || role === 'admin') && (
                <button
                  type="button"
                  onClick={() => onPreviewPortal(selectedClient)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <Eye className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                  Preview Client Portal
                </button>
              )}
              <button
                type="button"
                onClick={() => openEditModal(selectedClient)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0B192C] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Edit Profile
              </button>
            </div>
          </div>

          {/* 8 Client 360 Navigation Tabs */}
          <div className="mt-5 flex items-center gap-1 overflow-x-auto border-t border-slate-200 pt-3 dark:border-slate-800">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeTab === t.id
                    ? 'bg-[#0B192C] text-white dark:bg-blue-600'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Active Tab Content */}
        <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0F1D32]">
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
              <dl className="space-y-3 text-sm lg:col-span-2">
                <h3 className="font-display text-sm font-semibold text-[#0B192C] dark:text-white">
                  Profile & Contact Details
                </h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <ProfileField label="Email Address" value={selectedClient.email} />
                  <ProfileField label="Client Portal Email" value={selectedClient.portalEmail || selectedClient.email} />
                  <ProfileField label="Phone Number" value={selectedClient.phone || 'Not provided'} />
                  <ProfileField
                    label="WhatsApp Business Number"
                    value={
                      selectedClient.whatsappNumber
                        ? `${selectedClient.whatsappNumber} (${selectedClient.whatsappOptIn ? 'Opted in' : 'No opt-in'})`
                        : 'Not provided'
                    }
                  />
                  <ProfileField
                    label="Assigned Relationship Manager"
                    value={selectedClient.assignedManagerName || 'Unassigned'}
                  />
                  <ProfileField
                    label="External Client Portal"
                    value={selectedClient.portalEnabled ? 'Enabled (Invited)' : 'Disabled'}
                  />
                  <ProfileField
                    label="Tags"
                    value={selectedClient.tags.length > 0 ? selectedClient.tags.join(' · ') : 'None'}
                  />
                  <ProfileField
                    label="Last Interaction"
                    value={
                      selectedClient.lastInteractionAt
                        ? new Date(selectedClient.lastInteractionAt).toLocaleString()
                        : 'No recorded interaction'
                    }
                  />
                </div>
              </dl>

              <div className="space-y-3 border-t border-slate-200 pt-5 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6 dark:border-slate-800">
                <h3 className="font-display text-sm font-semibold text-[#0B192C] dark:text-white">
                  Relationship Snapshot
                </h3>
                <StatLine label="Email threads" value={emailHistory.length} />
                <StatLine label="WhatsApp threads" value={whatsappHistory.length} />
                <StatLine label="Meetings" value={clientMeetings.length} />
                <StatLine label="Open tasks" value={clientTasks.filter((t) => t.status !== 'completed').length} />
                <StatLine label="Shared documents" value={clientDocs.filter((d) => d.sharedWithClient).length} />
                <StatLine label="Internal notes" value={clientNotes.length} />
              </div>
            </div>
          )}

          {activeTab === 'email' && (
            <SectionList
              emptyText="No Gmail threads linked to this client yet."
              items={emailHistory.map((e) => ({
                id: e.id,
                icon: <Mail className="h-4 w-4 text-blue-600 dark:text-cyan-400" />,
                title: e.subject,
                meta: `${e.status.replace('_', ' ')} · ${e.priority} · ${e.aiCategory || 'Unclassified'}`,
                body: e.preview || '',
              }))}
            />
          )}

          {activeTab === 'whatsapp' && (
            <SectionList
              emptyText="No WhatsApp Business conversations linked to this client yet."
              items={whatsappHistory.map((w) => ({
                id: w.id,
                icon: <MessageSquare className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />,
                title: w.subject,
                meta: `${w.status.replace('_', ' ')} · ${w.priority}`,
                body: w.preview || '',
              }))}
            />
          )}

          {activeTab === 'meetings' && (
            <SectionList
              emptyText="No meetings scheduled or recorded for this client."
              items={clientMeetings.map((m) => ({
                id: m.id,
                icon: <Calendar className="h-4 w-4 text-blue-600 dark:text-cyan-400" />,
                title: m.title,
                meta: `${new Date(m.startAt).toLocaleString()} · ${m.status} · ${m.summaryApprovedForClient ? 'Summary shared' : 'Internal only'}`,
                body: m.clientSafeSummary || m.agenda || 'No agenda notes yet.',
              }))}
            />
          )}

          {activeTab === 'tasks' && (
            <SectionList
              emptyText="No tasks or commitments linked to this client."
              items={clientTasks.map((t) => ({
                id: t.id,
                icon: <CheckSquare className="h-4 w-4 text-blue-600 dark:text-cyan-400" />,
                title: t.title,
                meta: `${t.status.replace('_', ' ')} · Due ${t.dueDate || 'Unset'} · ${t.assigneeName || 'Unassigned'} · ${t.milestoneProgress}%`,
                body: t.description || '',
              }))}
            />
          )}

          {activeTab === 'documents' && (
            <SectionList
              emptyText="No campaign documents linked to this client."
              items={clientDocs.map((d) => ({
                id: d.id,
                icon: <FileText className="h-4 w-4 text-blue-600 dark:text-cyan-400" />,
                title: d.name,
                meta: `${d.campaignFolder} · ${d.status.replace(/_/g, ' ')} · ${d.sharedWithClient ? 'Shared in Portal' : 'Internal only'}`,
                body: d.driveWebViewLink ? `Google Drive: ${d.driveWebViewLink}` : 'Tracked in workspace repository',
              }))}
            />
          )}

          {activeTab === 'notes' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-400">
                <Lock className="h-3.5 w-3.5" />
                Confidential Internal Notes — stored separately and inaccessible to the External Client Portal.
              </div>
              <form onSubmit={handleSaveNote} className="flex gap-2">
                <input
                  type="text"
                  value={newNoteText}
                  onChange={(e) => setNewNoteText(e.target.value)}
                  placeholder="Add an internal relationship note..."
                  className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-[#0B192C] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600"
                >
                  Add Note
                </button>
              </form>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {clientNotes.length === 0 ? (
                  <p className="py-6 text-sm text-slate-500">No internal notes recorded yet.</p>
                ) : (
                  clientNotes.map((n) => (
                    <div key={n.id} className="py-3.5">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        {n.authorName}
                      </p>
                      <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">{n.content}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === 'timeline' && (
            <div className="space-y-4">
              {timelineEvents.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  No unified timeline events recorded for this client yet.
                </p>
              ) : (
                <ol className="divide-y divide-slate-200 dark:divide-slate-800">
                  {timelineEvents.map((ev) => (
                    <li key={ev.id} className="flex items-start justify-between gap-4 py-3.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-cyan-700 dark:text-cyan-400">
                            {ev.type}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {ev.date ? ev.date.slice(0, 16).replace('T', ' ') : 'Recent'}
                          </span>
                        </div>
                        <p className="mt-0.5 text-sm font-medium text-slate-900 dark:text-slate-100">
                          {ev.title}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                          {ev.detail}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // CLIENT DIRECTORY VIEW
  // =========================================================================
  return (
    <div className="space-y-5">
      {/* Duplicate Contact Detection Alert */}
      {duplicatePairs.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/50 dark:bg-amber-950/20">
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4" />
            Duplicate Contact Detection ({duplicatePairs.length} suggested merge
            {duplicatePairs.length > 1 ? 's' : ''})
          </div>
          <div className="mt-2.5 space-y-2">
            {duplicatePairs.map((pair, idx) => (
              <div
                key={idx}
                className="flex flex-wrap items-center justify-between gap-3 border-t border-amber-200/70 pt-2 text-xs dark:border-amber-900/40"
              >
                <span className="text-amber-900 dark:text-amber-200">
                  <strong>{pair.primary.fullName}</strong> ({pair.primary.clientCode}) &{' '}
                  <strong>{pair.duplicate.fullName}</strong> ({pair.duplicate.clientCode}) —{' '}
                  {pair.reason}
                </span>
                <button
                  type="button"
                  onClick={() => handleMergePair(pair.primary, pair.duplicate)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-amber-700 px-3 py-1 font-medium text-white hover:bg-amber-800"
                >
                  <GitMerge className="h-3.5 w-3.5" />
                  Merge Records
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0F1D32]">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative min-w-[240px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by client name, company, ID, email, or tag..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm text-slate-900 dark:border-slate-700 dark:bg-[#08101D] dark:text-slate-100"
            />
          </div>

          <div className="flex items-center gap-1">
            {['all', ...STATUSES].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium capitalize transition-colors ${
                  statusFilter === st
                    ? 'bg-[#0B192C] text-white dark:bg-blue-600'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {st.replace('_', ' ')}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0B192C] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600 dark:hover:bg-blue-500"
        >
          <Plus className="h-4 w-4" />
          Add Client
        </button>
      </div>

      {/* High-Density Client Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0F1D32]">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <th className="px-4 py-3">Client ID</th>
              <th className="px-4 py-3">Client & Company</th>
              <th className="px-4 py-3">Category</th>
              <th className="px-4 py-3">Relationship Manager</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Client Portal</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {filteredClients.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500">
                  No clients found. Click <strong>Add Client</strong> to create your first Client 360 profile.
                </td>
              </tr>
            ) : (
              filteredClients.map((client) => (
                <tr
                  key={client.id}
                  onClick={() => {
                    setSelectedClientId(client.id);
                    setActiveTab('overview');
                  }}
                  className="cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    {client.clientCode}
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-medium text-[#0B192C] dark:text-white">{client.fullName}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {client.companyName} · {client.email}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                    {client.category}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                    {client.assignedManagerName || 'Unassigned'}
                  </td>
                  <td className="px-4 py-3 text-xs font-medium capitalize">
                    <span
                      className={
                        client.status === 'active'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : client.status === 'at_risk'
                            ? 'text-red-600 dark:text-red-400'
                            : client.status === 'follow_up'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                      }
                    >
                      {client.status.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                    {client.portalEnabled ? (
                      <span className="inline-flex items-center gap-1 text-cyan-700 dark:text-cyan-400">
                        <UserCheck className="h-3.5 w-3.5" /> Enabled
                      </span>
                    ) : (
                      'Internal only'
                    )}
                  </td>
                  <td
                    className="px-4 py-3 text-right"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => openEditModal(client)}
                      className="text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-cyan-400"
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Add / Edit Client Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleSaveClientForm}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#0F1D32]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
                {editingClient ? `Edit Client · ${editingClient.clientCode}` : 'Create Client Profile'}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <InputField
                label="Client ID"
                required
                value={formState.clientCode}
                onChange={(v) => setFormState((p) => ({ ...p, clientCode: v }))}
              />
              <InputField
                label="Full Name"
                required
                value={formState.fullName}
                onChange={(v) => setFormState((p) => ({ ...p, fullName: v }))}
              />
              <InputField
                label="Email Address"
                type="email"
                required
                value={formState.email}
                onChange={(v) => setFormState((p) => ({ ...p, email: v }))}
              />
              <InputField
                label="Company Name"
                required
                value={formState.companyName}
                onChange={(v) => setFormState((p) => ({ ...p, companyName: v }))}
              />
              <InputField
                label="Designation"
                value={formState.designation}
                onChange={(v) => setFormState((p) => ({ ...p, designation: v }))}
              />
              <InputField
                label="Phone Number"
                value={formState.phone}
                onChange={(v) => setFormState((p) => ({ ...p, phone: v }))}
              />
              <InputField
                label="WhatsApp Number (E.164)"
                value={formState.whatsappNumber}
                onChange={(v) => setFormState((p) => ({ ...p, whatsappNumber: v }))}
              />
              <InputField
                label="Client Portal Sign-In Email"
                type="email"
                value={formState.portalEmail}
                onChange={(v) => setFormState((p) => ({ ...p, portalEmail: v }))}
              />

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Category
                </label>
                <select
                  value={formState.category}
                  onChange={(e) =>
                    setFormState((p) => ({ ...p, category: e.target.value as ClientCategory }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Status
                </label>
                <select
                  value={formState.status}
                  onChange={(e) =>
                    setFormState((p) => ({ ...p, status: e.target.value as ClientStatus }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                >
                  {STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st.replace('_', ' ')}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                  Assigned Relationship Manager
                </label>
                <select
                  value={formState.assignedManagerUid}
                  onChange={(e) =>
                    setFormState((p) => ({ ...p, assignedManagerUid: e.target.value }))
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                >
                  {members.map((m) => (
                    <option key={m.uid} value={m.uid}>
                      {m.displayName} ({m.role.replace('_', ' ')})
                    </option>
                  ))}
                </select>
              </div>

              <InputField
                label="Tags (comma-separated, max 10)"
                value={formState.tagsText}
                onChange={(v) => setFormState((p) => ({ ...p, tagsText: v }))}
              />

              <label className="flex items-center gap-2 pt-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={formState.portalEnabled}
                  onChange={(e) =>
                    setFormState((p) => ({ ...p, portalEnabled: e.target.checked }))
                  }
                />
                Enable External Client Portal access for this client
              </label>

              <label className="flex items-center gap-2 pt-2 text-xs text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={formState.whatsappOptIn}
                  onChange={(e) =>
                    setFormState((p) => ({ ...p, whatsappOptIn: e.target.checked }))
                  }
                />
                WhatsApp Business messaging opt-in recorded
              </label>
            </div>

            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#0B192C] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600"
              >
                {editingClient ? 'Save Changes' : 'Create Client'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

const ProfileField: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div>
    <dt className="text-xs text-slate-400">{label}</dt>
    <dd className="mt-0.5 text-sm font-medium text-slate-900 dark:text-slate-100">{value}</dd>
  </div>
);

const StatLine: React.FC<{ label: string; value: number }> = ({ label, value }) => (
  <div className="flex items-center justify-between text-sm">
    <span className="text-slate-600 dark:text-slate-400">{label}</span>
    <span className="font-mono font-semibold tabular-nums text-[#0B192C] dark:text-white">
      {value}
    </span>
  </div>
);

const SectionList: React.FC<{
  emptyText: string;
  items: Array<{ id: string; icon: React.ReactNode; title: string; meta: string; body: string }>;
}> = ({ emptyText, items }) => {
  if (items.length === 0) {
    return <p className="py-8 text-center text-sm text-slate-500">{emptyText}</p>;
  }
  return (
    <div className="divide-y divide-slate-200 dark:divide-slate-800">
      {items.map((item) => (
        <div key={item.id} className="flex items-start gap-3 py-3.5">
          <div className="mt-0.5 shrink-0">{item.icon}</div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{item.title}</p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{item.meta}</p>
            {item.body && (
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {item.body}
              </p>
            )}
          </div>
        </div>
      ))}
    </div>
  );
};

const InputField: React.FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
}> = ({ label, value, onChange, type = 'text', required = false }) => (
  <div>
    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">{label}</label>
    <input
      type={type}
      required={required}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-[#08101D] dark:text-slate-100"
    />
  </div>
);
