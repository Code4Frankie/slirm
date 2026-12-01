// Staff session, kept in localStorage. Components never read storage directly.
const KEY = 'slirms-auth';
const empty = () => ({ token: null, user: null, state: null, scopeStateId: null });

function read() {
  try { return { ...empty(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return empty(); }
}
let data = read();
function commit(next) {
  data = next;
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* private mode: the session lasts until the tab closes */ }
  window.dispatchEvent(new CustomEvent('slirms:auth'));
}

export const auth = {
  get token() { return data.token; },
  get user() { return data.user; },
  /** The staff member's home state (null for the platform's super admin). */
  get state() { return data.state; },
  /** SUPER_ADMIN has no home state and chooses which one to look at. */
  get scopeStateId() { return data.scopeStateId; },
  signIn(token, user, state) { commit({ token, user, state, scopeStateId: null }); },
  setScope(id) { commit({ ...data, scopeStateId: id }); },
  /** After changing a password the API issues a fresh token and ends the old ones. */
  passwordChanged(token) { commit({ ...data, token, user: data.user ? { ...data.user, mustChangePassword: false } : data.user }); },
  /** The API says this person must change their password before anything else. */
  markMustChangePassword() { if (data.user && !data.user.mustChangePassword) commit({ ...data, user: { ...data.user, mustChangePassword: true } }); },
  signOut() { commit(empty()); },
};
