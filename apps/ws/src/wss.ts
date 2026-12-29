import http, { type IncomingMessage } from 'http';
import { WebSocketServer } from 'ws';
import { getAllowedCorsOrigins, resolveServicePort } from '@repo/env';
import { env } from './env.js';
import { checkRateLimit } from '@repo/redis';
import { prisma } from '@repo/db';
import { logger } from './logger.js';
import type { AppWebSocket, SessionUser, AuthedRequest } from './types/wss.js';
import { redis, redisSub } from './redis.js';
import { subscriptionManager } from './subscriptionManager.js';

const PORT = resolveServicePort(env.PORT, env.WS_SERVICE_URL);
const HEARTBEAT_INTERVAL = 30_000;
const SESSION_TTL_SECONDS = 120;
const TYPING_THROTTLE_MS = 400;
const allowedOrigins = env.WEB_APP_URL ? getAllowedCorsOrigins(env.WEB_APP_URL, env.CORS_ORIGINS) : [];

let server: WebSocketServer | null = null;
let httpServer: http.Server | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let isInitialized = false;
let shutdownHandlersRegistered = false;

function hasValidGatewaySecret(req: IncomingMessage): boolean {
  const expected = env.GATEWAY_INTERNAL_SECRET?.trim();
  if (env.NODE_ENV === 'development' && !req.headers['x-gateway-secret']) return true;
  if (!expected) return false;

  const header = req.headers?.['x-gateway-secret'];
  const provided = Array.isArray(header) ? header[0]?.trim() : header?.trim();
  return Boolean(provided && provided === expected);
}

async function validateTicket(ticket: string): Promise<SessionUser | null> {
  const ticketKey = `ws-ticket:${ticket}`;
  const data = await redis.getdel(ticketKey);
  if (!data) return null;

  try {
    const user: SessionUser = JSON.parse(data);
    return user;
  } catch {
    return null;
  }
}

function clearHeartbeat() {
  if (heartbeat) {
    clearInterval(heartbeat);
    heartbeat = null;
  }
}

function closeServer(wss: WebSocketServer): Promise<void> {
  return new Promise((resolve, reject) => {
    wss.close((err) => {
      if (err) {
        reject(err);
        return;
      }

      if (httpServer?.listening) {
        httpServer.close((httpErr) => {
          if (httpErr) {
            reject(httpErr);
            return;
          }
          resolve();
        });
        return;
      }

      resolve();
    });
  });
}

function startHeartbeat(wss: WebSocketServer) {
  clearHeartbeat();

  heartbeat = setInterval(() => {
    try {
      wss.clients.forEach((socket) => {
        const ws = socket as AppWebSocket;

        // remove dead connections
        if (!ws.isAlive) {
          ws.terminate();
          return;
        }

        ws.isAlive = false;

        // ping client
        try {
          ws.ping('ping');
        } catch (sendErr) {
          logger.warn({ sendErr }, 'heartbeat: failed to send ping');
        }
      });
    } catch (err) {
      logger.error({ err }, 'heartbeat loop error');
    }
  }, HEARTBEAT_INTERVAL);
}

