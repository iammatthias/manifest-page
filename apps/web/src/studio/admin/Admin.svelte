<script lang="ts">
  // Who may make short links (DESIGN 34.2, 34.6, 34.13). The grant list shows after `admin-read`.
  // A grant enrols the keys of an issue link this page verifies itself; revoke stops new writes;
  // "Remove their short links" tombstones everything the publisher shortened. Each is one passkey prompt.
  import { untrack } from 'svelte';
  import type { LocalId, StudioStore } from '@manifest/adapters-browser';
  import { iconMarkup, showId } from '@manifest/brand';
  import { inspectLink } from '@manifest/protocol/v2';
  import { ShortError, adminRead, grant, purge, revoke, warm } from '../../short/client';
  import type { GrantRow, ShortKey } from '../../short/shape';
  import { shortDeps, shortPage } from '../short/signer';
  import { failureText } from '../short/words';
  import { whenText } from '../shelf';

  let { store, projectId }: { store: StudioStore; projectId: string } = $props();

  type Checked = { publisher: string; epoch: number; createdAt: string; keys: ShortKey[] };
  const page = shortPage();
  /** This tab's account, which the Worker accepts only if `SHORT_LINK_ADMINS` names it. */
  let admin = $state('');
  let grants = $state.raw<GrantRow[] | null>(null);
  let link = $state('');
  let checked = $state.raw<Checked | null>(null);
  let busy = $state(false);
  let problem = $state('');
  let done = $state('');

  /** The next tap's nonce. A failure waits for that tap, which asks again and says what went wrong. */
  const ready = async (publisher: string) => void (await shortDeps(store, projectId, page).then((deps) => warm(deps, publisher)).catch(() => {}));

  $effect(() =>
    untrack(
      () =>
        void store
          .project(projectId as LocalId)
          .load()
          .then(async (project) => {
            const publisher = (project.kind === 'ok' && project.value?.publisher?.publisherId) || '';
            if (publisher) await ready(publisher);
            admin = publisher;
          }),
    ),
  );

  /** An identifier in a list of facts: the shared control, which the term beside it labels. */
  const id = (label: string, value: string) => (host: HTMLElement) => showId(host, { label, value });

  const generationOf = (publisher: string) => grants?.find((row) => row.publisher === publisher)?.generation ?? 0;
  const replace = (row: GrantRow) => (grants = [row, ...(grants ?? []).filter((other) => other.publisher !== row.publisher)]);

  async function act(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    problem = done = '';
    try {
      await work();
    } catch (error) {
      const code = error instanceof ShortError ? error.code : null;
      problem = code === 'epoch' ? 'These keys are older than the grant. To use them, revoke, remove their short links, then grant again.' : failureText(error);
      // The list is stale: show it again, with a new prompt.
      if (code === 'generation' || code === 'changed') grants = null;
    }
    void ready(admin);
    busy = false;
  }

  const show = () =>
    act(async () => {
      grants = await adminRead(await shortDeps(store, projectId, page), admin);
    });

  async function check(event: SubmitEvent) {
    event.preventDefault();
    checked = null;
    problem = done = '';
    const url = link.trim();
    if (!url.startsWith(`${page.readerOrigin}/read#`)) return void (problem = "Paste an issue's full link.");
    const inspection = await inspectLink({ form: 'url', url }, { profile: page, readerOrigin: page.readerOrigin, now: Date.now() });
    if (inspection.status === 'expired') return void (problem = 'This link has expired.');
    if (inspection.status === 'rejected') return void (problem = 'This link does not verify.');
    const { publisher, authority } = inspection.verified;
    checked = {
      publisher: publisher.publisherId,
      epoch: authority.body.epoch,
      createdAt: authority.body.createdAt,
      keys: [...authority.keys.values()].map(({ keyId, publicKey }) => ({ keyId, x: publicKey.x, y: publicKey.y })),
    };
  }

  const give = (target: Checked) =>
    act(async () => {
      const { publisher, epoch, keys } = target;
      const expected = generationOf(publisher);
      await grant(await shortDeps(store, projectId, page), admin, { publisher, keys, epoch }, expected);
      replace({ publisher, generation: expected + 1, epoch, revoked: false, grantedBy: admin, grantedAt: new Date().toISOString(), revokedAt: null, keys });
      done = 'Granted.';
      checked = null;
      link = '';
    });

  const stop = (row: GrantRow) =>
    act(async () => {
      await revoke(await shortDeps(store, projectId, page), admin, row.publisher, row.generation);
      replace({ ...row, generation: row.generation + 1, revoked: true, revokedAt: new Date().toISOString() });
      done = 'Revoked.';
    });

  const clear = (row: GrantRow) =>
    act(async () => {
      await purge(await shortDeps(store, projectId, page), admin, row.publisher, row.generation);
      replace({ ...row, generation: row.generation + 1, epoch: 0, revoked: true, revokedAt: row.revokedAt ?? new Date().toISOString() });
      done = 'Their short links are removed.';
    });
