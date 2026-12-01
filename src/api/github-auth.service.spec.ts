import { createHash } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { GithubAuthService } from './github-auth.service';

afterEach(() => {
  jest.restoreAllMocks();
});

describe('GithubAuthService', () => {
  const encryptionKey = Buffer.alloc(32, 7).toString('base64');
  const configValues: Record<string, string> = {
    GITHUB_CLIENT_ID: 'client-id',
    GITHUB_CLIENT_SECRET: 'client-secret',
    GITHUB_OAUTH_CALLBACK_URL: 'https://reviewpilot-api.onrender.com/auth/github/callback',
    SESSION_ENCRYPTION_KEY: encryptionKey
  };
  let prisma: {
    githubUser: { upsert: jest.Mock };
    githubSession: { create: jest.Mock };
  };
  let service: GithubAuthService;

  beforeEach(() => {
    prisma = {
      githubUser: {
        upsert: jest.fn().mockResolvedValue({
          id: 123,
          login: 'test-user',
          avatarUrl: null
        })
      },
      githubSession: { create: jest.fn().mockResolvedValue({}) }
    };
    const config = {
      get: jest.fn((name: string, defaultValue?: string) => configValues[name] ?? defaultValue)
    };
    service = new GithubAuthService(
      prisma as unknown as PrismaService,
      config as unknown as ConfigService
    );
  });

  it('creates a GitHub authorization URL with the Render callback and PKCE', () => {
    const { authorizationUrl, stateCookie } = service.createAuthorizationRequest();
    const url = new URL(authorizationUrl);
    const flow = JSON.parse(Buffer.from(stateCookie, 'base64url').toString('utf8')) as {
      state: string;
      verifier: string;
    };

    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(url.searchParams.get('redirect_uri')).toBe(configValues.GITHUB_OAUTH_CALLBACK_URL);
    expect(url.searchParams.get('scope')).toBe('offline_access');
    expect(url.searchParams.get('state')).toBe(flow.state);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(flow.verifier).digest('base64url')
    );
  });

  it('rejects a mismatched OAuth state before exchanging a code', async () => {
    const { stateCookie } = service.createAuthorizationRequest();
    const fetchMock = jest.fn();
    jest.spyOn(global, 'fetch').mockImplementation(fetchMock);

    await expect(
      service.completeAuthorization('auth-code', 'different-state', stateCookie)
    ).rejects.toThrow('GitHub authorization state is invalid or expired');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('exchanges a valid OAuth code and stores only encrypted tokens', async () => {
    const { stateCookie } = service.createAuthorizationRequest();
    const flow = JSON.parse(Buffer.from(stateCookie, 'base64url').toString('utf8')) as {
      state: string;
    };
    const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/login/oauth/access_token')) {
        return new Response(JSON.stringify({
          access_token: 'ghu-private-access-token',
          refresh_token: 'ghr-private-refresh-token',
          expires_in: 28800,
          refresh_token_expires_in: 15897600
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        id: 123,
        login: 'test-user',
        avatar_url: null
      }), { status: 200 });
    });

    const sessionToken = await service.completeAuthorization(
      'auth-code',
      flow.state,
      stateCookie
    );

    expect(sessionToken).toHaveLength(43);
    const storedSession = prisma.githubSession.create.mock.calls[0][0].data;
    expect(storedSession.accessTokenEncrypted).not.toContain('ghu-private-access-token');
    expect(storedSession.refreshTokenEncrypted).not.toContain('ghr-private-refresh-token');
    expect(storedSession.tokenHash).not.toBe(sessionToken);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
