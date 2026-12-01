import {
  Controller,
  Get,
  Post,
  Query,
  Req,
  Res
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { GithubAuthService } from './github-auth.service';

const SESSION_COOKIE = 'reviewpilot_session';
const OAUTH_COOKIE = 'reviewpilot_oauth';
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

@Controller('auth')
export class GithubAuthController {
  constructor(
    private readonly auth: GithubAuthService,
    private readonly config: ConfigService
  ) {}

  @Get('github')
  startGithubLogin(@Res() response: Response): void {
    const { authorizationUrl, stateCookie } = this.auth.createAuthorizationRequest();
    response.cookie(OAUTH_COOKIE, stateCookie, {
      ...this.cookieOptions('/auth/github/callback'),
      maxAge: 10 * 60 * 1000
    });
    response.redirect(302, authorizationUrl);
  }

  @Get('github/callback')
  async finishGithubLogin(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') oauthError: string | undefined,
    @Req() request: Request,
    @Res() response: Response
  ): Promise<void> {
    response.clearCookie(OAUTH_COOKIE, this.cookieOptions('/auth/github/callback'));
    if (oauthError) {
      response.redirect(302, this.frontendUrl(`/?auth=denied`));
      return;
    }

    const sessionCookie = await this.auth.completeAuthorization(
      code,
      state,
      this.auth.readCookie(request.headers.cookie, OAUTH_COOKIE)
    );
    response.cookie(SESSION_COOKIE, sessionCookie, {
      ...this.cookieOptions('/'),
      maxAge: SESSION_MAX_AGE_MS
    });
    response.redirect(302, this.frontendUrl('/'));
  }

  @Get('session')
  async getSession(@Req() request: Request) {
    const session = await this.auth.authenticate(request.headers.cookie);
    return session
      ? {
          authenticated: true,
          user: {
            id: session.user.id,
            login: session.user.login,
            avatarUrl: session.user.avatarUrl
          }
        }
      : { authenticated: false };
  }

  @Post('logout')
  async logout(@Req() request: Request, @Res() response: Response): Promise<void> {
    await this.auth.logout(request.headers.cookie);
    response.clearCookie(SESSION_COOKIE, this.cookieOptions('/'));
    response.status(200).json({ loggedOut: true });
  }

  private cookieOptions(path: string) {
    const isRender = this.config.get<string>('RENDER') === 'true';
    const isProduction = this.config.get<string>('NODE_ENV') === 'production';
    const defaultSameSite = isRender || isProduction ? 'none' : 'lax';
    const sameSite = this.config.get<string>('COOKIE_SAME_SITE', defaultSameSite).toLowerCase();
    return {
      httpOnly: true,
      secure: isRender || isProduction || sameSite === 'none',
      sameSite: (sameSite === 'none' ? 'none' : 'lax') as 'none' | 'lax',
      path
    };
  }

  private frontendUrl(path: string): string {
    const configuredUrl = this.config.get<string>('FRONTEND_URL')
      ?? this.config.get<string>('FRONTEND_ORIGIN', 'http://localhost:5173').split(',')[0];
    return new URL(path, configuredUrl).toString();
  }
}
