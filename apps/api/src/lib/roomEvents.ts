import type { Prisma, RoomEvent } from '@repo/db';

type EventRow = Pick<RoomEvent, 'roomId' | 'sequence' | 'type' | 'messageId' | 'payload'>;

export async function serializeRoomEvents(db: Prisma.TransactionClient, events: EventRow[]) {
  if (events.length === 0) return [];
  const payloads = events.map((event) => event.payload as Prisma.JsonObject);
  const ids = new Set(events.map((event) => event.messageId));
  for (const payload of payloads) {
    if (typeof payload.parentId === 'string') ids.add(payload.parentId);
  }
  const messages = await db.chatMessage.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, isDeleted: true },
  });
  const visible = new Set(messages.filter((message) => !message.isDeleted).map((message) => message.id));

  return events.map((event) => {
    const sequence = event.sequence.toString();
    const content = event.payload as Prisma.JsonObject;
    const payload = { ...content, sequence };
    if (!visible.has(event.messageId) || event.type === 'message_deleted') {
      return {
        type: 'message_deleted',
        payload: { roomId: event.roomId, messageId: event.messageId, sequence },
      };
    }
    const parentId = content.parentId;
    if (typeof parentId === 'string' && !visible.has(parentId)) {
      Object.assign(payload, { parent: { id: parentId, isDeleted: true } });
    }
    return { type: event.type, payload };
  });
}
