import {
  type User,
  type ChatRoom,
  type ChatRoomMember,
} from '@repo/db';
import type { PublicUserRecord, RoomMemberRecord, RoomRecord, UserRecord } from '@repo/validation';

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