function registerShutdownHandlers(wss: WebSocketServer) {
  if (shutdownHandlersRegistered) {
    return;
  }

  const shutdown = async (signal: 'SIGINT' | 'SIGTERM') => {
    logger.info({ signal }, 'Closing WebSocket server');

    try {
      clearHeartbeat();

      for (const socket of wss.clients) {
        const ws = socket as AppWebSocket;
        try {
          const roomIds = subscriptionManager.getSocketRoomIds(ws);
          await subscriptionManager.unregisterClient(ws);
          if (ws.user?.id && ws.sessionId) {
            const userSessionsKey = `ws:user:${ws.user.id}:sessions`;
            await redis.hdel(userSessionsKey, ws.sessionId);
            const remaining = await redis.hlen(userSessionsKey);
            if (remaining === 0) {
              await redis.del(userSessionsKey);
              await subscriptionManager.publishPresence(roomIds, ws.user.id, 'offline');
            }
          }
          ws.close(1001, 'Server shutting down');
        } catch (clientErr) {
          logger.warn({ clientErr }, 'Error cleaning up client during shutdown');
        }
      }

      await closeServer(wss);
      await Promise.allSettled([redis.quit(), redisSub.quit(), prisma.close()]);
      process.exit(0);
    } catch (err) {
      logger.error({ err, signal }, 'Error during WebSocket shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  shutdownHandlersRegistered = true;
}

function getWssServer(): WebSocketServer {
  if (!server) {
    server = new WebSocketServer({
      noServer: true,
      verifyClient: ({ req }, callback) => {
        if (!hasValidGatewaySecret(req)) {
          logger.warn({ url: req.url }, 'verifyClient: missing or invalid x-gateway-secret');
          return callback(false, 403, 'Forbidden');
        }

        const url = new URL(req.url ?? '/', 'http://localhost');
        const ticket = url.searchParams.get('ticket');

        if (!ticket) {
          logger.warn('verifyClient: missing ticket');
          return callback(false, 401, 'Unauthorized');
        }

        validateTicket(ticket)
          .then((user) => {
            if (!user) {
              logger.warn('verifyClient: invalid or expired ticket');
              return callback(false, 401, 'Unauthorized');
            }

            (req as AuthedRequest).user = user;
            (req as AuthedRequest).sessionId = ticket;
            callback(true);
          })
          .catch((err) => {
            logger.error({ err }, 'verifyClient: unexpected error');
            callback(false, 500, 'Internal Server Error');
          });
      },
      perMessageDeflate: {
        zlibDeflateOptions: { chunkSize: 1024, memLevel: 7, level: 3 },
        zlibInflateOptions: { chunkSize: 10 * 1024 },
        clientNoContextTakeover: true,
        serverNoContextTakeover: true,
        serverMaxWindowBits: 10,
        concurrencyLimit: 10,
        threshold: 1024,
      },
    });

    server.on('listening', () => {
      logger.info({ port: PORT }, 'WebSocketServer listening');
    });

    server.on('error', (err) => {
      logger.error({ err }, 'WebSocket server error');
    });

    server.on('close', () => {
      clearHeartbeat();
      if (httpServer?.listening) {
        httpServer.close();
      }
      httpServer = null;
      isInitialized = false;
      server = null;
    });
  }

  return server;
}

function createWsHttpServer(wss: WebSocketServer): http.Server {
  const srv = http.createServer(async (req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;

    if (req.method === 'GET' && pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }

    if (req.method === 'GET' && pathname === '/ready') {
      try {
        await Promise.all([
          redis.ping(),
          prisma.query(prisma.raw.sql`SELECT 1 AS ok`.returnsRow({ ok: 'pg/int4@1' }).build()),
        ]);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ready' }));
      } catch (err) {
        logger.error({ err }, 'WS readiness check failed');
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'not_ready' }));
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not Found' }));
  });

  srv.on('upgrade', async (req, socket, head) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (pathname !== '/ws' && pathname !== '/') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    if (!hasValidGatewaySecret(req)) {
      logger.warn({ url: req.url }, 'Rejected WS upgrade without valid x-gateway-secret');
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const origin = req.headers.origin;
    if (origin && !allowedOrigins.includes(origin) && !allowedOrigins.includes('*')) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }

    const forwarded = req.headers['x-forwarded-for'];
    const clientIp =
      env.NODE_ENV === 'production' && typeof forwarded === 'string' ?
        forwarded.split(',').at(-1)?.trim() || req.socket.remoteAddress
      : req.socket.remoteAddress;
    const quota = await checkRateLimit(redis, 'ws:' + (clientIp ?? 'unknown'), 60_000, 300, {
      failOpen: false,
      onError: (error) => logger.error({ error }, 'WebSocket rate limit check failed'),
    });
    if (!quota.allowed) {
      const status = quota.statusCode === 429 ? '429 Too Many Requests' : '503 Service Unavailable';
      socket.end('HTTP/1.1 ' + status + '\r\nConnection: close\r\n\r\n');
      return;
    }

    if (socket.destroyed) return;
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  return srv;
}

export async function startWebSocketServer(): Promise<WebSocketServer> {
  const wss = getWssServer();

  if (!isInitialized) {
    wss.on('connection', async (socket, req) => {
      const ws = socket as AppWebSocket;
      const authedReq = req as AuthedRequest;

      try {
        ws.isAlive = true;
        ws.sessionId = authedReq.sessionId;
        ws.user = authedReq.user;

        ws.on('pong', () => {
          ws.isAlive = true;
          void redis.expire(`ws:user:${ws.user.id}:sessions`, SESSION_TTL_SECONDS).catch((err) => {
            logger.warn({ err, userId: ws.user.id }, 'Failed to refresh WS session TTL on pong');
          });
        });

        const sessionData = JSON.stringify({
          sid: ws.sessionId,
          uid: ws.user.id,
          srv: env.INSTANCE_NAME ?? 'ws-node',
          connectedAt: new Date().toISOString(),
        });

        const userSessionsKey = `ws:user:${ws.user.id}:sessions`;

        await redis.hset(userSessionsKey, ws.sessionId, sessionData);
        await redis.expire(userSessionsKey, SESSION_TTL_SECONDS);
        const sessionCount = await redis.hlen(userSessionsKey);

        await subscriptionManager.registerClient(ws);
        if (sessionCount === 1) {
          void subscriptionManager.publishPresence(
            subscriptionManager.getSocketRoomIds(ws),
            ws.user.id,
            'online',
          );
        }

        const lastTypingByRoom = new Map<string, number>();

        logger.info({ username: ws.user.username, sessionId: ws.sessionId }, 'WebSocket client connected');

        ws.on('message', async (data: Buffer) => {
          try {
            const raw = JSON.parse(data.toString());
            logger.debug({ data: raw }, 'Received message from client');

            if (raw.type === 'join_room' && typeof raw.roomId === 'string' && raw.roomId.trim()) {
              const roomId = raw.roomId.trim();
              const joined = await subscriptionManager.authorizeAndJoinRoom(ws, roomId);
              if (joined && ws.readyState === 1) {
                ws.send(JSON.stringify({ type: 'room_subscribed', payload: { roomId } }));
              } else if (!joined) {
                logger.warn({ userId: ws.user?.id, roomId }, 'Rejected unauthorized WS join_room attempt');
                if (ws.readyState === 1) {
                  ws.send(
                    JSON.stringify({
                      type: 'error',
                      payload: {
                        code: 'FORBIDDEN',
                        message: 'You are not a member of this room',
                        roomId,
                      },
                    }),
                  );
                }
              }
            } else if (raw.type === 'leave_room' && typeof raw.roomId === 'string') {
              await subscriptionManager.leaveRoom(ws, raw.roomId);
            } else if (raw.type === 'typing' && typeof raw.roomId === 'string' && raw.roomId.trim()) {
              const roomId = raw.roomId.trim();
              if (!subscriptionManager.isSocketInRoom(ws, roomId)) {
                return;
              }
              const isTyping = Boolean(raw.isTyping);
              const now = Date.now();
              const prev = lastTypingByRoom.get(roomId) ?? 0;
              if (isTyping && now - prev < TYPING_THROTTLE_MS) {
                return;
              }
              if (!(await subscriptionManager.isRoomMember(roomId, ws.user.id))) {
                await subscriptionManager.leaveRoom(ws, roomId);
                return;
              }
              if (isTyping) {
                lastTypingByRoom.set(roomId, now);
              } else {
                lastTypingByRoom.delete(roomId);
              }

              await redis.publish(
                `room:${roomId}`,
                JSON.stringify({
                  type: 'typing',
                  payload: {
                    roomId,
                    userId: ws.user.id,
                    username: ws.user.username,
                    isTyping,
                  },
                }),
              );
            }
          } catch (err) {
            logger.error({ err }, 'ws.on message handler error');
          }
        });

        ws.on('close', async (code: number, reason: Buffer) => {
          try {
            const roomIds = subscriptionManager.getSocketRoomIds(ws);
            await subscriptionManager.unregisterClient(ws);

            // Remove this specific tab session from user sessions hash
            await redis.hdel(userSessionsKey, ws.sessionId);
            const remainingSessions = await redis.hlen(userSessionsKey);

            if (remainingSessions === 0) {
              await redis.del(userSessionsKey);
              await subscriptionManager.publishPresence(roomIds, ws.user.id, 'offline');
            }

            logger.info(
              {
                username: ws.user?.username ?? null,
                sessionId: ws.sessionId ?? null,
                code,
                reason: reason.toString() || null,
              },
              'WebSocket connection closed',
            );
          } catch (err) {
            logger.error({ err }, 'ws.on close handler error');
          }
        });

        ws.on('error', (err) => {
          try {
            logger.error(
              {
                err,
                username: ws?.user?.username ?? null,
                sessionId: ws?.sessionId ?? null,
              },
              'WebSocket error',
            );
          } catch (handlerErr) {
            logger.error({ handlerErr }, 'ws.on error handler threw');
          }
        });
      } catch (error) {
        logger.error({ error }, 'initSocket:: WebSocket connection error');
        ws.close(1011, 'Internal server error');
      }
    });

    if (!httpServer) {
      httpServer = createWsHttpServer(wss);
      await new Promise<void>((resolve) => {
        httpServer!.listen(PORT, () => {
          logger.info({ port: PORT }, 'WebSocket HTTP server listening');
          resolve();
        });
      });
    }

    startHeartbeat(wss);
    registerShutdownHandlers(wss);
    isInitialized = true;
  }

  return wss;
}