</script>

<div class="mp-stack">
  {#if problem}<p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{problem}</span></p>{/if}
  {#if done}<p class="mp-notice" data-tone="success" role="status">{@html iconMarkup('check')}<span>{done}</span></p>{/if}

  {#if !grants}
    <p><button type="button" class="mp-button mp-button-primary" disabled={busy || !admin} onclick={show} data-part="admin-show">{@html iconMarkup('passkey')}Show grants</button></p>
  {:else}
    <form class="mp-field" onsubmit={check} novalidate>
      <label class="mp-label" for="mp-admin-link">Issue link</label>
      <div class="mp-inline-form">
        <input class="mp-input" id="mp-admin-link" type="url" autocomplete="off" spellcheck="false" bind:value={link} oninput={() => (checked = null)} data-part="admin-link" />
        <button type="submit" class="mp-button" disabled={busy || !link.trim()} data-part="admin-check">Check link</button>
      </div>
    </form>

    {#if checked}
      {@const target = checked}
      <dl class="mp-facts" data-part="admin-checked">
        <dt>Publisher ID</dt>
        <dd {@attach id('Publisher ID', target.publisher)}></dd>
        <dt>Key set</dt>
        <dd>{target.epoch}, made {whenText(target.createdAt)}</dd>
        <dt>Key IDs</dt>
        <dd>{#each target.keys as key (key.keyId)}<div {@attach id('Key ID', key.keyId)}></div>{/each}</dd>
      </dl>
      <p class="mp-hint">These are the keys in this link. If the link is old, they may be retired.</p>
      <p><button type="button" class="mp-button mp-button-primary" disabled={busy} onclick={() => give(target)} data-part="admin-grant">{@html iconMarkup('passkey')}Grant</button></p>
    {/if}

    {#if grants.length === 0}
      <p class="mp-hint">No grants</p>
    {:else}
      <ul class="mp-list" data-part="admin-grants">
        {#each grants as row (row.publisher)}
          <li class="mp-list-item" data-part="admin-grant-row" data-revoked={row.revoked ? '' : undefined}>
            <div class="mp-list-row">
              <dl class="mp-facts">
                <dt>Publisher ID</dt>
                <dd {@attach id('Publisher ID', row.publisher)}></dd>
                <dt>Key IDs</dt>
                <dd>{#each row.keys as key (key.keyId)}<div {@attach id('Key ID', key.keyId)}></div>{:else}None{/each}</dd>
                {#if row.grantedAt}
                  <dt>Granted</dt>
                  <dd>{whenText(row.grantedAt)}</dd>
                  {#if row.grantedBy}
                    <dt>Granted by</dt>
                    <dd {@attach id('Granted by', row.grantedBy)}></dd>
                  {/if}
                {/if}
                {#if row.revokedAt}
                  <dt>Revoked</dt>
                  <dd>{whenText(row.revokedAt)}</dd>
                {/if}
              </dl>
              <div class="mp-step-actions">
                {#if !row.revoked}<button type="button" class="mp-button mp-button-text mp-button-danger" disabled={busy} onclick={() => stop(row)} data-part="admin-revoke">Revoke</button>{/if}
                <button type="button" class="mp-button mp-button-text mp-button-danger" disabled={busy} onclick={() => clear(row)} data-part="admin-purge">Remove their short links</button>
              </div>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</div>
