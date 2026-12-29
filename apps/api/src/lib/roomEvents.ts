import type { TransactionClient, RoomEvent } from '@repo/db';

type EventRow = Pick<RoomEvent, 'roomId' | 'sequence' | 'type' | 'messageId' | 'payload'>;

export async function serializeRoomEvents(db: Pick<TransactionClient, 'orm'>, events: EventRow[]) {
  if (events.length === 0) return [];
  const payloads = events.map((event) => event.payload as Record<string, unknown>);
  const ids = new Set(events.map((event) => event.messageId));
  for (const payload of payloads) {
    if (typeof payload.parentId === 'string') ids.add(payload.parentId);
  }
  const messages = await db.orm.public.ChatMessage.where((row) => row.id.in([...ids]))
    .select('id', 'isDeleted')
    .all();
  const visible = new Set(messages.filter((message) => !message.isDeleted).map((message) => message.id));

  return events.map((event) => {
    const sequence = event.sequence.toString();
    const content = event.payload as Record<string, unknown>;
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
