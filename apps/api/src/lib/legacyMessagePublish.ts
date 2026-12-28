export function publishLegacyMessage(
  publisher: { publish(channel: string, message: string): unknown },
  channel: string,
  message: string,
) {
  if (process.env.ROOM_EVENT_OUTBOX !== 'true') return publisher.publish(channel, message);
}
