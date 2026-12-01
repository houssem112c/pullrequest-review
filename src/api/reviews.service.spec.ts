import { PrismaService } from '../database/prisma.service';
import { ReviewsService } from './reviews.service';

describe('ReviewsService repository access', () => {
  it('scopes every dashboard metric to the signed-in user repositories', async () => {
    const repositories = ['owner/visible-repo'];
    const prisma = {
      review: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([])
      },
      finding: {
        count: jest.fn().mockResolvedValue(0),
        groupBy: jest.fn().mockResolvedValue([])
      },
      tokenUsage: {
        aggregate: jest.fn().mockResolvedValue({
          _sum: { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 }
        })
      }
    };
    const service = new ReviewsService(prisma as unknown as PrismaService);

    await service.getDashboard(repositories);

    expect(prisma.review.count).toHaveBeenCalledWith({
      where: {
        repository: { in: repositories },
        createdAt: expect.objectContaining({ gte: expect.any(Date) })
      }
    });
    expect(prisma.review.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { repository: { in: repositories } } })
    );
    expect(prisma.finding.count).toHaveBeenCalledWith({
      where: { review: { repository: { in: repositories } } }
    });
    expect(prisma.tokenUsage.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { review: { repository: { in: repositories } } }
      })
    );
    expect(prisma.finding.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { review: { repository: { in: repositories } } }
      })
    );
    expect(prisma.review.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { repository: { in: repositories } } })
    );
  });

  it('restricts review details to repositories the signed-in user can access', async () => {
    const prisma = {
      review: { findFirst: jest.fn().mockResolvedValue(null) }
    };
    const service = new ReviewsService(prisma as unknown as PrismaService);

    await service.getReview('review-id', ['owner/visible-repo']);

    expect(prisma.review.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'review-id',
          repository: { in: ['owner/visible-repo'] }
        }
      })
    );
  });

  it('prevents feedback writes for a repository outside the user access list', async () => {
    const prisma = {
      finding: { findFirst: jest.fn().mockResolvedValue(null) },
      feedback: { create: jest.fn() }
    };
    const service = new ReviewsService(prisma as unknown as PrismaService);

    const result = await service.submitFeedback(
      'review-id',
      'finding-id',
      true,
      undefined,
      ['owner/visible-repo']
    );

    expect(result).toBeNull();
    expect(prisma.finding.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          review: { repository: { in: ['owner/visible-repo'] } }
        })
      })
    );
    expect(prisma.feedback.create).not.toHaveBeenCalled();
  });
});
