import { h } from '../../dom.js';
import { icon } from '../../icons.js';
import { api } from '../../api.js';
import { passwordHint } from '../../password.js';
import { auth } from '../../store.js';
import { Alert, Button, Card, Field, Input, Notice, run } from '../../ui.js';

export default function Account({ navigate }) {
  const { user, state } = auth;
  const forced = !!user?.mustChangePassword;
  const current = Input({ id: 'cur', type: 'password', required: true, autocomplete: 'current-password' });
  const next = Input({ id: 'new', type: 'password', required: true, autocomplete: 'new-password' });
  const again = Input({ id: 'again', type: 'password', required: true, autocomplete: 'new-password' });
  const nextMsg = h('div'); const againMsg = h('div');
  const notice = Notice();
  const btn = Button({ type: 'submit', block: true, disabled: true }, 'Change password');

  const problem = () => (next.value ? passwordHint(next.value) : null);
  const mismatch = () => (again.value && again.value !== next.value ? 'The two passwords do not match.' : null);
  const update = () => {
    const hint = problem(); const mm = mismatch();
    nextMsg.replaceChildren(hint ? h('p', { role: 'alert', class: 'error' }, hint) : h('p', { class: 'hint' }, 'At least 10 characters, with letters and numbers.'));
    againMsg.replaceChildren(mm ? h('p', { role: 'alert', class: 'error' }, mm) : '');
    btn.disabled = !current.value || !next.value || !!hint || !!mm;
  };
  for (const i of [current, next, again]) i.addEventListener('input', update);
  update();

  const submit = (e) => {
    e.preventDefault();
    if (problem() || mismatch()) return;
    run(btn, async () => {
      notice.clear();
      const r = await api('/auth/change-password', { staff: true, json: { currentPassword: current.value, newPassword: next.value } });
      auth.passwordChanged(r.token);
      navigate('/staff', { replace: true });
    }, (err) => notice.error(err));
  };

  const labelled = (label, id, input, extra) => h('div', { class: 'field' }, h('label', { for: id }, label), input, extra);
  return h('div', { class: 'stack', style: { maxWidth: '32rem', margin: '0 auto' } },
    h('div', null, h('h1', { style: { fontSize: '1.5rem' } }, forced ? 'Choose your password' : 'My account'),
      h('p', { class: 'small muted' }, `${user?.name} · ${user?.email}${state ? ` · ${state.name}` : ''}`)),
    forced && Alert('warn', 'You are using a temporary password', h('span', { class: 'row items-start gap-2' }, icon('shieldAlert'), 'Set your own password to continue. Changing it signs you out of any other device.')),
    Card('pad-lg', h('form', { class: 'stack-sm', onsubmit: submit },
      Field({ label: forced ? 'Temporary password' : 'Current password', id: 'cur' }, current),
      labelled('New password', 'new', next, nextMsg),
      labelled('Repeat new password', 'again', again, againMsg),
      notice, btn)));
}
