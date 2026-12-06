import type {
  AIClassification,
  AIDraft,
  AIMeetingSummary,
  CalendarEventItem,
  DailyBriefing,
  DriveFileItem,
  GmailThreadSummary,
  WhatsAppStatus,
} from '../types/workflow';

// =========================================================================
// Helpers for Gmail MIME decoding / encoding
// =========================================================================

function decodeBase64Url(str: string): string {
  try {
    const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(normalized);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return '';
  }
}

function encodeBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

interface GmailPart {
  mimeType?: string;
  filename?: string;
  body?: { data?: string; size?: number };
  parts?: GmailPart[];
}

function extractBodyFromPayload(payload?: GmailPart): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  if (payload.parts && payload.parts.length > 0) {
    for (const part of payload.parts) {
      if (part.mimeType === 'text/plain' && part.body?.data) {
        return decodeBase64Url(part.body.data);
      }
    }
    for (const part of payload.parts) {
      const nested = extractBodyFromPayload(part);
      if (nested) return nested;
    }
  }
  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return '';
}

function extractAttachmentsFromPayload(
  payload?: GmailPart
): Array<{ filename: string; mimeType: string; size: number }> {
  const list: Array<{ filename: string; mimeType: string; size: number }> = [];
  if (!payload) return list;
  const walk = (part: GmailPart) => {
    if (part.filename) {
      list.push({
        filename: part.filename,
        mimeType: part.mimeType || 'application/octet-stream',
        size: part.body?.size || 0,
      });
    }
    if (part.parts) {
      part.parts.forEach(walk);
    }
  };
  walk(payload);
  return list;
}

function parseFromHeader(raw: string): { name: string; email: string } {
  const match = raw.match(/^(.*?)\s*<([^>]+)>$/);
  if (match) {
    return {
      name: match[1].replace(/^"|"$/g, '').trim() || match[2].trim(),
      email: match[2].trim(),
    };
  }
  return { name: raw.trim() || 'Unknown Sender', email: raw.trim() };
}

// =========================================================================
// 1. GMAIL API (Client-Side Authorized Fetch)
// =========================================================================

export async function fetchGmailThreads(
  accessToken: string,
  searchQuery = '',
  maxResults = 15
): Promise<GmailThreadSummary[]> {
  const url = new URL('https://gmail.googleapis.com/gmail/v1/users/me/threads');
  url.searchParams.set('maxResults', String(maxResults));
  if (searchQuery.trim()) {
    url.searchParams.set('q', searchQuery.trim());
  }

  const listRes = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!listRes.ok) {
    const errText = await listRes.text();
    throw new Error(`Gmail API error (${listRes.status}): ${errText.slice(0, 180)}`);
  }

  const listData = (await listRes.json()) as { threads?: Array<{ id: string; snippet?: string }> };
  const rawThreads = listData.threads ?? [];
  if (rawThreads.length === 0) return [];

  const details = await Promise.all(
    rawThreads.slice(0, maxResults).map(async (t) => {
      const res = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(t.id)}?format=full`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (!res.ok) return null;
      const data = (await res.json()) as {
        id: string;
        messages?: Array<{
          id: string;
          snippet?: string;
          labelIds?: string[];
          payload?: GmailPart & { headers?: Array<{ name: string; value: string }> };
        }>;
      };
      const msgs = data.messages ?? [];
      if (msgs.length === 0) return null;
      const latest = msgs[msgs.length - 1];
      const getHeader = (
        headers: Array<{ name: string; value: string }> | undefined,
        name: string
      ) => headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

      const subject = getHeader(msgs[0].payload?.headers, 'Subject') || '(No Subject)';
      const fromRaw = getHeader(latest.payload?.headers, 'From');
      const { name: fromName, email: fromEmail } = parseFromHeader(fromRaw);
      const date = getHeader(latest.payload?.headers, 'Date');
      const labels = Array.from(new Set(msgs.flatMap((m) => m.labelIds ?? [])));

      return {
        id: data.id,
        snippet: latest.snippet || t.snippet || '',
        subject,
        from: fromRaw,
        fromName,
        fromEmail,
        date,
        unread: labels.includes('UNREAD'),
        important: labels.includes('IMPORTANT') || labels.includes('STARRED'),
        labelIds: labels,
        body: extractBodyFromPayload(latest.payload) || latest.snippet || '',
        attachments: msgs.flatMap((m) => extractAttachmentsFromPayload(m.payload)),
        messages: msgs.map((m) => ({
          id: m.id,
          from: getHeader(m.payload?.headers, 'From'),
          to: getHeader(m.payload?.headers, 'To'),
          date: getHeader(m.payload?.headers, 'Date'),
          body: extractBodyFromPayload(m.payload) || m.snippet || '',
        })),
      } satisfies GmailThreadSummary;
    })
  );

  return details.filter((d): d is GmailThreadSummary => d !== null);
}

export async function sendGmailMessage(
  accessToken: string,
  params: { to: string; subject: string; body: string; threadId?: string; cc?: string }
): Promise<{ id: string; threadId?: string }> {
  const lines = [
    `To: ${params.to}`,
    params.cc ? `Cc: ${params.cc}` : '',
    `Subject: ${params.subject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    params.body,
  ].filter((l, idx) => l !== '' || idx === 5);

  const raw = encodeBase64Url(lines.join('\r\n'));
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      raw,
      ...(params.threadId ? { threadId: params.threadId } : {}),
    }),
  });
  if (!res.ok) {
    throw new Error(`Failed to send Gmail message (${res.status})`);
  }
  return (await res.json()) as { id: string; threadId?: string };
}

