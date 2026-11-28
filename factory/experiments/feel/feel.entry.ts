// The feel study's script: the product's own press under a finger, and the scheme switch.
import { showPress } from '../../../packages/brand/src/press';

showPress(document);

type Scheme = 'device' | 'light' | 'dark';
const html = document.documentElement;
const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');

function apply(scheme: Scheme) {
  // The product's own switch is data-theme (tokens.css); the meta tells the browser's own parts.
  if (scheme === 'device') html.removeAttribute('data-theme');
  else html.setAttribute('data-theme', scheme);
  if (meta) meta.content = scheme === 'device' ? 'light dark' : scheme;
  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="scheme"]')) input.checked = input.value === scheme;
}

let stored: Scheme = 'device';
try {
  const value = localStorage.getItem('feel-scheme');
  if (value === 'light' || value === 'dark') stored = value;
} catch {}
apply(stored);

document.addEventListener('change', (event) => {
  const input = event.target as HTMLInputElement;
  if (input.name !== 'scheme') return;
  const scheme = input.value as Scheme;
  apply(scheme);
  try {
    if (scheme === 'device') localStorage.removeItem('feel-scheme');
    else localStorage.setItem('feel-scheme', scheme);
  } catch {}
});

// The screens' links and forms go nowhere: they are drawings to press.
document.addEventListener('click', (event) => {
  if ((event.target as Element).closest('.screen a')) event.preventDefault();
});
document.addEventListener('submit', (event) => event.preventDefault());
