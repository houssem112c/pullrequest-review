import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { createHmac } from 'node:crypto';
import { WebhookService } from './webhook.service';

describe('WebhookService', () => {
  const rawBody = Buffer.from('{"action":"opened"}');
  const signature = `sha256=${createHmac('sha256', 'test-secret').update(rawBody).digest('hex')}`;

  it('accepts a valid GitHub HMAC and rejects modified signatures', () => {
    const service = new WebhookService(
      new ConfigService({ GITHUB_WEBHOOK_SECRET: 'test-secret' }),
      {} as Queue
    );

    expect(service.verifySignature(rawBody, signature)).toBe(true);
    expect(service.verifySignature(rawBody, `${signature}0`)).toBe(false);
  });
});
