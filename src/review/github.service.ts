import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createAppAuth } from '@octokit/auth-app';
import { Octokit } from '@octokit/rest';
import { PullRequestData, ReviewFinding, ReviewJob } from './review.types';

@Injectable()
export class GithubService {
  private readonly clients = new Map<number, Octokit>();

  constructor(private readonly config: ConfigService) {}

  async getPullRequest(job: ReviewJob): Promise<PullRequestData> {
    const octokit = await this.client(job.installationId);
    const pullResponse = await octokit.pulls.get({
      owner: job.owner,
      repo: job.repo,
      pull_number: job.pullNumber
    });
    const diffResponse = await octokit.request(
      'GET /repos/{owner}/{repo}/pulls/{pull_number}',
      {
        owner: job.owner,
        repo: job.repo,
        pull_number: job.pullNumber,
        headers: { accept: 'application/vnd.github.v3.diff' }
      }
    );

    if (pullResponse.data.head.sha !== job.headSha) {
      throw new Error(`Pull request head changed before review (${job.headSha})`);
    }
    if (typeof diffResponse.data !== 'string') {
      throw new Error('GitHub did not return a pull request diff');
    }

    return {
      title: pullResponse.data.title,
      body: pullResponse.data.body ?? '',
      baseBranch: pullResponse.data.base.ref,
      headSha: pullResponse.data.head.sha,
      diff: diffResponse.data,
      htmlUrl: pullResponse.data.html_url
    };
  }

  async hasCurrentHead(job: ReviewJob): Promise<boolean> {
    const octokit = await this.client(job.installationId);
    const response = await octokit.pulls.get({
      owner: job.owner,
      repo: job.repo,
      pull_number: job.pullNumber
    });
    return response.data.head.sha === job.headSha;
  }

  async getFile(job: ReviewJob, path: string, ref: string): Promise<string | null> {
    const octokit = await this.client(job.installationId);
    try {
      const response = await octokit.repos.getContent({
        owner: job.owner,
        repo: job.repo,
        path,
        ref
      });
      if (Array.isArray(response.data) || response.data.type !== 'file') {
        return null;
      }
      return Buffer.from(response.data.content, 'base64').toString('utf8');
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'status' in error &&
        error.status === 404
      ) {
        return null;
      }
      throw error;
    }
  }

  async publishReview(
    job: ReviewJob,
    summary: string,
    findings: ReviewFinding[]
  ): Promise<void> {
    const octokit = await this.client(job.installationId);
    const marker = `<!-- reviewpilot:${job.owner}/${job.repo}#${job.pullNumber}:${job.headSha} -->`;
    const existing = await octokit.paginate(octokit.pulls.listReviews, {
      owner: job.owner,
      repo: job.repo,
      pull_number: job.pullNumber,
      per_page: 100
    });
    if (existing.some((review) => review.commit_id === job.headSha && review.body?.includes(marker))) {
      return;
    }
    await octokit.pulls.createReview({
      owner: job.owner,
      repo: job.repo,
      pull_number: job.pullNumber,
      commit_id: job.headSha,
      event: 'COMMENT',
      body: `${summary}\n\n${marker}`,
      comments: findings.map((finding) => {
        const suggestion = finding.suggestion
          ? `\n\n\`\`\`suggestion\n${finding.suggestion}\n\`\`\``
          : '';
        return {
          path: finding.filePath,
          line: finding.line,
          side: 'RIGHT' as const,
          body: `**${finding.severity.toUpperCase()} · ${finding.category} · ${finding.title}**\n\n${finding.body}${suggestion}`
        };
      })
    });
  }

  private async client(installationId: number): Promise<Octokit> {
    const cached = this.clients.get(installationId);
    if (cached) {
      return cached;
    }

    const appId = this.config.get<string>('GITHUB_APP_ID');
    const privateKey = this.config.get<string>('GITHUB_PRIVATE_KEY')?.replace(/\\n/g, '\n');
    if (!appId || !Number.isInteger(Number(appId)) || Number(appId) < 1 || !privateKey) {
      throw new Error('GITHUB_APP_ID and GITHUB_PRIVATE_KEY must be configured');
    }
    const octokit = new Octokit({
      authStrategy: createAppAuth,
      auth: { appId: Number(appId), privateKey, installationId }
    });
    this.clients.set(installationId, octokit);
    return octokit;
  }
}
