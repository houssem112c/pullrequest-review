import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { ReviewService } from './review.service';
import { ReviewJob } from './review.types';

@Processor('pull-request-reviews', { concurrency: 2 })
export class ReviewWorker extends WorkerHost {
  constructor(private readonly reviews: ReviewService) {
    super();
  }

  async process(job: Job<ReviewJob>): Promise<void> {
    if (job.name !== 'review') {
      throw new Error(`Unsupported queue job: ${job.name}`);
    }
    await this.reviews.process(job.data);
  }
}