export async function saveGmailDraft(
  accessToken: string,
  params: { to: string; subject: string; body: string; threadId?: string }
): Promise<{ id: string }> {
  const lines = [
    `To: ${params.to}`,
    `Subject: ${params.subject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    params.body,
  ];
  const raw = encodeBase64Url(lines.join('\r\n'));
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        raw,
        ...(params.threadId ? { threadId: params.threadId } : {}),
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`Failed to save Gmail draft (${res.status})`);
  }
  return (await res.json()) as { id: string };
}

export async function modifyGmailThreadLabels(
  accessToken: string,
  threadId: string,
  addLabelIds: string[],
  removeLabelIds: string[]
): Promise<void> {
  const res = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(threadId)}/modify`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ addLabelIds, removeLabelIds }),
    }
  );
  if (!res.ok) {
    throw new Error(`Failed to update Gmail labels (${res.status})`);
  }
}

// =========================================================================
// 2. GOOGLE CALENDAR API
// =========================================================================

export async function fetchCalendarEvents(
  accessToken: string,
  maxResults = 20
): Promise<CalendarEventItem[]> {
  const now = new Date();
  const past = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
  const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
  url.searchParams.set('timeMin', past.toISOString());
  url.searchParams.set('singleEvents', 'true');
  url.searchParams.set('orderBy', 'startTime');
  url.searchParams.set('maxResults', String(maxResults));

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Google Calendar API error (${res.status})`);
  }
  const data = (await res.json()) as {
    items?: Array<{
      id: string;
      summary?: string;
      description?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
      hangoutLink?: string;
      htmlLink?: string;
      status?: string;
      attendees?: Array<{ email: string; displayName?: string; responseStatus?: string }>;
    }>;
  };
  return (data.items ?? []).map((item) => ({
    id: item.id,
    summary: item.summary || 'Untitled Meeting',
    description: item.description,
    start: item.start?.dateTime || item.start?.date || '',
    end: item.end?.dateTime || item.end?.date || '',
    hangoutLink: item.hangoutLink,
    htmlLink: item.htmlLink,
    status: item.status || 'confirmed',
    attendees: item.attendees ?? [],
  }));
}

export async function createCalendarEvent(
  accessToken: string,
  params: {
    summary: string;
    description: string;
    startIso: string;
    endIso: string;
    attendeeEmails: string[];
  }
): Promise<CalendarEventItem> {
  const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
  url.searchParams.set('conferenceDataVersion', '1');
  url.searchParams.set('sendUpdates', 'all');

  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      summary: params.summary,
      description: params.description,
      start: { dateTime: params.startIso },
      end: { dateTime: params.endIso },
      attendees: params.attendeeEmails.filter(Boolean).map((email) => ({ email })),
      conferenceData: {
        createRequest: {
          requestId: `wf-${Date.now()}`,
          conferenceSolutionKey: { type: 'hangoutsMeet' },
        },
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`Failed to schedule Google Calendar meeting (${res.status})`);
  }
  const item = (await res.json()) as {
    id: string;
    summary?: string;
    description?: string;
    start?: { dateTime?: string };
    end?: { dateTime?: string };
    hangoutLink?: string;
    htmlLink?: string;
    status?: string;
    attendees?: Array<{ email: string }>;
  };
  return {
    id: item.id,
    summary: item.summary || params.summary,
    description: item.description,
    start: item.start?.dateTime || params.startIso,
    end: item.end?.dateTime || params.endIso,
    hangoutLink: item.hangoutLink,
    htmlLink: item.htmlLink,
    status: item.status || 'confirmed',
    attendees: item.attendees ?? [],
  };
}

export async function updateCalendarEvent(
  accessToken: string,
  eventId: string,
  params: { summary?: string; description?: string; startIso?: string; endIso?: string }
): Promise<void> {
  const body: Record<string, unknown> = {};
  if (params.summary) body.summary = params.summary;
  if (params.description !== undefined) body.description = params.description;
  if (params.startIso) body.start = { dateTime: params.startIso };
  if (params.endIso) body.end = { dateTime: params.endIso };

  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );
  if (!res.ok) {
    throw new Error(`Failed to reschedule Google Calendar event (${res.status})`);
  }
}

export async function cancelCalendarEvent(accessToken: string, eventId: string): Promise<void> {
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok && res.status !== 404) {
    throw new Error(`Failed to cancel Google Calendar event (${res.status})`);
  }
}

// =========================================================================
// 3. GOOGLE DRIVE API
// =========================================================================

export async function fetchDriveFiles(
  accessToken: string,
  searchQuery = ''
): Promise<DriveFileItem[]> {
  const url = new URL('https://www.googleapis.com/drive/v3/files');
  url.searchParams.set('pageSize', '30');
  url.searchParams.set('fields', 'files(id,name,mimeType,webViewLink,modifiedTime,size,parents)');
  url.searchParams.set('orderBy', 'modifiedTime desc');
  const qParts = ['trashed = false'];
  if (searchQuery.trim()) {
    const safe = searchQuery.trim().replace(/'/g, "\\'");
    qParts.push(`name contains '${safe}'`);
  }
  url.searchParams.set('q', qParts.join(' and '));

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Google Drive API error (${res.status})`);
  }
  const data = (await res.json()) as { files?: DriveFileItem[] };
  return data.files ?? [];
}

