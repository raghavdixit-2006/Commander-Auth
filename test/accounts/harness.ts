import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { vi } from 'vitest';
import type { OAuthConfig } from '../../src/modules/accounts/internal/oauth.js';
import type {
  AccountsRepository,
  NewOAuthAccountRecord,
  NewPendingSignupRecord,
  NewSessionRecord,
  NewUserRecord,
} from '../../src/modules/accounts/internal/repository.js';
import { DuplicateUserError } from '../../src/modules/accounts/internal/repository.js';
import { registerAccountsRoutes } from '../../src/modules/accounts/internal/routes.js';
import type {
  MembershipRow,
  OAuthAccountRow,
  OAuthProvider,
  PendingSignupRow,
  SessionRow,
  UserRow,
} from '../../src/modules/accounts/internal/schema.js';
import {
  AccountsService,
  type OrganizationSummary,
} from '../../src/modules/accounts/internal/service.js';
import type { MembershipRole } from '../../src/platform/auth-context.js';
import { registerErrorHandlers } from '../../src/platform/errors.js';

export interface SentEmail {
  email: string;
  code: string;
  expiresAt: Date;
}

export interface FakeAccountsStore {
  users: Map<string, UserRow>;
  oauthAccounts: OAuthAccountRow[];
  pendingSignups: Map<string, PendingSignupRow>;
  sessions: Map<string, SessionRow>;
  memberships: MembershipRow[];
  organizations: Map<string, OrganizationSummary>;
  defaultProjectsCreated: string[];
  sentEmails: SentEmail[];
}

