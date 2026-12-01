import { ConfigService } from '@nestjs/config';
import { redisConnectionOptions } from './redis-connection';

describe('redisConnectionOptions', () => {
  it('uses the Render Redis URL including TLS and credentials', () => {
    const config = {
      get: jest.fn((name: string) => (
        name === 'REDIS_URL'
          ? 'rediss://queue-user:p%40ss@redis.internal:6380/2'
          : undefined
      ))
    };

    expect(redisConnectionOptions(config as unknown as ConfigService)).toEqual({
      host: 'redis.internal',
      port: 6380,
      username: 'queue-user',
      password: 'p@ss',
      db: 2,
      tls: {}
    });
  });

  it('retains the local host and port configuration when no URL is set', () => {
    const values: Record<string, string> = {
      REDIS_HOST: 'localhost',
      REDIS_PORT: '6379',
      REDIS_PASSWORD: 'local-password'
    };
    const config = {
      get: jest.fn((name: string, defaultValue?: string) => values[name] ?? defaultValue)
    };

    expect(redisConnectionOptions(config as unknown as ConfigService)).toEqual({
      host: 'localhost',
      port: 6379,
      password: 'local-password'
    });
  });

  it('rejects unsupported Redis URL protocols', () => {
    const config = {
      get: jest.fn(() => 'https://redis.internal')
    };

    expect(() => redisConnectionOptions(config as unknown as ConfigService))
      .toThrow('REDIS_URL must use the redis:// or rediss:// protocol');
  });
});
