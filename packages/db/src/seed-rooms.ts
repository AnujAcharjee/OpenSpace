import crypto from 'crypto';

// Parse command-line flags before loading environment
const args = process.argv.slice(2);
if (args.includes('--cloud') || args.includes('-c')) {
  process.env.ENV_TARGET = 'cloud';
} else if (args.includes('--local') || args.includes('-l')) {
  process.env.ENV_TARGET = 'local';
}

interface CommonRoomDefinition {
  id: string;
  name: string;
  description: string;
  topics: string[];
  type: 'GROUP' | 'DIRECT';
  isPrivate: boolean;
}

const COMMON_ROOMS: CommonRoomDefinition[] = [
  {
    id: 'e2fcacf2-8ac3-4a15-ab18-8eb6415266ad',
    name: 'world chat',
    description: "y'all are welcome here",
    topics: ['general', 'random', 'off-topic', 'advice'],
    type: 'GROUP',
    isPrivate: false,
  },
  {
    id: 'c2d30a25-ccba-4686-8843-c9178da7a5a3',
    name: 'Football',
    description: 'we talk footy here',
    topics: ['sports', 'football'],
    type: 'GROUP',
    isPrivate: false,
  },
  {
    id: 'db96fd04-edc8-4a0f-a955-9754a2a071cf',
    name: 'AI chat',
    description: 'Discussions on AI, LLMs, agents, and future tech',
    topics: ['ai', 'tech', 'coding'],
    type: 'GROUP',
    isPrivate: false,
  },
];

async function seedCommonRooms() {
  console.log('\n=============================================');
  console.log('   OpenSpace - Seed Common Chat Rooms        ');
  console.log('=============================================\n');

  const { prisma, env, MessageType, RoomMemberRole } = await import('./index.js');

  try {
    const dbUrl = new URL(env.DATABASE_URL);
    console.log(`Target Database Host: ${dbUrl.host}`);
    console.log(`Database Name:        ${dbUrl.pathname}`);
    console.log(`Environment Mode:     ${process.env.ENV_TARGET || (env.isDev ? 'local' : 'cloud')}\n`);
  } catch {
    console.log('Database URL: configured\n');
  }

  // 1. Find default creator user
  const allUsers = await prisma.user.findMany({
    select: { id: true, username: true, email: true },
    orderBy: { createdAt: 'asc' },
  });

  const defaultCreator =
    allUsers.find((u) => u.username === 'anuj-admin' || u.username === 'catadmin') ||
    allUsers[0] ||
    null;

  if (defaultCreator) {
    console.log(`Default Room Creator: @${defaultCreator.username} (${defaultCreator.id})`);
  } else {
    console.log('Notice: No users found in database yet. Rooms will be created without creatorId.');
  }

  console.log(`Total existing users to enroll: ${allUsers.length}\n`);

  // 2. Create or update each common room
  for (const roomDef of COMMON_ROOMS) {
    const existing = await prisma.chatRoom.findUnique({
      where: { id: roomDef.id },
      select: { id: true, name: true },
    });

    if (existing) {
      console.log(`[EXISTS]  #${existing.name} (ID: ${roomDef.id})`);
    } else {
      await prisma.chatRoom.create({
        data: {
          id: roomDef.id,
          name: roomDef.name,
          description: roomDef.description,
          type: roomDef.type,
          isPrivate: roomDef.isPrivate,
          topics: roomDef.topics,
          creatorId: defaultCreator?.id ?? null,
        },
      });
      console.log(`[CREATED] #${roomDef.name} (ID: ${roomDef.id})`);
    }

    // 3. Enroll all existing users into the room
    if (allUsers.length > 0) {
      await prisma.chatRoomMember.createMany({
        data: allUsers.map((user) => ({
          id: crypto.randomUUID(),
          roomId: roomDef.id,
          userId: user.id,
          role:
            defaultCreator && user.id === defaultCreator.id
              ? RoomMemberRole.OWNER
              : RoomMemberRole.MEMBER,
        })),
        skipDuplicates: true,
      });
      console.log(`          Enrolled ${allUsers.length} users into #${roomDef.name}`);
    }

    // 4. Seed initial welcome message if room has zero messages
    if (defaultCreator) {
      const msgCount = await prisma.chatMessage.count({
        where: { roomId: roomDef.id },
      });

      if (msgCount === 0) {
        await prisma.chatMessage.create({
          data: {
            id: crypto.randomUUID(),
            roomId: roomDef.id,
            userId: defaultCreator.id,
            type: MessageType.SYSTEM,
            text: `Welcome to #${roomDef.name}! Feel free to say hi.`,
          },
        });
        console.log(`          Created initial system welcome message in #${roomDef.name}`);
      }
    }
  }

  // 5. Print final summary
  console.log('\n---------------------------------------------');
  console.log('   Summary of Seeded Chat Rooms              ');
  console.log('---------------------------------------------');

  const rooms = await prisma.chatRoom.findMany({
    where: { id: { in: COMMON_ROOMS.map((r) => r.id) } },
    select: {
      id: true,
      name: true,
      _count: {
        select: {
          members: true,
          messages: true,
        },
      },
    },
    orderBy: { name: 'asc' },
  });

  console.table(
    rooms.map((r) => ({
      ID: r.id,
      Name: r.name,
      Members: r._count.members,
      Messages: r._count.messages,
    })),
  );

  console.log('All 3 common chat rooms are ready!\n');
}

seedCommonRooms()
  .catch((err) => {
    console.error('\nSeed failed with error:', err);
    process.exit(1);
  })
  .finally(async () => {
    try {
      const { prisma } = await import('./index.js');
      await prisma.$disconnect();
    } catch {}
  });
