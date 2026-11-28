// A Worker that never answers: it spins on the first message, as hostile synchronous work would.
(globalThis as unknown as { onmessage: () => void }).onmessage = () => {
  for (;;);
};
