import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  CheckSquare,
  Clock,
  ExternalLink,
  Lock,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { doc, getDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db } from '../lib/firebase';
import {
  createMeetingRecord,
  createTaskRecord,
  saveMeetingInternalNotes,
} from '../lib/firestoreService';
import {
  cancelCalendarEvent,
  createCalendarEvent,
  requestAIMeetingSummary,
  updateCalendarEvent,
} from '../lib/workspaceApi';
import type {
  AIMeetingSummary,
  CalendarEventItem,
  Client,
  ConfirmDialogOptions,
  Meeting,
} from '../types/workflow';

interface MeetingsViewProps {
  orgId: string;
  user: User;
  clients: Client[];
  meetings: Meeting[];
  calendarEvents: CalendarEventItem[];
  workspaceAccessToken: string | null;
  onSyncCalendar: () => Promise<void>;
  onReconnectWorkspace: () => void;
  onConfirm: (opts: ConfirmDialogOptions, action: () => Promise<void>) => void;
  onToast: (tone: 'success' | 'error' | 'info', title: string, description?: string) => void;
  onAudit: (action: string, resourceType: string, resourceId: string, details: string) => void;
}

export const MeetingsView: React.FC<MeetingsViewProps> = ({
  orgId,
  user,
  clients,
  meetings,
  calendarEvents,
  workspaceAccessToken,
  onSyncCalendar,
  onReconnectWorkspace,
  onConfirm,
  onToast,
  onAudit,
}) => {
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  // Schedule / Reschedule Modal
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [rescheduleTarget, setRescheduleTarget] = useState<Meeting | null>(null);
  const [title, setTitle] = useState('');
  const [clientId, setClientId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('10:45');
  const [agenda, setAgenda] = useState('');
  const [extraAttendees, setExtraAttendees] = useState('');
  const [sharedWithClient, setSharedWithClient] = useState(true);
  const [syncToGoogle, setSyncToGoogle] = useState(true);

  // Internal Notes & AI Summary State
  const [rawNotes, setRawNotes] = useState('');
  const [internalSummary, setInternalSummary] = useState('');
  const [clientSafeSummary, setClientSafeSummary] = useState('');
  const [aiResult, setAiResult] = useState<AIMeetingSummary | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);

  const selectedMeeting = useMemo(
    () => meetings.find((m) => m.id === selectedMeetingId) || null,
    [meetings, selectedMeetingId]
  );

  useEffect(() => {
    if (!selectedMeetingId && meetings.length > 0) {
      setSelectedMeetingId(meetings[0].id);
    }
  }, [meetings, selectedMeetingId]);

  // Load strictly internal meeting notes when selecting a meeting
  useEffect(() => {
    setAiResult(null);
    if (!selectedMeeting) {
      setRawNotes('');
      setInternalSummary('');
      setClientSafeSummary('');
      return;
    }
    setClientSafeSummary(selectedMeeting.clientSafeSummary || '');
    const loadNotes = async () => {
      try {
        const snap = await getDoc(
          doc(db, `organizations/${orgId}/meetingInternalNotes/${selectedMeeting.id}`)
        );
        if (snap.exists()) {
          const d = snap.data() as { rawNotes?: string; internalSummary?: string };
          setRawNotes(d.rawNotes || '');
          setInternalSummary(d.internalSummary || '');
        } else {
          setRawNotes('');
          setInternalSummary('');
        }
      } catch {
        setRawNotes('');
        setInternalSummary('');
      }
    };
    loadNotes();
  }, [orgId, selectedMeeting?.id]);

  const handleSyncClick = async () => {
    setSyncing(true);
    try {
      await onSyncCalendar();
    } finally {
      setSyncing(false);
    }
  };

  const openScheduleModal = (meetingToReschedule?: Meeting) => {
    if (meetingToReschedule) {
      setRescheduleTarget(meetingToReschedule);
      setTitle(meetingToReschedule.title);
      setClientId(meetingToReschedule.clientId || '');
      setDate(meetingToReschedule.startAt.slice(0, 10));
      setStartTime(meetingToReschedule.startAt.slice(11, 16) || '10:00');
      setEndTime(meetingToReschedule.endAt.slice(11, 16) || '10:45');
      setAgenda(meetingToReschedule.agenda || '');
      setExtraAttendees(meetingToReschedule.attendees.join(', '));
      setSharedWithClient(meetingToReschedule.sharedWithClient);
      setSyncToGoogle(Boolean(meetingToReschedule.googleEventId && workspaceAccessToken));
    } else {
      setRescheduleTarget(null);
      setTitle('');
      setClientId(clients[0]?.id || '');
      setDate(new Date().toISOString().slice(0, 10));
      setStartTime('11:00');
      setEndTime('11:45');
      setAgenda('');
      setExtraAttendees('');
      setSharedWithClient(true);
      setSyncToGoogle(Boolean(workspaceAccessToken));
    }
    setShowScheduleModal(true);
  };

  const handleSubmitSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    const client = clients.find((c) => c.id === clientId);
    const startIso = new Date(`${date}T${startTime}:00`).toISOString();
    const endIso = new Date(`${date}T${endTime}:00`).toISOString();
    const attendees = Array.from(
      new Set(
        [
          client?.email || '',
          user.email || '',
          ...extraAttendees
            .split(',')
            .map((a) => a.trim())
            .filter(Boolean),
        ].filter(Boolean)
      )
    );

    const isReschedule = Boolean(rescheduleTarget);
    onConfirm(
      {
        title: isReschedule ? 'Reschedule Client Meeting?' : 'Schedule New Client Meeting?',
        description:
          syncToGoogle && workspaceAccessToken
            ? 'This will create or update the event on your connected Google Calendar and notify invited attendees.'
            : 'This saves the meeting to WorkFlow AI.',
        confirmLabel: isReschedule ? 'Confirm Reschedule' : 'Schedule Meeting',
        details: [
          `Title: ${title}`,
          `When: ${date} · ${startTime}–${endTime}`,
          `Attendees: ${attendees.join(', ') || 'None'}`,
        ],
      },
      async () => {
        if (isReschedule && rescheduleTarget) {
          if (syncToGoogle && workspaceAccessToken && rescheduleTarget.googleEventId) {
            await updateCalendarEvent(workspaceAccessToken, rescheduleTarget.googleEventId, {
              summary: title.trim(),
              description: agenda.trim(),
              startIso,
              endIso,
            });
          }
          await updateDoc(doc(db, `organizations/${orgId}/meetings/${rescheduleTarget.id}`), {
            title: title.trim(),
            startAt: startIso,
            endAt: endIso,
            agenda: agenda.trim(),
            attendees,
            sharedWithClient,
            updatedAt: serverTimestamp(),
          });
          onAudit('reschedule_meeting', 'meeting', rescheduleTarget.id, `Rescheduled "${title}"`);
          onToast('success', 'Meeting Rescheduled');
        } else {
          let googleEventId = '';
          let meetLink = '';
          if (syncToGoogle && workspaceAccessToken) {
            const ev = await createCalendarEvent(workspaceAccessToken, {
              summary: title.trim(),
              description: agenda.trim(),
              startIso,
              endIso,
              attendeeEmails: attendees,
            });
            googleEventId = ev.id;
            meetLink = ev.hangoutLink || ev.htmlLink || '';
          }
          const newId = await createMeetingRecord(orgId, user.uid, {
            googleEventId,
            clientId: client?.id || '',
            clientName: client?.fullName || 'Client',
            clientEmail: client?.email || attendees[0] || '',
            title: title.trim(),
            startAt: startIso,
            endAt: endIso,
            meetLink,
            agenda: agenda.trim(),
            attendees,
            status: 'scheduled',
            prepRequired: true,
            clientSafeSummary: '',
            summaryApprovedForClient: false,
            keyDecisions: [],
            sharedWithClient,
          });
          setSelectedMeetingId(newId);
          onAudit('schedule_meeting', 'meeting', newId, `Scheduled "${title}"`);
          onToast('success', 'Meeting Scheduled', googleEventId ? 'Synced with Google Calendar & Meet link.' : undefined);
        }
        setShowScheduleModal(false);
        if (workspaceAccessToken) await onSyncCalendar();
      }
    );
  };

  const handleCancelMeeting = (mtg: Meeting) => {
    onConfirm(
      {
        title: 'Cancel Meeting?',
        description: mtg.googleEventId
          ? 'This cancels the meeting in WorkFlow AI and removes the event from your Google Calendar.'
          : 'This marks the meeting as cancelled.',
        confirmLabel: 'Cancel Meeting',
        tone: 'danger',
        details: [`Meeting: ${mtg.title}`, `Client: ${mtg.clientName}`],
      },
      async () => {
        if (mtg.googleEventId && workspaceAccessToken) {
          await cancelCalendarEvent(workspaceAccessToken, mtg.googleEventId);
        }
        await updateDoc(doc(db, `organizations/${orgId}/meetings/${mtg.id}`), {
          status: 'cancelled',
          updatedAt: serverTimestamp(),
        });
        onAudit('cancel_meeting', 'meeting', mtg.id, `Cancelled "${mtg.title}"`);
        onToast('success', 'Meeting Cancelled');
        if (workspaceAccessToken) await onSyncCalendar();
      }
    );
  };

  const handleImportGoogleEvent = async (ev: CalendarEventItem) => {
    const attendeeEmails = ev.attendees.map((a) => a.email).filter(Boolean);
    const matchedClient = clients.find((c) =>
      attendeeEmails.some((e) => e.toLowerCase() === c.email.toLowerCase())
    );
    const id = await createMeetingRecord(orgId, user.uid, {
      googleEventId: ev.id,
      clientId: matchedClient?.id || '',
      clientName: matchedClient?.fullName || attendeeEmails[0] || 'Calendar Contact',
      clientEmail: matchedClient?.email || attendeeEmails[0] || '',
      title: ev.summary,
      startAt: ev.start,
      endAt: ev.end || ev.start,
      meetLink: ev.hangoutLink || ev.htmlLink || '',
      agenda: ev.description || '',
      attendees: attendeeEmails.slice(0, 20),
      status: new Date(ev.start).getTime() < Date.now() ? 'completed' : 'scheduled',
      prepRequired: new Date(ev.start).getTime() >= Date.now(),
      clientSafeSummary: '',
      summaryApprovedForClient: false,
      keyDecisions: [],
      sharedWithClient: false,
    });
    setSelectedMeetingId(id);
    onToast('success', 'Calendar Event Imported to Client Hub');
  };

  const handleGenerateAISummary = async () => {
    if (!selectedMeeting) return;
    setAiLoading(true);
    try {
      const idToken = await user.getIdToken();
      const { summary } = await requestAIMeetingSummary(idToken, {
        title: selectedMeeting.title,
        clientName: selectedMeeting.clientName,
        agenda: selectedMeeting.agenda || '',
        notes: rawNotes,
      });
      setAiResult(summary);
      setInternalSummary(summary.internalSummary);
      setClientSafeSummary(summary.clientSafeSummary);

      await saveMeetingInternalNotes(
        orgId,
        selectedMeeting.id,
        user.uid,
        rawNotes,
        summary.internalSummary
      );
      await updateDoc(doc(db, `organizations/${orgId}/meetings/${selectedMeeting.id}`), {
        clientSafeSummary: summary.clientSafeSummary.slice(0, 4000),
        keyDecisions: summary.keyDecisions.slice(0, 15),
        status: 'completed',
        prepRequired: false,
        updatedAt: serverTimestamp(),
      });
      onAudit('generate_meeting_summary', 'meeting', selectedMeeting.id, `Generated AI summary for "${selectedMeeting.title}"`);
      onToast('success', 'AI Meeting Summary Generated', 'Review the client-safe summary before approving for portal visibility.');
    } catch (err) {
      onToast('error', 'Summary Generation Failed', err instanceof Error ? err.message : 'Unable to summarize.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleSaveNotesOnly = async () => {
    if (!selectedMeeting) return;
    setSavingNotes(true);
    try {
      await saveMeetingInternalNotes(
        orgId,
        selectedMeeting.id,
        user.uid,
        rawNotes,
        internalSummary
      );
      onToast('success', 'Internal Meeting Notes Saved');
    } finally {
      setSavingNotes(false);
    }
  };

  const handleApproveClientSummary = async (approved: boolean) => {
    if (!selectedMeeting) return;
    await updateDoc(doc(db, `organizations/${orgId}/meetings/${selectedMeeting.id}`), {
      clientSafeSummary: clientSafeSummary.slice(0, 4000),
      summaryApprovedForClient: approved,
      sharedWithClient: approved ? true : selectedMeeting.sharedWithClient,
      updatedAt: serverTimestamp(),
    });
    onAudit(
      approved ? 'approve_client_summary' : 'revoke_client_summary',
      'meeting',
      selectedMeeting.id,
      `${approved ? 'Approved' : 'Unpublished'} client summary for "${selectedMeeting.title}"`
    );
    onToast(
      'success',
      approved ? 'Summary Approved for Client Portal' : 'Summary Removed from Client Portal'
    );
  };

  const handleConvertActionItemToTask = async (
    item: AIMeetingSummary['actionItems'][number]
  ) => {
    if (!selectedMeeting) return;
    const due = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const taskId = await createTaskRecord(orgId, user.uid, {
      title: item.title.slice(0, 220),
      description: `Extracted from meeting "${selectedMeeting.title}". Owner hint: ${item.ownerHint}. Target: ${item.dueDateHint}.`,
      clientId: selectedMeeting.clientId || '',
      clientName: selectedMeeting.clientName,
      clientEmail: selectedMeeting.clientEmail || '',
      sourceType: 'meeting',
      sourceId: selectedMeeting.id,
      assigneeUid: user.uid,
      assigneeName: user.displayName || user.email || 'Team',
      status: 'todo',
      priority: item.priority,
      dueDate: due,
      approvalStatus: 'none',
      sharedWithClient: item.clientVisible,
      milestoneProgress: 0,
    });
    onAudit('create_meeting_action_task', 'task', taskId, `Converted meeting action item "${item.title}" to task`);
    onToast('success', 'Action Item Added to Tasks', item.title);
  };

  const importedEventIds = useMemo(
    () => new Set(meetings.map((m) => m.googleEventId).filter(Boolean)),
    [meetings]
  );
  const unimportedGoogleEvents = useMemo(
    () => calendarEvents.filter((ev) => !importedEventIds.has(ev.id)),
    [calendarEvents, importedEventIds]
  );

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0F1D32]">
        <div>
          <h2 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
            Meetings & Google Calendar Hub
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Schedule client calls, sync Google Meet links, draft AI summaries, and publish approved
            recaps to the Client Portal.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {workspaceAccessToken ? (
            <button
              type="button"
              onClick={handleSyncClick}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Sync Google Calendar
            </button>
          ) : (
            <button
              type="button"
              onClick={onReconnectWorkspace}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
            >
              <Calendar className="h-3.5 w-3.5" />
              Connect Google Calendar
            </button>
          )}
          <button
            type="button"
            onClick={() => openScheduleModal()}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0B192C] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <Plus className="h-4 w-4" />
            Schedule Meeting
          </button>
        </div>
      </div>

      {/* Unimported Live Google Calendar Events Banner */}
      {unimportedGoogleEvents.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0F1D32]">
          <p className="text-xs font-semibold text-cyan-700 dark:text-cyan-400">
            Live Google Calendar Events Available to Link ({unimportedGoogleEvents.length})
          </p>
          <div className="mt-2.5 grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
            {unimportedGoogleEvents.slice(0, 6).map((ev) => (
              <div
                key={ev.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2.5 text-xs dark:border-slate-800"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                    {ev.summary}
                  </p>
                  <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {ev.start ? new Date(ev.start).toLocaleString() : 'TBD'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleImportGoogleEvent(ev)}
                  className="shrink-0 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-cyan-400"
                >
                  Link
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Split Workspace: Meeting List + Detail / AI Summary Studio */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-4 dark:border-slate-800 dark:bg-[#0F1D32]">
          <div className="border-b border-slate-200 px-4 py-3 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
            Client Meetings ({meetings.length})
          </div>
          <div className="divide-y divide-slate-200 max-h-[640px] overflow-y-auto dark:divide-slate-800">
            {meetings.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">
                No meetings tracked yet. Schedule one or sync Google Calendar.
              </p>
            ) : (
              meetings.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSelectedMeetingId(m.id)}
                  className={`w-full px-4 py-3.5 text-left transition-colors ${
                    selectedMeetingId === m.id
                      ? 'bg-blue-50/70 dark:bg-blue-950/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <p className="truncate text-sm font-semibold text-[#0B192C] dark:text-white">
                    {m.title}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                    {m.clientName}
                  </p>
                  <div className="mt-2 flex items-center gap-2 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    <Clock className="h-3 w-3" />
                    <span>{new Date(m.startAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`capitalize ${
                        m.status === 'cancelled'
                          ? 'text-red-600'
                          : m.status === 'completed'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-blue-600 dark:text-cyan-400'
                      }`}
                    >
                      {m.status}
                    </span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Right Detail Panel */}
        <div className="space-y-5 lg:col-span-8">
          {!selectedMeeting ? (
            <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-[#0F1D32]">
              Select a meeting to edit agendas, generate AI summaries, and extract action items.
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0F1D32]">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h3 className="font-display text-lg font-bold text-[#0B192C] dark:text-white">
                      {selectedMeeting.title}
                    </h3>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Client: <strong className="text-slate-700 dark:text-slate-200">{selectedMeeting.clientName}</strong> ·{' '}
                      <span className="font-mono tabular-nums">
                        {new Date(selectedMeeting.startAt).toLocaleString()}
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedMeeting.meetLink && (
                      <a
                        href={selectedMeeting.meetLink}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                      >
                        <Video className="h-3.5 w-3.5" />
                        Join Meet
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => openScheduleModal(selectedMeeting)}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                    >
                      Reschedule
                    </button>
                    {selectedMeeting.status !== 'cancelled' && (
                      <button
                        type="button"
                        onClick={() => handleCancelMeeting(selectedMeeting)}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Cancel
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-4 border-t border-slate-200 pt-4 text-xs sm:grid-cols-2 dark:border-slate-800">
                  <div>
                    <p className="font-semibold text-slate-500 dark:text-slate-400">Agenda</p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-300">
                      {selectedMeeting.agenda || 'No agenda attached.'}
                    </p>
                  </div>
                  <div>
                    <p className="font-semibold text-slate-500 dark:text-slate-400">Participants</p>
                    <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">
                      {selectedMeeting.attendees.length > 0
                        ? selectedMeeting.attendees.join(', ')
                        : 'No external participants recorded.'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Internal Meeting Notes & AI Summary Engine */}
              <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0F1D32]">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
                      <Lock className="h-3.5 w-3.5" />
                      Internal Transcript & Notes (Private)
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Paste raw call notes or transcript. Gemini generates both an internal recap
                      and a separate client-safe summary.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSaveNotesOnly}
                      disabled={savingNotes}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                    >
                      {savingNotes ? 'Saving...' : 'Save Notes'}
                    </button>
                    <button
                      type="button"
                      onClick={handleGenerateAISummary}
                      disabled={aiLoading}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B192C] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#162C4A] disabled:opacity-50 dark:bg-blue-600"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-cyan-400 dark:text-white" />
                      {aiLoading ? 'Summarizing...' : 'Generate AI Summary & Actions'}
                    </button>
                  </div>
                </div>

                <textarea
                  rows={5}
                  value={rawNotes}
                  onChange={(e) => setRawNotes(e.target.value)}
                  placeholder="Enter discussion points, decisions, blockers, and commitments made during the meeting..."
                  className="mt-3 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-[#08101D] dark:text-slate-100"
                />

                {internalSummary && (
                  <div className="mt-4 rounded-lg border border-amber-200/70 bg-amber-50/40 p-4 dark:border-amber-900/40 dark:bg-amber-950/20">
                    <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                      Internal Summary (Staff Only)
                    </p>
                    <p className="mt-1 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                      {internalSummary}
                    </p>
                  </div>
                )}

                {/* Client-Safe Approved Summary Editor */}
                <div className="mt-5 border-t border-slate-200 pt-5 dark:border-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-[#0B192C] dark:text-white">
                        Client Portal Summary
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {selectedMeeting.summaryApprovedForClient
                          ? 'Approved — visible to the client in the External Client Portal.'
                          : 'Draft — hidden from the client until explicitly approved.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        handleApproveClientSummary(!selectedMeeting.summaryApprovedForClient)
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
                        selectedMeeting.summaryApprovedForClient
                          ? 'border border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300'
                          : 'bg-blue-600 text-white hover:bg-blue-700'
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {selectedMeeting.summaryApprovedForClient
                        ? 'Approved for Client Portal (Unpublish)'
                        : 'Approve Summary for Client Portal'}
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    value={clientSafeSummary}
                    onChange={(e) => setClientSafeSummary(e.target.value)}
                    placeholder="Client-safe executive summary..."
                    className="mt-2.5 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                  />
                </div>

                {/* Extracted AI Action Items -> 1-Click Task Creation */}
                {aiResult && aiResult.actionItems.length > 0 && (
                  <div className="mt-5 border-t border-slate-200 pt-5 dark:border-slate-800">
                    <p className="text-sm font-semibold text-[#0B192C] dark:text-white">
                      Extracted Action Items ({aiResult.actionItems.length})
                    </p>
                    <div className="mt-2.5 divide-y divide-slate-200 dark:divide-slate-800">
                      {aiResult.actionItems.map((item, idx) => (
                        <div
                          key={idx}
                          className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                        >
                          <div>
                            <p className="font-medium text-slate-900 dark:text-slate-100">
                              {item.title}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              Owner: {item.ownerHint} · Target: {item.dueDateHint} · {item.priority}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleConvertActionItemToTask(item)}
                            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                          >
                            <CheckSquare className="h-3.5 w-3.5 text-blue-600 dark:text-cyan-400" />
                            Create Task
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Schedule / Reschedule Modal */}
      {showScheduleModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleSubmitSchedule}
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#0F1D32]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
                {rescheduleTarget ? 'Reschedule Meeting' : 'Schedule Client Meeting'}
              </h3>
              <button
                type="button"
                onClick={() => setShowScheduleModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Meeting title"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
              <select
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              >
                <option value="">Associate with Client...</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName} — {c.companyName}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-3 gap-2.5">
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-mono dark:border-slate-700 dark:bg-[#08101D]"
                />
                <input
                  type="time"
                  required
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-mono dark:border-slate-700 dark:bg-[#08101D]"
                />
                <input
                  type="time"
                  required
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-mono dark:border-slate-700 dark:bg-[#08101D]"
                />
              </div>
              <input
                type="text"
                value={extraAttendees}
                onChange={(e) => setExtraAttendees(e.target.value)}
                placeholder="Additional attendee emails (comma-separated)"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
              <textarea
                rows={3}
                value={agenda}
                onChange={(e) => setAgenda(e.target.value)}
                placeholder="Meeting agenda..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
              <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={sharedWithClient}
                    onChange={(e) => setSharedWithClient(e.target.checked)}
                  />
                  Show scheduled meeting in External Client Portal
                </label>
                {workspaceAccessToken && (
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={syncToGoogle}
                      onChange={(e) => setSyncToGoogle(e.target.checked)}
                    />
                    Sync directly to Google Calendar & generate Google Meet link
                  </label>
                )}
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowScheduleModal(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#0B192C] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600"
              >
                {rescheduleTarget ? 'Confirm Reschedule' : 'Schedule Meeting'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
