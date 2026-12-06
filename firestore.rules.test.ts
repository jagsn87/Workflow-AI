/**
 * WorkFlow AI — Firestore Rules Security Test Specification
 * Verifies the "Dirty Dozen" attack payloads against firestore.rules invariants.
 * Run against the Firebase Emulator Suite (`@firebase/rules-unit-testing`) when available.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  actor: { uid: string; email: string; email_verified: boolean; role: string };
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unverified Email Admin Spoof',
    actor: { uid: 'spoof-1', email: 'jagteshvarcovalience@gmail.com', email_verified: false, role: 'none' },
    operation: 'list',
    path: '/organizations/default-org/auditLogs',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Team Member Self-Role Escalation',
    actor: { uid: 'tm-1', email: 'rep@company.com', email_verified: true, role: 'team_member' },
    operation: 'update',
    path: '/organizations/default-org/members/tm-1',
    payload: { role: 'super_admin' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'External Client Reading Internal Notes',
    actor: { uid: 'client-1', email: 'alice@acme.com', email_verified: true, role: 'client' },
    operation: 'list',
    path: '/organizations/default-org/clientNotes',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'External Client Cross-Client Task Read',
    actor: { uid: 'client-1', email: 'alice@acme.com', email_verified: true, role: 'client' },
    operation: 'get',
    path: '/organizations/default-org/tasks/task-bob-shared',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'External Client Unshared Task Read',
    actor: { uid: 'client-1', email: 'alice@acme.com', email_verified: true, role: 'client' },
    operation: 'get',
    path: '/organizations/default-org/tasks/task-alice-internal',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Shadow Field Injection on Client Create',
    actor: { uid: 'admin-1', email: 'admin@company.com', email_verified: true, role: 'admin' },
    operation: 'create',
    path: '/organizations/default-org/clients/c-shadow',
    payload: { fullName: 'Shadow', isSystemAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Document ID Poisoning',
    actor: { uid: 'admin-1', email: 'admin@company.com', email_verified: true, role: 'admin' },
    operation: 'create',
    path: `/organizations/default-org/tasks/${'a'.repeat(160)}`,
    payload: { title: 'Poison ID' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Audit Log Deletion Attempt',
    actor: { uid: 'sa-1', email: 'jagteshvarcovalience@gmail.com', email_verified: true, role: 'super_admin' },
    operation: 'delete',
    path: '/organizations/default-org/auditLogs/log-1',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Backdated ClientNote Timestamp Forgery',
    actor: { uid: 'tm-1', email: 'rep@company.com', email_verified: true, role: 'team_member' },
    operation: 'create',
    path: '/organizations/default-org/clientNotes/note-forged',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Author UID Spoofing on ClientNote',
    actor: { uid: 'tm-1', email: 'rep@company.com', email_verified: true, role: 'team_member' },
    operation: 'create',
    path: '/organizations/default-org/clientNotes/note-spoof',
    payload: { authorUid: 'other-user-uid', content: 'Spoofed' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Terminal Completed Task Mutation by Non-Admin',
    actor: { uid: 'tm-1', email: 'rep@company.com', email_verified: true, role: 'team_member' },
    operation: 'update',
    path: '/organizations/default-org/tasks/task-completed',
    payload: { status: 'todo' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Unbounded Tags Array Resource Exhaustion',
    actor: { uid: 'admin-1', email: 'admin@company.com', email_verified: true, role: 'admin' },
    operation: 'create',
    path: '/organizations/default-org/clients/c-tags',
    payload: { tags: Array.from({ length: 50 }, (_, i) => `tag-${i}`) },
    expected: 'PERMISSION_DENIED',
  },
];
