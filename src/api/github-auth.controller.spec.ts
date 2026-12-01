import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { PrismaService } from '../database/prisma.service';
import { GithubAuthService } from './github-auth.service';
import { GithubAuthController } from './github-auth.controller';

describe('GithubAuthController', () => {
  it('uses a secure cross-site session cookie by default in production', async () => {
    const values: Record<string, string> = {
      NODE_ENV: 'production',
      FRONTEND_URL: 'https://frontend.example.com'
    };
    const config = {
      get: jest.fn((name: string, defaultValue?: string) => values[name] ?? defaultValue)
    } as unknown as ConfigService;
    const auth = new GithubAuthService({} as unknown as PrismaService, config);
    jest.spyOn(auth, 'readCookie').mockReturnValue('state-cookie');
    jest.spyOn(auth, 'completeAuthorization').mockResolvedValue('session-token');
    const controller = new GithubAuthController(auth, config);
    const cookie = jest.fn();
    const response = {
      clearCookie: jest.fn(),
      cookie,
      redirect: jest.fn()
    } as unknown as Response;

    await controller.finishGithubLogin(
      'authorization-code',
      'oauth-state',
      undefined,
      { headers: { cookie: 'reviewpilot_oauth=state-cookie' } } as Request,
      response
    );

    expect(cookie).toHaveBeenCalledWith(
      'reviewpilot_session',
      'session-token',
      expect.objectContaining({ secure: true, sameSite: 'none', path: '/' })
    );
    expect(response.redirect).toHaveBeenCalledWith(302, 'https://frontend.example.com/');
  });
});
