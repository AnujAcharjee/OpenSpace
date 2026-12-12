import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { IncomingMessage } from 'http';
import type { Socket } from 'net';

vi.mock('../lib/redis.js', () => ({ redis: {} }));

vi.mock('../lib/logger.js', () => ({
  logger: {
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

import { createWsUpgradeHandler } from '../proxy/wsUpgradeHandler.js';

function createMockSocket() {
  return {
    write: vi.fn(),
    destroy: vi.fn(),
  } as unknown as Socket & {
    write: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
  };
}

describe('api-gateway createWsUpgradeHandler', () => {
  const mockUpgrade = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects non-/ws paths with 404', async () => {
    const handler = createWsUpgradeHandler({
      allowedOrigins: ['http://localhost:3004'],
      wsProxy: { upgrade: mockUpgrade },
      rateLimiter: vi.fn(),
    });

    const socket = createMockSocket();
    await handler(
      { url: '/other', headers: {} } as IncomingMessage,
      socket,
      Buffer.alloc(0),
    );

    expect(socket.write).toHaveBeenCalledWith(expect.stringContaining('404 Not Found'));
    expect(socket.destroy).toHaveBeenCalled();
    expect(mockUpgrade).not.toHaveBeenCalled();
  });

  it('rejects disallowed Origin with 403', async () => {
    const handler = createWsUpgradeHandler({
      allowedOrigins: ['https://openspace.example.com'],
      wsProxy: { upgrade: mockUpgrade },
      rateLimiter: vi.fn(),
    });

    const socket = createMockSocket();
    await handler(
      {
        url: '/ws?ticket=t1',
        headers: { origin: 'https://evil.example.com' },
      } as IncomingMessage,
      socket,
      Buffer.alloc(0),
    );

    expect(socket.write).toHaveBeenCalledWith(expect.stringContaining('403 Forbidden'));
    expect(socket.destroy).toHaveBeenCalled();
    expect(mockUpgrade).not.toHaveBeenCalled();
  });

  it('rejects rate-limited upgrades with 429', async () => {
    const handler = createWsUpgradeHandler({
      allowedOrigins: ['http://localhost:3004'],
      wsProxy: { upgrade: mockUpgrade },
      rateLimiter: vi.fn().mockResolvedValue({
        allowed: false,
        statusCode: 429,
        limit: 300,
        remaining: 0,
        resetUnixSeconds: 1000,
      }),
    });

    const socket = createMockSocket();
    await handler(
      {
        url: '/ws?ticket=t1',
        headers: { origin: 'http://localhost:3004' },
        socket: { remoteAddress: '1.2.3.4' },
      } as unknown as IncomingMessage,
      socket,
      Buffer.alloc(0),
    );

    expect(socket.write).toHaveBeenCalledWith(expect.stringContaining('429 Too Many Requests'));
    expect(socket.destroy).toHaveBeenCalled();
    expect(mockUpgrade).not.toHaveBeenCalled();
  });

  it('forwards valid /ws upgrade with requestId attached', async () => {
    const rateLimiter = vi.fn().mockResolvedValue({
      allowed: true,
      statusCode: 200,
      limit: 300,
      remaining: 299,
      resetUnixSeconds: 1000,
    });
    const handler = createWsUpgradeHandler({
      allowedOrigins: ['http://localhost:3004'],
      wsProxy: { upgrade: mockUpgrade },
      rateLimiter,
    });

    const req = {
      url: '/ws?ticket=t1',
      headers: { origin: 'http://localhost:3004' },
      socket: { remoteAddress: '10.0.0.1' },
    } as unknown as IncomingMessage & { requestId?: string };
    const socket = createMockSocket();
    const head = Buffer.from('abc');

    await handler(req, socket, head);

    expect(rateLimiter).toHaveBeenCalledWith('ws:10.0.0.1', 60_000, 300);
    expect(req.requestId).toBeTruthy();
    expect(mockUpgrade).toHaveBeenCalledWith(req, socket, head);
  });
});
