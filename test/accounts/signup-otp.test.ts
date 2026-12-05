import { afterEach, describe, expect, it } from 'vitest';
import { createAccountsTestHarness } from './harness.js';

describe('signup email OTP verification', () => {
  const appsToClose: Array<{ close(): Promise<void> }> = [];

  afterEach(async () => {
    while (appsToClose.length > 0) {
      await appsToClose.pop()?.close();
    }
  });

  it('sends a 6-digit OTP on signup before creating user, workspace, or session', async () => {
    const harness = await createAccountsTestHarness();
    appsToClose.push(harness.app);

    const signupResponse = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup',
      payload: {
        name: 'Ada Lovelace',
        companyName: 'Analytical Engine Co',
        email: 'Ada@Example.com',
        password: 'Correct-Horse-Battery-99',
      },
    });

    expect(signupResponse.statusCode).toBe(202);
    const challenge = signupResponse.json();
    expect(challenge).toMatchObject({
      status: 'VERIFICATION_REQUIRED',
      email: 'Ada@Example.com',
      resendCooldownSeconds: 30,
      maxAttempts: 5,
      maxResends: 3,
    });
    expect(signupResponse.headers['set-cookie']).toBeUndefined();
    expect(harness.store.users.size).toBe(0);
    expect(harness.store.organizations.size).toBe(0);
    expect(harness.store.sentEmails).toHaveLength(1);
    const code = harness.store.sentEmails[0]?.code ?? '';
    expect(code).toMatch(/^\d{6}$/);

    const verifyResponse = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup/verify',
      payload: {
        verificationId: challenge.verificationId,
        code,
      },
    });

    expect(verifyResponse.statusCode).toBe(201);
    const setCookie = verifyResponse.headers['set-cookie'];
    expect(String(setCookie)).toContain('cauth_session=');
    const consoleBody = verifyResponse.json();
    expect(consoleBody.user.email).toBe('Ada@Example.com');
    expect(consoleBody.organization.companyName).toBe('Analytical Engine Co');
    expect(consoleBody.role).toBe('OWNER');

    expect(harness.store.users.size).toBe(1);
    const createdUser = Array.from(harness.store.users.values())[0];
    expect(createdUser?.emailVerifiedAt).toBeInstanceOf(Date);
    expect(harness.store.defaultProjectsCreated).toEqual([consoleBody.organization.id]);

    const replayResponse = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup/verify',
      payload: {
        verificationId: challenge.verificationId,
        code,
      },
    });
    expect(replayResponse.statusCode).toBe(409);
    expect(replayResponse.json().code).toBe('VERIFICATION_NOT_ACTIVE');
  });

  it('tracks wrong attempts and locks verification after maxAttempts', async () => {
    const harness = await createAccountsTestHarness({ maxAttempts: 2 });
    appsToClose.push(harness.app);

    const signupResponse = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup',
      payload: {
        name: 'Grace Hopper',
        companyName: 'Compiler Labs',
        email: 'grace@example.com',
        password: 'Correct-Horse-Battery-99',
      },
    });
    const challenge = signupResponse.json();
    const realCode = harness.store.sentEmails[0]?.code ?? '';
    const wrongCode = realCode === '000000' ? '111111' : '000000';

    const firstWrong = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup/verify',
      payload: { verificationId: challenge.verificationId, code: wrongCode },
    });
    expect(firstWrong.statusCode).toBe(401);
    expect(firstWrong.json().code).toBe('INVALID_CODE');
    expect(firstWrong.json().detail).toContain('1 attempt remaining');

    const secondWrong = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup/verify',
      payload: { verificationId: challenge.verificationId, code: wrongCode },
    });
    expect(secondWrong.statusCode).toBe(429);
    expect(secondWrong.json().code).toBe('TOO_MANY_ATTEMPTS');

    const realAfterExhausted = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup/verify',
      payload: { verificationId: challenge.verificationId, code: realCode },
    });
    expect(realAfterExhausted.statusCode).toBe(429);
    expect(harness.store.users.size).toBe(0);
  });

  it('enforces resend cooldown, rotates code, and caps resends', async () => {
    const harness = await createAccountsTestHarness({
      resendCooldownSeconds: 30,
      maxResends: 1,
    });
    appsToClose.push(harness.app);

    const signupResponse = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup',
      payload: {
        name: 'Linus Torvalds',
        companyName: 'Kernel Works',
        email: 'linus@example.com',
        password: 'Correct-Horse-Battery-99',
      },
    });
    const challenge = signupResponse.json();
    const firstCode = harness.store.sentEmails[0]?.code ?? '';

    const earlyResend = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup/resend',
      payload: { verificationId: challenge.verificationId },
    });
    expect(earlyResend.statusCode).toBe(429);
    expect(earlyResend.json().code).toBe('RATE_LIMITED');
    expect(earlyResend.headers['retry-after']).toBe('30');

    harness.advanceSeconds(31);

    const resendOk = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup/resend',
      payload: { verificationId: challenge.verificationId },
    });
    expect(resendOk.statusCode).toBe(200);
    const rotatedCode = harness.store.sentEmails[1]?.code ?? '';
    expect(rotatedCode).toMatch(/^\d{6}$/);

    harness.advanceSeconds(31);

    const overResendLimit = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup/resend',
      payload: { verificationId: challenge.verificationId },
    });
    expect(overResendLimit.statusCode).toBe(429);

    if (firstCode !== rotatedCode) {
      const oldVerify = await harness.app.inject({
        method: 'POST',
        url: '/v1/console/auth/signup/verify',
        payload: { verificationId: challenge.verificationId, code: firstCode },
      });
      expect(oldVerify.statusCode).toBe(401);
    }

    const rotatedVerify = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup/verify',
      payload: { verificationId: challenge.verificationId, code: rotatedCode },
    });
    expect(rotatedVerify.statusCode).toBe(201);
  });

  it('rejects expired OTP codes and duplicate verified emails', async () => {
    const harness = await createAccountsTestHarness({ ttlSeconds: 60 });
    appsToClose.push(harness.app);

    const firstSignup = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup',
      payload: {
        name: 'Margaret Hamilton',
        companyName: 'Apollo Flight',
        email: 'margaret@example.com',
        password: 'Correct-Horse-Battery-99',
      },
    });
    const firstChallenge = firstSignup.json();
    const firstCode = harness.store.sentEmails[0]?.code ?? '';

    harness.advanceSeconds(61);

    const expiredVerify = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup/verify',
      payload: { verificationId: firstChallenge.verificationId, code: firstCode },
    });
    expect(expiredVerify.statusCode).toBe(410);
    expect(expiredVerify.json().code).toBe('VERIFICATION_EXPIRED');

    const secondSignup = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup',
      payload: {
        name: 'Margaret Hamilton',
        companyName: 'Apollo Flight',
        email: 'margaret@example.com',
        password: 'Correct-Horse-Battery-99',
      },
    });
    expect(secondSignup.statusCode).toBe(202);
    const secondChallenge = secondSignup.json();
    const secondCode = harness.store.sentEmails[1]?.code ?? '';

    const completed = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup/verify',
      payload: { verificationId: secondChallenge.verificationId, code: secondCode },
    });
    expect(completed.statusCode).toBe(201);

    const duplicateSignup = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/signup',
      payload: {
        name: 'Margaret Duplicate',
        companyName: 'Other Org',
        email: 'MARGARET@example.com',
        password: 'Correct-Horse-Battery-99',
      },
    });
    expect(duplicateSignup.statusCode).toBe(409);
    expect(duplicateSignup.json().code).toBe('EMAIL_TAKEN');
  });

  it('rejects password login for passwordless OAuth users', async () => {
    const harness = await createAccountsTestHarness();
    appsToClose.push(harness.app);

    await harness.service.authenticateOAuth({
      provider: 'google',
      providerUserId: 'google-sub-1',
      email: 'oauth-only@example.com',
      name: 'OAuth User',
    });

    const loginResponse = await harness.app.inject({
      method: 'POST',
      url: '/v1/console/auth/login',
      payload: {
        email: 'oauth-only@example.com',
        password: 'Any-Password-Input-123',
      },
    });

    expect(loginResponse.statusCode).toBe(401);
    expect(loginResponse.json().code).toBe('INVALID_CREDENTIALS');
  });
});
