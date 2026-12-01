import { h } from '../../dom.js';
import { icon } from '../../icons.js';
import { api } from '../../api.js';
import { dateTime } from '../../format.js';
import { getLgas } from '../../scope.js';
import { Alert, Badge, Button, Card, Empty, Field, Input, Notice, PageHead, Select, Table, loadInto, openModal, run } from '../../ui.js';

const roleLabel = { STATE_ADMIN: 'State admin', OFFICER: 'Officer' };

/** Shown once, right after creating a user or resetting a password: the API never shows it again. */
function showCredentials(email, password) {
  openModal({ title: 'Share these sign-in details' }, (close) => {
    const copy = Button({ variant: 'outline', onclick: async () => { try { await navigator.clipboard?.writeText(`Email: ${email}\nTemporary password: ${password}`); copy.lastChild.textContent = 'Copied'; } catch { /* clipboard blocked */ } } }, icon('copy'), h('span', null, 'Copy'));
    return h('div', null,
      Alert('warn', 'This password is shown only once', 'Give it to the person securely (in person or by a private message). They must choose their own password when they first sign in.'),
      h('dl', { class: 'stack-sm small mt-4', style: { border: '1px solid var(--line)', borderRadius: '8px', padding: '1rem' } },
        h('div', null, h('dt', { class: 'muted' }, 'Email'), h('dd', { class: 'semi' }, email)),
        h('div', null, h('dt', { class: 'muted' }, 'Temporary password'), h('dd', { class: 'mono semi', style: { fontSize: '1.125rem', letterSpacing: '.03em' } }, password))),
      h('div', { class: 'row end gap-2 mt-4' }, copy, Button({ onclick: close }, 'Done')));
  });
}

function addUser(scope, onCreated) {
  openModal({ title: 'Add a staff account' }, (close) => {
    const name = Input({ id: 'un', required: true, minlength: 2 });
    const email = Input({ id: 'ue', type: 'email', required: true });
    const role = Select({ id: 'ur', value: 'OFFICER' }, [['OFFICER', 'Officer (one LGA)'], ...(scope.isSuper ? [['STATE_ADMIN', 'State admin']] : [])]);
    const lga = Select({ id: 'ul', required: true, value: '' }, [['', 'Choose LGA']]);
    const lgaField = Field({ label: 'LGA', id: 'ul' }, lga);
    getLgas(scope.current.code).then((l) => { lga.append(...l.map((x) => h('option', { value: x.id }, x.name))); });
    role.addEventListener('change', () => { lgaField.hidden = role.value !== 'OFFICER'; lga.required = role.value === 'OFFICER'; });
    const notice = Notice();
    const create = Button({ type: 'submit' }, 'Create account');
    const submit = (e) => {
      e.preventDefault();
      run(create, async () => {
        const r = await api('/users', { staff: true, json: { name: name.value, email: email.value, role: role.value, lgaId: role.value === 'OFFICER' ? lga.value : undefined } });
        close(); onCreated(r.email, r.temporaryPassword);
      }, (err) => notice.error(err));
    };
    return h('form', { class: 'stack-sm', onsubmit: submit },
      Field({ label: 'Full name', id: 'un' }, name), Field({ label: 'Email', id: 'ue', hint: 'They sign in with this.' }, email),
      h('div', { class: 'grid sm-cols-2' }, Field({ label: 'Role', id: 'ur' }, role), lgaField),
      notice, h('div', { class: 'row end gap-2' }, Button({ variant: 'outline', onclick: close }, 'Cancel'), create));
  });
}

export default function Users({ scope }) {
  const { current, isSuper, user } = scope;
  const list = h('div');
  const errors = h('div');
  const fail = (e) => errors.replaceChildren(Alert('error', null, e.message));
  // a state admin manages officers; only a super admin manages state admins; nobody manages themselves
  const manageable = (u) => u.id !== user?.id && (isSuper || u.role === 'OFFICER');

  const reload = () => loadInto(list, () => api('/users', { staff: true }), (users) => h('div', null,
    Table(['Name', 'Role', 'LGA', 'Last sign-in', 'Status', { t: 'Actions', sr: true }], users.map((u) => ({
      class: u.isActive ? '' : 'dim',
      cells: [
        h('div', null, h('span', { class: 'medium' }, u.name), h('br'), h('span', { class: 'xs muted' }, u.email)),
        roleLabel[u.role], u.lga ?? h('span', { class: 'muted' }, 'All'), u.lastLoginAt ? dateTime(u.lastLoginAt) : h('span', { class: 'muted' }, 'Never'),
        h('div', { class: 'row wrap gap-1' }, Badge(u.isActive ? 'green' : '', u.isActive ? 'Active' : 'Deactivated'), u.mustChangePassword && Badge('amber', 'Temporary password')),
        { right: true, v: manageable(u) && h('div', { class: 'row end gap-2' },
          u.isActive && (() => { const b = Button({ variant: 'outline', size: 'sm', onclick: () => confirm(`Reset the password for ${u.name}? They will be signed out.`) && run(b, async () => {
            const r = await api(`/users/${u.id}/reset-password`, { method: 'POST', staff: true, json: {} });
            errors.replaceChildren(); showCredentials(u.email, r.temporaryPassword); reload();
          }, fail) }, icon('key', 'icon'), 'Reset'); return b; })(),
          (() => { const b = Button({ variant: u.isActive ? 'outline' : 'primary', size: 'sm', onclick: () => (!u.isActive || confirm(`Deactivate ${u.name}? They will be signed out now.`)) && run(b, async () => {
            await api(`/users/${u.id}`, { method: 'PATCH', staff: true, json: { isActive: !u.isActive } }); errors.replaceChildren(); reload();
          }, fail) }, u.isActive ? 'Deactivate' : 'Reactivate'); return b; })()) },
      ] }))),
    users.length === 0 && Empty('No staff accounts yet.')));

  reload();
  return h('div', { class: 'stack' },
    PageHead('Users', `Staff who can sign in for ${current?.name}. Deactivating someone signs them out immediately.`,
      Button({ onclick: () => addUser(scope, (email, pw) => { showCredentials(email, pw); reload(); }) }, icon('plus'), 'Add user')),
    errors, Card('', list));
}
