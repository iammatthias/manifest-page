import { describe, expect, test } from 'bun:test';
import { normalizeAddress } from '../src/markdown/schema';

describe('the link field reads what a writer types or pastes', () => {
  test('a full address is kept as it is', () => {
    expect(normalizeAddress(' https://example.com/a?b=1 ')).toBe('https://example.com/a?b=1');
    expect(normalizeAddress('mailto:ed@example.com')).toBe('mailto:ed@example.com');
  });

  test('a doubled scheme from typing over a prefilled one is collapsed', () => {
    expect(normalizeAddress('https://https://example.com')).toBe('https://example.com');
    expect(normalizeAddress('https://http://example.com/x')).toBe('http://example.com/x');
  });

  test('a bare domain gets https and a bare email address gets mailto', () => {
    expect(normalizeAddress('example.com/notes')).toBe('https://example.com/notes');
    expect(normalizeAddress('www.example.org')).toBe('https://www.example.org');
    expect(normalizeAddress('ed@example.com')).toBe('mailto:ed@example.com');
  });

  test('anything else is refused', () => {
    for (const bad of ['', 'javascript:alert(1)', 'notes', 'https://', 'ftp://example.com', 'a b.com']) expect(normalizeAddress(bad)).toBeNull();
  });
});
