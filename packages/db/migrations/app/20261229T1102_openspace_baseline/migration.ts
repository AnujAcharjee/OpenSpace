#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/aaf0d4edf00ad17265c9161ff6e5f8a038380e9110e1b4d1aedd1808da35e5c7/contract';
import endContract from '../../snapshots/aaf0d4edf00ad17265c9161ff6e5f8a038380e9110e1b4d1aedd1808da35e5c7/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  lit,
  primaryKey,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createSchema({ schema: 'public' }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'MessageType',
        members: ['TEXT', 'IMAGE', 'FILE', 'SYSTEM'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'RoomMemberRole',
        members: ['OWNER', 'ADMIN', 'MEMBER'],
      }),
      this.createNativeEnumType({
        schema: 'public',
        typeName: 'RoomType',
        members: ['DIRECT', 'GROUP'],
      }),
      this.createTable({
        schema: 'public',
        table: 'ChatMessage',
        columns: [
          col('attachments', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
          col('clientMessageId', 'uuid', { codecRef: { codecId: 'pg/uuid@1' } }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('isDeleted', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('parentId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('requestFingerprint', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('roomId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('text', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('type', '"MessageType"', {
            notNull: true,
            default: lit('TEXT'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'MessageType' } },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'ChatRoom',
        columns: [
          col('avatarUrl', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('creatorId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('description', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('eventSequence', 'int8', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/int8@1' },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('isPrivate', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('name', 'character varying(100)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 100 } },
          }),
          col('replayWatermark', 'int8', {
            notNull: true,
            default: lit('0'),
            codecRef: { codecId: 'pg/int8@1' },
          }),
          col('topics', 'text[]', {
            default: lit([]),
            codecRef: { codecId: 'pg/text@1', many: true },
          }),
          col('type', '"RoomType"', {
            notNull: true,
            default: lit('DIRECT'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'RoomType' } },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'ChatRoomMember',
        columns: [
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('role', '"RoomMemberRole"', {
            notNull: true,
            default: lit('MEMBER'),
            codecRef: { codecId: 'pg/enum@1', typeParams: { typeName: 'RoomMemberRole' } },
          }),
          col('roomId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'RoomEvent',
        columns: [
          col('attempts', 'int4', {
            notNull: true,
            default: lit(0),
            codecRef: { codecId: 'pg/int4@1' },
          }),
          col('leaseId', 'uuid', { codecRef: { codecId: 'pg/uuid@1' } }),
          col('messageId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('nextAttemptAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('payload', 'jsonb', { notNull: true, codecRef: { codecId: 'pg/jsonb@1' } }),
          col('publishedAt', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('roomId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('sequence', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8@1' } }),
          col('type', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [primaryKey(['roomId', 'sequence'])],
      }),
      this.createTable({
        schema: 'public',
        table: 'User',
        columns: [
          col('avatarUrl', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('bio', 'character varying(255)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 255 } },
          }),
          col('createdAt', 'timestamp(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('email', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('lastLogin', 'timestamp(3)', {
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('name', 'character varying(100)', {
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 100 } },
          }),
          col('updatedAt', 'timestamp(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamp-date@1', typeParams: { precision: 3 } },
          }),
          col('username', 'character varying(50)', {
            notNull: true,
            codecRef: { codecId: 'sql/varchar@1', typeParams: { length: 50 } },
          }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ChatMessage',
        index: 'ChatMessage_parentId_idx',
        columns: ['parentId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ChatMessage',
        index: 'ChatMessage_roomId_createdAt_idx',
        columns: ['roomId', 'createdAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ChatMessage',
        index: 'ChatMessage_roomId_userId_clientMessageId_key',
        columns: ['roomId', 'userId', 'clientMessageId'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'ChatMessage',
        index: 'ChatMessage_userId_idx',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ChatRoom',
        index: 'ChatRoom_name_idx',
        columns: ['name'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ChatRoom',
        index: 'ChatRoom_type_idx',
        columns: ['type'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ChatRoom',
        index: 'ChatRoom_type_isPrivate_idx',
        columns: ['type', 'isPrivate'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ChatRoom',
        index: 'ChatRoom_updatedAt_idx',
        columns: ['updatedAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ChatRoomMember',
        index: 'ChatRoomMember_roomId_idx',
        columns: ['roomId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'ChatRoomMember',
        index: 'ChatRoomMember_roomId_userId_key',
        columns: ['roomId', 'userId'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'ChatRoomMember',
        index: 'ChatRoomMember_userId_idx',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'RoomEvent',
        index: 'RoomEvent_publishedAt_nextAttemptAt_idx',
        columns: ['publishedAt', 'nextAttemptAt'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'User',
        index: 'User_email_idx',
        columns: ['email'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'User',
        index: 'User_email_key',
        columns: ['email'],
        extras: { unique: true },
      }),
      this.createIndex({
        schema: 'public',
        table: 'User',
        index: 'User_username_idx',
        columns: ['username'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'User',
        index: 'User_username_key',
        columns: ['username'],
        extras: { unique: true },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ChatMessage',
        foreignKey: {
          name: 'ChatMessage_parentId_fkey',
          columns: ['parentId'],
          references: { schema: 'public', table: 'ChatMessage', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ChatMessage',
        foreignKey: {
          name: 'ChatMessage_roomId_fkey',
          columns: ['roomId'],
          references: { schema: 'public', table: 'ChatRoom', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ChatMessage',
        foreignKey: {
          name: 'ChatMessage_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ChatRoom',
        foreignKey: {
          name: 'ChatRoom_creatorId_fkey',
          columns: ['creatorId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'setNull',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ChatRoomMember',
        foreignKey: {
          name: 'ChatRoomMember_roomId_fkey',
          columns: ['roomId'],
          references: { schema: 'public', table: 'ChatRoom', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'ChatRoomMember',
        foreignKey: {
          name: 'ChatRoomMember_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'RoomEvent',
        foreignKey: {
          name: 'RoomEvent_roomId_fkey',
          columns: ['roomId'],
          references: { schema: 'public', table: 'ChatRoom', columns: ['id'] },
          onDelete: 'cascade',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
