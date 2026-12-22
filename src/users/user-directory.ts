export interface Membership {
  orgId: string;
  orgName: string;
  role: string;
  active: boolean;
}

export interface User {
  id: string;
  name: string;
  /** Normalised phone numbers (+234...) and lower-case emails. */
  identifiers: string[];
  memberships: Membership[];
}

/**
 * Where users live. The service only needs these two lookups, so it can sit
 * in front of any database: implement this interface over Postgres, Mongo
 * or an existing user API.
 */
export interface UserDirectory {
  findByIdentifier(identifier: string): Promise<User | null>;
  findById(id: string): Promise<User | null>;
}

export const USER_DIRECTORY = Symbol("USER_DIRECTORY");

/** In-memory directory for the demo and tests. */
export class InMemoryUserDirectory implements UserDirectory {
  private readonly byIdentifier = new Map<string, User>();
  private readonly byId = new Map<string, User>();

  constructor(users: User[]) {
    for (const u of users) {
      this.byId.set(u.id, u);
      for (const i of u.identifiers) this.byIdentifier.set(i, u);
    }
  }

  async findByIdentifier(identifier: string) {
    return this.byIdentifier.get(identifier) ?? null;
  }

  async findById(id: string) {
    return this.byId.get(id) ?? null;
  }
}

/** Demo data: Ada works at two organisations, so she is asked to pick one. */
export const DEMO_USERS: User[] = [
  {
    id: "usr_ada",
    name: "Ada Okafor",
    identifiers: ["+2348010000001", "ada@example.com"],
    memberships: [
      { orgId: "org_north", orgName: "Northfield Academy", role: "teacher", active: true },
      { orgId: "org_lake", orgName: "Lakeside College", role: "teacher", active: true },
    ],
  },
  {
    id: "usr_tunde",
    name: "Tunde Bello",
    identifiers: ["+2348010000002"],
    memberships: [{ orgId: "org_north", orgName: "Northfield Academy", role: "admin", active: true }],
  },
];

/** Synthetic users for load tests: +2349000000000, +2349000000001, ... Never enabled in production (see config). */
export function syntheticUsers(count: number): User[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `usr_load_${i}`,
    name: `Load User ${i}`,
    identifiers: [`+234900${String(i).padStart(7, "0")}`],
    memberships: [{ orgId: "org_load", orgName: "Load Test School", role: "parent", active: true }],
  }));
}
