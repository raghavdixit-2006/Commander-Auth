import type { Redis } from 'ioredis';

/**
 * Fixed-window counter. The window bucket is part of the key, so the TTL is
 * only written on the first increment. Identical to the OTP limiter: one
 * round trip, no read-modify-write race.
 */
const RATE_LIMIT_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return current
`;

const PREFIX = 'accounts:rate:';

export class RedisAuthRateLimiter {
  constructor(private readonly redis: Redis) {}

  async hit(key: string, windowSeconds: number): Promise<number> {
    const result = (await this.redis.eval(
      RATE_LIMIT_LUA,
      1,
      `${PREFIX}${key}`,
      String(windowSeconds * 1000),
    )) as number;

    return Number(result);
  }
}
