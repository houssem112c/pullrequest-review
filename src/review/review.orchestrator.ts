import { Injectable } from '@nestjs/common';
import { AgentRunner } from './agent.runner';
import { DiffProcessor } from './diff.processor';
import { ReviewFinding, ReviewJob, PullRequestData } from './review.types';
import { ContextBuilder } from './context.builder';
import { GithubService } from './github.service';

export interface OrchestratedReview {
  summary: string;
  findings: ReviewFinding[];
  usage: Array<{ role: string; inputTokens: number; outputTokens: number }>;
}

const SEVERITY_RANK: Record<ReviewFinding['severity'], number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1
};

@Injectable()
export class ReviewOrchestrator {
  constructor(
    private readonly github: GithubService,
    private readonly contextBuilder: ContextBuilder,
    private readonly diffProcessor: DiffProcessor,
    private readonly agents: AgentRunner
  ) {}

  async review(job: ReviewJob, pullRequest: PullRequestData): Promise<OrchestratedReview> {
    const config = await this.contextBuilder.loadConfig(job, pullRequest.headSha);
    const chunks = this.diffProcessor.process(pullRequest.diff, config.ignoredFiles);
    if (chunks.length === 0) {
      return {
        summary: this.summary(pullRequest, []),
        findings: [],
        usage: []
      };
    }

    const context = await this.contextBuilder.build(job, pullRequest.headSha, chunks);
    const roles: ReviewFinding['category'][] = ['security', 'bug', 'style', 'test'];
    const agentResults = await Promise.all(
      roles.map(async (role) => ({
        role,
        result: await this.agents.run(
          role,
          chunks,
          context,
          pullRequest.title,
          pullRequest.body,
          config.extraInstructions
        )
      }))
    );
    const changedLines = new Map<string, Set<number>>();
    for (const chunk of chunks) {
      const lines = changedLines.get(chunk.filePath) ?? new Set<number>();
      chunk.changedLines.forEach((line) => lines.add(line));
      changedLines.set(chunk.filePath, lines);
    }

    const unique = new Map<string, ReviewFinding>();
    for (const { result } of agentResults) {
      for (const finding of result.findings) {
        if (
          !changedLines.get(finding.filePath)?.has(finding.line) ||
          finding.confidence < config.minConfidence
        ) {
          continue;
        }
        const key = `${finding.filePath}:${finding.line}:${finding.title.toLowerCase().trim()}`;
        const current = unique.get(key);
        if (
          !current ||
          SEVERITY_RANK[finding.severity] > SEVERITY_RANK[current.severity] ||
          (finding.severity === current.severity && finding.confidence > current.confidence)
        ) {
          unique.set(key, finding);
        }
      }
    }

    const findings = [...unique.values()]
      .sort((left, right) =>
        SEVERITY_RANK[right.severity] - SEVERITY_RANK[left.severity] ||
        right.confidence - left.confidence
      )
      .slice(0, config.maxComments);

    return {
      summary: this.summary(pullRequest, findings),
      findings,
      usage: agentResults.map(({ role, result }) => ({
        role,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens
      }))
    };
  }

  private summary(pullRequest: PullRequestData, findings: ReviewFinding[]): string {
    const heading = `## ReviewPilot review\n\n[${pullRequest.title}](${pullRequest.htmlUrl})`;
    if (findings.length === 0) {
      return `${heading}\n\nNo actionable findings met the configured confidence threshold.`;
    }
    const counts = new Map<string, number>();
    findings.forEach(({ severity }) => counts.set(severity, (counts.get(severity) ?? 0) + 1));
    const breakdown = [...counts.entries()]
      .map(([severity, count]) => `${count} ${severity}`)
      .join(', ');
    return `${heading}\n\nFound ${findings.length} actionable finding(s): ${breakdown}. Inline comments are limited to the configured cap.`;
  }
}
