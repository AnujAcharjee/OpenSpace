import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from '../generated/prisma8/contract.d.js';
import contract from '../generated/prisma8/contract.json' with { type: 'json' };
import { createLogger } from '@repo/logger';
import { env } from './env.js';

const logger = createLogger(env.isDev ? 'debug' : 'info', env.isDev);

function createPrismaClient() {
  return postgres({ contract: contractFromJson<Contract>(contract), url: env.DATABASE_URL });
}

const globalForPrisma = globalThis as typeof globalThis & {
  prisma?: ReturnType<typeof createPrismaClient>;
};

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (!env.isProd) {
  globalForPrisma.prisma = prisma;
}

export async function checkDbConnection(): Promise<void> {
  try {
    await prisma.connect();
    logger.info('Database connected successfully');
  } catch (error) {
    logger.error({ error }, 'Database connection failed');
  }
}

export { env } from './env.js';
export { and, or, not } from '@prisma/orm-postgres/orm-client';
export { param } from '@prisma/orm-postgres/runtime';
export type TransactionClient = Parameters<Parameters<typeof prisma.transaction>[0]>[0];
export type User = NonNullable<Awaited<ReturnType<typeof prisma.orm.public.User.first>>>;
export type ChatRoom = NonNullable<Awaited<ReturnType<typeof prisma.orm.public.ChatRoom.first>>>;
export type ChatRoomMember = NonNullable<Awaited<ReturnType<typeof prisma.orm.public.ChatRoomMember.first>>>;
export type ChatMessage = NonNullable<Awaited<ReturnType<typeof prisma.orm.public.ChatMessage.first>>>;
export type RoomEvent = NonNullable<Awaited<ReturnType<typeof prisma.orm.public.RoomEvent.first>>>;
function enumValues<Value extends string>(values: readonly Value[]): { [Key in Value]: Key } {
  return Object.fromEntries(values.map((value) => [value, value])) as { [Key in Value]: Key };
}

export const MessageType = enumValues(prisma.nativeEnums.public.MessageType.values);
export const RoomMemberRole = enumValues(prisma.nativeEnums.public.RoomMemberRole.values);
export type RoomMemberRole = keyof typeof RoomMemberRole;
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Error && 'sqlState' in error && error.sqlState === '23505';
}

export default prisma;
