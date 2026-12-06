import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  Client,
  Conversation,
  DocumentRecord,
  InternalRole,
  Meeting,
  Member,
  Organization,
  Task,
  WorkflowRule,
} from '../types/workflow';

export const DEFAULT_ORG_ID = 'default-org';
export const BOOTSTRAP_OWNER_EMAIL = 'jagteshvarcovalience@gmail.com';

export function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

const s = (val: string | undefined, max: number): string => (val ?? '').trim().slice(0, max);

// =========================================================================
// Bootstrap Organization, Role Resolution & Audit Logging
// =========================================================================

export async function resolveUserSession(
  user: User,
  orgId = DEFAULT_ORG_ID
): Promise<{
  organization: Organization | null;
  member: Member | null;
  portalClient: Client | null;
}> {
  const orgRef = doc(db, 'organizations', orgId);
  const email = (user.email || '').toLowerCase();
  const isBootstrapOwner = email === BOOTSTRAP_OWNER_EMAIL && user.emailVerified;

  let organization: Organization | null = null;
  try {
    const orgSnap = await getDoc(orgRef);
    if (orgSnap.exists()) {
      organization = { id: orgSnap.id, ...(orgSnap.data() as Omit<Organization, 'id'>) };
    } else if (isBootstrapOwner) {
      const payload = {
        name: 'WorkFlow AI Operations',
        tagline: 'One Workspace. Every Conversation. Every Action.',
        planTier: 'private' as const,
        ownerUid: user.uid,
        sampleDataLoaded: false,
        whatsappDisplayNumber: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(orgRef, payload);
      const created = await getDoc(orgRef);
      if (created.exists()) {
        organization = { id: created.id, ...(created.data() as Omit<Organization, 'id'>) };
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `organizations/${orgId}`);
  }

  // 1. Check if user is an internal member
  let member: Member | null = null;
  const memberRef = doc(db, 'organizations', orgId, 'members', user.uid);
  try {
    const memberSnap = await getDoc(memberRef);
    if (memberSnap.exists()) {
      const data = memberSnap.data() as Omit<Member, 'id'>;
      if (data.active) {
        member = { id: memberSnap.id, ...data };
      }
    } else if (isBootstrapOwner && organization) {
      const newMember = {
        uid: user.uid,
        email: user.email || BOOTSTRAP_OWNER_EMAIL,
        displayName: s(user.displayName || user.email?.split('@')[0] || 'Super Administrator', 120),
        role: 'super_admin' as const,
        title: 'Super Administrator',
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(memberRef, newMember);
      const created = await getDoc(memberRef);
      if (created.exists()) {
        member = { id: created.id, ...(created.data() as Omit<Member, 'id'>) };
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `organizations/${orgId}/members/${user.uid}`);
  }

  if (member) {
    return { organization, member, portalClient: null };
  }

  // 2. Otherwise check if user is an invited External Client Portal user
  let portalClient: Client | null = null;
  if (user.email) {
    const clientsPath = `organizations/${orgId}/clients`;
    try {
      const q = query(
        collection(db, clientsPath),
        where('portalEnabled', '==', true),
        where('portalEmail', '==', user.email),
        limit(1)
      );
      const snap = await getDocs(q);
      if (!snap.empty) {
        const d = snap.docs[0];
        portalClient = { id: d.id, ...(d.data() as Omit<Client, 'id'>) };
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, clientsPath);
    }
  }

  return { organization, member: null, portalClient };
}

export async function recordAuditLog(
  orgId: string,
  user: User,
  role: InternalRole,
  action: string,
  resourceType: string,
  resourceId: string,
  details: string
): Promise<void> {
  const id = makeSafeId('audit');
  const path = `organizations/${orgId}/auditLogs/${id}`;
  try {
    await setDoc(doc(db, path), {
      actorUid: user.uid,
      actorEmail: s(user.email || 'unknown@local', 200),
      actorRole: role,
      action: s(action, 120),
      resourceType: s(resourceType, 60),
      resourceId: s(resourceId, 128),
      details: s(details, 600),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    // Do not crash primary UI action if audit logging fails, but log structured context
    console.error('Audit log warning:', path, err);
  }
}

export async function createNotification(
  orgId: string,
  createdByUid: string,
  recipientEmail: string,
  title: string,
  body: string,
  linkView = 'dashboard'
): Promise<void> {
  const id = makeSafeId('notif');
  const path = `organizations/${orgId}/notifications/${id}`;
  try {
    await setDoc(doc(db, path), {
      recipientEmail: s(recipientEmail, 200),
      title: s(title, 160),
      body: s(body, 500),
      linkView: s(linkView, 60),
      read: false,
      createdByUid,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// =========================================================================
// Client CRUD & Duplicate Merge
// =========================================================================

export async function saveClient(
  orgId: string,
  data: Omit<Client, 'id' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<string> {
  const id = existingId || makeSafeId('cli');
  const path = `organizations/${orgId}/clients/${id}`;
  const cleanTags = data.tags
    .map((t) => t.trim().slice(0, 32))
    .filter(Boolean)
    .slice(0, 10);

  try {
    if (existingId) {
      await updateDoc(doc(db, path), {
        clientCode: s(data.clientCode, 40),
        fullName: s(data.fullName, 120),
        email: s(data.email, 200),
        portalEmail: s(data.portalEmail || data.email, 200),
        phone: s(data.phone, 40),
        whatsappNumber: s(data.whatsappNumber, 40),
        whatsappOptIn: Boolean(data.whatsappOptIn),
        companyName: s(data.companyName, 140),
        designation: s(data.designation, 100),
        category: data.category,
        assignedManagerUid: s(data.assignedManagerUid, 128),
        assignedManagerName: s(data.assignedManagerName, 120),
        assignedManagerEmail: s(data.assignedManagerEmail, 200),
        status: data.status,
        portalEnabled: Boolean(data.portalEnabled),
        tags: cleanTags,
        lastInteractionAt: s(data.lastInteractionAt || new Date().toISOString(), 64),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, path), {
        clientCode: s(data.clientCode || `CL-${Math.floor(1000 + Math.random() * 9000)}`, 40),
        fullName: s(data.fullName, 120),
        email: s(data.email, 200),
        portalEmail: s(data.portalEmail || data.email, 200),
        phone: s(data.phone, 40),
        whatsappNumber: s(data.whatsappNumber, 40),
        whatsappOptIn: Boolean(data.whatsappOptIn),
        companyName: s(data.companyName, 140),
        designation: s(data.designation, 100),
        category: data.category,
        assignedManagerUid: s(data.assignedManagerUid, 128),
        assignedManagerName: s(data.assignedManagerName, 120),
        assignedManagerEmail: s(data.assignedManagerEmail, 200),
        status: data.status,
        portalEnabled: Boolean(data.portalEnabled),
        tags: cleanTags,
        lastInteractionAt: s(data.lastInteractionAt || new Date().toISOString(), 64),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function addClientNote(
  orgId: string,
  clientId: string,
  authorUid: string,
  authorName: string,
  content: string
): Promise<void> {
  const id = makeSafeId('cnote');
  const path = `organizations/${orgId}/clientNotes/${id}`;
  try {
    await setDoc(doc(db, path), {
      clientId,
      authorUid,
      authorName: s(authorName, 120),
      content: s(content, 4000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function mergeDuplicateClients(
  orgId: string,
  primary: Client,
  duplicate: Client,
  linkedConversations: Conversation[],
  linkedTasks: Task[],
  linkedMeetings: Meeting[],
  linkedDocs: DocumentRecord[]
): Promise<void> {
  const mergedTags = Array.from(new Set([...(primary.tags || []), ...(duplicate.tags || [])])).slice(
    0,
    10
  );
  const primaryPath = `organizations/${orgId}/clients/${primary.id}`;
  const duplicatePath = `organizations/${orgId}/clients/${duplicate.id}`;
  try {
    await updateDoc(doc(db, primaryPath), {
      phone: primary.phone || duplicate.phone || '',
      whatsappNumber: primary.whatsappNumber || duplicate.whatsappNumber || '',
      whatsappOptIn: primary.whatsappOptIn || duplicate.whatsappOptIn,
      designation: primary.designation || duplicate.designation || '',
      tags: mergedTags,
      updatedAt: serverTimestamp(),
    });

    for (const c of linkedConversations.filter((x) => x.clientId === duplicate.id)) {
      await updateDoc(doc(db, `organizations/${orgId}/conversations/${c.id}`), {
        clientId: primary.id,
        clientName: primary.fullName,
        clientEmail: primary.email,
        companyName: primary.companyName,
        updatedAt: serverTimestamp(),
      });
    }
    for (const t of linkedTasks.filter((x) => x.clientId === duplicate.id)) {
      await updateDoc(doc(db, `organizations/${orgId}/tasks/${t.id}`), {
        clientId: primary.id,
        clientName: primary.fullName,
        clientEmail: primary.email,
        updatedAt: serverTimestamp(),
      });
    }
    for (const m of linkedMeetings.filter((x) => x.clientId === duplicate.id)) {
      await updateDoc(doc(db, `organizations/${orgId}/meetings/${m.id}`), {
        clientId: primary.id,
        clientName: primary.fullName,
        clientEmail: primary.email,
        updatedAt: serverTimestamp(),
      });
    }
    for (const d of linkedDocs.filter((x) => x.clientId === duplicate.id)) {
      await updateDoc(doc(db, `organizations/${orgId}/documents/${d.id}`), {
        clientId: primary.id,
        clientName: primary.fullName,
        clientEmail: primary.email,
        updatedAt: serverTimestamp(),
      });
    }

    await deleteDoc(doc(db, duplicatePath));
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, primaryPath);
  }
}

// =========================================================================
// Conversations, Messages & Notes
// =========================================================================

export async function createConversationWithMessage(
  orgId: string,
  conv: Omit<Conversation, 'id' | 'createdAt' | 'updatedAt'>,
  initialMessage: {
    direction: 'inbound' | 'outbound';
    senderName: string;
    senderAddress?: string;
    body: string;
    deliveryStatus: 'received' | 'sent' | 'delivered' | 'read' | 'failed' | 'draft';
    authorUid: string;
  }
): Promise<string> {
  const convId = makeSafeId('conv');
  const msgId = makeSafeId('msg');
  const convPath = `organizations/${orgId}/conversations/${convId}`;
  const msgPath = `${convPath}/messages/${msgId}`;
  try {
    await setDoc(doc(db, convPath), {
      channel: conv.channel,
      externalThreadId: s(conv.externalThreadId, 180),
      clientId: s(conv.clientId, 128),
      clientName: s(conv.clientName, 140),
      clientEmail: s(conv.clientEmail, 200),
      companyName: s(conv.companyName, 140),
      subject: s(conv.subject, 260),
      preview: s(conv.preview || initialMessage.body, 600),
      assignedToUid: s(conv.assignedToUid, 128),
      assignedToName: s(conv.assignedToName, 120),
      priority: conv.priority,
      status: conv.status,
      unread: Boolean(conv.unread),
      important: Boolean(conv.important),
      pendingAction: s(conv.pendingAction, 240),
      aiCategory: s(conv.aiCategory, 80),
      aiIntent: s(conv.aiIntent, 300),
      aiSuggestedNextStep: s(conv.aiSuggestedNextStep, 360),
      sharedWithClient: Boolean(conv.sharedWithClient),
      lastInteractionAt: s(conv.lastInteractionAt || new Date().toISOString(), 64),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(db, msgPath), {
      direction: initialMessage.direction,
      senderName: s(initialMessage.senderName, 140),
      senderAddress: s(initialMessage.senderAddress, 200),
      body: s(initialMessage.body, 8000),
      channel: conv.channel,
      deliveryStatus: initialMessage.deliveryStatus,
      sharedWithClient: Boolean(conv.sharedWithClient),
      authorUid: initialMessage.authorUid,
      createdAt: serverTimestamp(),
    });

    return convId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, convPath);
  }
}

export async function appendConversationMessage(
  orgId: string,
  conversationId: string,
  msg: {
    direction: 'inbound' | 'outbound';
    senderName: string;
    senderAddress?: string;
    body: string;
    channel: 'gmail' | 'whatsapp' | 'portal';
    deliveryStatus: 'received' | 'sent' | 'delivered' | 'read' | 'failed' | 'draft';
    sharedWithClient: boolean;
    authorUid: string;
  },
  isClientAuthor = false
): Promise<void> {
  const msgId = makeSafeId('msg');
  const convPath = `organizations/${orgId}/conversations/${conversationId}`;
  const msgPath = `${convPath}/messages/${msgId}`;
  try {
    await setDoc(doc(db, msgPath), {
      direction: msg.direction,
      senderName: s(msg.senderName, 140),
      senderAddress: s(msg.senderAddress, 200),
      body: s(msg.body, 8000),
      channel: msg.channel,
      deliveryStatus: msg.deliveryStatus,
      sharedWithClient: Boolean(msg.sharedWithClient),
      authorUid: msg.authorUid,
      createdAt: serverTimestamp(),
    });

    await updateDoc(doc(db, convPath), {
      preview: s(msg.body, 600),
      status: isClientAuthor
        ? 'waiting_team'
        : msg.direction === 'outbound'
          ? 'waiting_client'
          : 'waiting_team',
      unread: isClientAuthor ? true : msg.direction === 'inbound',
      lastInteractionAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, msgPath);
  }
}

export async function addConversationInternalNote(
  orgId: string,
  conversationId: string,
  authorUid: string,
  authorName: string,
  content: string
): Promise<void> {
  const id = makeSafeId('convnote');
  const path = `organizations/${orgId}/conversationNotes/${id}`;
  try {
    await setDoc(doc(db, path), {
      conversationId,
      authorUid,
      authorName: s(authorName, 120),
      content: s(content, 3000),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// =========================================================================
// Meetings, Tasks, Documents, Workflows
// =========================================================================

export async function createMeetingRecord(
  orgId: string,
  ownerUid: string,
  data: Omit<Meeting, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeSafeId('mtg');
  const path = `organizations/${orgId}/meetings/${id}`;
  try {
    await setDoc(doc(db, path), {
      googleEventId: s(data.googleEventId, 180),
      clientId: s(data.clientId, 128),
      clientName: s(data.clientName, 140),
      clientEmail: s(data.clientEmail, 200),
      title: s(data.title, 220),
      startAt: s(data.startAt, 64),
      endAt: s(data.endAt, 64),
      meetLink: s(data.meetLink, 400),
      agenda: s(data.agenda, 3000),
      attendees: (data.attendees || []).slice(0, 20),
      status: data.status,
      prepRequired: Boolean(data.prepRequired),
      clientSafeSummary: s(data.clientSafeSummary, 4000),
      summaryApprovedForClient: Boolean(data.summaryApprovedForClient),
      keyDecisions: (data.keyDecisions || []).slice(0, 15),
      sharedWithClient: Boolean(data.sharedWithClient),
      ownerUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function saveMeetingInternalNotes(
  orgId: string,
  meetingId: string,
  updatedByUid: string,
  rawNotes: string,
  internalSummary?: string
): Promise<void> {
  const path = `organizations/${orgId}/meetingInternalNotes/${meetingId}`;
  try {
    const existing = await getDoc(doc(db, path));
    if (existing.exists()) {
      await updateDoc(doc(db, path), {
        rawNotes: s(rawNotes, 10000),
        internalSummary: s(internalSummary, 4000),
        updatedByUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, path), {
        meetingId,
        rawNotes: s(rawNotes, 10000),
        internalSummary: s(internalSummary, 4000),
        updatedByUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createTaskRecord(
  orgId: string,
  createdByUid: string,
  data: Omit<Task, 'id' | 'createdByUid' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeSafeId('tsk');
  const path = `organizations/${orgId}/tasks/${id}`;
  try {
    await setDoc(doc(db, path), {
      title: s(data.title, 220),
      description: s(data.description, 2500),
      clientId: s(data.clientId, 128),
      clientName: s(data.clientName, 140),
      clientEmail: s(data.clientEmail, 200),
      sourceType: data.sourceType,
      sourceId: s(data.sourceId, 128),
      assigneeUid: s(data.assigneeUid, 128),
      assigneeName: s(data.assigneeName, 120),
      createdByUid,
      status: data.status,
      priority: data.priority,
      dueDate: s(data.dueDate, 40),
      approvalStatus: data.approvalStatus,
      sharedWithClient: Boolean(data.sharedWithClient),
      milestoneProgress: Math.max(0, Math.min(100, Math.round(data.milestoneProgress || 0))),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function createDocumentRecord(
  orgId: string,
  uploadedByUid: string,
  uploadedByName: string,
  data: Omit<DocumentRecord, 'id' | 'uploadedByUid' | 'uploadedByName' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeSafeId('doc');
  const path = `organizations/${orgId}/documents/${id}`;
  try {
    await setDoc(doc(db, path), {
      name: s(data.name, 220),
      campaignFolder: s(data.campaignFolder || 'General Campaign', 140),
      driveFileId: s(data.driveFileId, 180),
      driveWebViewLink: s(data.driveWebViewLink, 500),
      mimeType: s(data.mimeType, 120),
      clientId: s(data.clientId, 128),
      clientName: s(data.clientName, 140),
      clientEmail: s(data.clientEmail, 200),
      status: data.status,
      sharedWithClient: Boolean(data.sharedWithClient),
      uploadedByUid,
      uploadedByName: s(uploadedByName, 120),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function createWorkflowRuleRecord(
  orgId: string,
  createdByUid: string,
  data: Omit<WorkflowRule, 'id' | 'createdByUid' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = makeSafeId('wf');
  const path = `organizations/${orgId}/workflows/${id}`;
  try {
    await setDoc(doc(db, path), {
      name: s(data.name, 160),
      description: s(data.description, 500),
      triggerType: data.triggerType,
      conditionSummary: s(data.conditionSummary, 300),
      actionType: data.actionType,
      requiresHumanApproval: Boolean(data.requiresHumanApproval),
      enabled: Boolean(data.enabled),
      createdByUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function createWorkflowRunRecord(
  orgId: string,
  actorUid: string,
  data: {
    workflowId: string;
    workflowName: string;
    targetClientName?: string;
    status: 'active' | 'completed' | 'failed' | 'pending_approval';
    summary: string;
  }
): Promise<string> {
  const id = makeSafeId('run');
  const path = `organizations/${orgId}/workflowRuns/${id}`;
  try {
    await setDoc(doc(db, path), {
      workflowId: data.workflowId,
      workflowName: s(data.workflowName, 160),
      targetClientName: s(data.targetClientName, 140),
      status: data.status,
      summary: s(data.summary, 600),
      actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

// =========================================================================
// Explicit One-Click Sample Data Loader (Guarded by sampleDataLoaded sentinel)
// =========================================================================

export async function loadSampleWorkspaceData(orgId: string, user: User): Promise<void> {
  const orgRef = doc(db, 'organizations', orgId);
  const now = new Date();
  const todayIso = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 14, 0, 0).toISOString();
  const todayEndIso = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 14, 45, 0).toISOString();
  const yesterdayStr = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
  const todayStr = now.toISOString().slice(0, 10);
  const displayName = user.displayName || 'Operations Lead';
  const userEmail = user.email || BOOTSTRAP_OWNER_EMAIL;

  try {
    const batch = writeBatch(db);

    const client1Id = 'cli-meridian-01';
    const client2Id = 'cli-northstar-02';

    batch.set(doc(db, `organizations/${orgId}/clients/${client1Id}`), {
      clientCode: 'CL-1042',
      fullName: 'Elena Vance',
      email: 'elena.vance@meridianlogistics.example',
      portalEmail: 'elena.vance@meridianlogistics.example',
      phone: '+1 415 555 0142',
      whatsappNumber: '+14155550142',
      whatsappOptIn: true,
      companyName: 'Meridian Logistics Group',
      designation: 'VP of Revenue Operations',
      category: 'Enterprise',
      assignedManagerUid: user.uid,
      assignedManagerName: displayName,
      assignedManagerEmail: userEmail,
      status: 'follow_up',
      portalEnabled: true,
      tags: ['Q4-Launch', 'Retainer', 'Priority'],
      lastInteractionAt: now.toISOString(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, `organizations/${orgId}/clients/${client2Id}`), {
      clientCode: 'CL-1048',
      fullName: 'Marcus Chen',
      email: 'm.chen@northstarhealth.example',
      portalEmail: 'm.chen@northstarhealth.example',
      phone: '+1 312 555 0198',
      whatsappNumber: '+13125550198',
      whatsappOptIn: true,
      companyName: 'Northstar Health Partners',
      designation: 'Director of Growth',
      category: 'Retainer',
      assignedManagerUid: user.uid,
      assignedManagerName: displayName,
      assignedManagerEmail: userEmail,
      status: 'active',
      portalEnabled: true,
      tags: ['Compliance', 'Annual-Plan'],
      lastInteractionAt: now.toISOString(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const conv1Id = 'conv-meridian-proposal';
    batch.set(doc(db, `organizations/${orgId}/conversations/${conv1Id}`), {
      channel: 'gmail',
      externalThreadId: '',
      clientId: client1Id,
      clientName: 'Elena Vance',
      clientEmail: 'elena.vance@meridianlogistics.example',
      companyName: 'Meridian Logistics Group',
      subject: 'Q1 Campaign Scope & Revised SLA Sign-Off',
      preview: 'Could your team confirm the revised launch milestones before Thursday’s steering call?',
      assignedToUid: user.uid,
      assignedToName: displayName,
      priority: 'urgent',
      status: 'waiting_team',
      unread: true,
      important: true,
      pendingAction: 'Confirm Q1 milestone dates & attach updated SLA',
      aiCategory: 'Document Request',
      aiIntent: 'Requesting revised campaign timeline and SLA confirmation ahead of steering meeting.',
      aiSuggestedNextStep: 'Draft reply confirming milestone dates and share updated SLA in Client Portal.',
      sharedWithClient: true,
      lastInteractionAt: now.toISOString(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, `organizations/${orgId}/conversations/${conv1Id}/messages/msg-init-01`), {
      direction: 'inbound',
      senderName: 'Elena Vance',
      senderAddress: 'elena.vance@meridianlogistics.example',
      body: 'Hi team — we reviewed the Q1 campaign deck with our executive sponsor. Could your team confirm the revised launch milestones and upload the signed SLA addendum before Thursday’s steering call?',
      channel: 'gmail',
      deliveryStatus: 'received',
      sharedWithClient: true,
      authorUid: user.uid,
      createdAt: serverTimestamp(),
    });

    const mtg1Id = 'mtg-meridian-steering';
    batch.set(doc(db, `organizations/${orgId}/meetings/${mtg1Id}`), {
      googleEventId: '',
      clientId: client1Id,
      clientName: 'Elena Vance',
      clientEmail: 'elena.vance@meridianlogistics.example',
      title: 'Meridian Q1 Executive Steering & Deliverable Review',
      startAt: todayIso,
      endAt: todayEndIso,
      meetLink: 'https://meet.google.com',
      agenda: '1. Review Q1 launch milestones\n2. Confirm SLA addendum sign-off\n3. Align on regional creative assets',
      attendees: ['elena.vance@meridianlogistics.example', userEmail],
      status: 'scheduled',
      prepRequired: true,
      clientSafeSummary: 'Steering agenda confirmed: finalize Q1 launch schedule and creative handoff dates.',
      summaryApprovedForClient: true,
      keyDecisions: ['Target Q1 launch date locked for Jan 15', 'Weekly Friday progress snapshots via Client Portal'],
      sharedWithClient: true,
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, `organizations/${orgId}/tasks/tsk-sla-review`), {
      title: 'Finalize Meridian Q1 SLA Addendum & Milestone Sheet',
      description: 'Update launch dates per Elena’s email and submit for Manager approval before sharing to portal.',
      clientId: client1Id,
      clientName: 'Elena Vance',
      clientEmail: 'elena.vance@meridianlogistics.example',
      sourceType: 'conversation',
      sourceId: conv1Id,
      assigneeUid: user.uid,
      assigneeName: displayName,
      createdByUid: user.uid,
      status: 'awaiting_approval',
      priority: 'urgent',
      dueDate: yesterdayStr,
      approvalStatus: 'pending',
      sharedWithClient: true,
      milestoneProgress: 80,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, `organizations/${orgId}/tasks/tsk-northstar-audit`), {
      title: 'Prepare Northstar Compliance Checklist & Onboarding Pack',
      description: 'Compile campaign creative guidelines and HIPAA-safe copy review checklist.',
      clientId: client2Id,
      clientName: 'Marcus Chen',
      clientEmail: 'm.chen@northstarhealth.example',
      sourceType: 'manual',
      sourceId: '',
      assigneeUid: user.uid,
      assigneeName: displayName,
      createdByUid: user.uid,
      status: 'in_progress',
      priority: 'high',
      dueDate: todayStr,
      approvalStatus: 'none',
      sharedWithClient: true,
      milestoneProgress: 55,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, `organizations/${orgId}/documents/doc-q1-proposal`), {
      name: 'Meridian_Q1_Campaign_Proposal_v3.pdf',
      campaignFolder: 'Meridian — Q1 Global Launch',
      driveFileId: '',
      driveWebViewLink: '',
      mimeType: 'application/pdf',
      clientId: client1Id,
      clientName: 'Elena Vance',
      clientEmail: 'elena.vance@meridianlogistics.example',
      status: 'awaiting_client_approval',
      sharedWithClient: true,
      uploadedByUid: user.uid,
      uploadedByName: displayName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, `organizations/${orgId}/workflows/wf-urgent-triage`), {
      name: 'Urgent Client Escalation & Draft Triage',
      description: 'Classifies urgent client emails, creates a same-day follow-up task, and queues an editable reply for human approval.',
      triggerType: 'urgent_message',
      conditionSummary: 'Priority = Urgent OR Category = Complaint / Document Request',
      actionType: 'draft_reply_for_approval',
      requiresHumanApproval: true,
      enabled: true,
      createdByUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, `organizations/${orgId}/workflowRuns/run-meridian-01`), {
      workflowId: 'wf-urgent-triage',
      workflowName: 'Urgent Client Escalation & Draft Triage',
      targetClientName: 'Elena Vance',
      status: 'pending_approval',
      summary: 'Drafted SLA confirmation reply and created follow-up task for Meridian Logistics; awaiting human approval before send.',
      actorUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.update(orgRef, {
      sampleDataLoaded: true,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `organizations/${orgId}`);
  }
}
