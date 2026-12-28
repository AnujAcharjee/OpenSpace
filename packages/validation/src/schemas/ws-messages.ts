import { z } from 'zod';
import { chatMessagePayloadSchema } from './chat.js';
import { roomResponseSchema } from './room.js';

export const notificationPayloadSchema = z.object({
  title: z.string(),
  body: z.string(),
  timestamp: z.number(),
});

export const roomMemberRemovedPayloadSchema = z.object({
  roomId: z.string().uuid({ message: 'roomId must be a valid UUID' }),
  removedUserId: z.string().uuid({ message: 'removedUserId must be a valid UUID' }),
  removedUsername: z.string().trim().min(1, { message: 'removedUsername is required' }),
});

export const roomMemberRemovedPayloadAndReceiversSchema = roomMemberRemovedPayloadSchema.extend({
  receivers: z.array(z.string(), { message: 'Receivers must be an array of strings' }).min(1),
});

export const roomJoinedPayloadSchema = z.object({
  room: roomResponseSchema,
});

export const roomUpdatedPayloadSchema = z.object({
  room: roomResponseSchema,
});

export const roomDeletedPayloadSchema = z.object({
  roomId: z.string().uuid({ message: 'roomId must be a valid UUID' }),
  roomName: z.string().optional(),
});

export const messageDeletedPayloadSchema = z.object({
  sequence: z.string().regex(/^\d{1,19}$/).optional(),
  messageId: z.string().uuid({ message: 'messageId must be a valid UUID' }),
  roomId: z.string().uuid({ message: 'roomId must be a valid UUID' }),
});

export const messageUpdatedPayloadSchema = chatMessagePayloadSchema.extend({
  updatedAt: z.string().datetime({ message: 'Updated at must be a valid ISO datetime' }).optional(),
});

export const presenceUpdatePayloadSchema = z.object({
  userId: z.string().uuid({ message: 'userId must be a valid UUID' }),
  status: z.enum(['online', 'offline']),
  roomId: z.string().uuid({ message: 'roomId must be a valid UUID' }).optional(),
  lastSeenAt: z.string().datetime({ message: 'lastSeenAt must be a valid ISO datetime' }).optional(),
});

export const typingPayloadSchema = z.object({
  roomId: z.string().uuid({ message: 'roomId must be a valid UUID' }),
  userId: z.string().uuid({ message: 'userId must be a valid UUID' }),
  username: z.string().optional(),
  isTyping: z.boolean(),
});

export const wsMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('chat_message'),
    payload: chatMessagePayloadSchema,
  }),
  z.object({
    type: z.literal('message_updated'),
    payload: messageUpdatedPayloadSchema,
  }),
  z.object({
    type: z.literal('message_deleted'),
    payload: messageDeletedPayloadSchema,
  }),
  z.object({
    type: z.literal('room_member_removed'),
    payload: roomMemberRemovedPayloadSchema,
  }),
  z.object({
    type: z.literal('notification'),
    payload: notificationPayloadSchema,
  }),
  z.object({
    type: z.literal('room_joined'),
    payload: roomJoinedPayloadSchema,
  }),
  z.object({
    type: z.literal('room_updated'),
    payload: roomUpdatedPayloadSchema,
  }),
  z.object({
    type: z.literal('room_deleted'),
    payload: roomDeletedPayloadSchema,
  }),
  z.object({
    type: z.literal('presence_update'),
    payload: presenceUpdatePayloadSchema,
  }),
  z.object({
    type: z.literal('typing'),
    payload: typingPayloadSchema,
  }),
]);

export type WsMessage = z.infer<typeof wsMessageSchema>;
export type NotificationPayload = z.infer<typeof notificationPayloadSchema>;
export type RoomMemberRemovedPayload = z.infer<typeof roomMemberRemovedPayloadSchema>;
export type RoomDeletedPayload = z.infer<typeof roomDeletedPayloadSchema>;
export type MessageDeletedPayload = z.infer<typeof messageDeletedPayloadSchema>;
export type MessageUpdatedPayload = z.infer<typeof messageUpdatedPayloadSchema>;
export type PresenceUpdatePayload = z.infer<typeof presenceUpdatePayloadSchema>;
export type TypingPayload = z.infer<typeof typingPayloadSchema>;
export type RoomMemberRemovedPayloadAndReceivers = z.infer<
  typeof roomMemberRemovedPayloadAndReceiversSchema
>;
