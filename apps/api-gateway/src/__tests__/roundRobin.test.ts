import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  roundRobin,
  toReadinessUrl,
  probeTargetReadiness,
  startReadinessPoller,
} from '../proxy/roundRobin.js';

describe('roundRobin & readiness polling', () => {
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

  it('skips unhealthy targets during cooldown and recovers when marked healthy or after cooldown', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    const pick = roundRobin(['http://svc-1:3001', 'http://svc-2:3001'], 10_000);
    pick.markUnhealthy('http://svc-1:3001');

    expect(pick()).toBe('http://svc-2:3001');
    expect(pick()).toBe('http://svc-2:3001');

    vi.advanceTimersByTime(10_001);
    expect(pick()).toBe('http://svc-1:3001');

    pick.markUnhealthy('http://svc-2:3001');
    expect(pick()).toBe('http://svc-1:3001');
    pick.markHealthy('http://svc-2:3001');
    expect(pick()).toBe('http://svc-2:3001');
  });

  it('converts http/ws URLs to /ready probe URLs', () => {
    expect(toReadinessUrl('http://api-service:3001')).toBe('http://api-service:3001/ready');
    expect(toReadinessUrl('ws://ws-service:3002')).toBe('http://ws-service:3002/ready');
    expect(toReadinessUrl('wss://ws.example.com/ws')).toBe('https://ws.example.com/ready');
  });

  it('probeTargetReadiness sidelines 503/failed targets and restores 200 targets', async () => {
    const picker = roundRobin(['http://svc-1:3001', 'ws://ws-2:3002'], 60_000);
    const mockFetch = vi.fn(async (url: string | URL) => {
      if (String(url).includes('svc-1')) {
        return { ok: false, status: 503 } as Response;
      }
      return { ok: true, status: 200 } as Response;
    }) as unknown as typeof fetch;

    await probeTargetReadiness(picker, 1000, mockFetch);

    expect(mockFetch).toHaveBeenCalledWith('http://svc-1:3001/ready', expect.any(Object));
    expect(mockFetch).toHaveBeenCalledWith('http://ws-2:3002/ready', expect.any(Object));
    expect(picker()).toBe('ws://ws-2:3002');
    expect(picker()).toBe('ws://ws-2:3002');

    // Recover svc-1
    const mockFetchRecovered = vi.fn(async () => ({ ok: true, status: 200 }) as Response) as unknown as typeof fetch;
    await probeTargetReadiness(picker, 1000, mockFetchRecovered);
    expect(picker()).toBe('http://svc-1:3001');
  });

  it('startReadinessPoller polls on interval and stops cleanly', async () => {
    vi.useFakeTimers();
    const picker = roundRobin(['http://svc-1:3001']);
    const mockFetch = vi.fn(async () => ({ ok: true, status: 200 }) as Response) as unknown as typeof fetch;

    const stop = startReadinessPoller([picker], {
      intervalMs: 5_000,
      timeoutMs: 1_000,
      fetchFn: mockFetch,
    });

    await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(mockFetch).toHaveBeenCalledTimes(2);

    stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
