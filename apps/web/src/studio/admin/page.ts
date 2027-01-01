// /admin's page script. The account is the one this tab is logged into (DESIGN 33.6): there is no
// second gate here, so a tab with none is sent to Studio. Every prompt checks the account first.
import { openStudio, studioMigrationsV2 } from '@manifest/adapters-browser';
import { showPress } from '@manifest/brand';
import { mount } from 'svelte';
import { checkAccount, loginOf } from '../accounts';
import { studioStorage } from '../local-keys';
import { guardPrompts } from '../passkey';
import { sessions } from '../session';
import Admin from './Admin.svelte';

showPress(document);

const body = document.querySelector<HTMLElement>('[data-admin-body]')!;

function stop(message: string) {
  const line = body.appendChild(document.createElement('p'));
  line.className = 'mp-hint';
  line.setAttribute('role', 'status');
  line.textContent = message;
}

const login = loginOf(globalThis.sessionStorage);
const open = () => login !== null && checkAccount(studioStorage(), login, Date.now()) === 'open';

if (!login || !open()) stop('Sign in to Studio, then open Short link admin from its menu.');
else {
  guardPrompts(open);
  await sessions().load().catch(() => {});
  const opened = await openStudio({ migrations: studioMigrationsV2 });
  if (opened.kind === 'ok') mount(Admin, { target: body, props: { store: opened.value, projectId: login.projectId } });
  else stop('This browser did not open its storage. Reload.');
}
