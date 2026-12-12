const { spawn, spawnSync } = require('node:child_process');
const { createHmac, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:net');
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { WebSocket } = require('../apps/ws-service/node_modules/ws');

// Run from the repository with: node scripts/benchmark-chat.cjs [--failover]
// Requires Node 22, the workspace dependencies, pnpm, and Docker.
const root = path.resolve(__dirname, '..');
process.chdir(root);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openspace-benchmark-'));
const envFile = path.join(fixtureDir, 'empty.env');
fs.writeFileSync(envFile, '');
const base = 'http://127.0.0.1:13005';
const origin = 'http://127.0.0.1:13000';
const secret = randomUUID();
const databasePassword = randomUUID();
const dbUrl = `postgresql://postgres:${databasePassword}@127.0.0.1:15432/openspace_benchmark`;
const failoverMode = process.argv.includes('--failover');
const failedNodePort = 13002;
const survivingNodePort = 13004;
const wsPorts = failoverMode ? [failedNodePort, survivingNodePort] : [failedNodePort];
const hotRoomSize = failoverMode ? 100 : 80;
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  TEMP: process.env.TEMP,
  TMP: process.env.TMP,
  NODE_ENV: 'production',
  ENV_FILE: envFile,
  ENV_TARGET: 'local',
  DATABASE_URL: dbUrl,
  REDIS_URL: 'redis://127.0.0.1:16379',
  JWT_SECRET: secret,
  GATEWAY_INTERNAL_SECRET: 'local-benchmark-gateway',
  PRAMAAN_CLIENT_ID: 'benchmark',
  PRAMAAN_CLIENT_SECRET: 'benchmark',
  PRAMAAN_SERVER_URL: 'http://127.0.0.1:13999',
  CALLBACK_URL: base + '/api/v1/auth/pramaan/callback',
  WEB_APP_URL: origin,
  API_GATEWAY_URL: base,
  API_SERVICE_URL: 'http://127.0.0.1:13001',
  WS_SERVICE_URLS: wsPorts.map((port) => `ws://127.0.0.1:${port}`).join(','),
  ACCESS_TOKEN_COOKIE_NAME: 'accessToken',
};
const services = [
  ['api-service', 13001],
  ...wsPorts.map((port) => ['ws-service', port]),
  ['api-gateway', 13005],
];
const children = [];
const containers = [];
let recentLogs = '';
const stamp = 'openload-' + randomUUID().slice(0, 8) + '-';
const sockets = [];
let cleanedUp = false;
const messages = new Map();
function checkPort(port) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', (error) =>
      reject(new Error(`Benchmark port ${port} is unavailable: ${error.code}`)),
    );
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}

