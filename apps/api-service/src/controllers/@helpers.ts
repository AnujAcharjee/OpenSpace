import {
  type User,
  type ChatRoom,
  type ChatRoomMember,
  type ChatMessage,
  MessageType,
  prisma,
} from '@repo/db';
import type { PublicUserRecord, RoomMemberRecord, RoomRecord, UserRecord } from '@repo/validation';
import { redis } from '../lib/redis.js';

export function toUserRecord(user: User): UserRecord {
  return {
    id: user.id,
    email: user.email,
    username: user.username,
    name: user.name ?? null,
    bio: user.bio ?? null,
    avatarUrl: user.avatarUrl ?? null,
    lastLogin: user.lastLogin?.toISOString() ?? null,
    createdAt: user.createdAt?.toISOString() ?? new Date(0).toISOString(),
    updatedAt: user.updatedAt?.toISOString() ?? new Date(0).toISOString(),
  };
}

export function toPublicUserRecord(user: User): PublicUserRecord {
  return {
    id: user.id,
    username: user.username,
    name: user.name ?? null,
    bio: user.bio ?? null,
    avatarUrl: user.avatarUrl ?? null,
    lastLogin: user.lastLogin?.toISOString() ?? null,
    createdAt: user.createdAt?.toISOString() ?? new Date(0).toISOString(),
    updatedAt: user.updatedAt?.toISOString() ?? new Date(0).toISOString(),
  };
}

export function toRoomMemberRecord(member: ChatRoomMember & { user?: User | null }): RoomMemberRecord {
  return {
    id: member.id,
    roomId: member.roomId,
    userId: member.userId,
    role: member.role,
    createdAt: member.createdAt?.toISOString() ?? new Date(0).toISOString(),
    user: member.user ? toUserRecord(member.user) : null,
  };
}

export function toRoomRecord(
  room: ChatRoom & {
    creator?: User | null;
    members?: (ChatRoomMember & { user?: User | null })[];
    _count?: { members?: number };
  },
): RoomRecord {
  const members = (room.members ?? []).map(toRoomMemberRecord);
  return {
    id: room.id,
    type: room.type,
    name: room.name ?? null,
    description: room.description ?? null,
    avatarUrl: room.avatarUrl ?? null,
    isPrivate: room.isPrivate ?? false,
    topics: room.topics ?? [],
    memberCount: room._count?.members ?? members.length,
    creatorId: room.creatorId ?? null,
    createdAt: room.createdAt?.toISOString() ?? new Date(0).toISOString(),
    updatedAt: room.updatedAt?.toISOString() ?? new Date(0).toISOString(),
    creator: room.creator ? toUserRecord(room.creator) : null,
    members,
  };
}

export type ChatMessageRecord = {
  id: string;
  type: keyof typeof MessageType;
  userId: string;
  roomId: string;
  text?: string;
  attachments?: string;
  parentId?: string;
  parent?: {
    id: string;
    text?: string;
    senderUsername?: string;
    isDeleted?: boolean;
  };
  isDeleted: boolean;
  createdAt: string;
  updatedAt: string;
  senderUsername: string;
  senderAvatarUrl?: string;
};

export function toChatMessageRecord(
  message: ChatMessage & {
    user?: User | null;
    parent?: (ChatMessage & { user?: User | null }) | null;
  },
): ChatMessageRecord {
  return {
    id: message.id,
    type: message.type,
    userId: message.userId,
    roomId: message.roomId,
    text: message.text || undefined,
    attachments: message.attachments
      ? typeof message.attachments === 'string'
        ? message.attachments
        : JSON.stringify(message.attachments)
      : undefined,
    parentId: message.parentId ?? undefined,
    parent: message.parent
      ? {
          id: message.parent.id,
          text: message.parent.text || undefined,
          senderUsername: message.parent.user?.username ?? 'Unknown',
          isDeleted: message.parent.isDeleted,
        }
      : undefined,
    isDeleted: message.isDeleted,
    createdAt: message.createdAt.toISOString(),
    updatedAt: message.updatedAt.toISOString(),
    senderUsername: message.user?.username ?? 'Unknown',
    senderAvatarUrl: message.user?.avatarUrl ?? undefined,
  };
}

export async function isUserInRoom(roomId: string, userId: string): Promise<boolean> {
  const cacheKey = `room:${roomId}:members`;
  const isMember = await redis.sismember(cacheKey, userId);

  if (isMember === 1) {
    return true;
  }

  const member = await prisma.chatRoomMember.findUnique({
    where: {
      roomId_userId: { roomId, userId },
    },
  });

  if (member) {
    await redis.sadd(cacheKey, userId);
    await redis.expire(cacheKey, 86400);
    return true;
  }

  if (prisma?.chatRoom) {
    const room = await prisma.chatRoom.findUnique({
      where: { id: roomId },
      select: { creatorId: true },
    });

    if (room && room.creatorId === userId) {
      await redis.sadd(cacheKey, userId);
      await redis.expire(cacheKey, 86400);
      return true;
    }
  }

  return false;
}

export async function getRoomMemberIds(roomId: string): Promise<string[]> {
  const cacheKey = `room:${roomId}:members`;
  const cachedMembers = await redis.smembers(cacheKey);

  if (cachedMembers && cachedMembers.length > 0) {
    return cachedMembers;
  }

  const members = await prisma.chatRoomMember.findMany({
    where: { roomId },
    select: { userId: true },
  });

  const memberIds = members.map((m) => m.userId);
  if (memberIds.length > 0) {
    await redis.sadd(cacheKey, ...memberIds);
    await redis.expire(cacheKey, 86400);
  }

  return memberIds;
}
