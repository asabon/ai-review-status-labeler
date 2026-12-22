import type { getOctokit } from '@actions/github';

export type OctokitClient = ReturnType<typeof getOctokit>;

export type ReviewStatus = 'not-reviewed' | 'skipped' | 'changes-requested' | 'approved' | 'unknown';

export type ActionStatus = ReviewStatus | 'ignored';

export type LabelMap = Record<ReviewStatus, string>;

export interface LabelDefinition {
  name: string;
  color: string;
  description: string;
}

export interface ActionInputs {
  githubToken: string;
  provider: string;
  labels: LabelMap;
  autoCreateLabels: boolean;
  ignoreAuthors: string[];
}

export type EvaluationResult =
  | {
      kind: 'matched';
      status: ReviewStatus;
      reason: string;
      targetCommitSha?: string;
    }
  | {
      kind: 'ignored';
      reason: string;
    };

export interface WebhookUser {
  login?: string;
}

export interface WebhookLabel {
  name?: string;
}

export interface WebhookRepo {
  fork?: boolean;
}

export interface WebhookPullRequestRef {
  number?: number;
  user?: WebhookUser | null;
  head?: {
    sha?: string;
    repo?: WebhookRepo | null;
  };
  labels?: WebhookLabel[];
}

export interface WebhookPayload {
  action?: string;
  repository?: {
    owner?: {
      login?: string;
    };
    name?: string;
  };
  pull_request?: WebhookPullRequestRef;
  issue?: {
    number?: number;
    user?: WebhookUser | null;
    pull_request?: unknown;
    labels?: WebhookLabel[];
  };
  comment?: {
    body?: string | null;
    user?: WebhookUser | null;
  };
  review?: {
    state?: string | null;
    body?: string | null;
    commit_id?: string | null;
    user?: WebhookUser | null;
  };
  check_run?: {
    conclusion?: string | null;
    head_sha?: string;
    app?: {
      slug?: string | null;
    } | null;
    output?: {
      title?: string | null;
      summary?: string | null;
      text?: string | null;
    } | null;
    pull_requests?: Array<{
      number?: number;
      head?: {
        sha?: string;
      };
    }>;
  };
}

export interface ProviderFallbackCheck {
  eligible: boolean;
  targetCommitSha?: string;
}

export interface ProviderFallbackContext {
  eventName: string;
  payload: WebhookPayload;
  octokit: OctokitClient;
  owner: string;
  repo: string;
  prNumber: number;
  headSha: string;
}

export interface ProviderAdapter {
  readonly name: string;
  evaluate(eventName: string, payload: WebhookPayload): EvaluationResult;
  shouldAttemptFallback?(eventName: string, payload: WebhookPayload): ProviderFallbackCheck;
  evaluateFallback?(context: ProviderFallbackContext): Promise<EvaluationResult>;
}
