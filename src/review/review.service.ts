import { Injectable, Logger } from '@nestjs/common';
import { Prisma, ReviewStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { GithubService } from './github.service';
import { ReviewOrchestrator } from './review.orchestrator';
import { ReviewPublisher } from './review.publisher';
import { ReviewJob } from './review.types';

@Injectable()
export class ReviewService {
  private readonly logger = new Logger(ReviewService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly github: GithubService,
    private readonly orchestrator: ReviewOrchestrator,
    private readonly publisher: ReviewPublisher
  ) {}

  async process(job: ReviewJob): Promise<void> {
    await this.prisma.installation.upsert({
      where: { id: job.installationId },
      create: { id: job.installationId },
      update: {}
    });

    const review = await this.prisma.review.upsert({
      where: {
        repository_pullNumber_headSha: {
          repository: `${job.owner}/${job.repo}`,
          pullNumber: job.pullNumber,
          headSha: job.headSha
        }
      },
      create: {
        installationId: job.installationId,
        repository: `${job.owner}/${job.repo}`,
        pullNumber: job.pullNumber,
        headSha: job.headSha,
        status: ReviewStatus.PROCESSING
      },
      update: { error: null }
    });

    if (review.status === ReviewStatus.COMPLETED) {
      this.logger.log(`Review already completed for ${job.owner}/${job.repo}#${job.pullNumber}`);
      return;
    }

    try {
      const pullRequest = await this.github.getPullRequest(job);
      const result = await this.orchestrator.review(job, pullRequest);
      await this.publisher.publish(job, result);
      await this.prisma.$transaction(async (transaction) => {
        await transaction.finding.deleteMany({ where: { reviewId: review.id } });
        if (result.findings.length > 0) {
          await transaction.finding.createMany({
            data: result.findings.map((finding) => ({
              reviewId: review.id,
              ...finding
            }))
          });
        }
        if (result.usage.length > 0) {
          await transaction.tokenUsage.createMany({
            data: result.usage.map((usage) => ({
              reviewId: review.id,
              provider: 'gemini',
              model: process.env.GEMINI_MODEL ?? 'gemini-3.8-flash',
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens
            }))
          });
        }
        await transaction.review.update({
          where: { id: review.id },
          data: {
            status: ReviewStatus.COMPLETED,
            summary: result.summary,
            error: null
          }
        });
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.prisma.review.update({
        where: { id: review.id },
        data: { status: ReviewStatus.FAILED, error: message.slice(0, 2000) }
      });
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        this.logger.error(`Review persistence failed (${error.code})`);
      }
      throw error;
    }
  }
}