export async function createDriveFolder(
  accessToken: string,
  folderName: string
): Promise<DriveFileItem> {
  const res = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,webViewLink,modifiedTime', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  if (!res.ok) {
    throw new Error(`Failed to create Drive folder (${res.status})`);
  }
  return (await res.json()) as DriveFileItem;
}

export async function uploadDriveFile(
  accessToken: string,
  file: File,
  parentFolderId?: string
): Promise<DriveFileItem> {
  const metadata: Record<string, unknown> = {
    name: file.name,
    mimeType: file.type || 'application/octet-stream',
  };
  if (parentFolderId) {
    metadata.parents = [parentFolderId];
  }

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', file);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink,modifiedTime,size',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
    }
  );
  if (!res.ok) {
    throw new Error(`Failed to upload file to Google Drive (${res.status})`);
  }
  return (await res.json()) as DriveFileItem;
}

// =========================================================================
// 4. SERVER-SIDE GEMINI AI & WHATSAPP BUSINESS CLOUD API
// =========================================================================

async function postJson<T>(url: string, idToken: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function requestDailyBriefing(
  idToken: string,
  payload: Record<string, unknown>
): Promise<{ briefing: DailyBriefing; generatedAt: string }> {
  return postJson('/api/ai/daily-briefing', idToken, payload);
}

export async function requestAIClassification(
  idToken: string,
  payload: {
    channel: string;
    senderName: string;
    senderAddress: string;
    subject: string;
    body: string;
  }
): Promise<{ classification: AIClassification }> {
  return postJson('/api/ai/classify', idToken, payload);
}

export async function requestAIDraftReply(
  idToken: string,
  payload: {
    channel: 'gmail' | 'whatsapp';
    style: string;
    clientName: string;
    companyName: string;
    subject: string;
    threadContext: string;
    extraInstructions?: string;
    senderName: string;
  }
): Promise<{ draft: AIDraft }> {
  return postJson('/api/ai/draft-reply', idToken, payload);
}

export async function requestAIMeetingSummary(
  idToken: string,
  payload: {
    title: string;
    clientName: string;
    agenda: string;
    notes: string;
  }
): Promise<{ summary: AIMeetingSummary }> {
  return postJson('/api/ai/meeting-summary', idToken, payload);
}

export async function fetchWhatsAppStatus(idToken: string): Promise<WhatsAppStatus> {
  const res = await fetch('/api/whatsapp/status', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const data = (await res.json()) as WhatsAppStatus & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Failed to read WhatsApp status (${res.status})`);
  }
  return data;
}

export async function fetchWhatsAppEvents(idToken: string): Promise<{
  events: Array<{
    id: string;
    type: 'message' | 'status';
    from?: string;
    contactName?: string;
    messageId?: string;
    text?: string;
    status?: string;
    timestamp: string;
  }>;
}> {
  const res = await fetch('/api/whatsapp/events', {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `Failed to load WhatsApp events (${res.status})`);
  }
  return data;
}

export async function sendWhatsAppMessage(
  idToken: string,
  payload: {
    to: string;
    text: string;
    mode: 'text' | 'template';
    templateName?: string;
    templateLanguage?: string;
    optInConfirmed: boolean;
    withinServiceWindow: boolean;
  }
): Promise<{ ok: boolean; messageId: string | null; deliveryStatus: string }> {
  return postJson('/api/whatsapp/send', idToken, payload);
}
