export interface ReviewJob {
  installationId: number;
  owner: string;
  repo: string;
  pullNumber: number;
  headSha: string;
}

export interface PullRequestData {
  title: string;
  body: string;
  baseBranch: string;
  headSha: string;
  diff: string;
  htmlUrl: string;
}

export interface DiffLine {
  line: number;
  text: string;
}

export interface DiffChunk {
  filePath: string;
  patch: string;
  changedLines: number[];
}

export interface ReviewFinding {
  filePath: string;
  line: number;
  category: 'security' | 'bug' | 'style' | 'test';
  severity: 'critical' | 'high' | 'medium' | 'low';
  confidence: number;
  title: string;
  body: string;
  suggestion?: string;
}

export interface AgentResult {
  findings: ReviewFinding[];
  inputTokens: number;
  outputTokens: number;
}

export interface ReviewConfig {
  minConfidence: number;
  maxComments: number;
  ignoredFiles: string[];
  extraInstructions: string;
}
