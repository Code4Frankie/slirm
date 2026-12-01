import { api } from './api.js';
import { auth } from './store.js';

// Reference data barely changes: fetch each list once per page load.
let statesPromise = null;
const lgaPromises = new Map();

export function getStates() {
  statesPromise ??= api('/reference/states').catch((e) => { statesPromise = null; throw e; });
  return statesPromise;
}
export const invalidateStates = () => { statesPromise = null; };

export function getLgas(stateCode) {
  if (!stateCode) return Promise.resolve([]);
  if (!lgaPromises.has(stateCode)) lgaPromises.set(stateCode, api(`/reference/states/${encodeURIComponent(stateCode)}/lgas`).catch((e) => { lgaPromises.delete(stateCode); throw e; }));
  return lgaPromises.get(stateCode);
}

let scope = { isSuper: false, current: undefined, active: [], user: null };
/** The state the staff member is looking at: their own, or (for super admins) the one they picked. */
export const getScope = () => scope;

export async function loadScope() {
  const user = auth.user;
  const isSuper = user?.role === 'SUPER_ADMIN';
  const active = isSuper ? (await getStates()).filter((s) => s.isActive) : [];
  if (isSuper && !active.some((s) => s.id === auth.scopeStateId) && active.length) auth.setScope(active[0].id);
  const current = isSuper ? active.find((s) => s.id === auth.scopeStateId) : auth.state ? { id: auth.state.id, code: auth.state.code, name: auth.state.name } : undefined;
  scope = { isSuper, current, active, user };
  return scope;
}
