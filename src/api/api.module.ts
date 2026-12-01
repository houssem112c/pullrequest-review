import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { WebhookController } from './webhook.controller';
import { WebhookService } from './webhook.service';
import { ReviewsController } from './reviews.controller';
import { ReviewsService } from './reviews.service';
import { GithubAuthController } from './github-auth.controller';
import { GithubAuthService } from './github-auth.service';
import { GithubSessionGuard } from './github-session.guard';
import { PrismaService } from '../database/prisma.service';

@Module({
  imports: [BullModule.registerQueue({ name: 'pull-request-reviews' })],
  controllers: [WebhookController, ReviewsController, GithubAuthController],
  providers: [PrismaService, WebhookService, ReviewsService, GithubAuthService, GithubSessionGuard]
})
export class ApiModule {}
