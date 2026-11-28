// Throwaway test: does a long link survive a messaging app intact? A link made here carries
// Base64url-like characters and ends with its own length and checksum, so the page that opens it
// can say whether every character arrived. Nothing leaves the browser.
'use strict';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function checksum(text) {
  let a = 2166136261;
  for (let i = 0; i < text.length; i++) {
    a ^= text.charCodeAt(i);
    a = Math.imul(a, 16777619) >>> 0;
  }
  return a.toString(16).padStart(8, '0');
}

/** A link whose whole length is `total` characters, ending `.<body length>.<checksum>`. */
function make(total) {
  const base = `${location.origin}/length#v=2&p=`;
  const tail = (n) => `.${n}.00000000`;
  const n = total - base.length - tail(total).length;
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  let body = '';
  for (let i = 0; i < n; i++) body += ALPHABET[bytes[i] & 63];
  const link = `${base}${body}.${n}.${checksum(body)}`;
  return link;
}

const result = document.querySelector('[data-result]');
const made = document.querySelector('[data-made]');

function report() {
  const hash = location.hash;
  if (!hash) return;
  const whole = location.href.length;
  const match = /^#v=2&p=([A-Za-z0-9_-]*)\.(\d+)\.([0-9a-f]{8})$/.exec(hash);
  if (!match) {
    result.textContent = `Arrived damaged: ${whole} characters, and the end is missing or changed.`;
    return;
  }
  const [, body, declared, sum] = match;
  const intact = body.length === Number(declared) && checksum(body) === sum;
  result.textContent = intact ? `Arrived whole: ${whole} characters.` : `Arrived changed: ${whole} characters, expected a body of ${declared}, got ${body.length}.`;
}

for (const button of document.querySelectorAll('[data-make]')) {
  button.addEventListener('click', async () => {
    const link = make(Number(button.dataset.make));
    try {
      await navigator.clipboard.writeText(link);
      made.textContent = `Copied ${link.length} characters.`;
    } catch (error) {
      made.textContent = `Could not copy: ${error && error.name ? error.name : error}`;
    }
  });
}
window.addEventListener('hashchange', report);
report();
