import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { parse } from 'yaml';
import { GithubService } from './github.service';
import { DiffChunk, ReviewConfig, ReviewJob } from './review.types';

const DEFAULT_CONFIG: ReviewConfig = {
  minConfidence: 0.7,
  maxComments: 8,
  ignoredFiles: [],
  extraInstructions: ''
};

@Injectable()
export class ContextBuilder {
  constructor(
    private readonly github: GithubService,
    private readonly configService: ConfigService
  ) {}

  async build(
    job: ReviewJob,
    headSha: string,
    chunks: DiffChunk[]
  ): Promise<string> {
    const [readme, contributing] = await Promise.all([
      this.firstExisting(job, headSha, ['README.md', 'readme.md']),
      this.firstExisting(job, headSha, ['CONTRIBUTING.md', '.github/CONTRIBUTING.md'])
    ]);

    const changedFiles = [...new Set(chunks.map((chunk) => chunk.filePath))].slice(0, 40);
    const snippets = await Promise.all(
      changedFiles.map(async (path) => {
        const content = await this.github.getFile(job, path, headSha);
        if (!content) {
          return '';
        }
        const lines = content.split(/\r?\n/);
        const changed = chunks
          .filter((chunk) => chunk.filePath === path)
          .flatMap((chunk) => chunk.changedLines);
        const start = Math.max(1, Math.min(...changed) - 8);
        const end = Math.min(lines.length, Math.max(...changed) + 8);
        return `### ${path} (lines ${start}-${end})\n${lines
          .slice(start - 1, end)
          .map((line, index) => `${start + index}: ${line}`)
          .join('\n')}`;
      })
    );

    return [
      readme ? `## README\n${readme.slice(0, 6000)}` : '',
      contributing ? `## CONTRIBUTING\n${contributing.slice(0, 4000)}` : '',
      snippets.filter(Boolean).join('\n\n')
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  async loadConfig(job: ReviewJob, headSha: string): Promise<ReviewConfig> {
    const defaults = this.environmentDefaults();
    const content = await this.github.getFile(job, '.reviewpilot.yml', headSha);
    if (!content) {
      return defaults;
    }
    const parsed: unknown = parse(content);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('.reviewpilot.yml must contain a YAML object');
    }
    const raw = parsed as Record<string, unknown>;
    const minConfidence = raw.min_confidence ?? defaults.minConfidence;
    const maxComments = raw.max_comments ?? defaults.maxComments;
    const ignoredFiles = raw.ignored_files ?? defaults.ignoredFiles;
    const extraInstructions = raw.extra_instructions ?? defaults.extraInstructions;

    if (typeof minConfidence !== 'number' || minConfidence < 0 || minConfidence > 1) {
      throw new Error('review config min_confidence must be between 0 and 1');
    }
    if (!Number.isInteger(maxComments) || Number(maxComments) < 0 || Number(maxComments) > 30) {
      throw new Error('review config max_comments must be an integer from 0 to 30');
    }
    if (!Array.isArray(ignoredFiles) || ignoredFiles.some((item) => typeof item !== 'string')) {
      throw new Error('review config ignored_files must be a list of strings');
    }
    if (typeof extraInstructions !== 'string') {
      throw new Error('review config extra_instructions must be a string');
    }

    return {
      minConfidence,
      maxComments: Number(maxComments),
      ignoredFiles: ignoredFiles as string[],
      extraInstructions: extraInstructions.slice(0, 2000)
    };
  }

  private environmentDefaults(): ReviewConfig {
    const minConfidence = Number(
      this.configService.get<string>(
        'REVIEW_MIN_CONFIDENCE',
        String(DEFAULT_CONFIG.minConfidence)
      )
    );
    const maxComments = Number(
      this.configService.get<string>('REVIEW_MAX_COMMENTS', String(DEFAULT_CONFIG.maxComments))
    );
    if (!Number.isFinite(minConfidence) || minConfidence < 0 || minConfidence > 1) {
      throw new Error('REVIEW_MIN_CONFIDENCE must be between 0 and 1');
    }
    if (!Number.isInteger(maxComments) || maxComments < 0 || maxComments > 30) {
      throw new Error('REVIEW_MAX_COMMENTS must be an integer from 0 to 30');
    }
    return {
      ...DEFAULT_CONFIG,
      minConfidence,
      maxComments
    };
  }

  private async firstExisting(
    job: ReviewJob,
    headSha: string,
    paths: string[]
  ): Promise<string | null> {
    for (const path of paths) {
      const content = await this.github.getFile(job, path, headSha);
      if (content) {
        return content;
      }
    }
    return null;
  }
}
