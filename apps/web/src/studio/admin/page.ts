// /admin's page script. The account is the one this tab is logged into (DESIGN 33.6): there is no
// second gate here, so a tab with none is sent to Studio. Every prompt checks the account first.
import { openStudio, studioMigrationsV2, type LocalId, type StudioStore } from '@manifest/adapters-browser';
import { showPress } from '@manifest/brand';
import { mount } from 'svelte';
import { warm } from '@manifest/short/client';
import { checkAccount, loginOf } from '../accounts';
import { studioStorage } from '../local-keys';
import { guardPrompts } from '../passkey';
import { sessions } from '../session';
import { shortDeps } from '../short/signer';
import { isInvited } from '../short-gate';
import Admin from './Admin.svelte';

showPress(document);

const body = document.querySelector<HTMLElement>('[data-admin-body]')!;

function stop(message: string) {
  const line = body.appendChild(document.createElement('p'));
  line.className = 'mp-hint';
  line.setAttribute('role', 'status');
  line.textContent = message;
}

/** This account's publisher, when `SHORT_LINK_ADMINS` names it. Only an invited account names itself to ask (34.15). */
async function adminOf(store: StudioStore, projectId: string): Promise<string | null> {
  const project = await store.project(projectId as LocalId).load();
  const publisher = project.kind === 'ok' ? project.value?.publisher?.publisherId : undefined;
  if (!publisher || !(await isInvited(publisher))) return null;
  return (await warm(await shortDeps(store, projectId), publisher))?.admin ? publisher : null;
}

const login = loginOf(globalThis.sessionStorage);
const open = () => login !== null && checkAccount(studioStorage(), login, Date.now()) === 'open';

if (!login || !open()) stop(location.hash.length > 1 ? 'Sign in to Studio in this tab, then open the approval link here again.' : 'Sign in to Studio, then open Short link admin from its menu.');
else {
  guardPrompts(open);
  await sessions().load().catch(() => {});
  const opened = await openStudio({ migrations: studioMigrationsV2 });
  if (opened.kind !== 'ok') stop('This browser did not open its storage. Reload.');
  else {
    const store = opened.value;
    const { projectId } = login;
    await adminOf(store, projectId).then(
      (admin) => (admin ? void mount(Admin, { target: body, props: { store, projectId, admin } }) : stop('This account cannot change who makes short links.')),
      () => stop('This page did not load. Wait a minute and reload.'),
    );
  }
}
