import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { createHmac, timingSafeEqual } from 'node:crypto';

interface PullRequestWebhook {
  action?: string;
  installation?: { id?: number };
  repository?: { full_name?: string };
  pull_request?: {
    number?: number;
    head?: { sha?: string };
  };
}

@Injectable()
export class WebhookService {
  private readonly logger = new Logger(WebhookService.name);

  constructor(
    private readonly config: ConfigService,
    @InjectQueue('pull-request-reviews') private readonly queue: Queue
  ) {}

  verifySignature(rawBody: Buffer, signature: string): boolean {
    const secret = this.config.get<string>('GITHUB_WEBHOOK_SECRET');
    if (!secret) {
      throw new Error('GITHUB_WEBHOOK_SECRET is not configured');
    }

    const expected = `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
    const providedBuffer = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    return providedBuffer.length === expectedBuffer.length
      && timingSafeEqual(providedBuffer, expectedBuffer);
  }

  async enqueuePullRequest(
    event: string,
    payload: PullRequestWebhook
  ): Promise<{ accepted: boolean; queued: boolean }> {
    if (event !== 'pull_request') {
      return { accepted: true, queued: false };
    }

    const supportedActions = new Set(['opened', 'reopened', 'synchronize', 'ready_for_review']);
    if (!payload.action || !supportedActions.has(payload.action)) {
      return { accepted: true, queued: false };
    }

    const installationId = payload.installation?.id;
    const repository = payload.repository?.full_name;
    const pullNumber = payload.pull_request?.number;
    const headSha = payload.pull_request?.head?.sha;

    if (
      !Number.isInteger(installationId) ||
      !repository ||
      !Number.isInteger(pullNumber) ||
      !headSha
    ) {
      this.logger.warn('Ignoring malformed pull_request webhook payload');
      return { accepted: true, queued: false };
    }

    const [owner, repo] = repository.split('/');
    if (!owner || !repo || repository.split('/').length !== 2) {
      this.logger.warn(`Ignoring invalid repository name: ${repository}`);
      return { accepted: true, queued: false };
    }

    const jobId = `${encodeURIComponent(repository)}-${pullNumber}-${headSha}`;
    await this.queue.add(
      'review',
      { installationId, owner, repo, pullNumber, headSha },
      {
        jobId,
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: { age: 604800, count: 1000 },
        removeOnFail: { age: 2592000, count: 5000 }
      }
    );

    return { accepted: true, queued: true };
  }
}
