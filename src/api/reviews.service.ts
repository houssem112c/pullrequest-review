import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, ReviewStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';

const REVIEW_STATUSES = Object.values(ReviewStatus);

interface ReviewFilters {
  status?: string;
  search?: string;
  page?: string;
  pageSize?: string;
}

@Injectable()
export class ReviewsService {
  constructor(private readonly prisma: PrismaService) {}

  async getDashboard(repositories: string[]) {
    const reviewScope: Prisma.ReviewWhereInput = {
      repository: { in: repositories }
    };
    const findingScope: Prisma.FindingWhereInput = {
      review: reviewScope
    };
    const tokenUsageScope: Prisma.TokenUsageWhereInput = {
      review: reviewScope
    };
    const since = new Date();
    since.setDate(since.getDate() - 7);
    const [weeklyReviews, totalFindings, tokenUsage, recentReviews, severityGroups, statusGroups] =
      await Promise.all([
        this.prisma.review.count({
          where: { ...reviewScope, createdAt: { gte: since } }
        }),
        this.prisma.finding.count({ where: findingScope }),
        this.prisma.tokenUsage.aggregate({
          where: tokenUsageScope,
          _sum: { inputTokens: true, outputTokens: true, estimatedCostUsd: true }
        }),
        this.prisma.review.findMany({
          where: reviewScope,
          orderBy: { createdAt: 'desc' },
          take: 8,
          include: { _count: { select: { findings: true } } }
        }),
        this.prisma.finding.groupBy({
          where: findingScope,
          by: ['severity'],
          _count: { _all: true }
        }),
        this.prisma.review.groupBy({
          where: reviewScope,
          by: ['status'],
          _count: { _all: true }
        })
      ]);

    return {
      stats: {
        reviewsThisWeek: weeklyReviews,
        findings: totalFindings,
        tokensUsed: (tokenUsage._sum.inputTokens ?? 0) + (tokenUsage._sum.outputTokens ?? 0),
        estimatedCostUsd: tokenUsage._sum.estimatedCostUsd ?? 0
      },
      recentReviews,
      findingsBySeverity: severityGroups.map((group) => ({
        severity: group.severity,
        count: group._count._all
      })),
      reviewsByStatus: statusGroups.map((group) => ({
        status: group.status,
        count: group._count._all
      }))
    };
  }

  async listReviews(filters: ReviewFilters, repositories: string[]) {
    const page = this.parsePositiveInteger(filters.page, 1, 100000);
    const pageSize = this.parsePositiveInteger(filters.pageSize, 10, 50);
    const search = filters.search?.trim().slice(0, 120);
    const status = filters.status?.trim().toUpperCase();
    if (status && !REVIEW_STATUSES.includes(status as ReviewStatus)) {
      throw new BadRequestException(`Unsupported review status: ${status}`);
    }

    const where: Prisma.ReviewWhereInput = {
      repository: { in: repositories },
      ...(status ? { status: status as ReviewStatus } : {}),
      ...(search
        ? {
            OR: [
              { repository: { contains: search, mode: 'insensitive' } },
              { summary: { contains: search, mode: 'insensitive' } }
            ]
          }
        : {})
    };
    const [items, total] = await Promise.all([
      this.prisma.review.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { _count: { select: { findings: true } } }
      }),
      this.prisma.review.count({ where })
    ]);

    return { items, total, page, pageSize };
  }

  getReview(id: string, repositories: string[]) {
    return this.prisma.review.findFirst({
      where: { id, repository: { in: repositories } },
      include: {
        findings: { orderBy: [{ severity: 'asc' }, { createdAt: 'asc' }] },
        tokenUsage: { orderBy: { createdAt: 'desc' } },
        feedback: { select: { findingId: true, helpful: true } }
      }
    });
  }

  async submitFeedback(
    reviewId: string,
    findingId: string,
    helpful: boolean,
    comment: string | undefined,
    repositories: string[]
  ) {
    const finding = await this.prisma.finding.findFirst({
      where: {
        id: findingId,
        reviewId,
        review: { repository: { in: repositories } }
      },
      select: { id: true }
    });
    if (!finding) {
      return null;
    }
    return this.prisma.feedback.create({
      data: {
        reviewId,
        findingId,
        helpful,
        comment: comment?.trim().slice(0, 1000) || null
      }
    });
  }

  private parsePositiveInteger(
    value: string | undefined,
    fallback: number,
    max: number
  ): number {
    if (value === undefined) {
      return fallback;
    }
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
      throw new BadRequestException(`Expected an integer between 1 and ${max}`);
    }
    return parsed;
  }
}
