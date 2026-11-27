import { randomUUID } from 'node:crypto';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RedisChallengeStore } from '../../src/modules/otp/internal/store.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('RedisChallengeStore (integration)', () => {
  let container: StartedRedisContainer;
  let redis: Redis;
  let store: RedisChallengeStore;

  beforeAll(async () => {
    container = await new RedisContainer('redis:7-alpine').start();
    redis = new Redis(container.getConnectionUrl());
    store = new RedisChallengeStore(redis);
  }, 120_000);

  afterAll(async () => {
    redis?.disconnect();
    await container?.stop();
  });

  beforeEach(async () => {
    await redis.flushdb();
  });

  const challenge = (overrides: Partial<Parameters<typeof store.create>[0]> = {}) => ({
    id: randomUUID(),
    hash: 'a'.repeat(64),
    maxAttempts: 5,
    hmacVersion: 1,
    ttlSeconds: 300,
    ...overrides,
  });

  it('consumes a matching code exactly once', async () => {
    const input = challenge();
    await store.create(input);

    const first = await store.verifyAndConsume(input.id, input.hash, 1);
    const second = await store.verifyAndConsume(input.id, input.hash, 1);

    expect(first).toEqual({ kind: 'MATCH', attempts: 1, remaining: 4 });
    expect(second).toEqual({ kind: 'NOT_FOUND' });
  });

  it('lets only one of two concurrent correct guesses win', async () => {
    const input = challenge();
    await store.create(input);

    const outcomes = await Promise.all([
      store.verifyAndConsume(input.id, input.hash, 1),
      store.verifyAndConsume(input.id, input.hash, 1),
    ]);

    expect(outcomes.filter((outcome) => outcome.kind === 'MATCH')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.kind === 'NOT_FOUND')).toHaveLength(1);
  });

  it('counts wrong guesses and exhausts the challenge', async () => {
    const input = challenge({ maxAttempts: 2 });
    await store.create(input);

    const first = await store.verifyAndConsume(input.id, 'b'.repeat(64), 1);
    const second = await store.verifyAndConsume(input.id, 'b'.repeat(64), 1);

    expect(first).toEqual({ kind: 'MISMATCH', attempts: 1, remaining: 1 });
    expect(second).toEqual({ kind: 'EXHAUSTED', attempts: 2, remaining: 0 });
    expect(await store.verifyAndConsume(input.id, input.hash, 1)).toEqual({ kind: 'NOT_FOUND' });
  });

  it('rejects a challenge minted under another HMAC version', async () => {
    const input = challenge();
    await store.create(input);

    expect(await store.verifyAndConsume(input.id, input.hash, 2)).toEqual({ kind: 'STALE' });
    expect(await store.verifyAndConsume(input.id, input.hash, 1)).toEqual({ kind: 'NOT_FOUND' });
  });

  it('expires a challenge on its TTL', async () => {
    const input = challenge({ ttlSeconds: 1 });
    await store.create(input);

    await sleep(1200);

    expect(await store.verifyAndConsume(input.id, input.hash, 1)).toEqual({ kind: 'NOT_FOUND' });
  });

  it('rotates the challenge, invalidating the previous hash', async () => {
    const input = challenge();
    await store.create(input);

    await store.rotate({ ...input, hash: 'c'.repeat(64) });

    expect(await store.verifyAndConsume(input.id, input.hash, 1)).toEqual({
      kind: 'MISMATCH',
      attempts: 1,
      remaining: 4,
    });
    expect(await store.verifyAndConsume(input.id, 'c'.repeat(64), 1)).toMatchObject({
      kind: 'MATCH',
    });
  });

  it('removes a challenge', async () => {
    const input = challenge();
    await store.create(input);

    await store.remove(input.id);

    expect(await store.verifyAndConsume(input.id, input.hash, 1)).toEqual({ kind: 'NOT_FOUND' });
  });

  it('enforces a cooldown until it lapses', async () => {
    const id = randomUUID();

    expect(await store.acquireCooldown(id, 1)).toBe(true);
    expect(await store.acquireCooldown(id, 1)).toBe(false);

    await sleep(1200);

    expect(await store.acquireCooldown(id, 1)).toBe(true);
  });

  it('counts within a fixed window and resets afterwards', async () => {
    const key = `otp:rl:test:${randomUUID()}:${Math.floor(Date.now() / 1000)}`;

    expect(await store.incrementRateLimit(key, 1)).toBe(1);
    expect(await store.incrementRateLimit(key, 1)).toBe(2);
    expect(await store.incrementRateLimit(key, 1)).toBe(3);

    await sleep(1200);

    expect(await store.incrementRateLimit(key, 1)).toBe(1);
  });
});
