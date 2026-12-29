import { and } from '@repo/db';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { prisma, param } from '@repo/db';
import { createLogger } from '@repo/logger';
import { createRedisClient } from '@repo/redis';
import { serializeRoomEvents } from './lib/roomEvents.js';

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) throw new Error('REDIS_URL is required');
const retentionDays = Number(process.env.ROOM_EVENT_RETENTION_DAYS ?? '14');
if (!Number.isInteger(retentionDays) || retentionDays < 1)
  throw new Error('Invalid RoomEvent retention days');

const logger = createLogger('info', false);
const redis = createRedisClient(redisUrl, {
  onError: (error) => logger.error({ error }, 'Outbox Redis error'),
});
let stopping = false;
let ready = false;
let nextPrune = 0;

async function publishBatch() {
  const leaseId = randomUUID();
  const rows = await prisma.query(
    prisma.raw.sql`
    WITH due AS (
      SELECT "roomId", "sequence" FROM "RoomEvent"
      WHERE "publishedAt" IS NULL AND "nextAttemptAt" <= CURRENT_TIMESTAMP
      ORDER BY "nextAttemptAt", "roomId", "sequence"
      LIMIT 16 FOR UPDATE SKIP LOCKED
    )
    UPDATE "RoomEvent" AS event
    SET "leaseId" = ${leaseId}::uuid, "nextAttemptAt" = CURRENT_TIMESTAMP + INTERVAL '30 seconds',
        "attempts" = event."attempts" + 1
    FROM due
    WHERE event."roomId" = due."roomId" AND event."sequence" = due."sequence"
    RETURNING event.*`
      .returnsRow(prisma.sql.public.RoomEvent.columns)
      .build(),
  );

  await Promise.all(
    rows.map(async (row) => {
      const where = { roomId: row.roomId, sequence: row.sequence, leaseId };
      try {
        const [event] = await serializeRoomEvents(prisma, [row]);
        await redis.publish(`room:${row.roomId}`, JSON.stringify(event));
        await prisma.orm.public.RoomEvent.where(where).updateAndCount({
          publishedAt: new Date(),
          leaseId: null,
        });
      } catch (error) {
        logger.warn(
          { error, roomId: row.roomId, sequence: row.sequence.toString() },
          'RoomEvent publish will retry',
        );
        const nextAttemptAt = new Date(Date.now() + Math.min(60, 2 ** row.attempts) * 1000);
        await prisma.orm.public.RoomEvent.where(where).updateAndCount({ nextAttemptAt, leaseId: null });
      }
    }),
  );

  return rows.length;
}

async function prune() {
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000);
  const oldest = await prisma.orm.public.RoomEvent.where({ publishedAt: null })
    .select('attempts', 'nextAttemptAt')
    .orderBy((row) => row.nextAttemptAt.asc())
    .first();
  if (oldest && oldest.attempts > 1) logger.warn({ ...oldest }, 'RoomEvent publication is delayed');

  await prisma.transaction(async (tx) => {
    const rooms = await tx.query(
      tx.raw.sql`
      SELECT room.id FROM "ChatRoom" AS room
      JOIN "RoomEvent" AS first
        ON first."roomId" = room.id AND first.sequence = room."replayWatermark" + 1
      WHERE first."publishedAt" < ${param(cutoff, { codecId: 'pg/timestamp-date@1' })}
      ORDER BY first."publishedAt" LIMIT 8 FOR UPDATE OF room SKIP LOCKED`
        .returnsRow({ id: 'pg/text@1' })
        .build(),
    );

    for (const room of rooms) {
      const rows = await tx.orm.public.RoomEvent.where({ roomId: room.id })
        .select('sequence', 'publishedAt')
        .orderBy((row) => row.sequence.asc())
        .limit(200)
        .all();
      const firstRetained = rows.findIndex((row) => !row.publishedAt || row.publishedAt >= cutoff);
      const watermark = rows[firstRetained === -1 ? rows.length - 1 : firstRetained - 1]?.sequence;
      if (watermark === undefined) continue;
      await tx.orm.public.RoomEvent.where((row) =>
        and(row.roomId.eq(room.id), row.sequence.lte(watermark)),
      ).deleteAndCount();
      await tx.orm.public.ChatRoom.whereUnique({ id: room.id }).updateFirst({ replayWatermark: watermark });
    }
  });
}

const health = createServer((req, res) => {
  res.statusCode =
    req.url === '/ready' ?
      ready && redis.status === 'ready' ?
        200
      : 503
    : 404;
  res.end();
});
health.listen(Number(process.env.OUTBOX_PORT ?? '3003'), '127.0.0.1');
process.once('SIGTERM', () => {
  stopping = true;
});
process.once('SIGINT', () => {
  stopping = true;
});

while (!stopping) {
  try {
    const processed = await publishBatch();
    if (Date.now() >= nextPrune) {
      await prune();
      nextPrune = Date.now() + 60_000;
    }
    ready = true;
    if (processed === 0) await delay(500);
  } catch (error) {
    ready = false;
    logger.error({ error }, 'Outbox iteration failed');
    await delay(2000);
  }
}

health.close();
redis.disconnect();
await prisma.close();
