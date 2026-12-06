import type { Timestamp } from 'firebase/firestore';

export type InternalRole = 'super_admin' | 'admin' | 'manager' | 'team_member';
export type UserEnvironment = 'internal' | 'client' | 'unassigned';

export type WorkspaceView =
  | 'dashboard'
  | 'inbox'
  | 'clients'
  | 'meetings'
  | 'tasks'
  | 'documents'
  | 'automations'
  | 'settings';

export type PortalView = 'overview' | 'messages' | 'meetings' | 'deliverables' | 'documents';

export interface Organization {
  id: string;
  name: string;
  tagline?: string;
  planTier: 'private' | 'growth' | 'enterprise';
  ownerUid: string;
  sampleDataLoaded: boolean;
  whatsappDisplayNumber?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Member {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  role: InternalRole;
  title?: string;
  active: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ClientCategory =
  | 'Enterprise'
  | 'Mid-Market'
  | 'Agency Partner'
  | 'Retainer'
  | 'Prospect'
  | 'VIP';

export type ClientStatus = 'active' | 'inquiry' | 'follow_up' | 'at_risk' | 'inactive';

export interface Client {
  id: string;
  clientCode: string;
  fullName: string;
  email: string;
  portalEmail?: string;
  phone?: string;
  whatsappNumber?: string;
  whatsappOptIn: boolean;
  companyName: string;
  designation?: string;
  category: ClientCategory;
  assignedManagerUid?: string;
  assignedManagerName?: string;
  assignedManagerEmail?: string;
  status: ClientStatus;
  portalEnabled: boolean;
  tags: string[];
  lastInteractionAt?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ClientNote {
  id: string;
  clientId: string;
  authorUid: string;
  authorName: string;
  content: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ConversationChannel = 'gmail' | 'whatsapp' | 'portal';
export type PriorityLevel = 'low' | 'medium' | 'high' | 'urgent';
export type ConversationStatus = 'open' | 'waiting_client' | 'waiting_team' | 'follow_up' | 'archived';

export interface Conversation {
  id: string;
  channel: ConversationChannel;
  externalThreadId?: string;
  clientId?: string;
  clientName: string;
  clientEmail?: string;
  companyName?: string;
  subject: string;
  preview?: string;
  assignedToUid?: string;
  assignedToName?: string;
  priority: PriorityLevel;
  status: ConversationStatus;
  unread: boolean;
  important: boolean;
  pendingAction?: string;
  aiCategory?: string;
  aiIntent?: string;
  aiSuggestedNextStep?: string;
  sharedWithClient: boolean;
  lastInteractionAt?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ConversationMessage {
  id: string;
  direction: 'inbound' | 'outbound';
  senderName: string;
  senderAddress?: string;
  body: string;
  channel: ConversationChannel;
  deliveryStatus: 'received' | 'sent' | 'delivered' | 'read' | 'failed' | 'draft';
  sharedWithClient: boolean;
  authorUid: string;
  createdAt?: Timestamp;
}

export interface ConversationNote {
  id: string;
  conversationId: string;
  authorUid: string;
  authorName: string;
  content: string;
  createdAt?: Timestamp;
}

export interface Meeting {
  id: string;
  googleEventId?: string;
  clientId?: string;
  clientName: string;
  clientEmail?: string;
  title: string;
  startAt: string;
  endAt: string;
  meetLink?: string;
  agenda?: string;
  attendees: string[];
  status: 'scheduled' | 'completed' | 'cancelled';
  prepRequired: boolean;
  clientSafeSummary?: string;
  summaryApprovedForClient: boolean;
  keyDecisions: string[];
  sharedWithClient: boolean;
  ownerUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MeetingInternalNote {
  id: string;
  meetingId: string;
  rawNotes: string;
  internalSummary?: string;
  updatedByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type TaskStatus = 'todo' | 'in_progress' | 'awaiting_approval' | 'completed';
export type ApprovalStatus = 'none' | 'pending' | 'approved' | 'changes_requested';

export interface Task {
  id: string;
  title: string;
  description?: string;
  clientId?: string;
  clientName?: string;
  clientEmail?: string;
  sourceType: 'manual' | 'meeting' | 'conversation' | 'workflow' | 'client_request';
  sourceId?: string;
  assigneeUid?: string;
  assigneeName?: string;
  createdByUid: string;
  status: TaskStatus;
  priority: PriorityLevel;
  dueDate?: string;
  approvalStatus: ApprovalStatus;
  sharedWithClient: boolean;
  milestoneProgress: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type DocumentStatus =
  | 'uploaded'
  | 'awaiting_client_approval'
  | 'approved'
  | 'missing_requested';

export interface DocumentRecord {
  id: string;
  name: string;
  campaignFolder: string;
  driveFileId?: string;
  driveWebViewLink?: string;
  mimeType?: string;
  clientId?: string;
  clientName?: string;
  clientEmail?: string;
  status: DocumentStatus;
  sharedWithClient: boolean;
  uploadedByUid: string;
  uploadedByName: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type WorkflowTrigger =
  | 'new_inquiry'
  | 'urgent_message'
  | 'meeting_completed'
  | 'document_requested'
  | 'task_overdue';

export type WorkflowAction =
  | 'classify_and_route'
  | 'create_followup_task'
  | 'draft_reply_for_approval'
  | 'auto_send_low_risk_ack'
  | 'notify_manager';

export interface WorkflowRule {
  id: string;
  name: string;
  description?: string;
  triggerType: WorkflowTrigger;
  conditionSummary?: string;
  actionType: WorkflowAction;
  requiresHumanApproval: boolean;
  enabled: boolean;
  createdByUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WorkflowRun {
  id: string;
  workflowId: string;
  workflowName: string;
  targetClientName?: string;
  status: 'active' | 'completed' | 'failed' | 'pending_approval';
  summary: string;
  actorUid: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  details: string;
  createdAt?: Timestamp;
}

export interface NotificationItem {
  id: string;
  recipientEmail: string;
  title: string;
  body: string;
  linkView?: string;
  read: boolean;
  createdByUid: string;
  createdAt?: Timestamp;
}

export interface AIClassification {
  category: string;
  senderDetails: string;
  clientIdentity: string;
  mainTopic: string;
  intent: string;
  priority: PriorityLevel;
  requiredAction: string;
  importantDates: string[];
  mentionedPeople: string[];
  companyInfo: string;
  suggestedNextStep: string;
}

export interface DailyBriefing {
  headline: string;
  executiveSummary: string;
  priorityCommunications: string[];
  meetingPrep: string[];
  deadlinesAndActions: string[];
  pendingApprovals: string[];
  recommendedNextSteps: string[];
}

export interface AIDraft {
  subject: string;
  body: string;
  toneNote: string;
}

export interface AIMeetingSummary {
  internalSummary: string;
  clientSafeSummary: string;
  keyDecisions: string[];
  actionItems: Array<{
    title: string;
    ownerHint: string;
    dueDateHint: string;
    priority: PriorityLevel;
    clientVisible: boolean;
  }>;
}

export interface WhatsAppStatus {
  connected: boolean;
  status: 'connected' | 'disconnected';
  phoneNumberIdConfigured: boolean;
  phoneNumberIdPreview: string | null;
  businessAccountIdConfigured: boolean;
  verifyTokenConfigured: boolean;
  appSecretConfigured: boolean;
  webhookUrl: string;
  policyNotice: string;
}

export interface GmailThreadSummary {
  id: string;
  snippet: string;
  subject: string;
  from: string;
  fromName: string;
  fromEmail: string;
  date: string;
  unread: boolean;
  important: boolean;
  labelIds: string[];
  body: string;
  attachments: Array<{ filename: string; mimeType: string; size: number }>;
  messages: Array<{
    id: string;
    from: string;
    to: string;
    date: string;
    body: string;
  }>;
}

export interface CalendarEventItem {
  id: string;
  summary: string;
  description?: string;
  start: string;
  end: string;
  hangoutLink?: string;
  htmlLink?: string;
  status: string;
  attendees: Array<{ email: string; displayName?: string; responseStatus?: string }>;
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
  modifiedTime?: string;
  size?: string;
  parents?: string[];
}

export interface ConfirmDialogOptions {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  details?: string[];
}
