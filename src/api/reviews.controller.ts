import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards
} from '@nestjs/common';
import { GithubSessionGuard } from './github-session.guard';
import type { GithubSessionRequest } from './github-session.guard';
import { ReviewsService } from './reviews.service';

@Controller('api')
@UseGuards(GithubSessionGuard)
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get('dashboard')
  getDashboard(@Req() request: GithubSessionRequest) {
    return this.reviews.getDashboard(request.githubSession.repositories);
  }

  @Get('reviews')
  listReviews(
    @Req() request: GithubSessionRequest,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string
  ) {
    return this.reviews.listReviews(
      { status, search, page, pageSize },
      request.githubSession.repositories
    );
  }

  @Get('reviews/:reviewId')
  async getReview(
    @Param('reviewId') reviewId: string,
    @Req() request: GithubSessionRequest
  ) {
    const review = await this.reviews.getReview(
      reviewId,
      request.githubSession.repositories
    );
    if (!review) {
      throw new NotFoundException('Review not found');
    }
    return review;
  }

  @Post('reviews/:reviewId/findings/:findingId/feedback')
  async submitFeedback(
    @Param('reviewId') reviewId: string,
    @Param('findingId') findingId: string,
    @Body() body: { helpful?: unknown; comment?: unknown },
    @Req() request: GithubSessionRequest
  ) {
    if (typeof body.helpful !== 'boolean') {
      throw new BadRequestException('helpful must be a boolean');
    }
    if (body.comment !== undefined && typeof body.comment !== 'string') {
      throw new BadRequestException('comment must be a string');
    }
    const feedback = await this.reviews.submitFeedback(
      reviewId,
      findingId,
      body.helpful,
      typeof body.comment === 'string' ? body.comment : undefined,
      request.githubSession.repositories
    );
    if (!feedback) {
      throw new NotFoundException('Review finding not found');
    }
    return feedback;
  }
}
