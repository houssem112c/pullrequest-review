import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException
} from '@nestjs/common';
import type { Request } from 'express';
import { GithubAuthService } from './github-auth.service';
import type { GithubSessionUser } from './github-auth.service';

export interface GithubSessionRequest extends Request {
  githubSession: GithubSessionUser;
}

@Injectable()
export class GithubSessionGuard implements CanActivate {
  constructor(private readonly auth: GithubAuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<GithubSessionRequest>();
    const session = await this.auth.authenticate(request.headers.cookie);
    if (!session) {
      throw new UnauthorizedException('Sign in with GitHub to continue');
    }
    request.githubSession = session;
    return true;
  }
}
