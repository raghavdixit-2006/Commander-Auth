import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { MembershipRole } from '../../../platform/auth-context.js';
import { normalizeEmail } from '../../../platform/email.js';
import { AppError } from '../../../platform/errors.js';
import { burnPasswordCheck, hashPassword, verifyPassword } from './password.js';
import type { AccountsRepository } from './repository.js';
import { DuplicateUserError } from './repository.js';
import type { UserRow } from './schema.js';

/** The organization fields accounts needs. Supplied by the clients module. */
export interface OrganizationSummary {
  id: string;
  companyName: string;
  email: string;
}

export interface OrganizationWithRole extends OrganizationSummary {
  role: MembershipRole;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

export interface SessionActor {
  sessionId: string;
  userId: string;
  clientId: string;
  role: MembershipRole;
}

export interface SessionContext extends SessionActor {
  user: UserProfile;
  expiresAt: Date;
}

export interface SignedIn {
  token: string;
  expiresAt: Date;
  user: UserProfile;
  organization: OrganizationSummary;
  role: MembershipRole;
  organizations: OrganizationWithRole[];
}

export interface ConsoleView {
  user: UserProfile;
  organization: OrganizationSummary | null;
  role: MembershipRole | null;
  organizations: OrganizationWithRole[];
}

export interface RequestMeta {
  ip?: string | null;
  userAgent?: string | null;
}

export const signupInputSchema = z.object({
  name: z.string().trim().min(1, 'Enter your name').max(120),
  email: z.preprocess((value) => (typeof value === 'string' ? value.trim() : value), z.email()),
  password: z
    .string()
    .min(10, 'Use at least 10 characters')
    .max(200, 'Use 200 characters or fewer'),
  companyName: z.string().trim().min(1, 'Enter an organization name').max(200),
});

export const loginInputSchema = z.object({
  email: z.preprocess((value) => (typeof value === 'string' ? value.trim() : value), z.email()),
  password: z.string().min(1).max(200),
});

export const createOrganizationInputSchema = z.object({
  companyName: z.string().trim().min(1, 'Enter an organization name').max(200),
});

export type SignupInput = z.infer<typeof signupInputSchema>;
export type LoginInput = z.infer<typeof loginInputSchema>;
export type CreateOrganizationInput = z.infer<typeof createOrganizationInputSchema>;

export interface AccountsServiceOptions {
  repository: AccountsRepository;
  sessionTtlDays: number;
  organizations: {
    create(input: { companyName: string; email: string }): Promise<OrganizationSummary>;
    findByEmail(email: string): Promise<OrganizationSummary | null>;
    listByIds(ids: string[]): Promise<OrganizationSummary[]>;
  };
  projects: {
    createDefault(clientId: string): Promise<void>;
  };
  rateLimit?: {
    hit(key: string, windowSeconds: number): Promise<number>;
  };
  onError?: (error: unknown, context: string) => void;
  now?: () => Date;
}

const LAST_USED_REFRESH_MS = 60_000;
const DAY_MS = 86_400_000;
const TOKEN_BYTES = 32;

const LOGIN_EMAIL_LIMIT = 10;
const LOGIN_IP_LIMIT = 50;
const SIGNUP_IP_LIMIT = 20;
const AUTH_WINDOW_SECONDS = 900;

function validationError(error: z.ZodError): AppError {
  return new AppError({
    status: 400,
    code: 'VALIDATION_ERROR',
    message: 'Some fields need attention.',
    errors: error.issues.map((issue) => ({
      path: issue.path.join('.') || '(body)',
      message: issue.message,
    })),
  });
}

function invalidCredentials(): AppError {
  return new AppError({
    status: 401,
    code: 'INVALID_CREDENTIALS',
    message: 'Email or password is incorrect.',
  });
}

function emailTaken(): AppError {
  return new AppError({
    status: 409,
    code: 'EMAIL_TAKEN',
    message: 'An account with this email already exists. Sign in instead.',
  });
}

function noOrganization(): AppError {
  return new AppError({
    status: 403,
    code: 'NO_ORGANIZATION',
    message: 'This account does not belong to an organization yet.',
  });
}

function rateLimited(retryAfterSeconds: number): AppError {
  return new AppError({
    status: 429,
    code: 'RATE_LIMITED',
    message: 'Too many attempts. Wait a few minutes and try again.',
    headers: { 'retry-after': String(retryAfterSeconds) },
  });
}

function toProfile(row: UserRow): UserProfile {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    createdAt: row.createdAt.toISOString(),
  };
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function splitEmail(email: string): { local: string; domain: string } {
  const at = email.lastIndexOf('@');

  if (at <= 0 || at === email.length - 1) {
    return { local: email, domain: 'example.invalid' };
  }

  return { local: email.slice(0, at), domain: email.slice(at + 1) };
}

export class AccountsService {
  private readonly repository: AccountsRepository;
  private readonly sessionTtlDays: number;
  private readonly organizations: AccountsServiceOptions['organizations'];
  private readonly projects: AccountsServiceOptions['projects'];
  private readonly rateLimit: AccountsServiceOptions['rateLimit'];
  private readonly onError: (error: unknown, context: string) => void;
  private readonly now: () => Date;

