import React, { useState } from 'react';
import {
  Building2,
  Check,
  Copy,
  KeyRound,
  MessageSquare,
  RefreshCw,
  Shield,
  UserPlus,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db } from '../lib/firebase';
import { makeSafeId } from '../lib/firestoreService';
import type {
  InternalRole,
  Member,
  Organization,
  WhatsAppStatus,
} from '../types/workflow';

interface SettingsViewProps {
  orgId: string;
  user: User;
  role: InternalRole;
  organization: Organization | null;
  members: Member[];
  workspaceConnected: boolean;
  whatsappStatus: WhatsAppStatus | null;
  onReconnectWorkspace: () => void;
  onRefreshWhatsAppStatus: () => Promise<void>;
  onToast: (tone: 'success' | 'error' | 'info', title: string, description?: string) => void;
  onAudit: (action: string, resourceType: string, resourceId: string, details: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  orgId,
  user,
  role,
  organization,
  members,
  workspaceConnected,
  whatsappStatus,
  onReconnectWorkspace,
  onRefreshWhatsAppStatus,
  onToast,
  onAudit,
}) => {
  const [orgName, setOrgName] = useState(organization?.name || 'WorkFlow AI Operations');
  const [orgTagline, setOrgTagline] = useState(
    organization?.tagline || 'One Workspace. Every Conversation. Every Action.'
  );
  const [planTier, setPlanTier] = useState<'private' | 'growth' | 'enterprise'>(
    organization?.planTier || 'private'
  );
  const [whatsappDisplayNumber, setWhatsappDisplayNumber] = useState(
    organization?.whatsappDisplayNumber || ''
  );

  // Add Team Member Form
  const [memberEmail, setMemberEmail] = useState('');
  const [memberName, setMemberName] = useState('');
  const [memberUid, setMemberUid] = useState('');
  const [memberTitle, setMemberTitle] = useState('Account Manager');
  const [memberRole, setMemberRole] = useState<InternalRole>('team_member');
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const isSuperAdmin = role === 'super_admin';
  const isAdminOrAbove = role === 'super_admin' || role === 'admin';

  const handleSaveOrganization = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) {
      onToast('error', 'Super Admin Required', 'Only Super Administrators can update organization configuration.');
      return;
    }
    await updateDoc(doc(db, `organizations/${orgId}`), {
      name: orgName.trim().slice(0, 120),
      tagline: orgTagline.trim().slice(0, 180),
      planTier,
      whatsappDisplayNumber: whatsappDisplayNumber.trim().slice(0, 40),
      updatedAt: serverTimestamp(),
    });
    onAudit('update_organization', 'organization', orgId, `Updated org config (${orgName}, plan: ${planTier})`);
    onToast('success', 'Organization Settings Saved');
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdminOrAbove) return;
    const uid = memberUid.trim() || makeSafeId('emp');
    await setDoc(doc(db, `organizations/${orgId}/members/${uid}`), {
      uid,
      email: memberEmail.trim().toLowerCase().slice(0, 200),
      displayName: memberName.trim().slice(0, 120),
      role: memberRole,
      title: memberTitle.trim().slice(0, 100),
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    onAudit('add_team_member', 'member', uid, `Added ${memberEmail} as ${memberRole}`);
    setMemberEmail('');
    setMemberName('');
    setMemberUid('');
    onToast('success', 'Team Member Added', `${memberName} assigned as ${memberRole.replace('_', ' ')}`);
  };

  const handleUpdateMemberRole = async (m: Member, nextRole: InternalRole) => {
    if (!isAdminOrAbove) return;
    await updateDoc(doc(db, `organizations/${orgId}/members/${m.uid}`), {
      role: nextRole,
      updatedAt: serverTimestamp(),
    });
    onAudit('update_member_role', 'member', m.uid, `Changed ${m.email} role to ${nextRole}`);
    onToast('success', 'Role Updated');
  };

  const handleCopyWebhook = async () => {
    if (!whatsappStatus?.webhookUrl) return;
    await navigator.clipboard.writeText(whatsappStatus.webhookUrl);
    setCopiedWebhook(true);
    setTimeout(() => setCopiedWebhook(false), 2000);
  };

  return (
    <div className="space-y-6">
      {/* 1. Organization & Multi-Tenant SaaS Configuration */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0F1D32]">
        <div className="flex items-center gap-2">
          <Building2 className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
          <h2 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
            Organization & SaaS Architecture
          </h2>
        </div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Tenant ID: <span className="font-mono">{orgId}</span> · Scoped for multi-organization
          SaaS expansion.
        </p>

        <form onSubmit={handleSaveOrganization} className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Organization Name
            </label>
            <input
              type="text"
              disabled={!isSuperAdmin}
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm disabled:opacity-60 dark:border-slate-700 dark:bg-[#08101D]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Subscription Plan Tier
            </label>
            <select
              disabled={!isSuperAdmin}
              value={planTier}
              onChange={(e) => setPlanTier(e.target.value as 'private' | 'growth' | 'enterprise')}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm disabled:opacity-60 dark:border-slate-700 dark:bg-[#08101D]"
            >
              <option value="private">Private Single-Org (5–20 Users)</option>
              <option value="growth">Growth SaaS Multi-Team</option>
              <option value="enterprise">Enterprise Multi-Tenant</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Workspace Tagline
            </label>
            <input
              type="text"
              disabled={!isSuperAdmin}
              value={orgTagline}
              onChange={(e) => setOrgTagline(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm disabled:opacity-60 dark:border-slate-700 dark:bg-[#08101D]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              WhatsApp Business Display Number
            </label>
            <input
              type="text"
              disabled={!isSuperAdmin}
              value={whatsappDisplayNumber}
              onChange={(e) => setWhatsappDisplayNumber(e.target.value)}
              placeholder="+1 415 555 0100"
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm disabled:opacity-60 dark:border-slate-700 dark:bg-[#08101D]"
            />
          </div>
          {isSuperAdmin && (
            <div className="md:col-span-2 flex justify-end">
              <button
                type="submit"
                className="rounded-lg bg-[#0B192C] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600"
              >
                Save Organization Config
              </button>
            </div>
          )}
        </form>
      </section>

      {/* 2. Connected Channels: Google Workspace + Meta WhatsApp Business Cloud API */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Google Workspace OAuth Card */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0F1D32]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
              <h3 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
                Google Workspace Integration
              </h3>
            </div>
            <span
              className={`text-xs font-semibold ${
                workspaceConnected
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {workspaceConnected ? 'Connected' : 'Session Token Expired'}
            </span>
          </div>

          <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            Signed in as <strong>{user.email}</strong>. Access tokens are held strictly in browser
            memory and cleared on sign-out.
          </p>

          <ul className="mt-4 space-y-2 border-t border-slate-200 pt-4 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
            <li>Gmail API — Read threads, compose, reply, forward, save drafts, label & archive</li>
            <li>Google Calendar API — Sync events, schedule/reschedule/cancel with Google Meet links</li>
            <li>Google Drive API — Browse campaign folders, create folders, and upload client files</li>
          </ul>

          <div className="mt-5">
            <button
              type="button"
              onClick={onReconnectWorkspace}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {workspaceConnected ? 'Refresh Workspace Token' : 'Connect Google Workspace'}
            </button>
          </div>
        </section>

        {/* Official Meta WhatsApp Business Cloud API Setup Console */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0F1D32]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <h3 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
                WhatsApp Business Cloud API
              </h3>
            </div>
            <span
              className={`text-xs font-semibold ${
                whatsappStatus?.connected
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
              }`}
            >
              {whatsappStatus?.connected ? 'Connected' : 'Disconnected — Setup Required'}
            </span>
          </div>

          <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            Uses the official Meta WhatsApp Business Cloud API v21.0 with webhook signature
            verification. Connectivity is never simulated.
          </p>

          <div className="mt-4 space-y-2.5 border-t border-slate-200 pt-4 text-xs dark:border-slate-800">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Access Token & Phone Number ID</span>
              <span className="font-mono font-medium">
                {whatsappStatus?.connected
                  ? `Active (${whatsappStatus.phoneNumberIdPreview})`
                  : 'Missing in Server Secrets'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Webhook Verify Token</span>
              <span className="font-mono">
                {whatsappStatus?.verifyTokenConfigured ? 'Configured' : 'Not set'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Meta App Secret (HMAC-SHA256)</span>
              <span className="font-mono">
                {whatsappStatus?.appSecretConfigured ? 'Enforced' : 'Not set'}
              </span>
            </div>

            {whatsappStatus?.webhookUrl && (
              <div className="pt-2">
                <p className="text-[11px] font-medium text-slate-500">Meta Webhook Callback URL</p>
                <div className="mt-1 flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-700 dark:bg-[#08101D]">
                    {whatsappStatus.webhookUrl}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyWebhook}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700"
                  >
                    {copiedWebhook ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedWebhook ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            )}

            {!whatsappStatus?.connected && (
              <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-[#08101D] dark:text-slate-300">
                To enable live WhatsApp sending and incoming webhooks, add{' '}
                <code className="font-mono">WHATSAPP_ACCESS_TOKEN</code>,{' '}
                <code className="font-mono">WHATSAPP_PHONE_NUMBER_ID</code>,{' '}
                <code className="font-mono">WHATSAPP_VERIFY_TOKEN</code>, and{' '}
                <code className="font-mono">WHATSAPP_APP_SECRET</code> in{' '}
                <strong>Settings &gt; Secrets</strong>, then register the webhook URL above in your
                Meta Developer App.
              </div>
            )}

            <button
              type="button"
              onClick={onRefreshWhatsAppStatus}
              className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-cyan-400"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Re-check Connection Status
            </button>
          </div>
        </section>
      </div>

      {/* 3. Team Members & RBAC Directory */}
      <section className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-[#0F1D32]">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-blue-600 dark:text-cyan-400" />
          <h3 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
            Team Members & Role-Based Access Control
          </h3>
        </div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Super Administrator · Administrator · Manager · Team Member. External clients are managed
          per-client in the Client Directory and never appear in the internal member table.
        </p>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="py-2.5 pr-4">Employee</th>
                <th className="py-2.5 pr-4">Title</th>
                <th className="py-2.5 pr-4">Role</th>
                <th className="py-2.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {members.map((m) => (
                <tr key={m.uid}>
                  <td className="py-3 pr-4">
                    <p className="font-medium text-[#0B192C] dark:text-white">{m.displayName}</p>
                    <p className="text-xs text-slate-500">{m.email}</p>
                  </td>
                  <td className="py-3 pr-4 text-xs text-slate-600 dark:text-slate-300">
                    {m.title || 'Team Member'}
                  </td>
                  <td className="py-3 pr-4">
                    {isAdminOrAbove && m.uid !== user.uid ? (
                      <select
                        value={m.role}
                        onChange={(e) => handleUpdateMemberRole(m, e.target.value as InternalRole)}
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs dark:border-slate-700 dark:bg-[#08101D]"
                      >
                        <option value="super_admin">Super Administrator</option>
                        <option value="admin">Administrator</option>
                        <option value="manager">Manager</option>
                        <option value="team_member">Team Member</option>
                      </select>
                    ) : (
                      <span className="font-mono text-xs capitalize text-cyan-700 dark:text-cyan-400">
                        {m.role.replace('_', ' ')}
                      </span>
                    )}
                  </td>
                  <td className="py-3 text-right text-xs text-emerald-600 dark:text-emerald-400">
                    {m.active ? 'Active' : 'Disabled'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {isAdminOrAbove && (
          <form
            onSubmit={handleAddMember}
            className="mt-5 grid grid-cols-1 gap-3 border-t border-slate-200 pt-5 sm:grid-cols-5 dark:border-slate-800"
          >
            <input
              type="text"
              required
              value={memberName}
              onChange={(e) => setMemberName(e.target.value)}
              placeholder="Full name"
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#08101D]"
            />
            <input
              type="email"
              required
              value={memberEmail}
              onChange={(e) => setMemberEmail(e.target.value)}
              placeholder="Employee Google email"
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#08101D]"
            />
            <input
              type="text"
              value={memberTitle}
              onChange={(e) => setMemberTitle(e.target.value)}
              placeholder="Title"
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#08101D]"
            />
            <select
              value={memberRole}
              onChange={(e) => setMemberRole(e.target.value as InternalRole)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-[#08101D]"
            >
              <option value="team_member">Team Member</option>
              <option value="manager">Manager</option>
              <option value="admin">Administrator</option>
              {isSuperAdmin && <option value="super_admin">Super Administrator</option>}
            </select>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0B192C] px-3 py-2 text-xs font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Add Member
            </button>
          </form>
        )}
      </section>
    </div>
  );
};
