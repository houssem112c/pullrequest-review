import type { ConfigService } from '@nestjs/config';

export function redisConnectionOptions(config: ConfigService) {
  const redisUrl = config.get<string>('REDIS_URL');
  if (!redisUrl) {
    return {
      host: config.get<string>('REDIS_HOST', 'localhost'),
      port: Number(config.get<string>('REDIS_PORT', '6379')),
      password: config.get<string>('REDIS_PASSWORD') || undefined
    };
  }

  const parsed = new URL(redisUrl);
  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new Error('REDIS_URL must use the redis:// or rediss:// protocol');
  }
  const database = parsed.pathname.slice(1);
  if (database && !/^\d+$/.test(database)) {
    throw new Error('REDIS_URL path must be a numeric database index');
  }
  return {
    host: parsed.hostname,
    port: Number(parsed.port || '6379'),
    ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
    ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
    ...(database ? { db: Number(database) } : {}),
    ...(parsed.protocol === 'rediss:' ? { tls: {} } : {})
  };
}
