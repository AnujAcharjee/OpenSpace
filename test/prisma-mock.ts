type Data = Record<string, unknown>;
type Spy = (...args: any[]) => any;
type Model = Record<string, Spy>;
type Predicate = Data;
type Callback = (...args: any[]) => unknown;

export function and(...parts: Predicate[]): Predicate {
  return parts.length ? { AND: parts } : {};
}

export function or(...parts: Predicate[]): Predicate {
  return { OR: parts };
}

export function not(part: Predicate): Predicate {
  return { NOT: part };
}

function fields(): Record<string, any> {
  return new Proxy(
    {},
    {
      get: (_, field: string) =>
        new Proxy(
          {},
          {
            get: (_, operator: string) => (value: unknown) => {
              switch (operator) {
                case 'asc':
                case 'desc':
                  return { [field]: operator };
                case 'eq':
                  return { [field]: value };
                case 'neq':
                  return { [field]: { not: value } };
                case 'some':
                  return { [field]: { some: (value as Callback)(fields()) } };
                case 'ilike':
                  return { [field]: { contains: String(value).slice(1, -1), mode: 'insensitive' } };
                default:
                  return { [field]: { [operator]: value } };
              }
            },
          },
        ),
    },
  );
}

function normalizeData(value: Data): Data {
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      typeof entry === 'function' ? entry({ create: (data: unknown) => ({ create: data }) }) : entry,
    ]),
  );
}

function mergePredicate(left: Data, right: Data): Data {
  const flat = (value: Data): Data =>
    (
      Array.isArray(value.AND) &&
      value.AND.every((part: Data) => Object.keys(part).length === 1 && !('AND' in part))
    ) ?
      Object.assign({}, ...value.AND)
    : value;
  return { ...left, ...flat(right) };
}

const rawHelpers = {
  fns: {
    raw: (_strings: TemplateStringsArray, topic: string) => ({
      returns: () => ({ topics: { has: topic } }),
    }),
  },
};

// Keep controller expectations expressed as plain filters and projections while
// exercising the new Prisma query chains through their terminal methods.
function collection(model: Model, table: string, shape: Data = {}, unique = false) {
  const next = (change: Data, exact = unique) => collection(model, table, { ...shape, ...change }, exact);
  const run = (name: string, args: Data = shape) => {
    const operation = model[name];
    if (!operation) throw new Error(`Missing ${table}.${name} mock`);
    return operation(args);
  };
  function projection(name: string, callback?: Callback) {
    const returned = callback?.(collection({}, name));
    const details = returned && typeof returned === 'object' ? (returned as Record<string, any>) : {};
    const selectedFields = shape.select as Data | undefined;
    if (details.combined) {
      const recent = details.combined.recent?.shape ?? {};
      return next({
        include: { ...(shape.include as Data), _count: { select: { [name]: true } }, [name]: recent },
      });
    }
    const key = selectedFields ? 'select' : 'include';
    return next({ [key]: { ...(shape[key] as Data), [name]: details.shape ?? true } });
  }
  const normalizeRow = (row: any): any => {
    if (row == null) return row;
    if (table === 'ChatRoom' && row._count?.members != null && Array.isArray(row.members)) {
      return { ...row, members: { recent: row.members, total: row._count.members } };
    }
    if (table === 'User' && Array.isArray(row.memberships)) {
      return {
        ...row,
        memberships: row.memberships.map((member: any) => {
          const room = member.chatRoom;
          return room && Array.isArray(room.members) ?
              {
                ...member,
                chatRoom: {
                  ...room,
                  members: { recent: room.members, total: room._count?.members ?? room.members.length },
                },
              }
            : member;
        }),
      };
    }
    return row;
  };
  return {
    shape,
    where(value: Data | Callback) {
      const condition = typeof value === 'function' ? (value(fields(), rawHelpers) as Data) : value;
      return next({ where: mergePredicate((shape.where as Data) ?? {}, condition) });
    },
    whereUnique(value: Data) {
      return next({ where: value }, true);
    },
    select(...keys: string[]) {
      return next({ select: Object.fromEntries(keys.map((key) => [key, true])) });
    },
    include: projection,
    orderBy(sort: Callback | Callback[]) {
      return next({ orderBy: Array.isArray(sort) ? sort.map((item) => item(fields())) : sort(fields()) });
    },
    limit: (take: number) => next({ take }),
    offset: (skip: number) => next({ skip }),
    combine: (combined: Data) => ({ combined }),
    count: () => 'count',
    async first() {
      const criteria = shape.where as Data;
      const compound = table === 'ChatRoomMember' && criteria && 'roomId' in criteria && 'userId' in criteria;
      const deduplication = table === 'ChatMessage' && criteria && 'clientMessageId' in criteria;
      const args =
        compound ? { ...shape, where: { roomId_userId: criteria } }
        : deduplication ? { ...shape, where: { roomId_userId_clientMessageId: criteria } }
        : shape;
      const method =
        (unique || compound || deduplication || !model.findFirst) && model.findUnique ?
          'findUnique'
        : 'findFirst';
      return normalizeRow(await run(method, args));
    },
    async all() {
      const rows = await run('findMany');
      if (!(shape.include as Data | undefined)?._count) return rows;
      return rows.map(normalizeRow);
    },
    async aggregate() {
      return { count: await run('count', { where: shape.where }) };
    },
    create: (data: Data) => run('create', { ...shape, data: normalizeData(data) }),
    createAndCount: async (data: Data[], options?: { onConflict: 'skip' }) => {
      const result = await run('createMany', { ...shape, data, ...(options && { skipDuplicates: true }) });
      return result?.count;
    },
    updateFirst: (data: Data) => run('update', { ...shape, data }),
    deleteFirst: () => run('delete'),
  };
}

export function mockPrisma8(models: Record<string, Model | Spy>) {
  const tables = Object.fromEntries(
    Object.entries(models)
      .filter(([, value]) => typeof value !== 'function')
      .map(([name, model]) => {
        const table = name[0]!.toUpperCase() + name.slice(1);
        return [table, collection(model as Model, table)];
      }),
  );
  return {
    orm: { public: tables },
    raw: { sql: () => ({ returnsRow: () => ({ build: () => 'select-1' }) }) },
    query: models.$queryRaw,
    close: models.$disconnect,
    transaction: models.$transaction,
  };
}

export function isUniqueViolation(error: unknown) {
  return error instanceof Error && 'sqlState' in error && error.sqlState === '23505';
}
