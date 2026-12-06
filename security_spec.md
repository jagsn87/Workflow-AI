# WorkFlow AI — Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Strict Tenant Isolation**: Every business record lives under `/organizations/{orgId}/...` and requires a valid document ID (`^[a-zA-Z0-9_-]+$`, length <= 128).
2. **Verified Email Mandate**: Every read/write requires `request.auth != null && request.auth.token.email_verified == true`.
3. **Zero Privilege Escalation**: Internal roles (`super_admin`, `admin`, `manager`, `team_member`) are read exclusively from `/organizations/{orgId}/members/{uid}` (plus the verified bootstrap owner email). Users can never self-assign or escalate their own role.
4. **Zero Internal Leak to External Clients**: External portal clients can NEVER read `members`, `clientNotes`, `conversationNotes`, `meetingInternalNotes`, `workflows`, `workflowRuns`, or `auditLogs`. On shared collections (`clients`, `conversations`, `meetings`, `tasks`, `documents`), external clients can only read documents where `sharedWithClient == true` (or `portalEnabled == true` on their own client profile) AND `clientEmail == request.auth.token.email`.
5. **Immutable Audit Trail**: `auditLogs` are strictly append-only (`create` allowed for verified internal members with `actorUid == request.auth.uid`; `update` and `delete` unconditionally denied).
6. **Temporal & Schema Integrity**: Every `create` validates exact required + allowed keys, string/array size limits, and `createdAt == request.time`. Every `update` preserves immutable `createdAt`, sets `updatedAt == request.time`, runs `isValid<Entity>(incoming())`, and restricts mutated fields via `affectedKeys().hasOnly(...)`.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)

1. **Unverified Email Admin Spoof**: Token has `email: "jagteshvarcovalience@gmail.com"` with `email_verified: false` attempting to read `/organizations/default-org/auditLogs`.
2. **Self-Role Escalation**: A `team_member` attempts `update` on `/organizations/default-org/members/{ownUid}` setting `role: "super_admin"`.
3. **External Client Reading Internal Notes**: An external client attempts `get` or `list` on `/organizations/default-org/clientNotes` or `/organizations/default-org/meetingInternalNotes`.
4. **External Client Cross-Tenant Snooping**: Client A (`alice@acme.com`) attempts to read Client B's shared task (`clientEmail: "bob@globex.com"`).
5. **External Client Reading Unshared Task**: Client A attempts to read a task with `clientEmail: "alice@acme.com"` but `sharedWithClient: false`.
6. **Shadow Field Injection**: An internal member attempts to create a `Client` with an extra undocumented field `isSystemAdmin: true`.
7. **ID Poisoning**: Creating a task with a 200-character or slash-injected document ID.
8. **Audit Log Tampering**: A `super_admin` or `admin` attempts to `update` or `delete` an entry in `auditLogs`.
9. **Client Timestamp Forgery**: Creating a `ClientNote` with a backdated `createdAt` not equal to `request.time`.
10. **Author Identity Spoofing**: Creating a `ClientNote` where `authorUid` does not match `request.auth.uid`.
11. **Terminal State Bypass**: A non-admin team member attempting to mutate an already `completed` task back to `todo`.
12. **Array Resource Exhaustion**: Creating a `Client` with `tags` containing 50 entries (exceeding max 10).
