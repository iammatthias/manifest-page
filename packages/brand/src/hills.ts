export const ARCH_PATH = 'M 20 88 L 20 40 A 30 30 0 0 1 80 40 L 80 88 Z';

function seededRandom(seed: number): number {
  const x = Math.sin(seed * 9999) * 10000;
  return x - Math.floor(x);
}

const round = (value: number) => Math.round(value * 100) / 100;

export function hillPath(seed: number): string {
  const amp1 = 6 + seededRandom(seed) * 6;
  const amp2 = 4 + seededRandom(seed + 1) * 5;
  const phase1 = seededRandom(seed + 2) * Math.PI;
  const phase2 = seededRandom(seed + 3) * Math.PI;
  const freq1 = 0.08 + seededRandom(seed + 4) * 0.04;
  const freq2 = 0.12 + seededRandom(seed + 5) * 0.06;

  const points: Array<{ x: number; y: number }> = [];
  for (let x = 20; x <= 80; x += 2) {
    const t = x - 20;
    points.push({ x, y: 74 - Math.sin(t * freq1 + phase1) * amp1 - Math.sin(t * freq2 + phase2) * amp2 * 0.5 });
  }

  const [first, ...rest] = points;
  let path = `M ${first!.x} ${round(first!.y)}`;
  for (let i = 0; i < rest.length - 1; i++) {
    const p1 = rest[i]!;
    const p2 = rest[i + 1]!;
    path += ` Q ${p1.x} ${round(p1.y)} ${(p1.x + p2.x) / 2} ${round((p1.y + p2.y) / 2)}`;
  }
  return `${path} L 80 88 L 20 88 Z`;
}

export function seedFromIdentity(identity: Uint8Array): number {
  const [a = 0, b = 0, c = 0, d = 0] = identity;
  return ((((a << 24) | (b << 16) | (c << 8) | d) >>> 0) % 1_000_000) + 1;
}
