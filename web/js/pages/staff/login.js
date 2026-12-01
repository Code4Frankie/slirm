import { h } from '../../dom.js';
import { api } from '../../api.js';
import { auth } from '../../store.js';
import { Button, Card, Field, Input, Notice, run } from '../../ui.js';

export default function Login({ navigate }) {
  const email = Input({ id: 'email', type: 'email', required: true, autocomplete: 'username' });
  const password = Input({ id: 'pw', type: 'password', required: true, autocomplete: 'current-password' });
  const notice = Notice();
  const btn = Button({ type: 'submit', block: true }, 'Sign in');

  const submit = (e) => {
    e.preventDefault();
    run(btn, async () => {
      notice.clear();
      const r = await api('/auth/login', { json: { email: email.value, password: password.value } });
      auth.signIn(r.token, r.user, null); // the token must be stored before /auth/me can be called
      const me = await api('/auth/me', { staff: true });
      auth.signIn(r.token, me.user, me.state);
      const from = history.state?.from;
      navigate(auth.user?.mustChangePassword ? '/staff/account' : from ?? '/staff', { replace: true });
    }, (err) => { auth.signOut(); notice.error(err); });
  };

  return h('div', { class: 'narrow w-md', style: { paddingTop: '3.5rem' } }, Card('pad-lg',
    h('h1', { style: { fontSize: '1.5rem' } }, 'Staff sign in'),
    h('p', { class: 'mt-1 small muted' }, 'For state revenue and land officials.'),
    h('form', { class: 'stack-sm mt-5', onsubmit: submit },
      Field({ label: 'Email', id: 'email' }, email), Field({ label: 'Password', id: 'pw' }, password), notice, btn)));
}
