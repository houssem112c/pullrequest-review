import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  UnauthorizedException
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GithubSession, GithubUser } from '@prisma/client';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual
} from 'node:crypto';
import { PrismaService } from '../database/prisma.service';

const SESSION_COOKIE = 'reviewpilot_session';
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const INSTALLATION_CACHE_MS = 5 * 60 * 1000;
const GITHUB_API = 'https://api.github.com';

interface OAuthState {
  state: string;
  verifier: string;
  createdAt: number;
}

interface GithubTokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  error?: string;
}

interface GithubProfileResponse {
  id?: number;
  login?: string;
  avatar_url?: string;
}

interface GithubInstallationsResponse {
  installations?: Array<{ id?: number }>;
}

interface GithubRepositoriesResponse {
  repositories?: Array<{ full_name?: string }>;
}

export interface GithubSessionUser {
  user: Pick<GithubUser, 'id' | 'login' | 'avatarUrl'>;
  repositories: string[];
}

@Injectable()
export class GithubAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService
  ) {}

  createAuthorizationRequest(): { authorizationUrl: string; stateCookie: string } {
    const clientId = this.requiredConfig('GITHUB_CLIENT_ID');
    const callbackUrl = this.requiredConfig('GITHUB_OAUTH_CALLBACK_URL');
    this.encryptionKey();

    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const flow: OAuthState = { state, verifier, createdAt: Date.now() };
    const authorizationUrl = new URL('https://github.com/login/oauth/authorize');
    authorizationUrl.searchParams.set('client_id', clientId);
    authorizationUrl.searchParams.set('redirect_uri', callbackUrl);
    authorizationUrl.searchParams.set('state', state);
    authorizationUrl.searchParams.set('code_challenge', challenge);
    authorizationUrl.searchParams.set('code_challenge_method', 'S256');
    authorizationUrl.searchParams.set('scope', 'offline_access');

    return {
      authorizationUrl: authorizationUrl.toString(),
      stateCookie: Buffer.from(JSON.stringify(flow)).toString('base64url')
    };
  }

  async completeAuthorization(
    code: string | undefined,
    state: string | undefined,
    stateCookie: string | undefined
  ): Promise<string> {
    if (!code || !state || !stateCookie) {
      throw new BadRequestException('GitHub authorization response is incomplete');
    }
    const flow = this.readOAuthState(stateCookie);
    if (
      !flow ||
      Date.now() - flow.createdAt > 10 * 60 * 1000 ||
      !this.safeEqual(flow.state, state)
    ) {
      throw new BadRequestException('GitHub authorization state is invalid or expired');
    }

    const tokens = await this.exchangeToken({
      code,
      code_verifier: flow.verifier
    });
    const profile = await this.githubRequest<GithubProfileResponse>(
      '/user',
      tokens.access_token as string,
      'load the signed-in user'
    );
    if (!Number.isSafeInteger(profile.id) || !profile.login) {
      throw new BadGatewayException('GitHub returned an invalid user profile');
    }

    const user = await this.prisma.githubUser.upsert({
      where: { id: profile.id as number },
      create: {
        id: profile.id as number,
        login: profile.login,
        avatarUrl: profile.avatar_url ?? null
      },
      update: {
        login: profile.login,
        avatarUrl: profile.avatar_url ?? null
      }
    });
    const rawSession = randomBytes(32).toString('base64url');
    const now = Date.now();
    await this.prisma.githubSession.create({
      data: {
        tokenHash: this.hash(rawSession),
        userId: user.id,
        accessTokenEncrypted: this.encrypt(tokens.access_token as string),
        refreshTokenEncrypted: tokens.refresh_token
          ? this.encrypt(tokens.refresh_token)
          : null,
        accessTokenExpiresAt: this.expiration(tokens.expires_in, now),
        refreshTokenExpiresAt: this.expiration(tokens.refresh_token_expires_in, now),
        expiresAt: new Date(now + SESSION_MAX_AGE_MS)
      }
    });
    return rawSession;
  }

  async authenticate(cookieHeader: string | undefined): Promise<GithubSessionUser | null> {
    const rawSession = this.readCookie(cookieHeader, SESSION_COOKIE);
    if (!rawSession) {
      return null;
    }
    let session = await this.prisma.githubSession.findUnique({
      where: { tokenHash: this.hash(rawSession) },
      include: { user: true }
    });
    if (!session) {
      return null;
    }
    if (session.expiresAt.getTime() <= Date.now()) {
      await this.prisma.githubSession.delete({ where: { id: session.id } });
      return null;
    }

    session = await this.refreshIfNeeded(session);
    if (!session) {
      return null;
    }

    let repositories = session.user.accessibleRepositories;
    const cacheExpired = !session.user.repositoriesSyncedAt
      || Date.now() - session.user.repositoriesSyncedAt.getTime() > INSTALLATION_CACHE_MS;
    if (cacheExpired) {
      try {
        repositories = await this.fetchAccessibleRepositories(
          this.decrypt(session.accessTokenEncrypted)
        );
      } catch (error) {
        if (error instanceof UnauthorizedException) {
          await this.prisma.githubSession.delete({ where: { id: session.id } });
          return null;
        }
        throw error;
      }
      await this.prisma.githubUser.update({
        where: { id: session.user.id },
        data: {
          accessibleRepositories: repositories,
          repositoriesSyncedAt: new Date()
        }
      });
    }
    return {
      user: {
        id: session.user.id,
        login: session.user.login,
        avatarUrl: session.user.avatarUrl
      },
      repositories
    };
  }

  async logout(cookieHeader: string | undefined): Promise<void> {
    const rawSession = this.readCookie(cookieHeader, SESSION_COOKIE);
    if (!rawSession) {
      return;
    }
    await this.prisma.githubSession.deleteMany({
      where: { tokenHash: this.hash(rawSession) }
    });
  }

  readCookie(cookieHeader: string | undefined, name: string): string | undefined {
    const prefix = `${name}=`;
    return cookieHeader
      ?.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(prefix))
      ?.slice(prefix.length);
  }

  private async refreshIfNeeded(
    session: GithubSession & { user: GithubUser }
  ): Promise<(GithubSession & { user: GithubUser }) | null> {
    const expiry = session.accessTokenExpiresAt?.getTime();
    if (expiry === undefined || expiry > Date.now() + 60_000) {
      return session;
    }
    if (!session.refreshTokenEncrypted) {
      await this.prisma.githubSession.delete({ where: { id: session.id } });
      return null;
    }

    const refreshTokenExpiry = session.refreshTokenExpiresAt?.getTime();
    if (refreshTokenExpiry !== undefined && refreshTokenExpiry <= Date.now()) {
      await this.prisma.githubSession.delete({ where: { id: session.id } });
      return null;
    }
    let tokens: Awaited<ReturnType<GithubAuthService['exchangeToken']>>;
    try {
      tokens = await this.exchangeToken({
        grant_type: 'refresh_token',
        refresh_token: this.decrypt(session.refreshTokenEncrypted)
      });
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        await this.prisma.githubSession.delete({ where: { id: session.id } });
        return null;
      }
      throw error;
    }
    return this.prisma.githubSession.update({
      where: { id: session.id },
      data: {
        accessTokenEncrypted: this.encrypt(tokens.access_token as string),
        refreshTokenEncrypted: tokens.refresh_token
          ? this.encrypt(tokens.refresh_token)
          : session.refreshTokenEncrypted,
        accessTokenExpiresAt: this.expiration(tokens.expires_in, Date.now()),
        refreshTokenExpiresAt: this.expiration(tokens.refresh_token_expires_in, Date.now())
          ?? session.refreshTokenExpiresAt
      },
      include: { user: true }
    });
  }

  private async fetchAccessibleRepositories(accessToken: string): Promise<string[]> {
    const installationIds: number[] = [];
    for (let page = 1; ; page += 1) {
      const result = await this.githubRequest<GithubInstallationsResponse>(
        `/user/installations?per_page=100&page=${page}`,
        accessToken,
        'list accessible GitHub App installations'
      );
      const installations = result.installations ?? [];
      for (const installation of installations) {
        if (Number.isSafeInteger(installation.id) && (installation.id as number) > 0) {
          installationIds.push(installation.id as number);
        }
      }
      if (installations.length < 100) {
        break;
      }
    }

    const repositories = new Set<string>();
    for (const installationId of installationIds) {
      for (let page = 1; ; page += 1) {
        const result = await this.githubRequest<GithubRepositoriesResponse>(
          `/user/installations/${installationId}/repositories?per_page=100&page=${page}`,
          accessToken,
          'list repositories accessible to the signed-in user'
        );
        const pageRepositories = result.repositories ?? [];
        for (const repository of pageRepositories) {
          if (repository.full_name) {
            repositories.add(repository.full_name);
          }
        }
        if (pageRepositories.length < 100) {
          break;
        }
      }
    }
    return [...repositories];
  }

  private async githubRequest<T>(
    path: string,
    accessToken: string,
    action: string
  ): Promise<T> {
    const response = await fetch(new URL(path, GITHUB_API), {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${accessToken}`,
        'x-github-api-version': '2022-11-28'
      }
    });
    if (!response.ok) {
      if (response.status === 401) {
        throw new UnauthorizedException('GitHub authorization expired or was revoked');
      }
      throw new BadGatewayException(`Unable to ${action} with GitHub (HTTP ${response.status})`);
    }
    return response.json() as Promise<T>;
  }

  private async exchangeToken(parameters: Record<string, string>): Promise<{
    access_token: string;
    expires_in?: number;
    refresh_token?: string;
    refresh_token_expires_in?: number;
  }> {
    const clientId = this.requiredConfig('GITHUB_CLIENT_ID');
    const clientSecret = this.requiredConfig('GITHUB_CLIENT_SECRET');
    const callbackUrl = this.requiredConfig('GITHUB_OAUTH_CALLBACK_URL');
    const form = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: callbackUrl,
      ...parameters
    });
    const response = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/x-www-form-urlencoded'
      },
      body: form
    });
    if (!response.ok) {
      throw new BadGatewayException(`GitHub token exchange failed (HTTP ${response.status})`);
    }
    const tokens = await response.json() as GithubTokenResponse;
    if (tokens.error || !tokens.access_token) {
      throw new UnauthorizedException('GitHub did not authorize this sign-in');
    }
    return {
      access_token: tokens.access_token,
      expires_in: tokens.expires_in,
      refresh_token: tokens.refresh_token,
      refresh_token_expires_in: tokens.refresh_token_expires_in
    };
  }

  private requiredConfig(name: string): string {
    const value = this.config.get<string>(name)?.trim();
    if (!value) {
      throw new BadRequestException(`${name} is not configured`);
    }
    return value;
  }

  private encryptionKey(): Buffer {
    const encodedKey = this.config.get<string>('SESSION_ENCRYPTION_KEY');
    if (!encodedKey) {
      throw new BadRequestException('SESSION_ENCRYPTION_KEY is not configured');
    }
    const key = Buffer.from(encodedKey, 'base64');
    if (key.length !== 32) {
      throw new BadRequestException('SESSION_ENCRYPTION_KEY must be a base64-encoded 32-byte key');
    }
    return key;
  }

  private encrypt(value: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return [
      iv.toString('base64url'),
      cipher.getAuthTag().toString('base64url'),
      ciphertext.toString('base64url')
    ].join('.');
  }

  private decrypt(value: string): string {
    const [encodedIv, encodedTag, encodedCiphertext] = value.split('.');
    if (!encodedIv || !encodedTag || !encodedCiphertext) {
      throw new UnauthorizedException('Stored GitHub session is invalid');
    }
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.encryptionKey(),
        Buffer.from(encodedIv, 'base64url')
      );
      decipher.setAuthTag(Buffer.from(encodedTag, 'base64url'));
      return Buffer.concat([
        decipher.update(Buffer.from(encodedCiphertext, 'base64url')),
        decipher.final()
      ]).toString('utf8');
    } catch {
      throw new UnauthorizedException('Stored GitHub session cannot be decrypted');
    }
  }

  private hash(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private safeEqual(left: string, right: string): boolean {
    const leftHash = createHmac('sha256', 'reviewpilot-oauth-state').update(left).digest();
    const rightHash = createHmac('sha256', 'reviewpilot-oauth-state').update(right).digest();
    return timingSafeEqual(leftHash, rightHash);
  }

  private readOAuthState(value: string): OAuthState | null {
    try {
      const state = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as OAuthState;
      return typeof state.state === 'string'
        && typeof state.verifier === 'string'
        && Number.isFinite(state.createdAt)
        ? state
        : null;
    } catch {
      return null;
    }
  }

  private expiration(seconds: number | undefined, from: number): Date | null {
    return Number.isSafeInteger(seconds) && (seconds as number) > 0
      ? new Date(from + (seconds as number) * 1000)
      : null;
  }
}
