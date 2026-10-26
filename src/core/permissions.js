// Role-based permissions. Enforced server-side in services.js; the UI only mirrors them.
// Workspace roles: admin, prospector, reviewer, viewer. Org role: owner (manages workspaces + members).

export const ROLES = ['admin', 'prospector', 'reviewer', 'viewer'];

export const ROLE_INFO = {
  admin: 'Manages the workspace: members, credentials, spending caps, approvals, privacy requests, exports and CRM sync.',
  prospector: 'Builds profiles, searches and imports authorized data, runs approved enrichment within caps, saves and qualifies prospects, drafts outreach.',
  reviewer: 'Reviews and approves qualified prospects, exports and CRM sync batches. Cannot spend credits or change credentials.',
  viewer: 'Read-only access to this workspace. Contact details are masked.',
};

const P = {
  'workspace.read': ['admin', 'prospector', 'reviewer', 'viewer'],
  'contact.reveal': ['admin', 'prospector', 'reviewer'],
  'icp.write': ['admin', 'prospector'],
  'data.import': ['admin', 'prospector'],
  'search.run': ['admin', 'prospector', 'reviewer', 'viewer'],
  'search.save': ['admin', 'prospector'],
  'enrich.request': ['admin', 'prospector'],
  'enrich.approve_over_threshold': ['admin'],
  'job.cancel': ['admin', 'prospector'],
  'prospect.write': ['admin', 'prospector'],
  'prospect.qualify': ['admin', 'prospector'],
  'prospect.approve': ['admin', 'reviewer'],
  'prospect.merge': ['admin', 'prospector'],
  'prospect.correct': ['admin', 'prospector', 'reviewer'],
  'note.write': ['admin', 'prospector', 'reviewer'],
  'task.write': ['admin', 'prospector', 'reviewer'],
  'list.write': ['admin', 'prospector'],
  'draft.write': ['admin', 'prospector'],
  'export.request': ['admin', 'prospector'],
  'export.approve': ['admin', 'reviewer'],
  'crm.request': ['admin', 'prospector'],
  'crm.approve': ['admin', 'reviewer'],
  'crm.configure': ['admin'],
  'credentials.write': ['admin'],
  'settings.write': ['admin'],
  'members.manage': ['admin'],
  'suppression.write': ['admin', 'prospector', 'reviewer'],
  'suppression.read': ['admin', 'reviewer'],
  'privacy.manage': ['admin'],
  'audit.read': ['admin'],
  'usage.read': ['admin', 'prospector', 'reviewer'],
};

export const PERMISSIONS = Object.keys(P);
export function can(role, perm) {
  if (!P[perm]) throw new Error(`Unknown permission ${perm}`);
  return !!role && P[perm].includes(role);
}
export function permissionsFor(role) {
  return PERMISSIONS.filter((p) => can(role, p));
}
