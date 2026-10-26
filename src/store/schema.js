// Collections and their uniqueness constraints. Both stores enforce the same constraints so the
// in-browser preview behaves like the server.
export const COLLECTIONS = {
  orgs: {},
  workspaces: { index: ['orgId'] },
  users: { unique: [['emailKey']], index: ['orgId'] },
  memberships: { unique: [['userId', 'workspaceId']], index: ['workspaceId', 'userId'] },
  sessions: { unique: [['tokenHash']] },
  icps: { index: ['workspaceId'] },
  datasets: { index: ['workspaceId'] },
  companies: { unique: [['workspaceId', 'dedupeKey']], index: ['workspaceId'] },
  contacts: { unique: [['workspaceId', 'dedupeKey']], index: ['workspaceId', 'companyId'] },
  prospects: { unique: [['workspaceId', 'subjectKey']], index: ['workspaceId'] },
  lists: { index: ['workspaceId'] },
  saved_searches: { index: ['workspaceId'] },
  notes: { index: ['workspaceId', 'prospectId'] },
  tasks: { index: ['workspaceId'] },
  activities: { index: ['workspaceId', 'subjectId'] },
  field_history: { index: ['workspaceId', 'entityId'] },
  suppressions: { unique: [['scopeKey', 'hash']], index: ['scopeKey'] },
  jobs: { unique: [['idempotencyKey']], index: ['workspaceId', 'status'] },
  job_items: { unique: [['jobId', 'itemKey']], index: ['jobId'] },
  ledger: { unique: [['entryKey']], index: ['workspaceId'] },
  exports: { index: ['workspaceId'] },
  crm_batches: { index: ['workspaceId'] },
  connections: { unique: [['workspaceId', 'provider']], index: ['workspaceId'] },
  privacy_requests: { index: ['workspaceId'] },
  drafts: { index: ['workspaceId', 'prospectId'] },
  research: { index: ['workspaceId', 'companyId'] },
  audit: { unique: [['orgId', 'seq']], index: ['orgId'] },
  settings: { unique: [['workspaceId']] },
  login_attempts: { unique: [['key']] },
};

export function uniqueKey(doc, fields) {
  const parts = fields.map((f) => doc[f]);
  if (parts.some((p) => p === undefined || p === null || p === '')) return null; // nulls are not unique-constrained
  return JSON.stringify(parts);
}
