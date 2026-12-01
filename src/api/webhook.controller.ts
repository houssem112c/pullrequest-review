import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Post,
  Req,
  UnauthorizedException
} from '@nestjs/common';
import { Request } from 'express';
import { WebhookService } from './webhook.service';

type RawBodyRequest = Request & { rawBody?: Buffer };

@Controller('webhooks/github')
export class WebhookController {
  constructor(private readonly webhookService: WebhookService) {}

  @Post()
  @HttpCode(202)
  async receive(
    @Req() request: RawBodyRequest,
    @Headers('x-hub-signature-256') signature?: string,
    @Headers('x-github-event') event?: string
  ): Promise<{ accepted: boolean; queued: boolean }> {
    if (!request.rawBody || !signature) {
      throw new UnauthorizedException('Missing raw request body or GitHub signature');
    }

    if (!this.webhookService.verifySignature(request.rawBody, signature)) {
      throw new UnauthorizedException('Invalid GitHub webhook signature');
    }

    if (!event) {
      throw new BadRequestException('Missing GitHub event header');
    }

    return this.webhookService.enqueuePullRequest(event, request.body);
  }
}
