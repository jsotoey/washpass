// Roles and permissions, shared by the server and the screens (no Node-only code here).
// Roles, lowest to highest: staff < manager < owner.
export const LEVEL = { staff: 1, manager: 2, owner: 3 };
export const atLeast = (who, role) => Boolean(who && LEVEL[who.role] >= (LEVEL[role] || 99));

// ---------- Permissions (Settings > Who can do what) ----------
// Each action names the lowest role allowed. 'staff' = everyone signed in.
export const DEFAULT_PERMS = {
  changeTicket: 'staff',     // change wash, size or mats on an unpaid ticket
  deleteTicket: 'manager',   // delete an unpaid ticket...
  deleteGraceMin: 10,        // ...but anyone may within this many minutes of starting it (fixing a mistake)
  changePlate: 'manager',    // move a membership to another plate
  cancelMembership: 'manager',
  money: 'manager',          // dollar totals in Reports and Members
  members: 'manager',        // the Members list
  activity: 'manager',       // the activity log
  settings: 'owner',         // change these settings
};
export const PERM_LABELS = {
  changeTicket: 'Change wash, size or mats on an unpaid ticket',
  deleteTicket: 'Delete an unpaid ticket',
  changePlate: 'Move a membership to another plate',
  cancelMembership: 'Cancel a membership',
  money: 'See dollar totals',
  members: 'See the Members list',
  activity: 'See the activity log',
  settings: 'Change settings',
};

export function perms(settings) {
  const p = { ...DEFAULT_PERMS, ...((settings && settings.perms) || {}) };
  // Older setting: cancelBy 'staff' | 'owner'
  if (!(settings && settings.perms && settings.perms.cancelMembership) && settings?.cancelBy === 'staff') p.cancelMembership = 'staff';
  return p;
}

// May this person do this? For deleteTicket pass ageMs (time since the ticket started).
export function can(who, action, settings, { ageMs } = {}) {
  if (!who) return false;
  const p = perms(settings);
  if (action === 'deleteTicket' && ageMs != null && ageMs <= Number(p.deleteGraceMin || 0) * 60000) return true;
  return atLeast(who, p[action] || 'owner');
}

export function cleanPerms(input) {
  const out = {};
  for (const k of Object.keys(PERM_LABELS)) {
    const v = input?.[k];
    out[k] = ['staff', 'manager', 'owner'].includes(v) ? v : DEFAULT_PERMS[k];
  }
  out.settings = out.settings === 'staff' ? 'manager' : out.settings; // settings never open to everyone
  out.deleteGraceMin = Math.max(0, Math.min(60, parseInt(input?.deleteGraceMin, 10) || 0));
  return out;
}
