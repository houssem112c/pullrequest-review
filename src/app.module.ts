import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ApiModule } from './api/api.module';
import { PrismaService } from './database/prisma.service';
import { ReviewWorker } from './review/review.worker';
import { ReviewService } from './review/review.service';
import { GithubService } from './review/github.service';
import { ContextBuilder } from './review/context.builder';
import { DiffProcessor } from './review/diff.processor';
import { AgentRunner } from './review/agent.runner';
import { ReviewOrchestrator } from './review/review.orchestrator';
import { ReviewPublisher } from './review/review.publisher';
import { LangfuseService } from './review/langfuse.service';
import { redisConnectionOptions } from './redis-connection';

const processRole = process.env.PROCESS_ROLE ?? 'api';
const isWorker = processRole === 'worker' || processRole === 'combined';
const isApi = processRole !== 'worker';

const workerProviders = isWorker
  ? [
      PrismaService,
      ReviewWorker,
      ReviewService,
      GithubService,
      ContextBuilder,
      DiffProcessor,
      AgentRunner,
      ReviewOrchestrator,
      ReviewPublisher,
      LangfuseService
    ]
  : [];

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: redisConnectionOptions(config)
      })
    }),
    ...(isWorker ? [BullModule.registerQueue({ name: 'pull-request-reviews' })] : []),
    ...(isApi ? [ApiModule] : [])
  ],
  providers: workerProviders
})
export class AppModule {}
