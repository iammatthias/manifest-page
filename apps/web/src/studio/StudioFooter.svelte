<script lang="ts">
  // The shared footer, with the same links as the public pages. They are on the reader's origin.
  import { SHELL } from '@manifest/brand';
  import { footerLinksFor } from '../site-links';
  import { readerOrigin } from './shell';

  const links = footerLinksFor(readerOrigin());
</script>

<footer class={SHELL.footer}>
  <div class={SHELL.inner}>
    <nav class={SHELL.links} aria-label="Site">
      {#each links as link (link.href)}<a href={link.href}>{link.label}</a>{/each}
    </nav>
  </div>
</footer>
