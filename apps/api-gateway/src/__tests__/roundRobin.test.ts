import { describe, it, expect, vi, afterEach } from 'vitest';
import { roundRobin } from '../proxy/roundRobin.js';

describe('roundRobin', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('cycles through target URLs in order and wraps around', () => {
    const pick = roundRobin(['http://svc-1:3001', 'http://svc-2:3002', 'http://svc-3:3003']);

    expect(pick()).toBe('http://svc-1:3001');
    expect(pick()).toBe('http://svc-2:3002');
    expect(pick()).toBe('http://svc-3:3003');
    expect(pick()).toBe('http://svc-1:3001');
  });

  it('handles a single URL', () => {
    const pick = roundRobin(['http://only:3000']);
    expect(pick()).toBe('http://only:3000');
    expect(pick()).toBe('http://only:3000');
  });

  it('skips unhealthy targets during cooldown and recovers afterward', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    const pick = roundRobin(['http://svc-1:3001', 'http://svc-2:3001'], 10_000);
    pick.markUnhealthy('http://svc-1:3001');

    expect(pick()).toBe('http://svc-2:3001');
    expect(pick()).toBe('http://svc-2:3001');

    vi.advanceTimersByTime(10_001);
    expect(pick()).toBe('http://svc-1:3001');
  });
});
