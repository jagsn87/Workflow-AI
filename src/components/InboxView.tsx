import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  CheckSquare,
  ExternalLink,
  Forward,
  Link2,
  Lock,
  Mail,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  Reply,
  Save,
  Search,
  Send,
  Sparkles,
  Star,
  Tag,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  addConversationInternalNote,
  appendConversationMessage,
  createConversationWithMessage,
  createTaskRecord,
} from '../lib/firestoreService';
import {
  modifyGmailThreadLabels,
  requestAIClassification,
  requestAIDraftReply,
  saveGmailDraft,
  sendGmailMessage,
  sendWhatsAppMessage,
} from '../lib/workspaceApi';
import type {
  AIClassification,
  Client,
  ConfirmDialogOptions,
  Conversation,
  ConversationMessage,
  ConversationNote,
  ConversationStatus,
  GmailThreadSummary,
  Member,
  PriorityLevel,
  WhatsAppStatus,
} from '../types/workflow';

type InboxFilter =
  | 'all'
  | 'gmail'
  | 'whatsapp'
  | 'unread'
  | 'important'
  | 'urgent'
  | 'assigned_to_me'
  | 'waiting_client'
  | 'waiting_team'
  | 'follow_up';

interface InboxViewProps {
  orgId: string;
  user: User;
  clients: Client[];
  members: Member[];
  conversations: Conversation[];
  gmailThreads: GmailThreadSummary[];
  workspaceAccessToken: string | null;
  whatsappStatus: WhatsAppStatus | null;
  presetFilter?: string;
  onSyncGmail: (query?: string) => Promise<void>;
  onSyncWhatsAppEvents: () => Promise<void>;
  onReconnectWorkspace: () => void;
  onGoToSettings: () => void;
  onConfirm: (opts: ConfirmDialogOptions, action: () => Promise<void>) => void;
  onToast: (tone: 'success' | 'error' | 'info', title: string, description?: string) => void;
  onAudit: (action: string, resourceType: string, resourceId: string, details: string) => void;
}

const FILTER_ITEMS: Array<{ id: InboxFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'gmail', label: 'Gmail' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'unread', label: 'Unread' },
  { id: 'important', label: 'Important' },
  { id: 'urgent', label: 'Urgent' },
  { id: 'assigned_to_me', label: 'Assigned to me' },
  { id: 'waiting_client', label: 'Waiting for client' },
  { id: 'waiting_team', label: 'Waiting for team' },
  { id: 'follow_up', label: 'Follow-up required' },
];

const AI_STYLES = [
  { id: 'professional', label: 'Professional' },
  { id: 'friendly', label: 'Friendly' },
  { id: 'short', label: 'Short' },
  { id: 'follow_up', label: 'Follow-up' },
  { id: 'meeting_confirmation', label: 'Meeting confirmation' },
  { id: 'info_request', label: 'Info request' },
  { id: 'document_request', label: 'Document request' },
  { id: 'client_update', label: 'Client update' },
];

