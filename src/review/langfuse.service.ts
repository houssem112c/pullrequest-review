import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';

interface TraceEvent {
  name: string;
  input: unknown;
  output: unknown;
  metadata: Record<string, unknown>;
}

@Injectable()
export class LangfuseService {
  private readonly logger = new Logger(LangfuseService.name);

  constructor(private readonly config: ConfigService) {}

  async trace(trace: TraceEvent): Promise<void> {
    const publicKey = this.config.get<string>('LANGFUSE_PUBLIC_KEY');
    const secretKey = this.config.get<string>('LANGFUSE_SECRET_KEY');
    if (!publicKey && !secretKey) {
      return;
    }
    if (!publicKey || !secretKey) {
      this.logger.error('Both Langfuse public and secret keys must be configured');
      return;
    }

    const baseUrl = this.config.get<string>(
      'LANGFUSE_BASE_URL',
      'https://cloud.langfuse.com'
    ).replace(/\/+$/, '');
    try {
      const response = await fetch(`${baseUrl}/api/public/ingestion`, {
        method: 'POST',
        headers: {
          authorization: `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString('base64')}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          batch: [{
            id: randomUUID(),
            type: 'trace-create',
            timestamp: new Date().toISOString(),
            body: {
              id: randomUUID(),
              name: trace.name,
              input: trace.input,
              output: trace.output,
              metadata: trace.metadata
            }
          }]
        })
      });
      if (!response.ok) {
        this.logger.error(`Langfuse trace submission failed (${response.status})`);
      }
    } catch (error) {
      this.logger.error(
        `Langfuse trace submission failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}