  constructor(options: AccountsServiceOptions) {
    this.repository = options.repository;
    this.sessionTtlDays = options.sessionTtlDays;
    this.organizations = options.organizations;
    this.projects = options.projects;
    this.rateLimit = options.rateLimit;
    this.onError = options.onError ?? (() => {});
    this.now = options.now ?? (() => new Date());
  }

  async signup(input: SignupInput, meta: RequestMeta = {}): Promise<SignedIn> {
    const parsed = signupInputSchema.safeParse(input);

    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    await this.enforceLimit(`signup:ip:${meta.ip ?? 'unknown'}`, SIGNUP_IP_LIMIT);

    const emailNormalized = normalizeEmail(parsed.data.email);
    const existing = await this.repository.findUserByEmailNormalized(emailNormalized);

    if (existing) {
      throw emailTaken();
    }

    const passwordHash = await hashPassword(parsed.data.password);

    let user: UserRow;

    try {
      user = await this.repository.createUser({
        email: parsed.data.email,
        emailNormalized,
        name: parsed.data.name,
        passwordHash,
      });
    } catch (error) {
      if (error instanceof DuplicateUserError) {
        throw emailTaken();
      }
      throw error;
    }

    let organization: OrganizationSummary;

    try {
      organization = await this.organizations.create({
        companyName: parsed.data.companyName,
        email: await this.organizationEmailFor(parsed.data.email),
      });
    } catch (error) {
      // The organization failed, so the half-created account must not linger.
      await this.repository.deleteUser(user.id).catch((cleanupError: unknown) => {
        this.onError(cleanupError, 'rollback signup user');
      });
      throw error;
    }

    const role: MembershipRole = 'OWNER';

    try {
      await this.repository.createMembership(user.id, organization.id, role);
    } catch (error) {
      await this.repository.deleteUser(user.id).catch((cleanupError: unknown) => {
        this.onError(cleanupError, 'rollback signup user');
      });
      throw error;
    }

    try {
      await this.projects.createDefault(organization.id);
    } catch (error) {
      // A missing starter project is annoying, not fatal. The console can
      // create one, so sign-up still succeeds.
      this.onError(error, 'create default project');
    }

    const session = await this.createSession(user.id, organization.id, meta);

    return {
      token: session.token,
      expiresAt: session.expiresAt,
      user: toProfile(user),
      organization,
      role,
      organizations: [{ ...organization, role }],
    };
  }

  async login(input: LoginInput, meta: RequestMeta = {}): Promise<SignedIn> {
    const parsed = loginInputSchema.safeParse(input);

    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    const emailNormalized = normalizeEmail(parsed.data.email);

    await this.enforceLimit(`login:email:${emailNormalized}`, LOGIN_EMAIL_LIMIT);
    await this.enforceLimit(`login:ip:${meta.ip ?? 'unknown'}`, LOGIN_IP_LIMIT);

    const user = await this.repository.findUserByEmailNormalized(emailNormalized);

    if (!user) {
      // Same work as a real check, so timing does not reveal the account.
      await burnPasswordCheck(parsed.data.password);
      throw invalidCredentials();
    }

    if (!(await verifyPassword(parsed.data.password, user.passwordHash))) {
      throw invalidCredentials();
    }

    const membershipRows = await this.repository.listMembershipsByUser(user.id);

    if (membershipRows.length === 0) {
      throw noOrganization();
    }

    const active =
      membershipRows.find((membership) => membership.role === 'OWNER') ?? membershipRows[0];

    if (!active) {
      throw noOrganization();
    }

    const organizations = await this.listOrganizationsFor(user.id, membershipRows);
    const organization = organizations.find((item) => item.id === active.clientId);

    if (!organization) {
      throw noOrganization();
    }

    const session = await this.createSession(user.id, active.clientId, meta);

    return {
      token: session.token,
      expiresAt: session.expiresAt,
      user: toProfile(user),
      organization: {
        id: organization.id,
        companyName: organization.companyName,
        email: organization.email,
      },
      role: active.role,
      organizations,
    };
  }

  async logout(token: string): Promise<void> {
    if (token.length < 16) {
      return;
    }

    await this.repository.deleteSessionByTokenHash(hashToken(token));
  }

  async resolve(token: string): Promise<SessionContext | null> {
    if (token.length < 16) {
      return null;
    }

    const now = this.now();
    const session = await this.repository.findLiveSessionByTokenHash(hashToken(token), now);

    if (!session || session.activeClientId === null) {
      return null;
    }

    const membership = await this.repository.findMembership(session.userId, session.activeClientId);

    if (!membership) {
      return null;
    }

    const user = await this.repository.findUserById(session.userId);

    if (!user) {
      return null;
    }

    await this.repository
      .touchSession(session.id, new Date(now.getTime() - LAST_USED_REFRESH_MS), now)
      .catch((error: unknown) => {
        this.onError(error, 'touch session');
      });

    return {
      sessionId: session.id,
      userId: user.id,
      user: toProfile(user),
      clientId: session.activeClientId,
      role: membership.role,
      expiresAt: session.expiresAt,
    };
  }

