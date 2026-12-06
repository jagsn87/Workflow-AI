import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Shared server-side Gemini client
function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Strict runtime validation helper for strings
function clampString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

// Verify Firebase ID token presence (lightweight JWT payload verification for server route protection)
// Note: Full access control is enforced by Firestore security rules; server routes verify authenticated callers.
interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
}

async function verifyBearerUser(req: Request): Promise<VerifiedCaller | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token || token.length > 8192) return null;

  // Verify token against Google Identity Toolkit (no Admin IAM needed, works on every Firebase project)
  try {
    const fs = await import('node:fs');
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const cfg = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as { apiKey?: string };
    if (!cfg.apiKey) return null;

    const verifyRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cfg.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: token }),
      }
    );
    if (!verifyRes.ok) return null;
    const data = (await verifyRes.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId || !user?.email) return null;
    return {
      uid: user.localId,
      email: user.email,
      emailVerified: Boolean(user.emailVerified),
    };
  } catch {
    return null;
  }
}

// Bounded in-memory queue for live Meta WhatsApp Business webhook events
interface WhatsAppWebhookEvent {
  id: string;
  type: 'message' | 'status';
  from?: string;
  contactName?: string;
  messageId?: string;
  text?: string;
  mediaType?: string;
  status?: string;
  recipientId?: string;
  timestamp: string;
}

const recentWhatsAppEvents: WhatsAppWebhookEvent[] = [];
const MAX_WHATSAPP_EVENTS = 100;

function pushWhatsAppEvent(ev: WhatsAppWebhookEvent): void {
  recentWhatsAppEvents.unshift(ev);
  if (recentWhatsAppEvents.length > MAX_WHATSAPP_EVENTS) {
    recentWhatsAppEvents.length = MAX_WHATSAPP_EVENTS;
  }
}

function getWhatsAppConfig() {
  const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const businessAccountId = (process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || '').trim();
  const verifyToken = (process.env.WHATSAPP_VERIFY_TOKEN || '').trim();
  const appSecret = (process.env.WHATSAPP_APP_SECRET || '').trim();
  const connected = Boolean(accessToken && phoneNumberId);
  return {
    accessToken,
    phoneNumberId,
    businessAccountId,
    verifyToken,
    appSecret,
    connected,
  };
}

function timingSafeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const COMMUNICATION_CATEGORIES = [
  'New Inquiry',
  'Existing Client',
  'Sales Opportunity',
  'Partnership',
  'Meeting Request',
  'Document Request',
  'Follow-up Required',
  'Complaint',
  'Payment Related',
  'Urgent Action',
  'Internal Communication',
  'General Information',
] as const;

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Capture raw body for Meta WhatsApp webhook HMAC-SHA256 verification
  app.use(
    express.json({
      limit: '1mb',
      verify: (req: Request & { rawBody?: Buffer }, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );

  // =========================================================================
  // 1. AI ROUTES (Gemini @google/genai, server-side only)
  // =========================================================================

  app.post('/api/ai/daily-briefing', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required to generate AI briefings.' });
      return;
    }

    try {
      const {
        organizationName,
        metrics,
        waitingConversations,
        todaysMeetings,
        urgentTasks,
        pendingApprovals,
      } = req.body ?? {};

      const ai = getGeminiClient();
      const prompt = `Generate a crisp, executive Daily Operations Briefing for ${clampString(organizationName, 120) || 'WorkFlow AI Organization'} based strictly on the real workspace snapshot below. Do not invent clients, meetings, or tasks that are not in the snapshot.

Snapshot:
- Metrics: ${JSON.stringify(metrics ?? {}).slice(0, 2000)}
- Conversations needing response: ${JSON.stringify(waitingConversations ?? []).slice(0, 3000)}
- Today's meetings: ${JSON.stringify(todaysMeetings ?? []).slice(0, 2500)}
- Urgent & overdue tasks: ${JSON.stringify(urgentTasks ?? []).slice(0, 2500)}
- Pending approvals: ${JSON.stringify(pendingApprovals ?? []).slice(0, 2000)}

Return concise, actionable business guidance in structured JSON.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'You are the WorkFlow AI executive operations analyst. Produce factual, crisp, high-signal daily briefings grounded strictly in the provided organization data. Keep every bullet short and actionable.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING, description: 'One concise sentence summarizing today’s operational posture.' },
              executiveSummary: { type: Type.STRING, description: 'Two to three sentence executive summary.' },
              priorityCommunications: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Key client messages and waiting responses requiring attention.',
              },
              meetingPrep: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Today’s meetings and preparation highlights.',
              },
              deadlinesAndActions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Overdue tasks, upcoming deadlines, and outstanding action items.',
              },
              pendingApprovals: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Documents, tasks, or workflows awaiting sign-off.',
              },
              recommendedNextSteps: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Top 3 concrete actions the team should take first.',
              },
            },
            required: [
              'headline',
              'executiveSummary',
              'priorityCommunications',
              'meetingPrep',
              'deadlinesAndActions',
              'pendingApprovals',
              'recommendedNextSteps',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json({ briefing: parsed, generatedAt: new Date().toISOString() });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate AI daily briefing.';
      console.error('AI daily briefing error:', message);
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/ai/classify', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required to classify conversations.' });
      return;
    }

    try {
      const channel = clampString(req.body?.channel, 32) || 'gmail';
      const senderName = clampString(req.body?.senderName, 160);
      const senderAddress = clampString(req.body?.senderAddress, 200);
      const subject = clampString(req.body?.subject, 300);
      const body = clampString(req.body?.body, 8000);

      if (!body && !subject) {
        res.status(400).json({ error: 'Message subject or body is required for classification.' });
        return;
      }

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Analyze this ${channel} communication and extract structured CRM classification fields.

Sender Name: ${senderName || 'Unknown'}
Sender Contact: ${senderAddress || 'Unknown'}
Subject: ${subject || '(No Subject)'}
Message Body:
${body}`,
        config: {
          systemInstruction: `Classify business communications into exactly one of these 12 categories: ${COMMUNICATION_CATEGORIES.join(', ')}. Extract accurate sender details, client identity, topic, intent, priority (low, medium, high, urgent), required action, important dates, mentioned people, company info, and suggested next step.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              category: {
                type: Type.STRING,
                enum: [...COMMUNICATION_CATEGORIES],
              },
              senderDetails: { type: Type.STRING },
              clientIdentity: { type: Type.STRING },
              mainTopic: { type: Type.STRING },
              intent: { type: Type.STRING },
              priority: {
                type: Type.STRING,
                enum: ['low', 'medium', 'high', 'urgent'],
              },
              requiredAction: { type: Type.STRING },
              importantDates: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              mentionedPeople: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              companyInfo: { type: Type.STRING },
              suggestedNextStep: { type: Type.STRING },
            },
            required: [
              'category',
              'senderDetails',
              'clientIdentity',
              'mainTopic',
              'intent',
              'priority',
              'requiredAction',
              'importantDates',
              'mentionedPeople',
              'companyInfo',
              'suggestedNextStep',
            ],
          },
        },
      });

      const classification = JSON.parse((response.text ?? '{}').trim());
      res.json({ classification });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to classify conversation.';
      console.error('AI classify error:', message);
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/ai/draft-reply', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required to draft responses.' });
      return;
    }

    try {
      const channel = clampString(req.body?.channel, 32) === 'whatsapp' ? 'whatsapp' : 'gmail';
      const style = clampString(req.body?.style, 48) || 'professional';
      const clientName = clampString(req.body?.clientName, 160);
      const companyName = clampString(req.body?.companyName, 160);
      const subject = clampString(req.body?.subject, 300);
      const threadContext = clampString(req.body?.threadContext, 8000);
      const extraInstructions = clampString(req.body?.extraInstructions, 1000);
      const senderName = clampString(req.body?.senderName, 120) || caller.email;

      const styleMap: Record<string, string> = {
        professional: 'Formal, polished, executive business response',
        friendly: 'Warm, approachable, relationship-focused response',
        short: 'Concise, direct response under 4 sentences',
        follow_up: 'Proactive polite follow-up checking on open items and next steps',
        meeting_confirmation: 'Clear meeting confirmation summarizing agenda, date/time, and preparation',
        info_request: 'Structured request asking clearly for missing information',
        document_request: 'Polite, specific request for required client documents with clear next steps',
        client_update: 'Proactive status update highlighting progress, milestones, and upcoming actions',
      };

      const channelGuidance =
        channel === 'whatsapp'
          ? 'Format for WhatsApp Business: concise, conversational, easy to read on mobile, no email subject line or overly formal letter headers, no markdown tables.'
          : 'Format for Gmail: include a clean subject line, appropriate greeting, clear structured paragraphs, and a professional sign-off.';

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Draft a ${styleMap[style] || styleMap.professional} on behalf of ${senderName}.
Channel: ${channel}
Client: ${clientName || 'Client'} (${companyName || 'Organization'})
Original Subject: ${subject || 'N/A'}
Conversation History:
${threadContext}
${extraInstructions ? `Additional Guidance: ${extraInstructions}` : ''}`,
        config: {
          systemInstruction: `You are the WorkFlow AI Communication Assistant. ${channelGuidance} Never include fabricated commitments, prices, or dates not grounded in context. Output clean structured JSON with subject and body.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              subject: { type: Type.STRING, description: 'Email subject line (or short summary label for WhatsApp).' },
              body: { type: Type.STRING, description: 'Editable message body ready for human review.' },
              toneNote: { type: Type.STRING, description: 'One short note explaining the drafted approach.' },
            },
            required: ['subject', 'body', 'toneNote'],
          },
        },
      });

      const draft = JSON.parse((response.text ?? '{}').trim());
      res.json({ draft });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate AI reply draft.';
      console.error('AI draft error:', message);
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/ai/meeting-summary', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required to summarize meetings.' });
      return;
    }

    try {
      const title = clampString(req.body?.title, 240);
      const clientName = clampString(req.body?.clientName, 160);
      const agenda = clampString(req.body?.agenda, 3000);
      const notes = clampString(req.body?.notes, 10000);

      if (!notes && !agenda) {
        res.status(400).json({ error: 'Meeting notes or agenda are required to generate a summary.' });
        return;
      }

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Summarize this client meeting and extract concrete action items.
Meeting Title: ${title || 'Client Meeting'}
Client: ${clientName || 'Client'}
Agenda:
${agenda || 'Not specified'}
Meeting Notes / Transcript:
${notes}`,
        config: {
          systemInstruction:
            'You are an executive operations assistant. Produce two summaries: (1) an internal summary including risks and internal follow-ups, and (2) a polished, client-safe summary suitable for sharing in the External Client Portal (no internal candid remarks). Extract specific actionable tasks.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              internalSummary: { type: Type.STRING },
              clientSafeSummary: { type: Type.STRING },
              keyDecisions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              actionItems: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    ownerHint: { type: Type.STRING },
                    dueDateHint: { type: Type.STRING },
                    priority: {
                      type: Type.STRING,
                      enum: ['low', 'medium', 'high', 'urgent'],
                    },
                    clientVisible: { type: Type.BOOLEAN },
                  },
                  required: ['title', 'ownerHint', 'dueDateHint', 'priority', 'clientVisible'],
                },
              },
            },
            required: ['internalSummary', 'clientSafeSummary', 'keyDecisions', 'actionItems'],
          },
        },
      });

      const summary = JSON.parse((response.text ?? '{}').trim());
      res.json({ summary });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate meeting summary.';
      console.error('AI meeting summary error:', message);
      res.status(500).json({ error: message });
    }
  });

  // =========================================================================
  // 2. META WHATSAPP BUSINESS CLOUD API ROUTES (Real connectivity only)
  // =========================================================================

  app.get('/api/whatsapp/status', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const cfg = getWhatsAppConfig();
    const baseUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

    res.json({
      connected: cfg.connected,
      status: cfg.connected ? 'connected' : 'disconnected',
      phoneNumberIdConfigured: Boolean(cfg.phoneNumberId),
      phoneNumberIdPreview: cfg.phoneNumberId
        ? `${cfg.phoneNumberId.slice(0, 4)}•••${cfg.phoneNumberId.slice(-3)}`
        : null,
      businessAccountIdConfigured: Boolean(cfg.businessAccountId),
      verifyTokenConfigured: Boolean(cfg.verifyToken),
      appSecretConfigured: Boolean(cfg.appSecret),
      webhookUrl: `${baseUrl}/api/whatsapp/webhook`,
      policyNotice:
        'Uses official Meta WhatsApp Business Cloud API v21.0. Free-form text replies are only permitted inside an active 24-hour customer service window after customer opt-in; outside that window, approved templates are required.',
    });
  });

  // Meta Webhook Verification Endpoint (GET)
  app.get('/api/whatsapp/webhook', (req: Request, res: Response) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const cfg = getWhatsAppConfig();

    if (
      mode === 'subscribe' &&
      typeof token === 'string' &&
      cfg.verifyToken &&
      timingSafeEquals(token, cfg.verifyToken) &&
      typeof challenge === 'string'
    ) {
      res.status(200).send(challenge);
      return;
    }
    res.sendStatus(403);
  });

  // Meta Webhook Receiver Endpoint (POST)
  app.post('/api/whatsapp/webhook', (req: Request & { rawBody?: Buffer }, res: Response) => {
    const cfg = getWhatsAppConfig();

    // Verify X-Hub-Signature-256 whenever WHATSAPP_APP_SECRET is configured
    if (cfg.appSecret) {
      const signature = req.headers['x-hub-signature-256'];
      if (typeof signature !== 'string' || !req.rawBody) {
        res.sendStatus(401);
        return;
      }
      const expected =
        'sha256=' + crypto.createHmac('sha256', cfg.appSecret).update(req.rawBody).digest('hex');
      if (!timingSafeEquals(signature, expected)) {
        res.sendStatus(401);
        return;
      }
    }

    const entries = Array.isArray(req.body?.entry) ? req.body.entry : [];
    for (const entry of entries) {
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];
      for (const change of changes) {
        const value = change?.value;
        if (!value) continue;

        const contacts = Array.isArray(value.contacts) ? value.contacts : [];
        const messages = Array.isArray(value.messages) ? value.messages : [];
        for (const msg of messages) {
          const contact = contacts.find((c: { wa_id?: string }) => c.wa_id === msg.from);
          pushWhatsAppEvent({
            id: `wa_msg_${msg.id || Date.now()}`,
            type: 'message',
            from: clampString(msg.from, 40),
            contactName: clampString(contact?.profile?.name, 120) || clampString(msg.from, 40),
            messageId: clampString(msg.id, 120),
            text:
              clampString(msg.text?.body, 4000) ||
              (msg.type ? `[${clampString(msg.type, 32)} attachment]` : ''),
            mediaType: clampString(msg.type, 32),
            timestamp: msg.timestamp
              ? new Date(Number(msg.timestamp) * 1000).toISOString()
              : new Date().toISOString(),
          });
        }

        const statuses = Array.isArray(value.statuses) ? value.statuses : [];
        for (const st of statuses) {
          pushWhatsAppEvent({
            id: `wa_st_${st.id || Date.now()}_${st.status || 'unknown'}`,
            type: 'status',
            messageId: clampString(st.id, 120),
            status: clampString(st.status, 32),
            recipientId: clampString(st.recipient_id, 40),
            timestamp: st.timestamp
              ? new Date(Number(st.timestamp) * 1000).toISOString()
              : new Date().toISOString(),
          });
        }
      }
    }

    res.sendStatus(200);
  });

  // Fetch buffered real webhook events for syncing into Firestore
  app.get('/api/whatsapp/events', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    res.json({ events: recentWhatsAppEvents });
  });

  // Outbound WhatsApp Business Cloud API message dispatch
  app.post('/api/whatsapp/send', async (req: Request, res: Response) => {
    const caller = await verifyBearerUser(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required to send WhatsApp messages.' });
      return;
    }

    const cfg = getWhatsAppConfig();
    if (!cfg.connected) {
      res.status(503).json({
        error:
          'WhatsApp Business Cloud API is disconnected. Configure WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID in Settings > Secrets to enable live sending.',
        disconnected: true,
      });
      return;
    }

    const to = clampString(req.body?.to, 24).replace(/[^\d+]/g, '');
    const text = clampString(req.body?.text, 4096);
    const mode = req.body?.mode === 'template' ? 'template' : 'text';
    const templateName = clampString(req.body?.templateName, 120);
    const templateLanguage = clampString(req.body?.templateLanguage, 16) || 'en_US';
    const optInConfirmed = Boolean(req.body?.optInConfirmed);
    const withinServiceWindow = Boolean(req.body?.withinServiceWindow);

    if (!to || !/^\+?\d{7,15}$/.test(to)) {
      res.status(400).json({ error: 'A valid international WhatsApp phone number is required.' });
      return;
    }
    if (!optInConfirmed) {
      res.status(400).json({
        error: 'Customer opt-in confirmation is required by WhatsApp Business messaging policy.',
      });
      return;
    }
    if (mode === 'text' && !withinServiceWindow) {
      res.status(400).json({
        error:
          'Outside the 24-hour customer service window. Switch to an approved Meta message template to initiate contact.',
      });
      return;
    }
    if (mode === 'text' && !text) {
      res.status(400).json({ error: 'Message text cannot be empty.' });
      return;
    }
    if (mode === 'template' && !templateName) {
      res.status(400).json({ error: 'Approved template name is required.' });
      return;
    }

    const normalizedTo = to.replace(/^\+/, '');
    const payload =
      mode === 'template'
        ? {
            messaging_product: 'whatsapp',
            to: normalizedTo,
            type: 'template',
            template: {
              name: templateName,
              language: { code: templateLanguage },
            },
          }
        : {
            messaging_product: 'whatsapp',
            recipient_type: 'individual',
            to: normalizedTo,
            type: 'text',
            text: { preview_url: false, body: text },
          };

    try {
      const metaRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.phoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        }
      );

      const metaData = (await metaRes.json()) as {
        messages?: Array<{ id?: string }>;
        error?: { message?: string; code?: number };
      };

      if (!metaRes.ok) {
        res.status(metaRes.status).json({
          error: metaData.error?.message || 'Meta WhatsApp Business API rejected the message.',
          code: metaData.error?.code,
        });
        return;
      }

      res.json({
        ok: true,
        messageId: metaData.messages?.[0]?.id || null,
        deliveryStatus: 'sent',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to reach Meta WhatsApp Cloud API.';
      res.status(502).json({ error: message });
    }
  });

  // =========================================================================
  // 3. VITE DEV MIDDLEWARE / PRODUCTION STATIC HOSTING
  // =========================================================================

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`WorkFlow AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start WorkFlow AI server:', err);
  process.exit(1);
});
