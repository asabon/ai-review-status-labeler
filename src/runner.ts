import * as core from '@actions/core';
import { getOctokit } from '@actions/github';
import { getHttpStatus, markNotReviewedIfManaged, type OctokitClient, syncStatusLabels } from './labels.js';
import { getProvider } from './providers/index.js';
import type { ActionInputs, ActionStatus, WebhookPayload } from './types.js';
import { commitShasMatch } from './utils.js';

export interface RunOutcome {
  status: ActionStatus;
  label: string;
  prNumber?: number;
}

interface ResolvedPullRequest {
  number: number;
  headSha?: string;
  isFork?: boolean;
  authorLogin?: string;
}

interface LivePullRequestInfo {
  headSha: string;
  authorLogin?: string;
}

function normalizeIgnoredAuthors(ignoreAuthors: string[]): Set<string> {
  const normalized = new Set<string>();
  for (const author of ignoreAuthors) {
    const entry = author.trim().toLowerCase();
    if (entry.length > 0) {
      normalized.add(entry);
    }
  }
  return normalized;
}

function isIgnoredAuthor(ignoredAuthors: Set<string>, authorLogin: string | undefined): boolean {
  return authorLogin !== undefined && ignoredAuthors.has(authorLogin.toLowerCase());
}

async function resolvePullRequest(
  octokit: OctokitClient,
  owner: string,
  repo: string,
  eventName: string,
  payload: WebhookPayload,
): Promise<ResolvedPullRequest | undefined> {
  if (payload.pull_request?.number) {
    return {
      number: payload.pull_request.number,
      headSha: payload.pull_request.head?.sha,
      isFork: payload.pull_request.head?.repo?.fork,
      authorLogin: payload.pull_request.user?.login || undefined,
    };
  }

  if (eventName === 'issue_comment' && payload.issue?.number && payload.issue.pull_request) {
    return {
      number: payload.issue.number,
      authorLogin: payload.issue.user?.login || undefined,
    };
  }

  if (eventName === 'check_run' && payload.check_run) {
    const firstPr = payload.check_run.pull_requests?.find((pr) => typeof pr.number === 'number');
    if (firstPr?.number) {
      return {
        number: firstPr.number,
        headSha: firstPr.head?.sha,
      };
    }

    const headSha = payload.check_run.head_sha;
    if (headSha) {
      const { data: prs } = await octokit.rest.repos.listPullRequestsAssociatedWithCommit({
        owner,
        repo,
        commit_sha: headSha,
      });
      const matchingPr =
        prs.find(
          (pr: {
            state?: string;
            number: number;
            user?: { login?: string } | null;
            head: { sha: string; repo?: { fork?: boolean } | null };
          }) => pr.state === 'open',
        ) ?? prs[0];
      if (matchingPr) {
        return {
          number: matchingPr.number,
          headSha: matchingPr.head.sha,
          isFork: matchingPr.head.repo?.fork,
          authorLogin: matchingPr.user?.login || undefined,
        };
      }
    }
  }

  return undefined;
}

async function fetchLivePullRequest(
  octokit: OctokitClient,
  owner: string,
  repo: string,
  prNumber: number,
): Promise<LivePullRequestInfo> {
  const { data: prData } = await octokit.rest.pulls.get({
    owner,
    repo,
    pull_number: prNumber,
  });
  return {
    headSha: prData.head.sha,
    authorLogin: prData.user?.login || undefined,
  };
}