  async view(session: SessionActor): Promise<ConsoleView> {
    const user = await this.repository.findUserById(session.userId);

    if (!user) {
      throw new AppError({
        status: 401,
        code: 'UNAUTHORIZED',
        message: 'This session is no longer valid.',
      });
    }

    const organizations = await this.listOrganizationsFor(user.id);
    const organization = organizations.find((item) => item.id === session.clientId) ?? null;

    return {
      user: toProfile(user),
      organization: organization
        ? { id: organization.id, companyName: organization.companyName, email: organization.email }
        : null,
      role: organization?.role ?? null,
      organizations,
    };
  }

  async listOrganizations(userId: string): Promise<OrganizationWithRole[]> {
    return this.listOrganizationsFor(userId);
  }

  async createOrganization(
    session: SessionActor,
    input: CreateOrganizationInput,
  ): Promise<{ organization: OrganizationWithRole; organizations: OrganizationWithRole[] }> {
    const parsed = createOrganizationInputSchema.safeParse(input);

    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    const user = await this.repository.findUserById(session.userId);

    if (!user) {
      throw new AppError({
        status: 401,
        code: 'UNAUTHORIZED',
        message: 'This session is no longer valid.',
      });
    }

    const organization = await this.organizations.create({
      companyName: parsed.data.companyName,
      email: await this.organizationEmailFor(user.email),
    });

    const role: MembershipRole = 'OWNER';
    await this.repository.createMembership(user.id, organization.id, role);

    try {
      await this.projects.createDefault(organization.id);
    } catch (error) {
      this.onError(error, 'create default project');
    }

    await this.repository.setActiveClient(session.sessionId, organization.id);

    return {
      organization: { ...organization, role },
      organizations: await this.listOrganizationsFor(user.id),
    };
  }

  async switchOrganization(session: SessionActor, clientId: string): Promise<void> {
    const membership = await this.repository.findMembership(session.userId, clientId);

    if (!membership) {
      // Same answer for "does not exist" and "not yours".
      throw new AppError({
        status: 404,
        code: 'ORGANIZATION_NOT_FOUND',
        message: 'Organization not found.',
      });
    }

    await this.repository.setActiveClient(session.sessionId, clientId);
  }

  private async createSession(
    userId: string,
    clientId: string,
    meta: RequestMeta,
  ): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(TOKEN_BYTES).toString('base64url');
    const now = this.now();
    const expiresAt = new Date(now.getTime() + this.sessionTtlDays * DAY_MS);

    await this.repository.createSession({
      userId,
      tokenHash: hashToken(token),
      activeClientId: clientId,
      expiresAt,
      ...(meta.ip !== undefined ? { ip: meta.ip } : {}),
      ...(meta.userAgent !== undefined ? { userAgent: meta.userAgent } : {}),
    });

    return { token, expiresAt };
  }

  private async listOrganizationsFor(
    userId: string,
    memberships?: Awaited<ReturnType<AccountsRepository['listMembershipsByUser']>>,
  ): Promise<OrganizationWithRole[]> {
    const rows = memberships ?? (await this.repository.listMembershipsByUser(userId));
    const organizations = await this.organizations.listByIds(rows.map((row) => row.clientId));
    const byId = new Map(organizations.map((organization) => [organization.id, organization]));

    return rows.flatMap((row) => {
      const organization = byId.get(row.clientId);

      if (!organization) {
        return [];
      }

      return [{ ...organization, role: row.role }];
    });
  }

  /**
   * Organizations need a unique contact email. The first organization can use
   * the person's address; later ones use a plus-tag, which most providers
   * still deliver to the same inbox.
   */
  private async organizationEmailFor(email: string): Promise<string> {
    if (!(await this.organizations.findByEmail(email))) {
      return email;
    }

    const { local, domain } = splitEmail(email);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const candidate = `${local}+${randomBytes(3).toString('hex')}@${domain}`;

      if (!(await this.organizations.findByEmail(candidate))) {
        return candidate;
      }
    }

    throw new AppError({
      status: 409,
      code: 'ORGANIZATION_EMAIL_TAKEN',
      message: 'Could not reserve a contact email for this organization. Try again.',
    });
  }

  private async enforceLimit(key: string, limit: number): Promise<void> {
    if (!this.rateLimit) {
      return;
    }

    const count = await this.rateLimit.hit(key, AUTH_WINDOW_SECONDS);

    if (count > limit) {
      throw rateLimited(AUTH_WINDOW_SECONDS);
    }
  }
}
