import { describe, it, expect } from 'vitest';
import { roundRobin } from '../proxy/roundRobin.js';

describe('roundRobin', () => {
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
});
