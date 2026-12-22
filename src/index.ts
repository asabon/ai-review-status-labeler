import * as core from '@actions/core';
import * as github from '@actions/github';
import { runAction } from './runner.js';
import type { ActionInputs, WebhookPayload } from './types.js';
import { parseAuthorList } from './utils.js';

function readInputs(): ActionInputs {
  return {
    githubToken: core.getInput('github-token', { required: true }),
    provider: core.getInput('provider') || 'coderabbit',
    labels: {
      'not-reviewed': core.getInput('label-not-reviewed') || 'ai: not-reviewed',
      skipped: core.getInput('label-skipped') || 'ai: skipped',
      'changes-requested': core.getInput('label-actionable') || 'ai: changes-requested',
      approved: core.getInput('label-approved') || 'ai: approved',
      unknown: core.getInput('label-unknown') || 'ai: unknown',
    },
    autoCreateLabels: core.getBooleanInput('auto-create-labels'),
    ignoreAuthors: parseAuthorList(core.getInput('ignore-authors')),
  };
}

async function main(): Promise<void> {
  try {
    const inputs = readInputs();
    const outcome = await runAction({
      eventName: github.context.eventName,
      payload: github.context.payload as WebhookPayload,
      inputs,
    });

    core.setOutput('status', outcome.status);
    core.setOutput('label', outcome.label);
    core.setOutput('pr-number', outcome.prNumber ? String(outcome.prNumber) : '');
  } catch (error) {
    core.setFailed(error instanceof Error ? error.message : String(error));
  }
}

void main();
