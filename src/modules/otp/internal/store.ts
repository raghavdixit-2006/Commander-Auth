import type { Redis } from 'ioredis';

/**
 * Atomic verify: check the hash, consume on success, count the failure, and
 * delete the challenge once attempts are exhausted — all in one round trip so
 * two concurrent guesses cannot both see the same attempt count.
 *
 * ARGV[1] = submitted HMAC
 * ARGV[2] = expected HMAC secret version
 */
const VERIFY_LUA = `
local key = KEYS[1]
local submitted = ARGV[1]
local expectedVersion = ARGV[2]

local hash = redis.call('HGET', key, 'h')
if not hash then
  return {'NOT_FOUND', 0, 0}
end

local version = redis.call('HGET', key, 'v')
if version ~= expectedVersion then
  redis.call('DEL', key)
  return {'STALE', 0, 0}
end

local attempts = tonumber(redis.call('HGET', key, 'a') or '0')
local max = tonumber(redis.call('HGET', key, 'm') or '0')

if max > 0 and attempts >= max then
  redis.call('DEL', key)
  return {'EXHAUSTED', attempts, 0}
end

if hash == submitted then
  redis.call('DEL', key)
  return {'MATCH', attempts + 1, max - attempts - 1}
end

attempts = redis.call('HINCRBY', key, 'a', 1)
local remaining = max - attempts

if remaining <= 0 then
  redis.call('DEL', key)
  return {'EXHAUSTED', attempts, 0}
end

return {'MISMATCH', attempts, remaining}
`;

/**
 * Fixed-window counter. The caller embeds the window bucket in the key, so
 * the TTL only needs to be set on the first increment.
 */
const RATE_LIMIT_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return current
`;

export type VerifyOutcome =
  | { kind: 'MATCH'; attempts: number; remaining: number }
  | { kind: 'MISMATCH'; attempts: number; remaining: number }
  | { kind: 'EXHAUSTED'; attempts: number; remaining: 0 }
  | { kind: 'STALE' }
  | { kind: 'NOT_FOUND' };

export interface CreateChallengeInput {
  id: string;
  hash: string;
  maxAttempts: number;
  hmacVersion: number;
  ttlSeconds: number;
}

export interface ChallengeStore {
  create(input: CreateChallengeInput): Promise<void>;
  rotate(input: CreateChallengeInput): Promise<void>;
  verifyAndConsume(id: string, hash: string, hmacVersion: number): Promise<VerifyOutcome>;
  remove(id: string): Promise<void>;
  /** Returns false when a cooldown is already active. */
  acquireCooldown(id: string, seconds: number): Promise<boolean>;
  incrementRateLimit(key: string, windowSeconds: number): Promise<number>;
}

export const challengeKey = (id: string): string => `otp:challenge:${id}`;
export const cooldownKey = (id: string): string => `otp:cooldown:${id}`;

export class RedisChallengeStore implements ChallengeStore {
  constructor(private readonly redis: Redis) {}

  async create(input: CreateChallengeInput): Promise<void> {
    await this.writeChallenge(input);
  }

  async rotate(input: CreateChallengeInput): Promise<void> {
    await this.writeChallenge(input);
  }

  async verifyAndConsume(id: string, hash: string, hmacVersion: number): Promise<VerifyOutcome> {
    const result = (await this.redis.eval(
      VERIFY_LUA,
      1,
      challengeKey(id),
      hash,
      String(hmacVersion),
    )) as [string, number, number];

    const [kind, attempts, remaining] = result;

    switch (kind) {
      case 'MATCH':
        return { kind: 'MATCH', attempts, remaining };
      case 'MISMATCH':
        return { kind: 'MISMATCH', attempts, remaining };
      case 'EXHAUSTED':
        return { kind: 'EXHAUSTED', attempts, remaining: 0 };
      case 'STALE':
        return { kind: 'STALE' };
      default:
        return { kind: 'NOT_FOUND' };
    }
  }

  async remove(id: string): Promise<void> {
    await this.redis.del(challengeKey(id));
  }

  async acquireCooldown(id: string, seconds: number): Promise<boolean> {
    if (seconds <= 0) {
      return true;
    }

    const result = await this.redis.set(cooldownKey(id), '1', 'PX', seconds * 1000, 'NX');
    return result === 'OK';
  }

  async incrementRateLimit(key: string, windowSeconds: number): Promise<number> {
    const count = await this.redis.eval(RATE_LIMIT_LUA, 1, key, String(windowSeconds * 1000));
    return Number(count);
  }

  private async writeChallenge(input: CreateChallengeInput): Promise<void> {
    const key = challengeKey(input.id);

    const results = await this.redis
      .multi()
      .del(key)
      .hset(
        key,
        'h',
        input.hash,
        'a',
        '0',
        'm',
        String(input.maxAttempts),
        'v',
        String(input.hmacVersion),
      )
      .pexpire(key, input.ttlSeconds * 1000)
      .exec();

    if (!results) {
      throw new Error('Redis transaction for OTP challenge was aborted');
    }

    for (const [error] of results) {
      if (error) {
        throw error;
      }
    }
  }
}
