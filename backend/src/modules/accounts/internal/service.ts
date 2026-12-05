import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { MembershipRole } from '../../../platform/auth-context.js';
import { normalizeEmail } from '../../../platform/email.js';
import { AppError } from '../../../platform/errors.js';
import { generateOtpCode, hashOtpCode, otpCodesMatch } from '../../../platform/otp-code.js';
import type { OAuthUserProfile } from './oauth.js';
import { burnPasswordCheck, hashPassword, verifyPassword } from './password.js';
import type { AccountsRepository } from './repository.js';
import { DuplicateUserError } from './repository.js';
import type { OAuthProvider, PendingSignupRow, UserRow } from './schema.js';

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

export interface PendingSignupChallenge {
  status: 'VERIFICATION_REQUIRED';
  verificationId: string;
  email: string;
  expiresAt: string;
  resendCooldownSeconds: number;
  maxAttempts: number;
  maxResends: number;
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

export type SignupOtpEmailSender = (input: {
  email: string;
  code: string;
  expiresAt: Date;
}) => Promise<void>;

export const signupInputSchema = z.object({
  name: z.string().trim().min(1, 'Enter your name').max(120),
  email: z.preprocess((value) => (typeof value === 'string' ? value.trim() : value), z.email()),
  password: z
    .string()
    .min(10, 'Use at least 10 characters')
    .max(200, 'Use 200 characters or fewer'),
  companyName: z.string().trim().min(1, 'Enter an organization name').max(200),
});

export const verifySignupInputSchema = z.object({
  verificationId: z.uuid(),
  code: z
    .preprocess((value) => (typeof value === 'string' ? value.trim() : value), z.string())
    .refine((value) => /^\d{6}$/.test(value), 'Enter the 6-digit verification code'),
});

export const resendSignupInputSchema = z.object({
  verificationId: z.uuid(),
});

export const loginInputSchema = z.object({
  email: z.preprocess((value) => (typeof value === 'string' ? value.trim() : value), z.email()),
  password: z.string().min(1).max(200),
});

export const createOrganizationInputSchema = z.object({
  companyName: z.string().trim().min(1, 'Enter an organization name').max(200),
});

export type SignupInput = z.infer<typeof signupInputSchema>;
export type VerifySignupInput = z.infer<typeof verifySignupInputSchema>;
export type ResendSignupInput = z.infer<typeof resendSignupInputSchema>;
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
  otp?: {
    hmacSecret: string;
    ttlSeconds?: number;
    maxAttempts?: number;
    resendCooldownSeconds?: number;
    maxResends?: number;
    sendVerificationEmail: SignupOtpEmailSender;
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
const SIGNUP_EMAIL_LIMIT = 10;
const SIGNUP_VERIFY_IP_LIMIT = 30;
const OAUTH_IP_LIMIT = 60;
const AUTH_WINDOW_SECONDS = 900;

const DEFAULT_SIGNUP_OTP_TTL_SECONDS = 300;
const DEFAULT_SIGNUP_OTP_MAX_ATTEMPTS = 5;
const DEFAULT_SIGNUP_RESEND_COOLDOWN_SECONDS = 30;
const DEFAULT_SIGNUP_MAX_RESENDS = 3;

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

function rateLimited(
  retryAfterSeconds: number,
  message = 'Too many attempts. Wait a few minutes and try again.',
): AppError {
  return new AppError({
    status: 429,
    code: 'RATE_LIMITED',
    message,
    headers: { 'retry-after': String(Math.max(1, retryAfterSeconds)) },
  });
}

function verificationNotFound(): AppError {
  return new AppError({
    status: 404,
    code: 'VERIFICATION_NOT_FOUND',
    message: 'Verification request not found. Start creating your account again.',
  });
}

function verificationExpired(): AppError {
  return new AppError({
    status: 410,
    code: 'VERIFICATION_EXPIRED',
    message: 'This verification code has expired. Start creating your account again.',
  });
}

function verificationNotActive(): AppError {
  return new AppError({
    status: 409,
    code: 'VERIFICATION_NOT_ACTIVE',
    message: 'This verification request has already been completed.',
  });
}

function tooManyAttempts(): AppError {
  return new AppError({
    status: 429,
    code: 'TOO_MANY_ATTEMPTS',
    message: 'Too many incorrect codes entered. Request a new verification code.',
  });
}

function invalidCode(remaining: number): AppError {
  return new AppError({
    status: 401,
    code: 'INVALID_CODE',
    message: `The code is incorrect. ${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} remaining.`,
  });
}

function emailDeliveryFailed(): AppError {
  return new AppError({
    status: 502,
    code: 'EMAIL_DELIVERY_FAILED',
    message: 'Could not send your verification code right now. Please try again.',
  });
}

function signupDisabled(): AppError {
  return new AppError({
    status: 403,
    code: 'SIGNUP_DISABLED',
    message: 'Sign-up is disabled on this server.',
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

function defaultWorkspaceName(name: string): string {
  const trimmed = name.trim();

  if (!trimmed) {
    return 'Personal Workspace';
  }

  const suffix = "'s Workspace";
  return `${trimmed.slice(0, 200 - suffix.length)}${suffix}`;
}

export class AccountsService {
  private readonly repository: AccountsRepository;
  private readonly sessionTtlDays: number;
  private readonly organizations: AccountsServiceOptions['organizations'];
  private readonly projects: AccountsServiceOptions['projects'];
  private readonly otpSecret: string;
  private readonly otpTtlSeconds: number;
  private readonly otpMaxAttempts: number;
  private readonly resendCooldownSeconds: number;
  private readonly maxResends: number;
  private readonly sendSignupOtpEmail: SignupOtpEmailSender;
  private readonly rateLimit: AccountsServiceOptions['rateLimit'];
  private readonly onError: (error: unknown, context: string) => void;
  private readonly now: () => Date;

  constructor(options: AccountsServiceOptions) {
    this.repository = options.repository;
    this.sessionTtlDays = options.sessionTtlDays;
    this.organizations = options.organizations;
    this.projects = options.projects;
    this.otpSecret = options.otp?.hmacSecret ?? randomBytes(32).toString('hex');
    this.otpTtlSeconds = options.otp?.ttlSeconds ?? DEFAULT_SIGNUP_OTP_TTL_SECONDS;
    this.otpMaxAttempts = options.otp?.maxAttempts ?? DEFAULT_SIGNUP_OTP_MAX_ATTEMPTS;
    this.resendCooldownSeconds =
      options.otp?.resendCooldownSeconds ?? DEFAULT_SIGNUP_RESEND_COOLDOWN_SECONDS;
    this.maxResends = options.otp?.maxResends ?? DEFAULT_SIGNUP_MAX_RESENDS;
    this.sendSignupOtpEmail = options.otp?.sendVerificationEmail ?? (async () => {});
    this.rateLimit = options.rateLimit;
    this.onError = options.onError ?? (() => {});
    this.now = options.now ?? (() => new Date());
  }

  /**
   * Starts email/password registration by sending a 6-digit OTP to the email
   * address before provisioning the user and organization.
   */
  async signup(input: SignupInput, meta: RequestMeta = {}): Promise<PendingSignupChallenge> {
    const parsed = signupInputSchema.safeParse(input);

    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    const emailNormalized = normalizeEmail(parsed.data.email);

    await this.enforceLimit(`signup:ip:${meta.ip ?? 'unknown'}`, SIGNUP_IP_LIMIT);
    await this.enforceLimit(`signup:email:${emailNormalized}`, SIGNUP_EMAIL_LIMIT);

    const existing = await this.repository.findUserByEmailNormalized(emailNormalized);

    if (existing) {
      throw emailTaken();
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const now = this.now();
    const expiresAt = new Date(now.getTime() + this.otpTtlSeconds * 1000);
    const id = randomUUID();
    const code = generateOtpCode();
    const codeHash = hashOtpCode(this.otpSecret, id, code);

    const pending = await this.repository.replacePendingSignup({
      id,
      email: parsed.data.email,
      emailNormalized,
      name: parsed.data.name,
      companyName: parsed.data.companyName,
      passwordHash,
      codeHash,
      maxAttempts: this.otpMaxAttempts,
      lastSentAt: now,
      expiresAt,
    });

    try {
      await this.sendSignupOtpEmail({ email: pending.email, code, expiresAt });
    } catch (error) {
      await this.repository.deletePendingSignup(pending.id).catch((cleanupError: unknown) => {
        this.onError(cleanupError, 'cleanup pending signup after email failure');
      });
      this.onError(error, 'send signup verification email');
      throw emailDeliveryFailed();
    }

    return this.toChallengeView(pending);
  }

  /**
   * Verifies the 6-digit OTP for a pending email/password signup, creates the
   * user (with `emailVerifiedAt` stamped), provisions the workspace, and returns
   * a signed-in session.
   */
  async verifySignup(input: VerifySignupInput, meta: RequestMeta = {}): Promise<SignedIn> {
    const parsed = verifySignupInputSchema.safeParse(input);

    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    await this.enforceLimit(`signup-verify:ip:${meta.ip ?? 'unknown'}`, SIGNUP_VERIFY_IP_LIMIT);

    const now = this.now();
    const pending = await this.repository.findPendingSignupById(parsed.data.verificationId);

    if (!pending) {
      throw verificationNotFound();
    }

    if (pending.verifiedAt !== null) {
      throw verificationNotActive();
    }

    if (pending.expiresAt.getTime() <= now.getTime()) {
      throw verificationExpired();
    }

    if (pending.attempts >= pending.maxAttempts) {
      throw tooManyAttempts();
    }

    const submittedHash = hashOtpCode(this.otpSecret, pending.id, parsed.data.code);

    if (!otpCodesMatch(pending.codeHash, submittedHash)) {
      const updated = await this.repository.incrementPendingSignupAttempt(pending.id, now);

      if (!updated) {
        throw tooManyAttempts();
      }

      const remaining = updated.maxAttempts - updated.attempts;

      if (remaining <= 0) {
        throw tooManyAttempts();
      }

      throw invalidCode(remaining);
    }

    const consumed = await this.repository.consumePendingSignup(pending.id, now);

    if (!consumed) {
      const refreshed = await this.repository.findPendingSignupById(pending.id);
      if (refreshed && refreshed.expiresAt.getTime() <= now.getTime()) {
        throw verificationExpired();
      }
      throw verificationNotActive();
    }

    const existing = await this.repository.findUserByEmailNormalized(consumed.emailNormalized);

    if (existing) {
      throw emailTaken();
    }

    return this.provisionUserWithOrganization(
      {
        email: consumed.email,
        emailNormalized: consumed.emailNormalized,
        name: consumed.name,
        companyName: consumed.companyName,
        passwordHash: consumed.passwordHash,
        emailVerifiedAt: now,
      },
      meta,
    );
  }

  /** Resends a fresh 6-digit OTP to a pending signup email after the cooldown. */
  async resendSignup(
    input: ResendSignupInput,
    meta: RequestMeta = {},
  ): Promise<PendingSignupChallenge> {
    const parsed = resendSignupInputSchema.safeParse(input);

    if (!parsed.success) {
      throw validationError(parsed.error);
    }

    await this.enforceLimit(`signup:ip:${meta.ip ?? 'unknown'}`, SIGNUP_IP_LIMIT);

    const now = this.now();
    const pending = await this.repository.findPendingSignupById(parsed.data.verificationId);

    if (!pending) {
      throw verificationNotFound();
    }

    if (pending.verifiedAt !== null) {
      throw verificationNotActive();
    }

    if (pending.expiresAt.getTime() <= now.getTime()) {
      throw verificationExpired();
    }

    const elapsedSeconds = (now.getTime() - pending.lastSentAt.getTime()) / 1000;

    if (elapsedSeconds < this.resendCooldownSeconds) {
      const waitSeconds = Math.max(1, Math.ceil(this.resendCooldownSeconds - elapsedSeconds));
      throw rateLimited(waitSeconds, 'A code was sent recently. Wait before requesting another.');
    }

    if (pending.resendCount >= this.maxResends) {
      throw rateLimited(
        60,
        'The resend limit has been reached. Start creating your account again.',
      );
    }

    const code = generateOtpCode();
    const codeHash = hashOtpCode(this.otpSecret, pending.id, code);
    const expiresAt = new Date(now.getTime() + this.otpTtlSeconds * 1000);

    const updated = await this.repository.rotatePendingSignupCode({
      id: pending.id,
      codeHash,
      lastSentAt: now,
      expiresAt,
      maxResends: this.maxResends,
    });

    if (!updated) {
      throw rateLimited(
        60,
        'The resend limit has been reached. Start creating your account again.',
      );
    }

    try {
      await this.sendSignupOtpEmail({ email: updated.email, code, expiresAt });
    } catch (error) {
      this.onError(error, 'resend signup verification email');
      throw emailDeliveryFailed();
    }

    return this.toChallengeView(updated);
  }

  /**
   * Signs in or provisions a user authenticated via Google or GitHub OAuth.
   * Provider-verified emails bypass the extra OTP screen cleanly, and first-time
   * users get a default workspace automatically for 1-click onboarding.
   */
  async authenticateOAuth(
    profile: OAuthUserProfile,
    meta: RequestMeta = {},
    options: { signupEnabled?: boolean } = {},
  ): Promise<SignedIn> {
    await this.enforceLimit(`oauth:ip:${meta.ip ?? 'unknown'}`, OAUTH_IP_LIMIT);

    const now = this.now();
    const emailNormalized = normalizeEmail(profile.email);
    const linked = await this.repository.findOAuthAccount(profile.provider, profile.providerUserId);

    if (linked) {
      const user = await this.repository.findUserById(linked.userId);

      if (user) {
        if (user.emailVerifiedAt === null) {
          await this.repository.markEmailVerified(user.id, now);
        }

        return this.signIntoUserWorkspace(user, meta);
      }
    }

    const existing = await this.repository.findUserByEmailNormalized(emailNormalized);

    if (existing) {
      await this.repository.createOAuthAccount({
        userId: existing.id,
        provider: profile.provider,
        providerUserId: profile.providerUserId,
        email: profile.email,
      });

      if (existing.emailVerifiedAt === null) {
        await this.repository.markEmailVerified(existing.id, now);
      }

      return this.signIntoUserWorkspace(existing, meta);
    }

    if (options.signupEnabled === false) {
      throw signupDisabled();
    }

    return this.provisionUserWithOrganization(
      {
        email: profile.email,
        emailNormalized,
        name: profile.name,
        companyName: defaultWorkspaceName(profile.name),
        passwordHash: null,
        emailVerifiedAt: now,
        oauthAccount: {
          provider: profile.provider,
          providerUserId: profile.providerUserId,
          email: profile.email,
        },
      },
      meta,
    );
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

    if (!user || user.passwordHash === null) {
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

    return this.signIntoUserWorkspace(user, meta, membershipRows, false);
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

  private toChallengeView(row: PendingSignupRow): PendingSignupChallenge {
    return {
      status: 'VERIFICATION_REQUIRED',
      verificationId: row.id,
      email: row.email,
      expiresAt: row.expiresAt.toISOString(),
      resendCooldownSeconds: this.resendCooldownSeconds,
      maxAttempts: row.maxAttempts,
      maxResends: this.maxResends,
    };
  }

  private async signIntoUserWorkspace(
    user: UserRow,
    meta: RequestMeta,
    existingMemberships?: Awaited<ReturnType<AccountsRepository['listMembershipsByUser']>>,
    autoCreateIfEmpty = true,
  ): Promise<SignedIn> {
    let membershipRows =
      existingMemberships ?? (await this.repository.listMembershipsByUser(user.id));

    if (membershipRows.length === 0) {
      if (!autoCreateIfEmpty) {
        throw noOrganization();
      }

      const organization = await this.organizations.create({
        companyName: defaultWorkspaceName(user.name),
        email: await this.organizationEmailFor(user.email),
      });
      await this.repository.createMembership(user.id, organization.id, 'OWNER');

      try {
        await this.projects.createDefault(organization.id);
      } catch (error) {
        this.onError(error, 'create default project');
      }

      membershipRows = await this.repository.listMembershipsByUser(user.id);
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

  private async provisionUserWithOrganization(
    input: {
      email: string;
      emailNormalized: string;
      name: string;
      companyName: string;
      passwordHash: string | null;
      emailVerifiedAt: Date;
      oauthAccount?: {
        provider: OAuthProvider;
        providerUserId: string;
        email: string;
      };
    },
    meta: RequestMeta,
  ): Promise<SignedIn> {
    let user: UserRow;

    try {
      user = await this.repository.createUser({
        email: input.email,
        emailNormalized: input.emailNormalized,
        name: input.name,
        passwordHash: input.passwordHash,
        emailVerifiedAt: input.emailVerifiedAt,
      });
    } catch (error) {
      if (error instanceof DuplicateUserError) {
        throw emailTaken();
      }
      throw error;
    }

    if (input.oauthAccount) {
      try {
        await this.repository.createOAuthAccount({
          userId: user.id,
          provider: input.oauthAccount.provider,
          providerUserId: input.oauthAccount.providerUserId,
          email: input.oauthAccount.email,
        });
      } catch (error) {
        await this.repository.deleteUser(user.id).catch((cleanupError: unknown) => {
          this.onError(cleanupError, 'rollback oauth signup user');
        });
        throw error;
      }
    }

    let organization: OrganizationSummary;

    try {
      organization = await this.organizations.create({
        companyName: input.companyName,
        email: await this.organizationEmailFor(input.email),
      });
    } catch (error) {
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