export const InboxView: React.FC<InboxViewProps> = ({
  orgId,
  user,
  clients,
  members,
  conversations,
  gmailThreads,
  workspaceAccessToken,
  whatsappStatus,
  presetFilter,
  onSyncGmail,
  onSyncWhatsAppEvents,
  onReconnectWorkspace,
  onGoToSettings,
  onConfirm,
  onToast,
  onAudit,
}) => {
  const [activeFilter, setActiveFilter] = useState<InboxFilter>(
    (presetFilter as InboxFilter) || 'all'
  );
  const [searchText, setSearchText] = useState('');
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [selectedGmailId, setSelectedGmailId] = useState<string | null>(null);

  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [internalNotes, setInternalNotes] = useState<ConversationNote[]>([]);
  const [noteInput, setNoteInput] = useState('');

  // Reply / Compose State
  const [replyBody, setReplyBody] = useState('');
  const [replySubject, setReplySubject] = useState('');
  const [replyTo, setReplyTo] = useState('');
  const [replyMode, setReplyMode] = useState<'reply' | 'forward'>('reply');
  const [waMode, setWaMode] = useState<'text' | 'template'>('text');
  const [waTemplateName, setWaTemplateName] = useState('hello_world');
  const [waOptInConfirmed, setWaOptInConfirmed] = useState(true);
  const [waWithinWindow, setWaWithinWindow] = useState(true);

  // Compose New Email Modal
  const [showComposeModal, setShowComposeModal] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeCc, setComposeCc] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');

  // New WhatsApp / Tracked Thread Modal
  const [showLogModal, setShowLogModal] = useState(false);
  const [logChannel, setLogChannel] = useState<'gmail' | 'whatsapp'>('whatsapp');
  const [logClientId, setLogClientId] = useState('');
  const [logSubject, setLogSubject] = useState('');
  const [logBody, setLogBody] = useState('');

  // AI State
  const [aiStyle, setAiStyle] = useState('professional');
  const [aiExtraNotes, setAiExtraNotes] = useState('');
  const [aiDraftLoading, setAiDraftLoading] = useState(false);
  const [aiClassifyLoading, setAiClassifyLoading] = useState(false);
  const [aiClassification, setAiClassification] = useState<AIClassification | null>(null);
  const [syncingGmail, setSyncingGmail] = useState(false);

  useEffect(() => {
    if (presetFilter && FILTER_ITEMS.some((f) => f.id === presetFilter)) {
      setActiveFilter(presetFilter as InboxFilter);
    }
  }, [presetFilter]);

  const selectedConv = useMemo(
    () => conversations.find((c) => c.id === selectedConvId) || null,
    [conversations, selectedConvId]
  );

  const selectedGmail = useMemo(
    () => gmailThreads.find((g) => g.id === selectedGmailId) || null,
    [gmailThreads, selectedGmailId]
  );

  // Subscribe to messages & internal notes for selected Firestore conversation
  useEffect(() => {
    if (!selectedConvId) {
      setMessages([]);
      setInternalNotes([]);
      return;
    }

    const msgPath = `organizations/${orgId}/conversations/${selectedConvId}/messages`;
    const msgQuery = query(collection(db, msgPath), orderBy('createdAt', 'asc'), limit(50));
    const unsubMsgs = onSnapshot(
      msgQuery,
      (snap) => {
        setMessages(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ConversationMessage, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, msgPath)
    );

    const notePath = `organizations/${orgId}/conversationNotes`;
    const noteQuery = query(
      collection(db, notePath),
      where('conversationId', '==', selectedConvId),
      limit(30)
    );
    const unsubNotes = onSnapshot(
      noteQuery,
      (snap) => {
        setInternalNotes(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ConversationNote, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, notePath)
    );

    return () => {
      unsubMsgs();
      unsubNotes();
    };
  }, [orgId, selectedConvId]);

  // Reset draft composer when switching thread
  useEffect(() => {
    setAiClassification(null);
    setReplyBody('');
    setReplyMode('reply');
    if (selectedConv) {
      setReplySubject(
        selectedConv.subject.startsWith('Re:') ? selectedConv.subject : `Re: ${selectedConv.subject}`
      );
      setReplyTo(selectedConv.clientEmail || '');
    } else if (selectedGmail) {
      setReplySubject(
        selectedGmail.subject.startsWith('Re:')
          ? selectedGmail.subject
          : `Re: ${selectedGmail.subject}`
      );
      setReplyTo(selectedGmail.fromEmail);
    }
  }, [selectedConv?.id, selectedGmail?.id]);

  // Unified list combining tracked Firestore conversations + live Gmail threads not yet imported
  const unifiedItems = useMemo(() => {
    const importedExternalIds = new Set(
      conversations.map((c) => c.externalThreadId).filter(Boolean)
    );
    const q = searchText.trim().toLowerCase();

    const convItems = conversations
      .filter((c) => {
        if (activeFilter === 'gmail' && c.channel !== 'gmail') return false;
        if (activeFilter === 'whatsapp' && c.channel !== 'whatsapp') return false;
        if (activeFilter === 'unread' && !c.unread) return false;
        if (activeFilter === 'important' && !c.important) return false;
        if (activeFilter === 'urgent' && c.priority !== 'urgent') return false;
        if (activeFilter === 'assigned_to_me' && c.assignedToUid !== user.uid) return false;
        if (activeFilter === 'waiting_client' && c.status !== 'waiting_client') return false;
        if (activeFilter === 'waiting_team' && c.status !== 'waiting_team') return false;
        if (activeFilter === 'follow_up' && c.status !== 'follow_up') return false;
        if (q) {
          const hay = `${c.clientName} ${c.companyName || ''} ${c.subject} ${c.preview || ''} ${c.aiCategory || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return c.status !== 'archived';
      })
      .map((c) => ({
        kind: 'firestore' as const,
        id: c.id,
        channel: c.channel,
        clientName: c.clientName,
        companyName: c.companyName || '',
        subject: c.subject,
        preview: c.preview || '',
        lastInteraction: c.lastInteractionAt || '',
        assignedToName: c.assignedToName || 'Unassigned',
        priority: c.priority,
        status: c.status,
        unread: c.unread,
        important: c.important,
        pendingAction: c.pendingAction || '',
        aiCategory: c.aiCategory || '',
      }));

    const liveGmailItems = gmailThreads
      .filter((g) => !importedExternalIds.has(g.id))
      .filter((g) => {
        if (activeFilter === 'whatsapp') return false;
        if (activeFilter === 'unread' && !g.unread) return false;
        if (activeFilter === 'important' && !g.important) return false;
        if (
          activeFilter === 'urgent' ||
          activeFilter === 'assigned_to_me' ||
          activeFilter === 'waiting_client' ||
          activeFilter === 'waiting_team' ||
          activeFilter === 'follow_up'
        ) {
          return false;
        }
        if (q) {
          const hay = `${g.fromName} ${g.fromEmail} ${g.subject} ${g.snippet}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((g) => ({
        kind: 'gmail_live' as const,
        id: g.id,
        channel: 'gmail' as const,
        clientName: g.fromName,
        companyName: g.fromEmail,
        subject: g.subject,
        preview: g.snippet,
        lastInteraction: g.date,
        assignedToName: 'Live Gmail',
        priority: (g.important ? 'high' : 'medium') as PriorityLevel,
        status: 'open' as ConversationStatus,
        unread: g.unread,
        important: g.important,
        pendingAction: '',
        aiCategory: '',
      }));

    return [...convItems, ...liveGmailItems];
  }, [activeFilter, conversations, gmailThreads, searchText, user.uid]);

  // Auto-select first item if none selected
  useEffect(() => {
    if (!selectedConvId && !selectedGmailId && unifiedItems.length > 0) {
      const first = unifiedItems[0];
      if (first.kind === 'firestore') setSelectedConvId(first.id);
      else setSelectedGmailId(first.id);
    }
  }, [selectedConvId, selectedGmailId, unifiedItems]);

  const handleSyncGmailClick = async () => {
    setSyncingGmail(true);
    try {
      await onSyncGmail(searchText);
    } finally {
      setSyncingGmail(false);
    }
  };

  const handleImportGmailToCrm = async (gmail: GmailThreadSummary, linkClientId?: string) => {
    const matchedClient =
      clients.find((c) => c.id === linkClientId) ||
      clients.find((c) => c.email.toLowerCase() === gmail.fromEmail.toLowerCase());

    const convId = await createConversationWithMessage(
      orgId,
      {
        channel: 'gmail',
        externalThreadId: gmail.id,
        clientId: matchedClient?.id || '',
        clientName: matchedClient?.fullName || gmail.fromName,
        clientEmail: matchedClient?.email || gmail.fromEmail,
        companyName: matchedClient?.companyName || '',
        subject: gmail.subject,
        preview: gmail.snippet,
        assignedToUid: user.uid,
        assignedToName: user.displayName || user.email || 'Team Member',
        priority: gmail.important ? 'high' : 'medium',
        status: 'waiting_team',
        unread: gmail.unread,
        important: gmail.important,
        pendingAction: 'Review incoming Gmail thread',
        aiCategory: '',
        aiIntent: '',
        aiSuggestedNextStep: '',
        sharedWithClient: false,
        lastInteractionAt: new Date().toISOString(),
      },
      {
        direction: 'inbound',
        senderName: gmail.fromName,
        senderAddress: gmail.fromEmail,
        body: gmail.body || gmail.snippet || '(Empty message body)',
        deliveryStatus: 'received',
        authorUid: user.uid,
      }
    );

    setSelectedGmailId(null);
    setSelectedConvId(convId);
    onAudit('track_gmail_thread', 'conversation', convId, `Linked Gmail thread "${gmail.subject}" to workspace CRM`);
    onToast('success', 'Thread linked to CRM', 'You can now assign owners, add internal notes, and classify with AI.');
  };

  const handleClassifyWithAI = async () => {
    setAiClassifyLoading(true);
    try {
      const idToken = await user.getIdToken();
      const payload = selectedConv
        ? {
            channel: selectedConv.channel,
            senderName: selectedConv.clientName,
            senderAddress: selectedConv.clientEmail || '',
            subject: selectedConv.subject,
            body:
              messages.map((m) => `${m.senderName}: ${m.body}`).join('\n\n') ||
              selectedConv.preview ||
              selectedConv.subject,
          }
        : selectedGmail
          ? {
              channel: 'gmail',
              senderName: selectedGmail.fromName,
              senderAddress: selectedGmail.fromEmail,
              subject: selectedGmail.subject,
              body: selectedGmail.body || selectedGmail.snippet,
            }
          : null;

      if (!payload) return;

      const { classification } = await requestAIClassification(idToken, payload);
      setAiClassification(classification);

      if (selectedConv) {
        await updateDoc(doc(db, `organizations/${orgId}/conversations/${selectedConv.id}`), {
          aiCategory: classification.category.slice(0, 80),
          aiIntent: classification.intent.slice(0, 300),
          aiSuggestedNextStep: classification.suggestedNextStep.slice(0, 360),
          pendingAction: classification.requiredAction.slice(0, 240),
          priority: classification.priority,
          updatedAt: serverTimestamp(),
        });
      }
      onToast('success', 'AI Classification Complete', `Categorized as ${classification.category}`);
    } catch (err) {
      onToast('error', 'Classification Failed', err instanceof Error ? err.message : 'Unable to classify.');
    } finally {
      setAiClassifyLoading(false);
    }
  };

  const handleGenerateAIDraft = async () => {
    setAiDraftLoading(true);
    try {
      const idToken = await user.getIdToken();
      const channel: 'gmail' | 'whatsapp' =
        selectedConv?.channel === 'whatsapp' ? 'whatsapp' : 'gmail';
      const threadContext = selectedConv
        ? messages.map((m) => `[${m.direction}] ${m.senderName}: ${m.body}`).join('\n') ||
          selectedConv.preview ||
          ''
        : selectedGmail?.body || selectedGmail?.snippet || '';

      const { draft } = await requestAIDraftReply(idToken, {
        channel,
        style: aiStyle,
        clientName: selectedConv?.clientName || selectedGmail?.fromName || 'Client',
        companyName: selectedConv?.companyName || '',
        subject: selectedConv?.subject || selectedGmail?.subject || '',
        threadContext,
        extraInstructions: aiExtraNotes,
        senderName: user.displayName || user.email || 'WorkFlow AI Team',
      });

      setReplyBody(draft.body);
      if (draft.subject && channel === 'gmail') {
        setReplySubject(draft.subject);
      }
      onToast('info', 'Editable AI Draft Ready', draft.toneNote);
    } catch (err) {
      onToast('error', 'Draft Generation Failed', err instanceof Error ? err.message : 'Unable to generate draft.');
    } finally {
      setAiDraftLoading(false);
    }
  };

  const handleSendReply = () => {
    if (!replyBody.trim() && waMode !== 'template') {
      onToast('error', 'Message is empty', 'Write or generate a reply before sending.');
      return;
    }

    const activeChannel = selectedConv?.channel || 'gmail';

    if (activeChannel === 'whatsapp') {
      const linkedClient = clients.find((c) => c.id === selectedConv?.clientId);
      const destinationPhone = linkedClient?.whatsappNumber || replyTo;
      onConfirm(
        {
          title: 'Send WhatsApp Business Message?',
          description:
            'This sends a live outbound WhatsApp message via Meta WhatsApp Business Cloud API after human approval.',
          confirmLabel: 'Approve & Send WhatsApp',
          details: [
            `Recipient: ${destinationPhone || 'Not set'}`,
            `Mode: ${waMode === 'template' ? `Approved Template (${waTemplateName})` : '24h Customer Service Window Text'}`,
            `Preview: ${(waMode === 'template' ? `[Template: ${waTemplateName}]` : replyBody).slice(0, 120)}`,
          ],
        },
        async () => {
          const idToken = await user.getIdToken();
          const res = await sendWhatsAppMessage(idToken, {
            to: destinationPhone,
            text: replyBody,
            mode: waMode,
            templateName: waTemplateName,
            optInConfirmed: waOptInConfirmed,
            withinServiceWindow: waWithinWindow,
          });
          if (selectedConv) {
            await appendConversationMessage(orgId, selectedConv.id, {
              direction: 'outbound',
              senderName: user.displayName || user.email || 'Team',
              senderAddress: user.email || '',
              body: waMode === 'template' ? `[WhatsApp Template: ${waTemplateName}]` : replyBody,
              channel: 'whatsapp',
              deliveryStatus: res.deliveryStatus === 'sent' ? 'sent' : 'delivered',
              sharedWithClient: selectedConv.sharedWithClient,
              authorUid: user.uid,
            });
            onAudit('send_whatsapp', 'conversation', selectedConv.id, `Sent WhatsApp message to ${destinationPhone}`);
          }
          setReplyBody('');
          onToast('success', 'WhatsApp Message Sent', 'Delivered to Meta Cloud API.');
        }
      );
      return;
    }

    if (activeChannel === 'portal' && selectedConv) {
      onConfirm(
        {
          title: 'Post Reply to Client Portal?',
          description: `This response will be visible to ${selectedConv.clientName} inside the External Client Portal.`,
          confirmLabel: 'Send Portal Reply',
          details: [`Client: ${selectedConv.clientName}`, `Subject: ${selectedConv.subject}`],
        },
        async () => {
          await appendConversationMessage(orgId, selectedConv.id, {
            direction: 'outbound',
            senderName: user.displayName || user.email || 'Team',
            senderAddress: user.email || '',
            body: replyBody.trim(),
            channel: 'portal',
            deliveryStatus: 'sent',
            sharedWithClient: true,
            authorUid: user.uid,
          });
          onAudit('send_portal_reply', 'conversation', selectedConv.id, `Replied to client portal thread ${selectedConv.subject}`);
          setReplyBody('');
          onToast('success', 'Portal Reply Sent', 'Client can now view your response.');
        }
      );
      return;
    }

    // Gmail send with mandatory Workspace confirmation dialog
    if (!workspaceAccessToken) {
      onToast('error', 'Google Workspace Disconnected', 'Reconnect Google Workspace to send live Gmail messages.');
      return;
    }
    const targetEmail = replyTo.trim();
    if (!targetEmail) {
      onToast('error', 'Recipient Required', 'Enter a recipient email address.');
      return;
    }

    onConfirm(
      {
        title: replyMode === 'forward' ? 'Forward Email via Gmail?' : 'Send Email via Gmail?',
        description: `WorkFlow AI will send this message directly from your connected Gmail account (${user.email}).`,
        confirmLabel: 'Approve & Send Email',
        details: [
          `To: ${targetEmail}`,
          `Subject: ${replySubject}`,
          `Length: ${replyBody.trim().length} characters`,
        ],
      },
      async () => {
        const externalThreadId =
          replyMode === 'reply' ? selectedConv?.externalThreadId || selectedGmail?.id : undefined;
        await sendGmailMessage(workspaceAccessToken, {
          to: targetEmail,
          subject: replySubject,
          body: replyBody.trim(),
          threadId: externalThreadId,
        });
        if (selectedConv) {
          await appendConversationMessage(orgId, selectedConv.id, {
            direction: 'outbound',
            senderName: user.displayName || user.email || 'Team',
            senderAddress: user.email || '',
            body: replyBody.trim(),
            channel: 'gmail',
            deliveryStatus: 'sent',
            sharedWithClient: selectedConv.sharedWithClient,
            authorUid: user.uid,
          });
          onAudit('send_gmail', 'conversation', selectedConv.id, `Sent Gmail message to ${targetEmail}`);
        }
        setReplyBody('');
        onToast('success', 'Email Sent via Gmail', `Delivered to ${targetEmail}`);
        await onSyncGmail();
      }
    );
  };

  const handleSaveDraft = () => {
    if (!workspaceAccessToken) {
      onToast('error', 'Google Workspace Disconnected', 'Reconnect Google Workspace to save Gmail drafts.');
      return;
    }
    onConfirm(
      {
        title: 'Save Draft to Gmail?',
        description: 'This creates a draft inside your connected Gmail account.',
        confirmLabel: 'Save Draft',
        details: [`To: ${replyTo || '(No recipient)'}`, `Subject: ${replySubject}`],
      },
      async () => {
        await saveGmailDraft(workspaceAccessToken, {
          to: replyTo,
          subject: replySubject,
          body: replyBody,
          threadId: selectedConv?.externalThreadId || selectedGmail?.id,
        });
        onToast('success', 'Draft Saved to Gmail', 'You can finish editing it here or in Gmail.');
      }
    );
  };

  const handleArchiveThread = () => {
    const gmailThreadId = selectedConv?.externalThreadId || selectedGmail?.id;
    onConfirm(
      {
        title: 'Archive Conversation?',
        description: gmailThreadId
          ? 'This will remove the INBOX label in Gmail and archive the conversation in WorkFlow AI.'
          : 'This will archive the conversation from the active inbox queue.',
        confirmLabel: 'Archive',
        tone: 'danger',
      },
      async () => {
        if (gmailThreadId && workspaceAccessToken) {
          await modifyGmailThreadLabels(workspaceAccessToken, gmailThreadId, [], ['INBOX']);
        }
        if (selectedConv) {
          await updateDoc(doc(db, `organizations/${orgId}/conversations/${selectedConv.id}`), {
            status: 'archived',
            unread: false,
            updatedAt: serverTimestamp(),
          });
          onAudit('archive_conversation', 'conversation', selectedConv.id, `Archived "${selectedConv.subject}"`);
        }
        setSelectedConvId(null);
        setSelectedGmailId(null);
        onToast('success', 'Conversation Archived');
        if (gmailThreadId) await onSyncGmail();
      }
    );
  };

  const handleToggleImportant = async () => {
    if (selectedConv) {
      const next = !selectedConv.important;
      await updateDoc(doc(db, `organizations/${orgId}/conversations/${selectedConv.id}`), {
        important: next,
        updatedAt: serverTimestamp(),
      });
      if (selectedConv.externalThreadId && workspaceAccessToken) {
        await modifyGmailThreadLabels(
          workspaceAccessToken,
          selectedConv.externalThreadId,
          next ? ['STARRED'] : [],
          next ? [] : ['STARRED']
        );
      }
    }
  };

  const handleUpdateConversationField = async (updates: Partial<Conversation>) => {
    if (!selectedConv) return;
    const path = `organizations/${orgId}/conversations/${selectedConv.id}`;
    try {
      await updateDoc(doc(db, path), {
        ...updates,
        updatedAt: serverTimestamp(),
      });
      onToast('success', 'Conversation Updated');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedConv || !noteInput.trim()) return;
    await addConversationInternalNote(
      orgId,
      selectedConv.id,
      user.uid,
      user.displayName || user.email || 'Team Member',
      noteInput.trim()
    );
    setNoteInput('');
    onToast('success', 'Internal Note Saved', 'Visible only to internal team members.');
  };

  const handleCreateFollowUpTask = async () => {
    const subject = selectedConv?.subject || selectedGmail?.subject || 'Client follow-up';
    const clientId = selectedConv?.clientId || '';
    const clientName = selectedConv?.clientName || selectedGmail?.fromName || '';
    const clientEmail = selectedConv?.clientEmail || selectedGmail?.fromEmail || '';
    const due = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);

    const taskId = await createTaskRecord(orgId, user.uid, {
      title: `Follow up: ${subject}`.slice(0, 220),
      description:
        selectedConv?.aiSuggestedNextStep ||
        selectedConv?.pendingAction ||
        'Created directly from Unified Inbox conversation.',
      clientId,
      clientName,
      clientEmail,
      sourceType: 'conversation',
      sourceId: selectedConv?.id || selectedGmail?.id || '',
      assigneeUid: selectedConv?.assignedToUid || user.uid,
      assigneeName: selectedConv?.assignedToName || user.displayName || user.email || 'Team',
      status: 'todo',
      priority: selectedConv?.priority || 'medium',
      dueDate: due,
      approvalStatus: 'none',
      sharedWithClient: false,
      milestoneProgress: 0,
    });
    onAudit('create_followup_task', 'task', taskId, `Created follow-up task from inbox "${subject}"`);
    onToast('success', 'Follow-Up Task Created', `Due ${due}`);
  };

  const handleSendNewEmail = (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspaceAccessToken) {
      onToast('error', 'Reconnect Workspace', 'Google Workspace connection is required to send Gmail.');
      return;
    }
    onConfirm(
      {
        title: 'Send New Gmail Message?',
        description: `Send this email directly from ${user.email} to ${composeTo}?`,
        confirmLabel: 'Send Email',
        details: [`To: ${composeTo}`, `Subject: ${composeSubject}`],
      },
      async () => {
        const sent = await sendGmailMessage(workspaceAccessToken, {
          to: composeTo.trim(),
          cc: composeCc.trim() || undefined,
          subject: composeSubject.trim(),
          body: composeBody.trim(),
        });
        const matched = clients.find(
          (c) => c.email.toLowerCase() === composeTo.trim().toLowerCase()
        );
        await createConversationWithMessage(
          orgId,
          {
            channel: 'gmail',
            externalThreadId: sent.threadId || '',
            clientId: matched?.id || '',
            clientName: matched?.fullName || composeTo.trim(),
            clientEmail: composeTo.trim(),
            companyName: matched?.companyName || '',
            subject: composeSubject.trim(),
            preview: composeBody.trim().slice(0, 200),
            assignedToUid: user.uid,
            assignedToName: user.displayName || user.email || 'Team',
            priority: 'medium',
            status: 'waiting_client',
            unread: false,
            important: false,
            pendingAction: 'Awaiting client response',
            aiCategory: 'Existing Client',
            aiIntent: '',
            aiSuggestedNextStep: '',
            sharedWithClient: false,
            lastInteractionAt: new Date().toISOString(),
          },
          {
            direction: 'outbound',
            senderName: user.displayName || user.email || 'Team',
            senderAddress: user.email || '',
            body: composeBody.trim(),
            deliveryStatus: 'sent',
            authorUid: user.uid,
          }
        );
        setShowComposeModal(false);
        setComposeTo('');
        setComposeCc('');
        setComposeSubject('');
        setComposeBody('');
        onToast('success', 'Email Sent & Logged');
        await onSyncGmail();
      }
    );
  };

  const handleLogManualThread = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = clients.find((c) => c.id === logClientId);
    if (!client || !logSubject.trim() || !logBody.trim()) return;
    const convId = await createConversationWithMessage(
      orgId,
      {
        channel: logChannel,
        externalThreadId: '',
        clientId: client.id,
        clientName: client.fullName,
        clientEmail: client.email,
        companyName: client.companyName,
        subject: logSubject.trim(),
        preview: logBody.trim().slice(0, 200),
        assignedToUid: user.uid,
        assignedToName: user.displayName || user.email || 'Team',
        priority: 'medium',
        status: 'waiting_team',
        unread: true,
        important: false,
        pendingAction: 'Review logged client conversation',
        aiCategory: '',
        aiIntent: '',
        aiSuggestedNextStep: '',
        sharedWithClient: false,
        lastInteractionAt: new Date().toISOString(),
      },
      {
        direction: 'inbound',
        senderName: client.fullName,
        senderAddress: logChannel === 'whatsapp' ? client.whatsappNumber || client.phone : client.email,
        body: logBody.trim(),
        deliveryStatus: 'received',
        authorUid: user.uid,
      }
    );
    setSelectedConvId(convId);
    setSelectedGmailId(null);
    setShowLogModal(false);
    setLogSubject('');
    setLogBody('');
    onToast('success', 'Conversation Logged to Inbox');
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar: Filters + Search + Live Actions */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0F1D32]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative min-w-[240px] flex-1 max-w-md">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search Gmail, WhatsApp, clients, or AI topics..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-[#08101D] dark:text-slate-100"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {workspaceAccessToken ? (
              <button
                type="button"
                onClick={handleSyncGmailClick}
                disabled={syncingGmail}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingGmail ? 'animate-spin' : ''}`} />
                Sync Gmail
              </button>
            ) : (
              <button
                type="button"
                onClick={onReconnectWorkspace}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
              >
                <Mail className="h-3.5 w-3.5" />
                Connect Gmail
              </button>
            )}

            {whatsappStatus?.connected ? (
              <button
                type="button"
                onClick={onSyncWhatsAppEvents}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <MessageSquare className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Sync WhatsApp
              </button>
            ) : (
              <button
                type="button"
                onClick={onGoToSettings}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                <MessageSquare className="h-3.5 w-3.5 text-slate-400" />
                WhatsApp Disconnected — Setup
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowLogModal(true)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <Plus className="h-3.5 w-3.5" />
              Log Thread
            </button>

            <button
              type="button"
              onClick={() => setShowComposeModal(true)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0B192C] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <Mail className="h-3.5 w-3.5" />
              Compose Email
            </button>
          </div>
        </div>

        {/* 10 Segmented Filter Controls */}
        <div className="flex items-center gap-1 overflow-x-auto pt-1">
          {FILTER_ITEMS.map((item) => {
            const active = activeFilter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveFilter(item.id)}
                className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[#0B192C] text-white dark:bg-blue-600'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Split Inbox Workspace */}
      <div className="grid min-h-[640px] grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Column 1: Conversation Queue */}
        <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-4 dark:border-slate-800 dark:bg-[#0F1D32]">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Conversations ({unifiedItems.length})
            </span>
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {gmailThreads.length} Gmail synced
            </span>
          </div>

          <div className="flex-1 divide-y divide-slate-200 overflow-y-auto dark:divide-slate-800">
            {unifiedItems.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  No matching conversations
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Sync Gmail, switch filters, or log a new client thread.
                </p>
              </div>
            ) : (
              unifiedItems.map((item) => {
                const isSelected =
                  (item.kind === 'firestore' && selectedConvId === item.id) ||
                  (item.kind === 'gmail_live' && selectedGmailId === item.id);
                return (
                  <button
                    key={`${item.kind}-${item.id}`}
                    type="button"
                    onClick={() => {
                      if (item.kind === 'firestore') {
                        setSelectedConvId(item.id);
                        setSelectedGmailId(null);
                      } else {
                        setSelectedGmailId(item.id);
                        setSelectedConvId(null);
                      }
                    }}
                    className={`w-full px-4 py-3.5 text-left transition-colors ${
                      isSelected
                        ? 'bg-blue-50/70 dark:bg-blue-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`truncate text-sm ${
                          item.unread
                            ? 'font-semibold text-[#0B192C] dark:text-white'
                            : 'font-medium text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {item.clientName}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] uppercase text-slate-500 dark:text-slate-400">
                        {item.channel}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs font-medium text-slate-700 dark:text-slate-300">
                      {item.subject}
                    </p>
                    <p className="mt-1 line-clamp-1 text-xs text-slate-500 dark:text-slate-400">
                      {item.preview || 'No preview available'}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span
                        className={
                          item.priority === 'urgent'
                            ? 'font-semibold text-red-600 dark:text-red-400'
                            : item.priority === 'high'
                              ? 'font-medium text-amber-600 dark:text-amber-400'
                              : ''
                        }
                      >
                        {item.priority}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{item.status.replace('_', ' ')}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{item.assignedToName}</span>
                      {item.aiCategory && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-cyan-700 dark:text-cyan-400">{item.aiCategory}</span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Column 2: Active Thread & Reply Composer */}
        <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-5 dark:border-slate-800 dark:bg-[#0F1D32]">
          {!selectedConv && !selectedGmail ? (
            <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
              <InboxEmptyIcon />
              <p className="mt-3 text-sm font-medium text-slate-700 dark:text-slate-200">
                Select a conversation to view full context
              </p>
              <p className="mt-1 max-w-xs text-xs text-slate-500 dark:text-slate-400">
                Inspect Gmail threads, WhatsApp history, AI classification, and draft editable
                human-approved responses.
              </p>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate font-display text-base font-semibold text-[#0B192C] dark:text-white">
                      {selectedConv ? selectedConv.subject : selectedGmail?.subject}
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {selectedConv
                        ? `${selectedConv.clientName}${selectedConv.companyName ? ` · ${selectedConv.companyName}` : ''} · ${selectedConv.channel.toUpperCase()}`
                        : `${selectedGmail?.fromName} <${selectedGmail?.fromEmail}> · Live Gmail`}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {selectedConv && (
                      <button
                        type="button"
                        onClick={handleToggleImportant}
                        className={`rounded-md p-1.5 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 ${
                          selectedConv.important ? 'text-amber-500' : 'text-slate-400'
                        }`}
                        title="Toggle Important"
                      >
                        <Star className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleCreateFollowUpTask}
                      className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                      title="Create Follow-up Task"
                    >
                      <CheckSquare className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={handleArchiveThread}
                      className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-red-600 dark:text-slate-400 dark:hover:bg-slate-800"
                      title="Archive Conversation"
                    >
                      <Archive className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {selectedGmail && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Live Gmail thread — track in CRM to assign employees and add internal notes.
                    </span>
                    <button
                      type="button"
                      onClick={() => handleImportGmailToCrm(selectedGmail)}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      Track in CRM
                    </button>
                  </div>
                )}

                {selectedConv && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
                    <select
                      value={selectedConv.status}
                      onChange={(e) =>
                        handleUpdateConversationField({
                          status: e.target.value as ConversationStatus,
                        })
                      }
                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-[#08101D] dark:text-slate-200"
                    >
                      <option value="open">Open</option>
                      <option value="waiting_team">Waiting for Team</option>
                      <option value="waiting_client">Waiting for Client</option>
                      <option value="follow_up">Follow-up Required</option>
                    </select>

                    <select
                      value={selectedConv.priority}
                      onChange={(e) =>
                        handleUpdateConversationField({
                          priority: e.target.value as PriorityLevel,
                        })
                      }
                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-[#08101D] dark:text-slate-200"
                    >
                      <option value="low">Low Priority</option>
                      <option value="medium">Medium Priority</option>
                      <option value="high">High Priority</option>
                      <option value="urgent">Urgent</option>
                    </select>

                    <select
                      value={selectedConv.assignedToUid || ''}
                      onChange={(e) => {
                        const m = members.find((x) => x.uid === e.target.value);
                        handleUpdateConversationField({
                          assignedToUid: m?.uid || '',
                          assignedToName: m?.displayName || 'Unassigned',
                        });
                      }}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-[#08101D] dark:text-slate-200"
                    >
                      <option value="">Unassigned</option>
                      {members.map((m) => (
                        <option key={m.uid} value={m.uid}>
                          {m.displayName}
                        </option>
                      ))}
                    </select>

                    <select
                      value={selectedConv.clientId || ''}
                      onChange={(e) => {
                        const cli = clients.find((c) => c.id === e.target.value);
                        if (cli) {
                          handleUpdateConversationField({
                            clientId: cli.id,
                            clientName: cli.fullName,
                            clientEmail: cli.email,
                            companyName: cli.companyName,
                          });
                        }
                      }}
                      className="max-w-[160px] rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-[#08101D] dark:text-slate-200"
                    >
                      <option value="">Link Client...</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.fullName} ({c.companyName})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Message History */}
              <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
                {selectedConv ? (
                  messages.length === 0 ? (
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                      {selectedConv.preview}
                    </p>
                  ) : (
                    messages.map((m) => (
                      <div
                        key={m.id}
                        className={`rounded-lg border p-3.5 text-sm ${
                          m.direction === 'outbound'
                            ? 'ml-6 border-blue-200 bg-blue-50/60 dark:border-blue-900/50 dark:bg-blue-950/25'
                            : 'mr-6 border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-[#08101D]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {m.senderName}
                          </span>
                          <span className="font-mono text-[11px] capitalize">
                            {m.channel} · {m.deliveryStatus}
                          </span>
                        </div>
                        <p className="mt-2 whitespace-pre-wrap leading-relaxed text-slate-700 dark:text-slate-200">
                          {m.body}
                        </p>
                      </div>
                    ))
                  )
                ) : selectedGmail ? (
                  <>
                    {selectedGmail.attachments.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
                        <Paperclip className="h-3.5 w-3.5 text-slate-400" />
                        {selectedGmail.attachments.map((att, idx) => (
                          <span key={idx} className="font-mono">
                            {att.filename} ({Math.max(1, Math.round(att.size / 1024))} KB)
                          </span>
                        ))}
                      </div>
                    )}
                    {selectedGmail.messages.map((gm) => (
                      <div
                        key={gm.id}
                        className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm dark:border-slate-800 dark:bg-[#08101D]"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span className="truncate font-semibold text-slate-800 dark:text-slate-200">
                            {gm.from}
                          </span>
                          <span className="shrink-0 font-mono text-[11px]">{gm.date}</span>
                        </div>
                        <p className="mt-2 whitespace-pre-wrap leading-relaxed text-slate-700 dark:text-slate-200">
                          {gm.body}
                        </p>
                      </div>
                    ))}
                  </>
                ) : null}
              </div>

              {/* Editable Reply / Forward / WhatsApp Composer */}
              <div className="border-t border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-[#08101D]/60">
                {selectedConv?.channel === 'whatsapp' ? (
                  <div className="mb-3 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setWaMode('text')}
                          className={`rounded px-2.5 py-1 font-medium ${
                            waMode === 'text'
                              ? 'bg-[#0B192C] text-white dark:bg-blue-600'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          24h Window Text
                        </button>
                        <button
                          type="button"
                          onClick={() => setWaMode('template')}
                          className={`rounded px-2.5 py-1 font-medium ${
                            waMode === 'template'
                              ? 'bg-[#0B192C] text-white dark:bg-blue-600'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          Approved Template
                        </button>
                      </div>
                      <span
                        className={
                          whatsappStatus?.connected
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }
                      >
                        {whatsappStatus?.connected ? 'Meta Cloud API Ready' : 'Disconnected — Configure in Settings'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600 dark:text-slate-400">
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={waOptInConfirmed}
                          onChange={(e) => setWaOptInConfirmed(e.target.checked)}
                        />
                        Customer opt-in verified
                      </label>
                      {waMode === 'text' && (
                        <label className="inline-flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={waWithinWindow}
                            onChange={(e) => setWaWithinWindow(e.target.checked)}
                          />
                          Within 24h service window
                        </label>
                      )}
                    </div>
                    {waMode === 'template' && (
                      <input
                        type="text"
                        value={waTemplateName}
                        onChange={(e) => setWaTemplateName(e.target.value)}
                        placeholder="Approved Meta template name (e.g. client_update_v1)"
                        className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                      />
                    )}
                  </div>
                ) : (
                  <div className="mb-2.5 flex flex-wrap items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setReplyMode('reply')}
                      className={`inline-flex items-center gap-1 rounded px-2 py-1 font-medium ${
                        replyMode === 'reply'
                          ? 'bg-[#0B192C] text-white dark:bg-blue-600'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Reply className="h-3 w-3" /> Reply
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setReplyMode('forward');
                        setReplySubject(`Fwd: ${selectedConv?.subject || selectedGmail?.subject || ''}`);
                        setReplyTo('');
                      }}
                      className={`inline-flex items-center gap-1 rounded px-2 py-1 font-medium ${
                        replyMode === 'forward'
                          ? 'bg-[#0B192C] text-white dark:bg-blue-600'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Forward className="h-3 w-3" /> Forward
                    </button>
                    <input
                      type="text"
                      value={replyTo}
                      onChange={(e) => setReplyTo(e.target.value)}
                      placeholder="Recipient email"
                      className="min-w-[160px] flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    />
                  </div>
                )}

                {waMode !== 'template' && (
                  <textarea
                    rows={4}
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    placeholder="Write your response or generate an editable draft with the AI Assistant..."
                    className="w-full rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                )}

                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Human approval required before outbound send
                  </span>
                  <div className="flex items-center gap-2">
                    {selectedConv?.channel !== 'whatsapp' && selectedConv?.channel !== 'portal' && (
                      <button
                        type="button"
                        onClick={handleSaveDraft}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <Save className="h-3.5 w-3.5" />
                        Save Draft
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleSendReply}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Review & Send
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Column 3: AI Classification, AI Draft Assistant & Internal Notes */}
        <div className="flex flex-col gap-4 lg:col-span-3">
          {/* AI Communication Classification */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0F1D32]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0B192C] dark:text-white">
                <Tag className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                AI Classification
              </div>
              <button
                type="button"
                onClick={handleClassifyWithAI}
                disabled={aiClassifyLoading || (!selectedConv && !selectedGmail)}
                className="text-xs font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50 dark:text-cyan-400"
              >
                {aiClassifyLoading ? 'Analyzing...' : 'Classify'}
              </button>
            </div>

            {aiClassification ? (
              <dl className="mt-3 space-y-2 text-xs">
                <div>
                  <dt className="text-slate-400">Category · Priority</dt>
                  <dd className="font-semibold text-slate-900 dark:text-white">
                    {aiClassification.category} ·{' '}
                    <span className="capitalize text-cyan-700 dark:text-cyan-400">
                      {aiClassification.priority}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-400">Topic & Intent</dt>
                  <dd className="text-slate-700 dark:text-slate-300">
                    {aiClassification.mainTopic} — {aiClassification.intent}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-400">Required Action</dt>
                  <dd className="text-slate-700 dark:text-slate-300">
                    {aiClassification.requiredAction}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-400">Suggested Next Step</dt>
                  <dd className="text-slate-700 dark:text-slate-300">
                    {aiClassification.suggestedNextStep}
                  </dd>
                </div>
                {aiClassification.importantDates.length > 0 && (
                  <div>
                    <dt className="text-slate-400">Important Dates</dt>
                    <dd className="font-mono text-slate-700 dark:text-slate-300">
                      {aiClassification.importantDates.join(' · ')}
                    </dd>
                  </div>
                )}
                {aiClassification.mentionedPeople.length > 0 && (
                  <div>
                    <dt className="text-slate-400">Mentioned People</dt>
                    <dd className="text-slate-700 dark:text-slate-300">
                      {aiClassification.mentionedPeople.join(', ')}
                    </dd>
                  </div>
                )}
              </dl>
            ) : selectedConv?.aiCategory ? (
              <div className="mt-3 space-y-1.5 text-xs">
                <p className="font-semibold text-cyan-700 dark:text-cyan-400">
                  {selectedConv.aiCategory}
                </p>
                {selectedConv.aiIntent && (
                  <p className="text-slate-600 dark:text-slate-300">{selectedConv.aiIntent}</p>
                )}
                {selectedConv.aiSuggestedNextStep && (
                  <p className="text-slate-500 dark:text-slate-400">
                    Next: {selectedConv.aiSuggestedNextStep}
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">
                Run AI Classification to tag across all 12 categories and extract intent, dates, and
                next steps.
              </p>
            )}
          </div>

          {/* AI Communication Assistant */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0F1D32]">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0B192C] dark:text-white">
              <Sparkles className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
              AI Reply Assistant
            </div>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Tailored for {selectedConv?.channel === 'whatsapp' ? 'WhatsApp Business' : 'Gmail'}
            </p>

            <div className="mt-3 space-y-2.5">
              <select
                value={aiStyle}
                onChange={(e) => setAiStyle(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-[#08101D] dark:text-slate-200"
              >
                {AI_STYLES.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.label}
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={aiExtraNotes}
                onChange={(e) => setAiExtraNotes(e.target.value)}
                placeholder="Optional instructions (e.g. propose Thursday 2pm)"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-800 placeholder:text-slate-400 dark:border-slate-700 dark:bg-[#08101D] dark:text-slate-200"
              />

              <button
                type="button"
                onClick={handleGenerateAIDraft}
                disabled={aiDraftLoading || (!selectedConv && !selectedGmail)}
                className="w-full rounded-lg bg-[#0B192C] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#162C4A] disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                {aiDraftLoading ? 'Drafting...' : 'Generate Editable Draft'}
              </button>
            </div>
          </div>

          {/* Strictly Internal Notes */}
          {selectedConv && (
            <div className="flex flex-1 flex-col rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0F1D32]">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0B192C] dark:text-white">
                <Lock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                Internal Team Notes
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Hidden from external clients
              </p>

              <div className="mt-3 flex-1 space-y-2 overflow-y-auto max-h-40">
                {internalNotes.length === 0 ? (
                  <p className="text-xs text-slate-400">No internal notes yet.</p>
                ) : (
                  internalNotes.map((n) => (
                    <div
                      key={n.id}
                      className="rounded-md border border-amber-200/70 bg-amber-50/50 p-2.5 text-xs dark:border-amber-900/40 dark:bg-amber-950/20"
                    >
                      <p className="font-semibold text-slate-800 dark:text-slate-200">
                        {n.authorName}
                      </p>
                      <p className="mt-0.5 text-slate-700 dark:text-slate-300">{n.content}</p>
                    </div>
                  ))
                )}
              </div>

              <form onSubmit={handleAddNote} className="mt-3 flex gap-1.5">
                <input
                  type="text"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Add internal note..."
                  className="min-w-0 flex-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-[#08101D] dark:text-slate-200"
                />
                <button
                  type="submit"
                  className="rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600"
                >
                  Save
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Compose New Gmail Modal */}
      {showComposeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleSendNewEmail}
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#0F1D32]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
                Compose Gmail Message
              </h3>
              <button
                type="button"
                onClick={() => setShowComposeModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                type="email"
                required
                value={composeTo}
                onChange={(e) => setComposeTo(e.target.value)}
                placeholder="To (client@company.com)"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
              <input
                type="text"
                value={composeCc}
                onChange={(e) => setComposeCc(e.target.value)}
                placeholder="Cc (optional)"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
              <input
                type="text"
                required
                value={composeSubject}
                onChange={(e) => setComposeSubject(e.target.value)}
                placeholder="Subject"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
              <textarea
                rows={6}
                required
                value={composeBody}
                onChange={(e) => setComposeBody(e.target.value)}
                placeholder="Write your email..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowComposeModal(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
              >
                <Send className="h-4 w-4" />
                Review & Send
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Log Client Conversation Modal */}
      {showLogModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleLogManualThread}
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#0F1D32]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
                Log Client Conversation
              </h3>
              <button
                type="button"
                onClick={() => setShowLogModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={logChannel}
                  onChange={(e) => setLogChannel(e.target.value as 'gmail' | 'whatsapp')}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                >
                  <option value="whatsapp">WhatsApp Business</option>
                  <option value="gmail">Gmail</option>
                </select>
                <select
                  required
                  value={logClientId}
                  onChange={(e) => setLogClientId(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                >
                  <option value="">Select Client...</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName} — {c.companyName}
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                required
                value={logSubject}
                onChange={(e) => setLogSubject(e.target.value)}
                placeholder="Conversation topic / subject"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
              <textarea
                rows={4}
                required
                value={logBody}
                onChange={(e) => setLogBody(e.target.value)}
                placeholder="Client message summary or content..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowLogModal(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#0B192C] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600"
              >
                Save to Inbox
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

const InboxEmptyIcon: React.FC = () => (
  <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-400 dark:border-slate-800 dark:bg-[#08101D]">
    <ExternalLink className="h-5 w-5" />
  </div>
);
