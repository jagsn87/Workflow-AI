import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Columns3,
  List,
  Plus,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { deleteDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db } from '../lib/firebase';
import { createNotification, createTaskRecord } from '../lib/firestoreService';
import type {
  ApprovalStatus,
  Client,
  ConfirmDialogOptions,
  InternalRole,
  Member,
  PriorityLevel,
  Task,
  TaskStatus,
} from '../types/workflow';

interface TasksViewProps {
  orgId: string;
  user: User;
  role: InternalRole;
  clients: Client[];
  members: Member[];
  tasks: Task[];
  presetFilter?: string;
  onConfirm: (opts: ConfirmDialogOptions, action: () => Promise<void>) => void;
  onToast: (tone: 'success' | 'error' | 'info', title: string, description?: string) => void;
  onAudit: (action: string, resourceType: string, resourceId: string, details: string) => void;
}

type TaskFilter = 'all' | 'open' | 'due_today' | 'overdue' | 'awaiting_approval' | 'completed';

export const TasksView: React.FC<TasksViewProps> = ({
  orgId,
  user,
  role,
  clients,
  members,
  tasks,
  presetFilter,
  onConfirm,
  onToast,
  onAudit,
}) => {
  const [viewMode, setViewMode] = useState<'table' | 'board'>('table');
  const [filter, setFilter] = useState<TaskFilter>((presetFilter as TaskFilter) || 'all');
  const [showCreateModal, setShowCreateModal] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [clientId, setClientId] = useState('');
  const [assigneeUid, setAssigneeUid] = useState(user.uid);
  const [priority, setPriority] = useState<PriorityLevel>('medium');
  const [dueDate, setDueDate] = useState(new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10));
  const [requiresApproval, setRequiresApproval] = useState(false);
  const [sharedWithClient, setSharedWithClient] = useState(false);

  const isManagerOrAbove = role === 'super_admin' || role === 'admin' || role === 'manager';
  const todayStr = new Date().toISOString().slice(0, 10);

  useEffect(() => {
    if (
      presetFilter &&
      ['all', 'open', 'due_today', 'overdue', 'awaiting_approval', 'completed'].includes(presetFilter)
    ) {
      setFilter(presetFilter as TaskFilter);
    }
  }, [presetFilter]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (filter === 'open') return t.status !== 'completed';
      if (filter === 'due_today') return t.status !== 'completed' && t.dueDate === todayStr;
      if (filter === 'overdue')
        return t.status !== 'completed' && Boolean(t.dueDate) && (t.dueDate || '') < todayStr;
      if (filter === 'awaiting_approval')
        return t.status === 'awaiting_approval' || t.approvalStatus === 'pending';
      if (filter === 'completed') return t.status === 'completed';
      return true;
    });
  }, [filter, tasks, todayStr]);

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = clients.find((c) => c.id === clientId);
    const assignee = members.find((m) => m.uid === assigneeUid);

    const id = await createTaskRecord(orgId, user.uid, {
      title: title.trim(),
      description: description.trim(),
      clientId: client?.id || '',
      clientName: client?.fullName || '',
      clientEmail: client?.email || '',
      sourceType: 'manual',
      sourceId: '',
      assigneeUid: assignee?.uid || user.uid,
      assigneeName: assignee?.displayName || user.displayName || user.email || 'Team',
      status: requiresApproval ? 'awaiting_approval' : 'todo',
      priority,
      dueDate,
      approvalStatus: requiresApproval ? 'pending' : 'none',
      sharedWithClient,
      milestoneProgress: 0,
    });

    if (client && sharedWithClient && client.portalEnabled) {
      await createNotification(
        orgId,
        user.uid,
        client.portalEmail || client.email,
        'New Deliverable Milestone Shared',
        `"${title.trim()}" has been added to your client roadmap (Due ${dueDate}).`,
        'deliverables'
      );
    }

    onAudit('create_task', 'task', id, `Created task "${title.trim()}"`);
    setShowCreateModal(false);
    setTitle('');
    setDescription('');
    onToast('success', 'Task Created');
  };

  const handleStatusChange = async (task: Task, nextStatus: TaskStatus) => {
    if (task.approvalStatus === 'pending' && nextStatus === 'completed' && !isManagerOrAbove) {
      onToast(
        'error',
        'Manager Approval Required',
        'A Manager or Admin must approve this task before marking it completed.'
      );
      return;
    }
    const nextProgress =
      nextStatus === 'completed' ? 100 : nextStatus === 'in_progress' ? Math.max(40, task.milestoneProgress) : task.milestoneProgress;
    await updateDoc(doc(db, `organizations/${orgId}/tasks/${task.id}`), {
      status: nextStatus,
      milestoneProgress: nextProgress,
      updatedAt: serverTimestamp(),
    });
    onAudit('update_task_status', 'task', task.id, `Moved "${task.title}" to ${nextStatus}`);
    onToast('success', 'Task Updated');
  };

  const handleApprovalDecision = async (task: Task, decision: ApprovalStatus) => {
    if (!isManagerOrAbove) {
      onToast('error', 'Manager Role Required', 'Only Managers or Admins can review task approvals.');
      return;
    }
    const nextStatus: TaskStatus = decision === 'approved' ? 'completed' : 'in_progress';
    await updateDoc(doc(db, `organizations/${orgId}/tasks/${task.id}`), {
      approvalStatus: decision,
      status: nextStatus,
      milestoneProgress: decision === 'approved' ? 100 : Math.min(80, task.milestoneProgress),
      updatedAt: serverTimestamp(),
    });
    onAudit('review_task_approval', 'task', task.id, `Marked approval "${decision}" on "${task.title}"`);
    onToast('success', decision === 'approved' ? 'Task Approved & Completed' : 'Changes Requested');
  };

  const handleProgressChange = async (task: Task, progress: number) => {
    await updateDoc(doc(db, `organizations/${orgId}/tasks/${task.id}`), {
      milestoneProgress: progress,
      updatedAt: serverTimestamp(),
    });
  };

  const handleDeleteTask = (task: Task) => {
    if (!isManagerOrAbove) return;
    onConfirm(
      {
        title: 'Delete Task?',
        description: `Permanently delete "${task.title}" from the workspace?`,
        confirmLabel: 'Delete Task',
        tone: 'danger',
      },
      async () => {
        await deleteDoc(doc(db, `organizations/${orgId}/tasks/${task.id}`));
        onAudit('delete_task', 'task', task.id, `Deleted task "${task.title}"`);
        onToast('success', 'Task Deleted');
      }
    );
  };

  const columns: Array<{ id: TaskStatus; label: string }> = [
    { id: 'todo', label: 'To Do' },
    { id: 'in_progress', label: 'In Progress' },
    { id: 'awaiting_approval', label: 'Awaiting Approval' },
    { id: 'completed', label: 'Completed' },
  ];

  return (
    <div className="space-y-5">
      {/* Header & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0F1D32]">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              ['all', 'All Tasks'],
              ['open', 'Open'],
              ['due_today', 'Due Today'],
              ['overdue', 'Overdue'],
              ['awaiting_approval', 'Awaiting Approval'],
              ['completed', 'Completed'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                filter === id
                  ? 'bg-[#0B192C] text-white dark:bg-blue-600'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-lg border border-slate-200 p-0.5 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`rounded-md p-1.5 ${
                viewMode === 'table'
                  ? 'bg-slate-100 text-[#0B192C] dark:bg-slate-800 dark:text-white'
                  : 'text-slate-400'
              }`}
              title="Table View"
            >
              <List className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('board')}
              className={`rounded-md p-1.5 ${
                viewMode === 'board'
                  ? 'bg-slate-100 text-[#0B192C] dark:bg-slate-800 dark:text-white'
                  : 'text-slate-400'
              }`}
              title="Board View"
            >
              <Columns3 className="h-4 w-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0B192C] px-4 py-2 text-xs font-medium text-white hover:bg-[#162C4A] dark:bg-blue-600"
          >
            <Plus className="h-4 w-4" />
            New Task
          </button>
        </div>
      </div>

      {/* Table or Kanban Board */}
      {viewMode === 'table' ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0F1D32]">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <th className="px-4 py-3">Task & Client</th>
                <th className="px-4 py-3">Assignee</th>
                <th className="px-4 py-3">Due Date</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Progress</th>
                <th className="px-4 py-3">Approval</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {filteredTasks.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500">
                    No tasks match this filter.
                  </td>
                </tr>
              ) : (
                filteredTasks.map((t) => {
                  const isOverdue = t.status !== 'completed' && t.dueDate && t.dueDate < todayStr;
                  return (
                    <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3">
                        <p className="font-medium text-[#0B192C] dark:text-white">{t.title}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {t.clientName || 'Internal'} · {t.priority} ·{' '}
                          {t.sharedWithClient ? 'Shared in Portal' : 'Internal only'}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300">
                        {t.assigneeName || 'Unassigned'}
                      </td>
                      <td
                        className={`px-4 py-3 font-mono text-xs tabular-nums ${
                          isOverdue
                            ? 'font-semibold text-red-600 dark:text-red-400'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {t.dueDate || '—'}
                      </td>
                      <td className="px-4 py-3">
                        <select
                          value={t.status}
                          onChange={(e) => handleStatusChange(t, e.target.value as TaskStatus)}
                          className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs dark:border-slate-700 dark:bg-[#08101D]"
                        >
                          <option value="todo">To Do</option>
                          <option value="in_progress">In Progress</option>
                          <option value="awaiting_approval">Awaiting Approval</option>
                          <option value="completed">Completed</option>
                        </select>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <input
                            type="range"
                            min={0}
                            max={100}
                            step={5}
                            value={t.milestoneProgress}
                            onChange={(e) => handleProgressChange(t, Number(e.target.value))}
                            className="w-20 accent-blue-600"
                          />
                          <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                            {t.milestoneProgress}%
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {t.approvalStatus === 'pending' ? (
                          isManagerOrAbove ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleApprovalDecision(t, 'approved')}
                                className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                              >
                                <CheckCircle2 className="h-3 w-3" /> Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => handleApprovalDecision(t, 'changes_requested')}
                                className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
                              >
                                Revise
                              </button>
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                              <ShieldAlert className="h-3.5 w-3.5" /> Pending Manager
                            </span>
                          )
                        ) : (
                          <span className="capitalize text-slate-500">
                            {t.approvalStatus.replace('_', ' ')}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {isManagerOrAbove && (
                          <button
                            type="button"
                            onClick={() => handleDeleteTask(t)}
                            className="text-slate-400 hover:text-red-600"
                            title="Delete task"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {columns.map((col) => {
            const items = filteredTasks.filter((t) => t.status === col.id);
            return (
              <div
                key={col.id}
                className="flex flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0F1D32]"
              >
                <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                  <span className="text-xs font-semibold text-[#0B192C] dark:text-white">
                    {col.label}
                  </span>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {items.length}
                  </span>
                </div>
                <div className="divide-y divide-slate-200 p-2 dark:divide-slate-800">
                  {items.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-400">No tasks</p>
                  ) : (
                    items.map((t) => (
                      <div key={t.id} className="p-3">
                        <p className="text-sm font-medium text-[#0B192C] dark:text-white">
                          {t.title}
                        </p>
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          {t.clientName || 'Internal'} · {t.assigneeName || 'Unassigned'}
                        </p>
                        <div className="mt-2 flex items-center justify-between font-mono text-[11px] text-slate-500 tabular-nums">
                          <span>Due {t.dueDate || '—'}</span>
                          <span>{t.milestoneProgress}%</span>
                        </div>
                        {t.approvalStatus === 'pending' && isManagerOrAbove && (
                          <button
                            type="button"
                            onClick={() => handleApprovalDecision(t, 'approved')}
                            className="mt-2.5 w-full rounded-md bg-emerald-600 py-1 text-xs font-medium text-white hover:bg-emerald-700"
                          >
                            Approve & Complete
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Task Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleCreateTask}
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#0F1D32]"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#0B192C] dark:text-white">
                Create Action Task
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
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Task title"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Deliverable details & commitments..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm dark:border-slate-700 dark:bg-[#08101D]"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                >
                  <option value="">Internal (No Client)</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName} — {c.companyName}
                    </option>
                  ))}
                </select>
                <select
                  value={assigneeUid}
                  onChange={(e) => setAssigneeUid(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                >
                  {members.map((m) => (
                    <option key={m.uid} value={m.uid}>
                      {m.displayName}
                    </option>
                  ))}
                </select>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as PriorityLevel)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm dark:border-slate-700 dark:bg-[#08101D]"
                >
                  <option value="low">Low Priority</option>
                  <option value="medium">Medium Priority</option>
                  <option value="high">High Priority</option>
                  <option value="urgent">Urgent</option>
                </select>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono dark:border-slate-700 dark:bg-[#08101D]"
                />
              </div>
              <div className="space-y-1.5 pt-1 text-xs text-slate-600 dark:text-slate-300">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={requiresApproval}
                    onChange={(e) => setRequiresApproval(e.target.checked)}
                  />
                  Require Manager approval before completion
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={sharedWithClient}
                    onChange={(e) => setSharedWithClient(e.target.checked)}
                  />
                  Share as visible milestone in External Client Portal
                </label>
              </div>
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
                Create Task
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
