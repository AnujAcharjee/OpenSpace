import 'dotenv/config';
import { defineConfig, postgres16, postgresDriver, prisma7Schema } from '@prisma/orm-postgres/config';
import { definePrismaConfig } from 'prisma/config';

export default definePrismaConfig({
  orm: defineConfig({
    contract: prisma7Schema('prisma/schema.prisma', {
      requiredCapabilities: [...postgres16, ...postgresDriver],
    }),
    output: 'generated/prisma8',
    db: { connection: process.env.DATABASE_URL },
  }),
});
