import 'dotenv/config';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const prismaPackage = require.resolve('prisma/package.json');
const prismaCli = resolve(dirname(prismaPackage), require(prismaPackage).bin.prisma);
const packageDir = fileURLToPath(new URL('../', import.meta.url));
const baseline = '20261212000000_init_and_room_privacy_topics';
const baselineSchema = 'prisma/baseline/schema.prisma';
const legacyUpgrade = `
ALTER TABLE "ChatRoom"
  ADD COLUMN "isPrivate" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "topics" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE INDEX "ChatRoom_type_isPrivate_idx" ON "ChatRoom"("type", "isPrivate");
`;

function runPrisma(args, input) {
  const result = spawnSync(process.execPath, [prismaCli, ...args], {
    cwd: packageDir,
    encoding: 'utf8',
    input,
  });
  if (result.error) throw result.error;
  return result;
}

function printOutput(result) {
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
}

// Prisma emits SQL comments and whitespace that are irrelevant to this comparison.
function normalizeSql(sql) {
  return sql
    .replace(/^\s*--[^\r\n]*/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function diffBaseline() {
  return runPrisma([
    'migrate',
    'diff',
    '--from-config-datasource',
    '--to-schema',
    baselineSchema,
    '--script',
    '--exit-code',
  ]);
}

function deploy() {
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error('DATABASE_URL is required to deploy migrations.');
  }

  const initial = runPrisma(['migrate', 'deploy']);
  if (initial.status === 0 || !/\bP3005\b/.test(initial.stderr)) {
    printOutput(initial);
    return initial.status ?? 1;
  }

  // An untracked schema may already have the initial migration's shape or
  // need exactly the two room columns and index omitted by the old schema.
  const baselineDiff = diffBaseline();
  if (baselineDiff.status === 2 && normalizeSql(baselineDiff.stdout) === normalizeSql(legacyUpgrade)) {
    const upgraded = runPrisma(['db', 'execute', '--stdin'], `BEGIN;\n${legacyUpgrade}\nCOMMIT;\n`);
    printOutput(upgraded);
    // A retry or a concurrent bootstrap may already have applied the DDL.
    // Verify the schema again before recording migration history in either case.
  }

  const verified = baselineDiff.status === 0 ? baselineDiff : diffBaseline();
  if (verified.status !== 0) {
    printOutput(verified);
    throw new Error(
      'Existing database does not match a supported OpenSpace baseline. Migration history was not changed.',
    );
  }

  const resolved = runPrisma(['migrate', 'resolve', '--applied', baseline]);
  printOutput(resolved);
  if (resolved.status !== 0 && !/\bP3008\b/.test(resolved.stderr)) {
    return resolved.status ?? 1;
  }

  const result = runPrisma(['migrate', 'deploy']);
  printOutput(result);
  return result.status ?? 1;
}

try {
  process.exitCode = deploy();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