function command(program, args, options) {
  const result = spawnSync(program, args, {
    cwd: root,
    stdio: 'inherit',
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${program} exited with status ${result.status}`);
}

function launchDocker(label, args) {
  const container = `openspace-bench-${label}-${stamp.slice('openload-'.length, -1)}`;
  command('docker', ['run', '--detach', '--name', container, ...args]);
  containers.push(container);
  return container;
}

async function setup() {
  await Promise.all([15432, 16379, ...services.map(([, port]) => port)].map(checkPort));
  const postgres = launchDocker('postgres', [
    '-p',
    '127.0.0.1:15432:5432',
    '-e',
    `POSTGRES_PASSWORD=${databasePassword}`,
    '-e',
    'POSTGRES_DB=openspace_benchmark',
    'postgres:16-alpine',
  ]);
  launchDocker('redis', ['-p', '127.0.0.1:16379:6379', 'redis:7-alpine']);
  const ready = await waitFor(
    () =>
      spawnSync(
        'docker',
        ['exec', postgres, 'pg_isready', '-U', 'postgres', '-d', 'openspace_benchmark', '-h', '127.0.0.1'],
        { stdio: 'ignore' },
      ).status === 0,
    15000,
  );
  if (!ready) throw new Error('Benchmark PostgreSQL did not become ready');

  const packageOptions = {
    shell: process.platform === 'win32',
    env: { ...process.env, DATABASE_URL: dbUrl },
  };
  command('pnpm', ['--filter', '@repo/db', 'db:prod:migrate'], packageOptions);
  command('pnpm', ['--filter', '@repo/db', 'db:generate'], packageOptions);
  command('pnpm', ['exec', 'turbo', 'run', 'build', '--filter=!web2.0', '--ui=stream'], packageOptions);

  for (const [app, port] of services) {
    const child = spawn(process.execPath, [`apps/${app}/dist/index.js`], {
      cwd: root,
      env: { ...env, PORT: String(port), INSTANCE_NAME: `local-bench-${port}` },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(child);
    const append = (chunk) => {
      recentLogs = (recentLogs + app + ' ' + chunk.toString()).slice(-9000);
    };
    child.on('error', append);
    child.stdout.on('data', append);
    child.stderr.on('data', append);
  }
}

function cleanUp() {
  if (cleanedUp) return;
  cleanedUp = true;
  for (const socket of sockets) socket.terminate();
  for (const child of children) child.kill();
  if (containers.length) {
    try {
      command('docker', ['rm', '--force', '--volumes', ...containers]);
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
  fs.rmSync(envFile, { force: true });
  fs.rmdirSync(fixtureDir);
}

process.once('SIGINT', () => {
  cleanUp();
  process.exit(130);
});

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
function createCookie(user) {
  const input =
    b64({ alg: 'HS256', typ: 'JWT' }) +
    '.' +
    b64({
      sub: user.id,
      username: user.username,
      email: user.email,
      exp: Math.floor(Date.now() / 1000) + 300,
    });
  return 'accessToken=' + input + '.' + createHmac('sha256', secret).update(input).digest('base64url');
}
async function api(cookie, endpoint, body) {
  const response = await fetch(base + '/api/v1' + endpoint, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  return {
    status: response.status,
    payload: await response.json(),
    quota: response.headers.get('x-ratelimit-remaining'),
  };
}
async function waitFor(check, timeout) {
  const deadline = performance.now() + timeout;
  while (performance.now() < deadline) {
    if (await check()) return true;
    await sleep(25);
  }
  return false;
}
async function connect(person, index) {
  const issued = await api(person.cookie, '/users/ws-ticket', {});
  if (issued.status !== 200) throw new Error('Ticket endpoint returned ' + issued.status);
  const socket = new WebSocket('ws://127.0.0.1:13005/ws?ticket=' + issued.payload.ticket, {
    origin,
    handshakeTimeout: 5000,
  });
  sockets.push(socket);
  socket.on('error', (error) => {
    recentLogs = (recentLogs + '\nWebSocket ' + error.message).slice(-9000);
  });
  socket.on('message', (raw) => {
    const event = JSON.parse(raw.toString());
    if (event.type !== 'chat_message') return;
    const entry = messages.get(event.payload.text);
    if (!entry) return;
    if (!entry.recipients.has(index) || event.payload.roomId !== entry.roomId) {
      entry.unexpected++;
      return;
    }
    if (entry.received.has(index)) {
      entry.duplicates++;
      return;
    }
    entry.received.set(index, { id: event.payload.id, latency: performance.now() - entry.started });
  });
  await once(socket, 'open');
  return socket;
}
async function send(person, room, recipients, text, scheduled) {
  const started = performance.now();
  const sample = {
    roomId: room.id,
    started,
    scheduleLag: Math.max(0, started - scheduled),
    recipients,
    received: new Map(),
    unexpected: 0,
    duplicates: 0,
    status: 'network',
  };
  messages.set(text, sample);
  try {
    const response = await api(person.cookie, '/chat/messages', { roomId: room.id, text, type: 'TEXT' });
    sample.http = performance.now() - started;
    sample.status = response.status;
    sample.id = response.payload.data?.message?.id;
    sample.quota = response.quota;
  } catch (error) {
    sample.failure = error.message;
  }
  return sample;
}
function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(2));
}
async function stage(name, rate, seconds, destination) {
  const scheduledStart = performance.now() + 150;
  const jobs = Array.from({ length: rate * seconds }, async (_, index) => {
    const deadline = scheduledStart + (index * 1000) / rate;
    await sleep(deadline - performance.now());
    const { person, room, recipients } = destination(index);
    return send(person, room, recipients, stamp + name + '-' + index, deadline);
  });
  const samples = await Promise.all(jobs);
  await waitFor(() => samples.every((s) => s.status !== 201 || s.received.size === s.recipients.size), 5000);
  const accepted = samples.filter((s) => s.status === 201);
  const deliveries = accepted.flatMap((s) => [...s.received.values()].map((d) => d.latency));
  const complete = accepted.filter((s) => s.received.size === s.recipients.size);
  const statusCounts = {};
  for (const sample of samples) statusCounts[sample.status] = (statusCounts[sample.status] ?? 0) + 1;
  const result = {
    scenario: name,
    duration_s: seconds,
    offered_rate_msg_s: rate,
    statuses: statusCounts,
    accepted_rate_msg_s: accepted.length / seconds,
    expected_deliveries: accepted.reduce((n, s) => n + s.recipients.size, 0),
    delivered: deliveries.length,
    fully_delivered_messages: complete.length,
    unexpected: samples.reduce((n, s) => n + s.unexpected, 0),
    duplicates: samples.reduce((n, s) => n + s.duplicates, 0),
    delivery_id_mismatch: accepted.reduce(
      (n, s) => n + [...s.received.values()].filter((d) => d.id !== s.id).length,
      0,
    ),
    p95_http_ms: percentile(
      accepted.map((s) => s.http),
      0.95,
    ),
    p95_websocket_delivery_ms: percentile(deliveries, 0.95),
    p99_websocket_delivery_ms: percentile(deliveries, 0.99),
    p95_last_recipient_ms: percentile(
      complete.map((s) => Math.max(...[...s.received.values()].map((d) => d.latency))),
      0.95,
    ),
    p95_generator_lag_ms: percentile(
      samples.map((s) => s.scheduleLag),
      0.95,
    ),
    open_sockets_after_stage: sockets.filter((s) => s.readyState === WebSocket.OPEN).length,
    remaining_gateway_chat_quota: samples.at(-1).quota,
  };
  console.log(JSON.stringify(result));
  return { accepted, result };
}

async function reconnect(person, index) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    // Mirror the browser client's 2s, 4s, 8s, then capped retry delay.
    await sleep(Math.min(1000 * 2 ** attempt, 10000));
    try {
      const socket = await connect(person, index);
      return { index, openedAt: performance.now(), socket, attempt };
    } catch {
      // Each attempt requests a fresh WebSocket ticket.
    }
  }
  return { index, attempt: 4 };
}

async function runFailover(db, clients, room, recipients, initialSockets) {
  const recoveries = [];
  const interrupted = new Set();
  let failureAt;
  let earlyDisconnects = 0;
  initialSockets.forEach((socket, index) => {
    socket.once('close', (code) => {
      if (cleanedUp) return;
      if (failureAt === undefined || code === 1000) {
        earlyDisconnects++;
        return;
      }
      interrupted.add(index);
      recoveries.push(reconnect(clients[index], index));
    });
  });

  const rate = 5;
  const seconds = 20;
  const workload = stage('during-failover', rate, seconds, (index) => ({
    room,
    recipients,
    person: clients[index % clients.length],
  }));
  await sleep(3150);
  const victim = children[services.findIndex(([, port]) => port === failedNodePort)];
  if (earlyDisconnects || !victim || victim.exitCode !== null || victim.signalCode !== null) {
    throw new Error('Both WebSocket nodes and the initial sockets must be active before the forced stop');
  }
  failureAt = performance.now();
  if (!victim.kill('SIGKILL')) throw new Error('Could not stop the benchmark WebSocket node');
  await once(victim, 'exit');
  console.log('Stopped one benchmark WebSocket node while message writes continued.');

  const { accepted, result } = await workload;
  const restored = (await Promise.all(recoveries)).filter((entry) => entry.socket);
  const liveDelays = restored.flatMap(({ index, openedAt }) => {
    const arrivals = accepted
      .filter((sample) => sample.started >= openedAt && sample.received.has(index))
      .map((sample) => sample.started + sample.received.get(index).latency);
    return arrivals.length ? [Math.min(...arrivals) - failureAt] : [];
  });
  const missingByClient = await Promise.all(
    [...interrupted].map(async (index) => {
      const missed = accepted.filter((sample) => !sample.received.has(index));
      const { status, payload } = await api(
        clients[index].cookie,
        `/chat/rooms/${room.id}/messages?limit=100`,
      );
      const historyIds = new Set(status === 200 ? payload.data.messages.map(({ id }) => id) : []);
      return { missed, recovered: missed.filter(({ id }) => historyIds.has(id)).length, status };
    }),
  );
  const missing = missingByClient.reduce((total, client) => total + client.missed.length, 0);
  const recovered = missingByClient.reduce((total, client) => total + client.recovered, 0);
  const persisted = await db.chatMessage.count({ where: { id: { in: accepted.map(({ id }) => id) } } });
  const unexpectedSurvivorGaps = accepted.reduce(
    (total, sample) =>
      total +
      [...recipients].filter((index) => !interrupted.has(index) && !sample.received.has(index)).length,
    0,
  );
  console.log(
    JSON.stringify({
      scenario: 'failover-recovery',
      affected_clients: interrupted.size,
      surviving_clients: initialSockets.length - interrupted.size,
      reconnected_clients: restored.length,
      resumed_live_delivery: liveDelays.length,
      recovered_on_first_attempt: restored.filter(({ attempt }) => attempt === 1).length,
      p95_reconnect_ms: percentile(
        restored.map(({ openedAt }) => openedAt - failureAt),
        0.95,
      ),
      p95_resumed_live_delivery_ms: percentile(liveDelays, 0.95),
      accepted_messages: accepted.length,
      persisted_messages: persisted,
      missed_live_deliveries_for_affected_clients: missing,
      recoverable_via_history: recovered,
      survivor_delivery_gaps: unexpectedSurvivorGaps,
    }),
  );
  if (
    interrupted.size === 0 ||
    interrupted.size === initialSockets.length ||
    restored.length !== interrupted.size ||
    liveDelays.length !== interrupted.size ||
    accepted.length !== rate * seconds ||
    persisted !== accepted.length ||
    missing !== recovered ||
    missingByClient.some(({ status }) => status !== 200) ||
    unexpectedSurvivorGaps !== 0 ||
    result.unexpected !== 0 ||
    result.duplicates !== 0 ||
    result.delivery_id_mismatch !== 0
  ) {
    throw new Error('One or more failover correctness checks failed; see the measured results above.');
  }
}
(async () => {
  let db;
  try {
    await setup();
    Object.assign(process.env, env);
    db = (await import('../packages/db/dist/src/index.js')).prisma;
    await Promise.all(
      services.map(async ([app, port]) => {
        if (
          !(await waitFor(async () => {
            try {
              return (
                await fetch('http://127.0.0.1:' + port + '/ready', { signal: AbortSignal.timeout(750) })
              ).ok;
            } catch {
              return false;
            }
          }, 9000))
        )
          throw new Error(app + ' not ready');
      }),
    );
    const people = Array.from({ length: 100 }, (_, i) => ({
      id: randomUUID(),
      username: stamp.replaceAll('-', '') + i,
      email: stamp + i + '@example.test',
    }));
    const rooms = Array.from({ length: 11 }, (_, i) => ({
      id: randomUUID(),
      type: 'GROUP',
      name: 'Load fixture ' + i,
      isPrivate: true,
      updatedAt: new Date(),
    }));
    await db.user.createMany({ data: people });
    await db.chatRoom.createMany({ data: rooms });
    const members = people.flatMap((person, index) =>
      [Math.floor(index / 10), ...(index < hotRoomSize ? [10] : [])].map((room) => ({
        id: randomUUID(),
        userId: person.id,
        roomId: rooms[room].id,
      })),
    );
    await db.chatRoomMember.createMany({ data: members });
    const clients = people.map((person) => ({ ...person, cookie: createCookie(person) }));
    const initialSockets = [];
    for (let i = 0; i < clients.length; i += 10)
      initialSockets.push(
        ...(await Promise.all(clients.slice(i, i + 10).map((person, j) => connect(person, i + j)))),
      );
    const recipients = rooms.map(
      (_, i) =>
        new Set(
          i === 10 ?
            Array.from({ length: hotRoomSize }, (_, j) => j)
          : Array.from({ length: 10 }, (_, j) => i * 10 + j),
        ),
    );
    console.log(
      JSON.stringify({
        node: process.version,
        host: process.platform,
        cpu: os.cpus()[0]?.model,
        logical_cpus: os.cpus().length,
        memory_gib: Number((os.totalmem() / 2 ** 30).toFixed(1)),
        open_sockets: sockets.filter((s) => s.readyState === WebSocket.OPEN).length,
      }),
    );
    await sleep(600);
    const warm = await Promise.all(
      rooms.map((room, i) =>
        send(clients[(i % 10) * 10], room, recipients[i], stamp + 'warm-' + i, performance.now()),
      ),
    );
    if (
      !(await waitFor(
        () => warm.every((s) => s.status === 201 && s.received.size === s.recipients.size),
        5000,
      ))
    )
      throw new Error('Warm-up did not reach all room members');
    if (failoverMode) {
      await runFailover(db, clients, rooms[10], recipients[10], initialSockets);
      return;
    }
    const distributed = await stage('distributed', 10, 10, (index) => {
      const roomIndex = index % 10;
      return {
        room: rooms[roomIndex],
        person: clients[roomIndex * 10 + (Math.floor(index / 10) % 10)],
        recipients: recipients[roomIndex],
      };
    });
    const hot = await stage('hot-room', 20, 20, (index) => ({
      room: rooms[10],
      person: clients[index % 80],
      recipients: recipients[10],
    }));
    const expected = new Set([...distributed.accepted, ...hot.accepted].map((s) => s.id));
    const persisted = await db.chatMessage.findMany({
      where: { id: { in: [...expected] } },
      select: { id: true },
    });
    console.log(
      JSON.stringify({
        measured_sent: 500,
        persisted: persisted.length,
        http_accepted: expected.size,
        persisted_id_match: persisted.length === expected.size,
      }),
    );
    const allDelivered = [distributed, hot].every(
      ({ result }) =>
        result.delivered === result.expected_deliveries &&
        result.duplicates === 0 &&
        result.unexpected === 0 &&
        result.delivery_id_mismatch === 0 &&
        result.open_sockets_after_stage === 100,
    );
    if (expected.size !== 500 || persisted.length !== 500 || !allDelivered) {
      throw new Error('Benchmark correctness checks failed; review the results above.');
    }
  } catch (error) {
    console.error(error);
    console.error(recentLogs);
    process.exitCode = 1;
  } finally {
    try {
      if (db) await db.$disconnect();
    } finally {
      cleanUp();
    }
  }
})();
