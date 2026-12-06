import React, { useState } from 'react';
import {
  CheckCircle2,
  Play,
  Plus,
  Shield,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { deleteDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db } from '../lib/firebase';
import { createWorkflowRuleRecord, createWorkflowRunRecord } from '../lib/firestoreService';
import type {
  AuditLog,
  ConfirmDialogOptions,
  InternalRole,
  WorkflowAction,
  WorkflowRule,
  WorkflowRun,
  WorkflowTrigger,
} from '../types/workflow';

interface AutomationsViewProps {
  orgId: string;
  user: User;
  role: InternalRole;
  workflows: WorkflowRule[];
  workflowRuns: WorkflowRun[];
  auditLogs: AuditLog[];
  onConfirm: (opts: ConfirmDialogOptions, action: () => Promise<void>) => void;
  onToast: (tone: 'success' | 'error' | 'info', title: string, description?: string) => void;
  onAudit: (action: string, resourceType: string, resourceId: string, details: string) => void;
}

const TRIGGERS: Array<{ id: WorkflowTrigger; label: string }> = [
  { id: 'new_inquiry', label: 'New Client Inquiry Received' },
  { id: 'urgent_message', label: 'Urgent Email / WhatsApp Detected' },
  { id: 'meeting_completed', label: 'Client Meeting Completed' },
  { id: 'document_requested', label: 'Missing Client Document Requested' },
  { id: 'task_overdue', label: 'Task Passes Due Date' },
];

const ACTIONS: Array<{ id: WorkflowAction; label: string }> = [
  { id: 'classify_and_route', label: 'AI Classify & Assign Owner' },
  { id: 'create_followup_task', label: 'Create Follow-Up Task' },
  { id: 'draft_reply_for_approval', label: 'Draft AI Reply for Human Approval' },
  { id: 'auto_send_low_risk_ack', label: 'Low-Risk Approved Acknowledgement' },
  { id: 'notify_manager', label: 'Notify Relationship Manager' },
];

export const AutomationsView: React.FC<AutomationsViewProps> = ({
  orgId,
  user,
  role,
  workflows,
  workflowRuns,
  auditLogs,
  onConfirm,
  onToast,
  onAudit,
}) => {
  const [tab, setTab] = useState<'rules' | 'runs' | 'audit'>('rules');
  const [showCreateModal, setShowCreateModal] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [triggerType, setTriggerType] = useState<WorkflowTrigger>('urgent_message');
  const [conditionSummary, setConditionSummary] = useState('');
  const [actionType, setActionType] = useState<WorkflowAction>('draft_reply_for_approval');
  const [requiresHumanApproval, setRequiresHumanApproval] = useState(true);

  const isAdminOrAbove = role === 'super_admin' || role === 'admin';
  const isManagerOrAbove = isAdminOrAbove || role === 'manager';

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdminOrAbove) {
      onToast('error', 'Admin Role Required', 'Only Administrators or Super Administrators can create automation rules.');
      return;
    }
    const id = await createWorkflowRuleRecord(orgId, user.uid, {
      name: name.trim(),
      description: description.trim(),
      triggerType,
      conditionSummary: conditionSummary.trim() || 'Applies across active client accounts',
      actionType,
      requiresHumanApproval: actionType === 'auto_send_low_risk_ack' ? requiresHumanApproval : true,
      enabled: true,
    });
    onAudit('create_workflow_rule', 'workflow', id, `Created automation rule "${name.trim()}"`);
    setShowCreateModal(false);
    setName('');
    setDescription('');
    setConditionSummary('');
    onToast('success', 'Workflow Rule Created');
  };

  const handleToggleRule = async (rule: WorkflowRule) => {
    if (!isAdminOrAbove) return;
    await updateDoc(doc(db, `organizations/${orgId}/workflows/${rule.id}`), {
      enabled: !rule.enabled,
      updatedAt: serverTimestamp(),
    });
    onAudit('toggle_workflow_rule', 'workflow', rule.id, `${rule.enabled ? 'Paused' : 'Enabled'} "${rule.name}"`);
    onToast('success', rule.enabled ? 'Workflow Paused' : 'Workflow Enabled');
  };

  const handleTriggerRuleNow = async (rule: WorkflowRule) => {
    const status = rule.requiresHumanApproval ? 'pending_approval' : 'completed';
    const runId = await createWorkflowRunRecord(orgId, user.uid, {
      workflowId: rule.id,
      workflowName: rule.name,
      targetClientName: 'Active Queue',
      status,
      summary: rule.requiresHumanApproval
        ? `Executed "${rule.name}" (${rule.actionType.replace(/_/g, ' ')}) — queued for human approval before external dispatch.`
        : `Executed low-risk rule "${rule.name}" (${rule.actionType.replace(/_/g, ' ')}) automatically.`,
    });
    onAudit('execute_workflow', 'workflowRun', runId, `Triggered workflow "${rule.name}" (${status})`);
    setTab('runs');
    onToast(
      'info',
      rule.requiresHumanApproval ? 'Run Queued for Approval' : 'Workflow Run Completed',
      rule.name
    );
  };

  const handleReviewRun = async (run: WorkflowRun, nextStatus: 'completed' | 'failed') => {
    if (!isManagerOrAbove) return;
    await updateDoc(doc(db, `organizations/${orgId}/workflowRuns/${run.id}`), {
      status: nextStatus,
      summary:
        nextStatus === 'completed'
          ? `${run.summary} Approved by ${user.displayName || user.email}.`.slice(0, 600)
          : `${run.summary} Rejected by ${user.displayName || user.email}.`.slice(0, 600),
      updatedAt: serverTimestamp(),
    });
    onAudit('review_workflow_run', 'workflowRun', run.id, `Marked run "${run.workflowName}" as ${nextStatus}`);
    onToast('success', nextStatus === 'completed' ? 'Workflow Run Approved' : 'Workflow Run Rejected');
  };

  const handleDeleteRule = (rule: WorkflowRule) => {
    if (role !== 'super_admin') {
      onToast('error', 'Super Admin Required', 'Only Super Administrators can delete automation rules.');
      return;
    }
    onConfirm(
      {
        title: 'Delete Automation Rule?',
        description: `Remove "${rule.name}" from WorkFlow AI?`,
        confirmLabel: 'Delete Rule',
        tone: 'danger',
      },
      async () => {
        await deleteDoc(doc(db, `organizations/${orgId}/workflows/${rule.id}`));
        onAudit('delete_workflow_rule', 'workflow', rule.id, `Deleted rule "${rule.name}"`);
        onToast('success', 'Workflow Rule Deleted');
      }
    );
  };

  return (
    <div className="space-y-5">
      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0F1D32]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab('rules')}
            className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${
              tab === 'rules'
                ? 'bg-[#0B192C] text-white dark:bg-blue-600'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            Automation Rules ({workflows.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('runs')}
            className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${
              tab === 'runs'
                ? 'bg-[#0B192C] text-white dark:bg-blue-600'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            Runs & Approvals ({workflowRuns.length})
          </button>
          {isAdminOrAbove && (
            <button
              type="button"
              onClick={() => setTab('audit')}
              className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${
                tab === 'audit'
                  ? 'bg-[#0B192C] text-white dark:bg-blue-600'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              Audit Logs ({auditLogs.length})
            </button>
          )}
        </div>

        {isAdminOrAbove && (
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0B192C] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600"
          >
            <Plus className="h-4 w-4" />
            New Automation Rule
          </button>
        )}
      </div>

      {/* Tab 1: Automation Rules */}
      {tab === 'rules' && (
        <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-[#0F1D32]">
          {workflows.length === 0 ? (
            <p className="p-10 text-center text-sm text-slate-500">
              No automation rules configured yet.
            </p>
          ) : (
            workflows.map((rule) => (
              <div
                key={rule.id}
                className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-sm font-semibold text-[#0B192C] dark:text-white">
                      {rule.name}
                    </h3>
                    <span className="text-xs text-slate-400">·</span>
                    <span
                      className={`text-xs font-medium ${
                        rule.enabled
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-400'
                      }`}
                    >
                      {rule.enabled ? 'Active' : 'Paused'}
                    </span>
                    <span className="text-xs text-slate-400">·</span>
                    <span className="text-xs text-cyan-700 dark:text-cyan-400">
                      {rule.requiresHumanApproval ? 'Human approval gated' : 'Low-risk auto-run'}
                    </span>
                  </div>
                  {rule.description && (
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                      {rule.description}
                    </p>
                  )}
                  <p className="mt-1.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    Trigger: {rule.triggerType.replace(/_/g, ' ')} → Action:{' '}
                    {rule.actionType.replace(/_/g, ' ')}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleTriggerRuleNow(rule)}
                    disabled={!rule.enabled}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200"
                  >
                    <Play className="h-3.5 w-3.5 text-blue-600 dark:text-cyan-400" />
                    Run Now
                  </button>
                  {isAdminOrAbove && (
                    <button
                      type="button"
                      onClick={() => handleToggleRule(rule)}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                    >
                      {rule.enabled ? 'Pause' : 'Enable'}
                    </button>
                  )}
                  {role === 'super_admin' && (
                    <button
                      type="button"
                      onClick={() => handleDeleteRule(rule)}
                      className="p-1.5 text-slate-400 hover:text-red-600"
                      title="Delete rule"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Tab 2: Workflow Runs & Pending Approvals */}
      {tab === 'runs' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0F1D32]">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-4 py-3">Workflow</th>
                <th className="px-4 py-3">Summary</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Approval</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {workflowRuns.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-sm text-slate-500">
                    No workflow runs recorded yet.
                  </td>
                </tr>
              ) : (
                workflowRuns.map((run) => (
                  <tr key={run.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-3">
                      <p className="font-medium text-[#0B192C] dark:text-white">
                        {run.workflowName}
                      </p>
                      <p className="text-xs text-slate-500">{run.targetClientName || 'Organization'}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-300">
                      {run.summary}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium capitalize">
                      <span
                        className={
                          run.status === 'completed'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : run.status === 'failed'
                              ? 'text-red-600 dark:text-red-400'
                              : run.status === 'pending_approval'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-blue-600 dark:text-cyan-400'
                        }
                      >
                        {run.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {run.status === 'pending_approval' && isManagerOrAbove ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleReviewRun(run, 'completed')}
                            className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-700"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReviewRun(run, 'failed')}
                            className="inline-flex items-center gap-1 rounded border border-red-200 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400"
                          >
                            <XCircle className="h-3.5 w-3.5" /> Reject
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab 3: Append-Only Audit Logs (Super Admin & Admin) */}
      {tab === 'audit' && isAdminOrAbove && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0F1D32]">
          <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <Shield className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            Immutable organization audit trail — write-once at database level (update & delete disabled).
          </div>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor & Role</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-500">
                    No audit entries recorded yet.
                  </td>
                </tr>
              ) : (
                auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-500">
                      {log.createdAt ? log.createdAt.toDate().toLocaleString() : 'Just now'}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                      {log.actorEmail} · <span className="font-mono">{log.actorRole}</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono font-medium text-[#0B192C] dark:text-cyan-400">
                      {log.action}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                      {log.details}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Create Automation Rule Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleCreateRule}
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#0F1D32]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
                Create AI Workflow Rule
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Rule name (e.g. Escalate Urgent Billing Inquiries)"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe what this automation accomplishes..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
              <div>
                <label className="block text-xs font-medium text-slate-500">When (Trigger)</label>
                <select
                  value={triggerType}
                  onChange={(e) => setTriggerType(e.target.value as WorkflowTrigger)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                >
                  {TRIGGERS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                value={conditionSummary}
                onChange={(e) => setConditionSummary(e.target.value)}
                placeholder="Condition filter (e.g. Priority = Urgent, Category = Payment Related)"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
              <div>
                <label className="block text-xs font-medium text-slate-500">Then (Action)</label>
                <select
                  value={actionType}
                  onChange={(e) => setActionType(e.target.value as WorkflowAction)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                >
                  {ACTIONS.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 pt-1 text-xs text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={requiresHumanApproval}
                  onChange={(e) => setRequiresHumanApproval(e.target.checked)}
                />
                Require explicit human approval before executing outbound messages
              </label>
            </div>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#0B192C] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600"
              >
                Save Rule
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
