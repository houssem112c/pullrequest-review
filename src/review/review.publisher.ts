import { Injectable } from '@nestjs/common';
import { GithubService } from './github.service';
import { OrchestratedReview } from './review.orchestrator';
import { ReviewJob } from './review.types';

@Injectable()
export class ReviewPublisher {
  constructor(private readonly github: GithubService) {}

  async publish(job: ReviewJob, review: OrchestratedReview): Promise<void> {
    if (!(await this.github.hasCurrentHead(job))) {
      throw new Error('Pull request head changed while review was running; refusing to publish stale comments');
    }
    await this.github.publishReview(job, review.summary, review.findings);
  }
}