export async function runAction(params: {
  eventName: string;
  payload: WebhookPayload;
  inputs: ActionInputs;
  octokit?: OctokitClient;
}): Promise<RunOutcome> {
  const { eventName, payload, inputs } = params;
  const owner = payload.repository?.owner?.login;
  const repo = payload.repository?.name;

  if (!owner || !repo) {
    throw new Error('Missing repository owner or name in webhook payload');
  }

  const octokit = params.octokit ?? getOctokit(inputs.githubToken);
  const ignoredAuthors = normalizeIgnoredAuthors(inputs.ignoreAuthors);

  if (eventName === 'pull_request' || eventName === 'pull_request_target') {
    if (payload.action !== 'synchronize') {
      core.info(`Ignoring ${eventName} action "${payload.action ?? 'unknown'}"`);
      return { status: 'ignored', label: '' };
    }

    const pr = await resolvePullRequest(octokit, owner, repo, eventName, payload);
    if (!pr) {
      core.info(`Could not resolve pull request number for ${eventName} event`);
      return { status: 'ignored', label: '' };
    }

    if (ignoredAuthors.size > 0) {
      const authorLogin = pr.authorLogin || (await fetchLivePullRequest(octokit, owner, repo, pr.number)).authorLogin;
      if (isIgnoredAuthor(ignoredAuthors, authorLogin)) {
        core.info(`Ignoring ${eventName} event for PR #${pr.number} by ignored author "${authorLogin}"`);
        return { status: 'ignored', label: '', prNumber: pr.number };
      }
    }

    try {
      const appliedLabel = await markNotReviewedIfManaged({
        octokit,
        owner,
        repo,
        issueNumber: pr.number,
        labels: inputs.labels,
        autoCreateLabels: inputs.autoCreateLabels,
      });
      if (!appliedLabel) {
        core.info(`No AI review labels on PR #${pr.number}; leaving unlabeled`);
        return { status: 'ignored', label: '', prNumber: pr.number };
      }

      core.info(`Transitioned AI review label on PR #${pr.number} to "${appliedLabel}" (not-reviewed)`);
      return { status: 'not-reviewed', label: appliedLabel, prNumber: pr.number };
    } catch (error) {
      if (eventName === 'pull_request' && pr.isFork && getHttpStatus(error) === 403) {
        core.warning(
          `Skipping label transition on fork PR #${pr.number} because GITHUB_TOKEN lacks write permission on pull_request events.`,
        );
        return { status: 'ignored', label: '', prNumber: pr.number };
      }
      throw error;
    }
  }

  const provider = getProvider(inputs.provider);

  if (ignoredAuthors.size > 0) {
    const payloadPrNumber =
      payload.pull_request?.number ??
      (eventName === 'issue_comment' && payload.issue?.pull_request ? payload.issue.number : undefined);
    const payloadAuthorLogin = payload.pull_request?.number
      ? payload.pull_request.user?.login || undefined
      : eventName === 'issue_comment' && payload.issue?.pull_request
        ? payload.issue.user?.login || undefined
        : undefined;
    if (payloadPrNumber && isIgnoredAuthor(ignoredAuthors, payloadAuthorLogin)) {
      core.info(`Ignoring ${eventName} event for PR #${payloadPrNumber} by ignored author "${payloadAuthorLogin}"`);
      return { status: 'ignored', label: '', prNumber: payloadPrNumber };
    }
  }
  let evaluation = provider.evaluate(eventName, payload);
  let fallbackCheck: { eligible: boolean; targetCommitSha?: string } | undefined;

  if (evaluation.kind === 'ignored') {
    fallbackCheck = provider.shouldAttemptFallback?.(eventName, payload);
    if (!fallbackCheck?.eligible || !provider.evaluateFallback) {
      core.info(evaluation.reason);
      return { status: 'ignored', label: '' };
    }
  }

  const pr = await resolvePullRequest(octokit, owner, repo, eventName, payload);
  if (!pr) {
    core.info(`No pull request associated with ${eventName} event; skipping`);
    return { status: 'ignored', label: '' };
  }

  if (isIgnoredAuthor(ignoredAuthors, pr.authorLogin)) {
    core.info(`Ignoring ${eventName} event for PR #${pr.number} by ignored author "${pr.authorLogin}"`);
    return { status: 'ignored', label: '', prNumber: pr.number };
  }

  const requiresLiveVerification = evaluation.kind === 'ignored' || evaluation.status === 'unknown';
  const targetCommitSha = evaluation.kind === 'matched' ? evaluation.targetCommitSha : fallbackCheck?.targetCommitSha;
  const needsAuthorFetch = ignoredAuthors.size > 0 && !pr.authorLogin;

  // Never trust the event snapshot's head SHA when verifying a target commit,
  // running fallback, or handling an unknown verdict (a newer commit may have
  // been pushed before this workflow runs).
  // When ignore-authors is configured and the payload omits the PR author (e.g. check_run),
  // reuse the same pulls.get call to resolve both head SHA and author.
  let currentHeadSha = pr.headSha;
  let authorLogin = pr.authorLogin;
  if (requiresLiveVerification || targetCommitSha || needsAuthorFetch) {
    const livePr = await fetchLivePullRequest(octokit, owner, repo, pr.number);
    currentHeadSha = livePr.headSha;
    authorLogin = authorLogin || livePr.authorLogin;
  }

  if (isIgnoredAuthor(ignoredAuthors, authorLogin)) {
    core.info(`Ignoring ${eventName} event for PR #${pr.number} by ignored author "${authorLogin}"`);
    return { status: 'ignored', label: '', prNumber: pr.number };
  }

  if (targetCommitSha && currentHeadSha && !commitShasMatch(targetCommitSha, currentHeadSha)) {
    core.info(
      `Ignoring outdated ${eventName} result for commit ${targetCommitSha} (PR #${pr.number} head is ${currentHeadSha})`,
    );
    return { status: 'ignored', label: '', prNumber: pr.number };
  }

  if (requiresLiveVerification && provider.evaluateFallback) {
    const fallbackEvaluation = await provider.evaluateFallback({
      eventName,
      payload,
      octokit,
      owner,
      repo,
      prNumber: pr.number,
      headSha: currentHeadSha ?? '',
    });

    if (fallbackEvaluation.kind === 'matched') {
      evaluation = fallbackEvaluation;

      if (evaluation.targetCommitSha) {
        const liveHeadSha = (await fetchLivePullRequest(octokit, owner, repo, pr.number)).headSha;
        if (!commitShasMatch(evaluation.targetCommitSha, liveHeadSha)) {
          core.info(
            `Ignoring outdated fallback review for commit ${evaluation.targetCommitSha} (PR #${pr.number} head is ${liveHeadSha})`,
          );
          return { status: 'ignored', label: '', prNumber: pr.number };
        }
      }
    } else if (evaluation.kind === 'ignored') {
      core.info(fallbackEvaluation.reason);
      return { status: 'ignored', label: '', prNumber: pr.number };
    }
  }

  if (evaluation.kind === 'ignored') {
    core.info(evaluation.reason);
    return { status: 'ignored', label: '', prNumber: pr.number };
  }

  const appliedLabel = await syncStatusLabels({
    octokit,
    owner,
    repo,
    issueNumber: pr.number,
    targetStatus: evaluation.status,
    labels: inputs.labels,
    autoCreateLabels: inputs.autoCreateLabels,
  });

  core.info(`Applied label "${appliedLabel}" (${evaluation.status}) to PR #${pr.number}: ${evaluation.reason}`);

  return {
    status: evaluation.status,
    label: appliedLabel,
    prNumber: pr.number,
  };
}
