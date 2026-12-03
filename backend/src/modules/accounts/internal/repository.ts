import { and, asc, eq, gt, inArray, lt } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { MembershipRole } from '../../../platform/auth-context.js';
import {
  type MembershipRow,
  memberships,
  type SessionRow,
  sessions,
  type UserRow,
  users,
} from './schema.js';

export class DuplicateUserError extends Error {
  constructor() {
    super('A user with this email already exists');
    this.name = 'DuplicateUserError';
  }
}

export interface NewUserRecord {
  email: string;
  emailNormalized: string;
  name: string;
  passwordHash: string;
}

export interface NewSessionRecord {
  userId: string;
  tokenHash: string;
  activeClientId: string;
  expiresAt: Date;
  ip?: string | null;
  userAgent?: string | null;
}

export interface AccountsRepository {
  createUser(input: NewUserRecord): Promise<UserRow>;
  findUserById(id: string): Promise<UserRow | null>;
  findUserByEmailNormalized(emailNormalized: string): Promise<UserRow | null>;
  deleteUser(id: string): Promise<void>;

  createSession(input: NewSessionRecord): Promise<SessionRow>;
  findLiveSessionByTokenHash(tokenHash: string, now: Date): Promise<SessionRow | null>;
  touchSession(id: string, staleBefore: Date, now: Date): Promise<void>;
  deleteSessionByTokenHash(tokenHash: string): Promise<void>;
  setActiveClient(sessionId: string, clientId: string): Promise<void>;

  createMembership(userId: string, clientId: string, role: MembershipRole): Promise<MembershipRow>;
  findMembership(userId: string, clientId: string): Promise<MembershipRow | null>;
  listMembershipsByUser(userId: string): Promise<MembershipRow[]>;
  listMembershipsByUsers(userIds: string[]): Promise<MembershipRow[]>;
}

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;

  for (let depth = 0; depth < 5; depth += 1) {
    if (typeof current !== 'object' || current === null) {
      return false;
    }

    const candidate = current as { code?: unknown; cause?: unknown };

    if (candidate.code === '23505') {
      return true;
    }

    current = candidate.cause;
  }

  return false;
}

export class DrizzleAccountsRepository implements AccountsRepository {
  constructor(private readonly db: NodePgDatabase) {}

  async createUser(input: NewUserRecord): Promise<UserRow> {
    try {
      const rows = await this.db.insert(users).values(input).returning();
      const row = rows[0];

      if (!row) {
        throw new Error('Insert into users returned no rows');
      }

      return row;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DuplicateUserError();
      }
      throw error;
    }
  }

  async findUserById(id: string): Promise<UserRow | null> {
    const rows = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return rows[0] ?? null;
  }

  async findUserByEmailNormalized(emailNormalized: string): Promise<UserRow | null> {
    const rows = await this.db
      .select()
      .from(users)
      .where(eq(users.emailNormalized, emailNormalized))
      .limit(1);

    return rows[0] ?? null;
  }

  async deleteUser(id: string): Promise<void> {
    await this.db.delete(users).where(eq(users.id, id));
  }

  async createSession(input: NewSessionRecord): Promise<SessionRow> {
    const rows = await this.db
      .insert(sessions)
      .values({
        userId: input.userId,
        tokenHash: input.tokenHash,
        activeClientId: input.activeClientId,
        expiresAt: input.expiresAt,
        ...(input.ip !== undefined ? { ip: input.ip } : {}),
        ...(input.userAgent !== undefined ? { userAgent: input.userAgent } : {}),
      })
      .returning();

    const row = rows[0];

    if (!row) {
      throw new Error('Insert into sessions returned no rows');
    }

    return row;
  }

  async findLiveSessionByTokenHash(tokenHash: string, now: Date): Promise<SessionRow | null> {
    const rows = await this.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
      .limit(1);

    return rows[0] ?? null;
  }

  /** One write per minute at most: only updates a row that has gone stale. */
  async touchSession(id: string, staleBefore: Date, now: Date): Promise<void> {
    await this.db
      .update(sessions)
      .set({ lastUsedAt: now })
      .where(and(eq(sessions.id, id), lt(sessions.lastUsedAt, staleBefore)));
  }

  async deleteSessionByTokenHash(tokenHash: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  }

  async setActiveClient(sessionId: string, clientId: string): Promise<void> {
    await this.db
      .update(sessions)
      .set({ activeClientId: clientId, lastUsedAt: new Date() })
      .where(eq(sessions.id, sessionId));
  }

  async createMembership(
    userId: string,
    clientId: string,
    role: MembershipRole,
  ): Promise<MembershipRow> {
    const rows = await this.db.insert(memberships).values({ userId, clientId, role }).returning();
    const row = rows[0];

    if (!row) {
      throw new Error('Insert into memberships returned no rows');
    }

    return row;
  }

  async findMembership(userId: string, clientId: string): Promise<MembershipRow | null> {
    const rows = await this.db
      .select()
      .from(memberships)
      .where(and(eq(memberships.userId, userId), eq(memberships.clientId, clientId)))
      .limit(1);

    return rows[0] ?? null;
  }

  async listMembershipsByUser(userId: string): Promise<MembershipRow[]> {
    return this.db
      .select()
      .from(memberships)
      .where(eq(memberships.userId, userId))
      .orderBy(asc(memberships.createdAt));
  }

  async listMembershipsByUsers(userIds: string[]): Promise<MembershipRow[]> {
    if (userIds.length === 0) {
      return [];
    }

    return this.db.select().from(memberships).where(inArray(memberships.userId, userIds));
  }
}