export function createFakeAccountsRepository(store: FakeAccountsStore): AccountsRepository {
  return {
    async createUser(input: NewUserRecord): Promise<UserRow> {
      for (const existing of store.users.values()) {
        if (existing.emailNormalized === input.emailNormalized) {
          throw new DuplicateUserError();
        }
      }

      const now = new Date();
      const row: UserRow = {
        id: randomUUID(),
        email: input.email,
        emailNormalized: input.emailNormalized,
        name: input.name,
        passwordHash: input.passwordHash,
        emailVerifiedAt: input.emailVerifiedAt ?? null,
        createdAt: now,
        updatedAt: now,
      };
      store.users.set(row.id, row);
      return row;
    },

    async findUserById(id: string): Promise<UserRow | null> {
      return store.users.get(id) ?? null;
    },

    async findUserByEmailNormalized(emailNormalized: string): Promise<UserRow | null> {
      for (const user of store.users.values()) {
        if (user.emailNormalized === emailNormalized) {
          return user;
        }
      }

      return null;
    },

    async markEmailVerified(id: string, verifiedAt: Date): Promise<void> {
      const user = store.users.get(id);

      if (user) {
        user.emailVerifiedAt = verifiedAt;
        user.updatedAt = verifiedAt;
      }
    },

    async deleteUser(id: string): Promise<void> {
      store.users.delete(id);
    },

    async findOAuthAccount(
      provider: OAuthProvider,
      providerUserId: string,
    ): Promise<OAuthAccountRow | null> {
      return (
        store.oauthAccounts.find(
          (row) => row.provider === provider && row.providerUserId === providerUserId,
        ) ?? null
      );
    },

    async createOAuthAccount(input: NewOAuthAccountRecord): Promise<OAuthAccountRow> {
      const existing = store.oauthAccounts.find(
        (row) => row.provider === input.provider && row.providerUserId === input.providerUserId,
      );

      if (existing) {
        return existing;
      }

      const now = new Date();
      const row: OAuthAccountRow = {
        id: randomUUID(),
        userId: input.userId,
        provider: input.provider,
        providerUserId: input.providerUserId,
        email: input.email,
        createdAt: now,
        updatedAt: now,
      };
      store.oauthAccounts.push(row);
      return row;
    },

    async replacePendingSignup(input: NewPendingSignupRecord): Promise<PendingSignupRow> {
      for (const [id, existing] of store.pendingSignups.entries()) {
        if (existing.emailNormalized === input.emailNormalized && existing.verifiedAt === null) {
          store.pendingSignups.delete(id);
        }
      }

      const row: PendingSignupRow = {
        id: input.id,
        email: input.email,
        emailNormalized: input.emailNormalized,
        name: input.name,
        companyName: input.companyName,
        passwordHash: input.passwordHash,
        codeHash: input.codeHash,
        attempts: 0,
        maxAttempts: input.maxAttempts,
        resendCount: 0,
        lastSentAt: input.lastSentAt,
        expiresAt: input.expiresAt,
        verifiedAt: null,
        createdAt: input.lastSentAt,
        updatedAt: input.lastSentAt,
      };
      store.pendingSignups.set(row.id, row);
      return { ...row };
    },

    async findPendingSignupById(id: string): Promise<PendingSignupRow | null> {
      const row = store.pendingSignups.get(id);
      return row ? { ...row } : null;
    },

    async incrementPendingSignupAttempt(id: string, now: Date): Promise<PendingSignupRow | null> {
      const row = store.pendingSignups.get(id);

      if (!row || row.verifiedAt !== null || row.attempts >= row.maxAttempts) {
        return null;
      }

      row.attempts += 1;
      row.updatedAt = now;
      return { ...row };
    },

    async rotatePendingSignupCode(input: {
      id: string;
      codeHash: string;
      lastSentAt: Date;
      expiresAt: Date;
      maxResends: number;
    }): Promise<PendingSignupRow | null> {
      const row = store.pendingSignups.get(input.id);

      if (
        !row ||
        row.verifiedAt !== null ||
        row.expiresAt.getTime() <= input.lastSentAt.getTime() ||
        row.resendCount >= input.maxResends
      ) {
        return null;
      }

      row.codeHash = input.codeHash;
      row.attempts = 0;
      row.resendCount += 1;
      row.lastSentAt = input.lastSentAt;
      row.expiresAt = input.expiresAt;
      row.updatedAt = input.lastSentAt;
      return { ...row };
    },

    async consumePendingSignup(id: string, now: Date): Promise<PendingSignupRow | null> {
      const row = store.pendingSignups.get(id);

      if (!row || row.verifiedAt !== null || row.expiresAt.getTime() <= now.getTime()) {
        return null;
      }

      row.verifiedAt = now;
      row.updatedAt = now;
      return { ...row };
    },

    async deletePendingSignup(id: string): Promise<void> {
      store.pendingSignups.delete(id);
    },

    async createSession(input: NewSessionRecord): Promise<SessionRow> {
      const now = new Date();
      const row: SessionRow = {
        id: randomUUID(),
        userId: input.userId,
        tokenHash: input.tokenHash,
        activeClientId: input.activeClientId,
        expiresAt: input.expiresAt,
        lastUsedAt: now,
        ip: input.ip ?? null,
        userAgent: input.userAgent ?? null,
        createdAt: now,
      };
      store.sessions.set(row.id, row);
      return row;
    },

    async findLiveSessionByTokenHash(tokenHash: string, now: Date): Promise<SessionRow | null> {
      for (const session of store.sessions.values()) {
        if (session.tokenHash === tokenHash && session.expiresAt.getTime() > now.getTime()) {
          return session;
        }
      }

      return null;
    },

    async touchSession(id: string, staleBefore: Date, now: Date): Promise<void> {
      const session = store.sessions.get(id);

      if (session && session.lastUsedAt.getTime() < staleBefore.getTime()) {
        session.lastUsedAt = now;
      }
    },

    async deleteSessionByTokenHash(tokenHash: string): Promise<void> {
      for (const [id, session] of store.sessions.entries()) {
        if (session.tokenHash === tokenHash) {
          store.sessions.delete(id);
        }
      }
    },

    async setActiveClient(sessionId: string, clientId: string): Promise<void> {
      const session = store.sessions.get(sessionId);

      if (session) {
        session.activeClientId = clientId;
      }
    },

    async createMembership(
      userId: string,
      clientId: string,
      role: MembershipRole,
    ): Promise<MembershipRow> {
      const row: MembershipRow = {
        userId,
        clientId,
        role,
        createdAt: new Date(),
      };
      store.memberships.push(row);
      return row;
    },

    async findMembership(userId: string, clientId: string): Promise<MembershipRow | null> {
      return (
        store.memberships.find((row) => row.userId === userId && row.clientId === clientId) ?? null
      );
    },

    async listMembershipsByUser(userId: string): Promise<MembershipRow[]> {
      return store.memberships.filter((row) => row.userId === userId);
    },

    async listMembershipsByUsers(userIds: string[]): Promise<MembershipRow[]> {
      const wanted = new Set(userIds);
      return store.memberships.filter((row) => wanted.has(row.userId));
    },
  };
}

