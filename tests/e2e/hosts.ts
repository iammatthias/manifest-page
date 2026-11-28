// One journey against a Studio and a reader on two different origins, such as the owner's preview
// behind `tailscale serve` (Studio on :8444, the reader on :443 of the same host):
//
//   STUDIO_URL=https://host.ts.net:8444 READER_URL=https://host.ts.net CHROME_PATH=... bun tests/e2e/hosts.ts
//
// A fresh browser profile makes a passkey, starts a publication, publishes, and opens the link on the
// reader origin, which must verify it. Nothing is stored anywhere but that profile.
//
// Evidence class: Chromium's virtual authenticator in headless Chromium. It says nothing about a
// real passkey provider.
import { launch } from './cdp';

const { STUDIO, READER, check, enter, openGate, publish, readEdition, writeDraft } = await import('./studio');

const tab = await launch(9700);
try {
  await tab.send('WebAuthn.enable', { enableUI: false });
  await tab.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasLargeBlob: true },
  });
  console.log(`Studio ${STUDIO}, reader ${READER}`);
  check((await openGate(tab, '/')) === 'gate', 'Studio shows the first-visit gate');
  check((await enter(tab, { publication: 'Host check' })) === 'writing', 'Create a passkey, then the first publication, lands on the writing page');
  await writeDraft(tab, { title: 'Two origins', body: 'Written on one origin, read on another.' });
  const link = await publish(tab);
  check(link.startsWith(`${READER}/read#`), `the link is on the reader origin (${link.slice(0, READER.length + 10)}..., ${link.length} characters)`);
  const read = await readEdition(tab, link);
  check(read.status.startsWith('Signature valid'), `the reader verifies it: "${read.status}"`);
  check(read.title === 'Two origins', `the reader shows the title "${read.title}"`);
  check(tab.problems.length === 0, `no console error or CSP violation${tab.problems.length ? `: ${tab.problems.join(' | ')}` : ''}`);
} finally {
  tab.close();
}