export interface HarnessOptions {
  signupEnabled?: boolean;
  oauth?: Partial<OAuthConfig>;
  resendCooldownSeconds?: number;
  maxAttempts?: number;
  maxResends?: number;
  ttlSeconds?: number;
  emailFailure?: boolean;
}

export async function createAccountsTestHarness(options: HarnessOptions = {}) {
  const store: FakeAccountsStore = {
    users: new Map(),
    oauthAccounts: [],
    pendingSignups: new Map(),
    sessions: new Map(),
    memberships: [],
    organizations: new Map(),
    defaultProjectsCreated: [],
    sentEmails: [],
  };

  let clockMs = Date.parse('2026-12-01T10:00:00.000Z');
  const sendMock = vi.fn(async (emailInput: SentEmail) => {
    if (options.emailFailure) {
      throw new Error('SMTP connection failed');
    }

    store.sentEmails.push(emailInput);
  });

  const repository = createFakeAccountsRepository(store);
  const service = new AccountsService({
    repository,
    sessionTtlDays: 30,
    organizations: {
      async create(input) {
        const org: OrganizationSummary = {
          id: randomUUID(),
          companyName: input.companyName,
          email: input.email,
        };
        store.organizations.set(org.id, org);
        return org;
      },
      async findByEmail(email) {
        for (const org of store.organizations.values()) {
          if (org.email === email) {
            return org;
          }
        }

        return null;
      },
      async listByIds(ids) {
        return ids
          .map((id) => store.organizations.get(id))
          .filter((org): org is OrganizationSummary => org !== undefined);
      },
    },
    projects: {
      async createDefault(clientId) {
        store.defaultProjectsCreated.push(clientId);
      },
    },
    otp: {
      hmacSecret: 'test-accounts-otp-hmac-secret-minimum-32-chars',
      ...(options.ttlSeconds !== undefined ? { ttlSeconds: options.ttlSeconds } : {}),
      ...(options.maxAttempts !== undefined ? { maxAttempts: options.maxAttempts } : {}),
      ...(options.resendCooldownSeconds !== undefined
        ? { resendCooldownSeconds: options.resendCooldownSeconds }
        : {}),
      ...(options.maxResends !== undefined ? { maxResends: options.maxResends } : {}),
      sendVerificationEmail: sendMock,
    },
    now: () => new Date(clockMs),
  });

  const oauth: OAuthConfig = {
    stateSecret: 'test-oauth-state-secret-minimum-32-bytes-long',
    ...options.oauth,
  };

  const app: FastifyInstance = Fastify();
  registerErrorHandlers(app);
  registerAccountsRoutes(app, {
    service,
    requireSession: async () => {},
    sessionTtlDays: 30,
    cookieSecure: false,
    signupEnabled: options.signupEnabled ?? true,
    oauth,
  });

  return {
    app,
    store,
    service,
    sendMock,
    advanceSeconds(seconds: number): void {
      clockMs += seconds * 1000;
    },
  };
}
