import { describe, expect, it } from 'vitest';
import { CodeRabbitProvider, extractEmbeddedCommitSha } from '../src/providers/coderabbit.js';
import { getProvider } from '../src/providers/index.js';
import type { WebhookPayload } from '../src/types.js';

const provider = new CodeRabbitProvider();

describe('getProvider', () => {
  it('returns the coderabbit provider case-insensitively', () => {
    expect(getProvider(' CodeRabbit ').name).toBe('coderabbit');
  });

  it('throws on unsupported providers', () => {
    expect(() => getProvider('unknown-bot')).toThrow(/Unsupported provider/);
  });
});

describe('extractEmbeddedCommitSha', () => {
  it('extracts change_assessment_commit SHA', () => {
    const body = '<!-- change_assessment_commit:"8dcbf52251ea218e311c7636c8e840bd5c9850f8" -->';
    expect(extractEmbeddedCommitSha(body)).toBe('8dcbf52251ea218e311c7636c8e840bd5c9850f8');
  });

  it('extracts coveredCommitId from final_review_risk_coverage', () => {
    const body =
      '<!-- final_review_risk_coverage:{"sourceCommitId":"1111111","coveredCommitId":"9e45cdb954a36108fa7cad1b249fa4c164db97d0","kind":"reviewed"} -->';
    expect(extractEmbeddedCommitSha(body)).toBe('9e45cdb954a36108fa7cad1b249fa4c164db97d0');
  });
});

describe('CodeRabbitProvider check_run events', () => {
  it('marks skipped check_run as not-reviewed', () => {
    const payload: WebhookPayload = {
      action: 'completed',
      check_run: {
        conclusion: 'skipped',
        head_sha: '4fafbef322e2430596f86b14447c2669e01c6b9d',
        app: { slug: 'coderabbitai' },
        output: {
          title: 'Review skipped',
          summary: 'Result: Skipped - Review skipped',
        },
      },
    };

    expect(provider.evaluate('check_run', payload)).toEqual({
      kind: 'matched',
      status: 'not-reviewed',
      reason: 'CodeRabbit check_run concluded with "skipped"',
      targetCommitSha: '4fafbef322e2430596f86b14447c2669e01c6b9d',
    });
  });

  it('marks skipped check_run with rate-limit output as skipped', () => {
    const payload: WebhookPayload = {
      action: 'completed',
      check_run: {
        conclusion: 'skipped',
        head_sha: '4fafbef322e2430596f86b14447c2669e01c6b9d',
        app: { slug: 'coderabbitai' },
        output: {
          title: 'Review rate limited',
          summary: 'Rate limit exceeded. Review was skipped.',
        },
      },
    };

    expect(provider.evaluate('check_run', payload)).toEqual({
      kind: 'matched',
      status: 'skipped',
      reason: 'CodeRabbit check_run was skipped due to rate limiting',
      targetCommitSha: '4fafbef322e2430596f86b14447c2669e01c6b9d',
    });
  });

  it('marks non-success check_run conclusion (failure) as skipped', () => {
    const payload: WebhookPayload = {
      action: 'completed',
      check_run: {
        conclusion: 'failure',
        head_sha: 'abc1234',
        app: { slug: 'coderabbitai' },
      },
    };

    const result = provider.evaluate('check_run', payload);
    expect(result.kind).toBe('matched');
    if (result.kind === 'matched') {
      expect(result.status).toBe('skipped');
    }
  });

  it('ignores successful check_run so it never overwrites review findings', () => {
    const payload: WebhookPayload = {
      action: 'completed',
      check_run: {
        conclusion: 'success',
        head_sha: '8dcbf52251ea218e311c7636c8e840bd5c9850f8',
        app: { slug: 'coderabbitai' },
      },
    };

    expect(provider.evaluate('check_run', payload).kind).toBe('ignored');
  });

  it('ignores check_run from other GitHub Apps', () => {
    const payload: WebhookPayload = {
      action: 'completed',
      check_run: {
        conclusion: 'failure',
        head_sha: 'abc1234',
        app: { slug: 'github-actions' },
      },
    };

    expect(provider.evaluate('check_run', payload).kind).toBe('ignored');
  });
});

describe('CodeRabbitProvider pull_request_review events', () => {
  it('marks COMMENTED review with Actionable comments posted as changes-requested', () => {
    const payload: WebhookPayload = {
      action: 'submitted',
      review: {
        state: 'commented',
        commit_id: 'eaeedae5b6232e83ee531513c97bbdfd8d14b15c',
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '',
          '**Actionable comments posted: 1**',
          '',
          '<details><summary>Prompt to fix</summary></details>',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('pull_request_review', payload)).toEqual({
      kind: 'matched',
      status: 'changes-requested',
      reason: 'CodeRabbit pull_request_review reported actionable findings',
      targetCommitSha: 'eaeedae5b6232e83ee531513c97bbdfd8d14b15c',
    });
  });

  it('marks CHANGES_REQUESTED review as changes-requested', () => {
    const payload: WebhookPayload = {
      action: 'submitted',
      review: {
        state: 'changes_requested',
        commit_id: 'abc1234',
        user: { login: 'coderabbitai[bot]' },
        body: 'Please address the comments.',
      },
    };

    const result = provider.evaluate('pull_request_review', payload);
    expect(result.kind).toBe('matched');
    if (result.kind === 'matched') {
      expect(result.status).toBe('changes-requested');
    }
  });

  it('marks APPROVED review as approved', () => {
    const payload: WebhookPayload = {
      action: 'submitted',
      review: {
        state: 'approved',
        commit_id: 'abc1234',
        user: { login: 'coderabbitai[bot]' },
        body: 'Looks good to me.',
      },
    };

    const result = provider.evaluate('pull_request_review', payload);
    expect(result.kind).toBe('matched');
    if (result.kind === 'matched') {
      expect(result.status).toBe('approved');
    }
  });

  it('marks COMMENTED review with only Outside diff range comments as changes-requested', () => {
    const payload: WebhookPayload = {
      action: 'submitted',
      review: {
        state: 'commented',
        commit_id: '22949ec03caf2b45dd4cee75056861198ab282dd',
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '',
          '> [!CAUTION]',
          '> Some comments are outside the diff and can’t be posted inline due to GitHub limitations.',
          '>',
          '> **⚠️ Outside diff range comments (1)**',
          '>',
          '> <details>',
          '> <summary><strong>Major</strong> · Keep the direct-work option off <code>main</code>.</summary>',
          '> </details>',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('pull_request_review', payload)).toEqual({
      kind: 'matched',
      status: 'changes-requested',
      reason: 'CodeRabbit pull_request_review reported actionable findings',
      targetCommitSha: '22949ec03caf2b45dd4cee75056861198ab282dd',
    });
  });

  it('marks COMMENTED review with actionable-findings-layout:v1 as changes-requested', () => {
    const payload: WebhookPayload = {
      action: 'submitted',
      review: {
        state: 'commented',
        commit_id: 'b6e24118b2727cbb8b87a94219047e3480c1481c',
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '',
          '<!-- actionable-findings-layout:v1 -->',
          '',
          '## Actionable comments',
          '',
          '<ol>',
          '<li><!-- actionable-inline:3e6e147c -->Main-tree sessions are not linked.</li>',
          '</ol>',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('pull_request_review', payload)).toEqual({
      kind: 'matched',
      status: 'changes-requested',
      reason: 'CodeRabbit pull_request_review reported actionable findings',
      targetCommitSha: 'b6e24118b2727cbb8b87a94219047e3480c1481c',
    });
  });

  it('marks COMMENTED review with both Outside diff range and Nitpick comments as changes-requested', () => {
    const payload: WebhookPayload = {
      action: 'submitted',
      review: {
        state: 'commented',
        commit_id: 'abc1234',
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '',
          '**⚠️ Outside diff range comments (1)**',
          '',
          '<details><summary>🧹 Nitpick comments (2)</summary></details>',
        ].join('\n'),
      },
    };

    const result = provider.evaluate('pull_request_review', payload);
    expect(result.kind).toBe('matched');
    if (result.kind === 'matched') {
      expect(result.status).toBe('changes-requested');
    }
  });

  it('marks COMMENTED review with only Nitpick comments as approved', () => {
    const payload: WebhookPayload = {
      action: 'submitted',
      review: {
        state: 'commented',
        commit_id: 'abc1234',
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '',
          '<details>',
          '<summary>🧹 Nitpick comments (2)</summary>',
          '</details>',
        ].join('\n'),
      },
    };

    const result = provider.evaluate('pull_request_review', payload);
    expect(result.kind).toBe('matched');
    if (result.kind === 'matched') {
      expect(result.status).toBe('approved');
    }
  });

  it('marks COMMENTED review with actionable-findings-layout:v1 and only Additional comments as approved', () => {
    const payload: WebhookPayload = {
      action: 'submitted',
      review: {
        state: 'COMMENTED',
        commit_id: 'abc1234567890',
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '',
          '<!-- actionable-findings-layout:v1 -->',
          '',
          '## Review comments',
          '',
          '#### Inline Comments',
          '',
          '<dl><dd>',
          '',
          '<details>',
          '<summary>&nbsp;&nbsp;<sub><picture><source media="(prefers-color-scheme: dark)" srcset="https://storage.googleapis.com/coderabbit_public_assets/review-finding-badges-v1/compact-v1/additional-comments-dark.svg" /><source media="(prefers-color-scheme: light)" srcset="https://storage.googleapis.com/coderabbit_public_assets/review-finding-badges-v1/compact-v1/additional-comments.svg" /><img width="136" height="16" alt="Additional comments" src="https://storage.googleapis.com/coderabbit_public_assets/review-finding-badges-v1/compact-v1/additional-comments.svg" /></picture></sub> · 1</summary>',
          '',
          '<dl><dd>',
          '',
          '<ol>',
          '<li><div><code>.github/dependabot.yml</code>, lines <code>8–9</code> · <strong>Stability &amp; Availability</strong> · <strong>Minor</strong> · <strong>Low value</strong></div>',
          '<div>⚠️ <strong>Unverified finding</strong>',
          'A recheck supported this concern, but it is not stated as a verified finding. It is shown as a likely risk, not as a verified issue.</div>',
          '<div><strong>Remove the retired <code>reviewers</code> keys from both update entries.</strong></div>',
          '<!-- cr-comment:v1:86f6f557b8910d024c887c9e --></li>',
          '</ol>',
          '',
          '</dd></dl>',
          '',
          '</details>',
          '',
          '</dd></dl>',
          '',
          '<h6>',
          '<details>',
          '<summary><picture><img src="https://storage.googleapis.com/coderabbit_public_assets/review-comment-icons-v1/info.svg" width="12" height="12" align="absmiddle" alt=""></picture> Review info</summary>',
          '<dl>',
          '<dd>',
          '<br>',
          '',
          '- **Source mode**: Auto',
          '- **Review profile**: ASSERTIVE',
          '- **Plan**: Advanced',
          '- **Run ID**: `b8fd6c86-f475-44e7-94f7-10e871267b42`',
          '',
          '</dd>',
          '</dl>',
          '</details>',
          '</h6>',
          '',
          '<!-- This is an auto-generated comment by CodeRabbit for review status -->',
          '',
          '<!-- coderabbit-review-publication v1 publication=28cc08c7-9667-4f82-87c6-334f91a95af0 attempt=9ac46d50-4246-498a-94b3-67a1b455bbc3 batch=1/1 -->',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('pull_request_review', payload)).toEqual({
      kind: 'matched',
      status: 'approved',
      reason: 'CodeRabbit pull_request_review reported no actionable findings',
      targetCommitSha: 'abc1234567890',
    });
  });

  it('marks COMMENTED review with actionable-findings-layout:v1 containing both Actionable comments and Additional comments as changes-requested', () => {
    const payload: WebhookPayload = {
      action: 'submitted',
      review: {
        state: 'COMMENTED',
        commit_id: 'def5678',
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '',
          '<!-- actionable-findings-layout:v1 -->',
          '',
          '## Actionable comments',
          '',
          '<ol>',
          '<li><!-- actionable-inline:3e6e147c -->Fix this issue.</li>',
          '</ol>',
          '',
          '## Review comments',
          '',
          '<summary><img width="136" height="16" alt="Additional comments" src="https://storage.googleapis.com/coderabbit_public_assets/review-finding-badges-v1/compact-v1/additional-comments.svg" /></summary>',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('pull_request_review', payload)).toEqual({
      kind: 'matched',
      status: 'changes-requested',
      reason: 'CodeRabbit pull_request_review reported actionable findings',
      targetCommitSha: 'def5678',
    });
  });

  it('marks COMMENTED review with actionable-findings-layout:v1 and no recognized sections as unknown', () => {
    const payload: WebhookPayload = {
      action: 'submitted',
      review: {
        state: 'COMMENTED',
        commit_id: 'ghi9012',
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '',
          '<!-- actionable-findings-layout:v1 -->',
          '',
          '## Review comments',
          '',
          'Some unrecognized section.',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('pull_request_review', payload)).toEqual({
      kind: 'matched',
      status: 'unknown',
      reason: 'CodeRabbit pull_request_review did not contain a recognized review verdict',
      targetCommitSha: 'ghi9012',
    });
  });

  it('marks COMMENTED review with actionable-findings-layout:v1 and only Architecture Findings as changes-requested', () => {
    const payload: WebhookPayload = {
      action: 'submitted',
      review: {
        state: 'COMMENTED',
        commit_id: 'arch001',
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '',
          '<!-- actionable-findings-layout:v1 -->',
          '',
          '## Review comments',
          '',
          '#### Architecture Findings',
          '',
          '<dl><dd>',
          '<!-- actionable-architecture-row:start -->',
          '<!-- severity:minor -->',
          '<div>Sample architecture finding.</div>',
          '<!-- actionable-architecture-row:end -->',
          '</dd></dl>',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('pull_request_review', payload)).toEqual({
      kind: 'matched',
      status: 'changes-requested',
      reason: 'CodeRabbit pull_request_review reported actionable findings',
      targetCommitSha: 'arch001',
    });
  });

  it('marks COMMENTED review with actionable-findings-layout:v1 containing both Architecture Findings and Additional comments as changes-requested', () => {
    const payload: WebhookPayload = {
      action: 'submitted',
      review: {
        state: 'COMMENTED',
        commit_id: 'ebdaff967e8e812e6a80e7c5fab2b7d64a3c1104',
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '',
          '<!-- actionable-findings-layout:v1 -->',
          '',
          '## Review comments',
          '',
          '#### Architecture Findings',
          '',
          '<details>',
          '<summary><img width="37" height="16" alt="Minor" src="https://storage.googleapis.com/coderabbit_public_assets/review-finding-badges-v1/compact-v1/minor.svg" /> · 1</summary>',
          '<!-- actionable-architecture-row:start -->',
          '<!-- severity:minor -->',
          '<div>The runner no longer verifies the live PR head for newly recognized reviews.</div>',
          '<!-- actionable-architecture-row:end -->',
          '</details>',
          '',
          '#### Inline Comments',
          '',
          '<details>',
          '<summary><img width="136" height="16" alt="Additional comments" src="https://storage.googleapis.com/coderabbit_public_assets/review-finding-badges-v1/compact-v1/additional-comments.svg" /> · 1</summary>',
          '<div>Unverified minor finding.</div>',
          '</details>',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('pull_request_review', payload)).toEqual({
      kind: 'matched',
      status: 'changes-requested',
      reason: 'CodeRabbit pull_request_review reported actionable findings',
      targetCommitSha: 'ebdaff967e8e812e6a80e7c5fab2b7d64a3c1104',
    });
  });

  it('marks COMMENTED review with only Failed pre-merge checks (n > 0) as changes-requested', () => {
    const payload: WebhookPayload = {
      action: 'submitted',
      review: {
        state: 'COMMENTED',
        commit_id: '168b82854a56591a197c948d2c321cf9f4a8b85e',
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '',
          '---',
          '',
          '**Failed pre-merge checks (2)**',
          '',
          '- `Linked Issues check`',
          '- `Out of Scope Changes check`',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('pull_request_review', payload)).toEqual({
      kind: 'matched',
      status: 'changes-requested',
      reason: 'CodeRabbit pull_request_review reported actionable findings',
      targetCommitSha: '168b82854a56591a197c948d2c321cf9f4a8b85e',
    });
  });

  it('does NOT mark COMMENTED review with Failed pre-merge checks (0) as changes-requested', () => {
    const payload: WebhookPayload = {
      action: 'submitted',
      review: {
        state: 'COMMENTED',
        commit_id: '168b82854a56591a197c948d2c321cf9f4a8b85e',
        user: { login: 'coderabbitai[bot]' },
        body: ['<!-- coderabbit-ai-generated:v1 -->', '', '**Failed pre-merge checks (0)**'].join('\n'),
      },
    };

    expect(provider.evaluate('pull_request_review', payload)).toEqual({
      kind: 'matched',
      status: 'unknown',
      reason: 'CodeRabbit pull_request_review did not contain a recognized review verdict',
      targetCommitSha: '168b82854a56591a197c948d2c321cf9f4a8b85e',
    });
  });

  it('ignores reviews from human authors', () => {
    const payload: WebhookPayload = {
      action: 'submitted',
      review: {
        state: 'changes_requested',
        user: { login: 'octocat' },
        body: 'Fix typo',
      },
    };

    expect(provider.evaluate('pull_request_review', payload).kind).toBe('ignored');
  });
});

describe('CodeRabbitProvider issue_comment events', () => {
  it('marks summary comment with No actionable comments as approved and extracts commit SHA', () => {
    const payload: WebhookPayload = {
      action: 'edited',
      issue: { number: 30, pull_request: {} },
      comment: {
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '<!-- This is an auto-generated comment: summarize by coderabbit.ai -->',
          '<!-- recent_review_status_start -->',
          '',
          'No actionable comments were generated in the recent review.',
          '',
          '<!-- recent_review_status_end -->',
          '<!-- change_assessment_commit:"8dcbf52251ea218e311c7636c8e840bd5c9850f8" -->',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('issue_comment', payload)).toEqual({
      kind: 'matched',
      status: 'approved',
      reason: 'CodeRabbit recent review status reported no actionable comments',
      targetCommitSha: '8dcbf52251ea218e311c7636c8e840bd5c9850f8',
    });
  });

  it('marks summary comment with skip review marker as not-reviewed when not yet reviewed', () => {
    const payload: WebhookPayload = {
      action: 'created',
      issue: { number: 25, pull_request: {} },
      comment: {
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '<!-- This is an auto-generated comment: summarize by coderabbit.ai -->',
          '<!-- This is an auto-generated comment: skip review by coderabbit.ai -->',
          '> This repository does not receive automatic reviews because it has fewer than 10 stars.',
          '<!-- end of auto-generated comment: skip review by coderabbit.ai -->',
        ].join('\n'),
      },
    };

    const result = provider.evaluate('issue_comment', payload);
    expect(result.kind).toBe('matched');
    if (result.kind === 'matched') {
      expect(result.status).toBe('not-reviewed');
    }
  });

  it('marks summary comment with skip review marker as skipped when rate limited', () => {
    const payload: WebhookPayload = {
      action: 'created',
      issue: { number: 26, pull_request: {} },
      comment: {
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '<!-- This is an auto-generated comment: summarize by coderabbit.ai -->',
          '<!-- This is an auto-generated comment: skip review by coderabbit.ai -->',
          '> Review rate limited. Please wait before requesting another review.',
          '<!-- end of auto-generated comment: skip review by coderabbit.ai -->',
        ].join('\n'),
      },
    };

    const result = provider.evaluate('issue_comment', payload);
    expect(result.kind).toBe('matched');
    if (result.kind === 'matched') {
      expect(result.status).toBe('skipped');
    }
  });

  it('ignores stale skip-review banner when summary comment already contains kind="reviewed"', () => {
    const payload: WebhookPayload = {
      action: 'edited',
      issue: { number: 21, pull_request: {} },
      comment: {
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '<!-- This is an auto-generated comment: summarize by coderabbit.ai -->',
          '<!-- This is an auto-generated comment: skip review by coderabbit.ai -->',
          '> This repository does not receive automatic reviews because it has fewer than 10 stars.',
          '<!-- end of auto-generated comment: skip review by coderabbit.ai -->',
          '<!-- final_review_risk_coverage:{"sourceCommitId":"9e45cdb954a36108fa7cad1b249fa4c164db97d0","coveredCommitId":"9e45cdb954a36108fa7cad1b249fa4c164db97d0","kind":"reviewed"} -->',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('issue_comment', payload).kind).toBe('ignored');
  });

  it('marks "Review rate limited." reply as skipped even with standard paused-note footer', () => {
    const payload: WebhookPayload = {
      action: 'created',
      issue: { number: 21, pull_request: {} },
      comment: {
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- This is an auto-generated reply by CodeRabbit -->',
          '<details><summary>⚠️ Action not completed</summary>',
          'Review rate limited.',
          '',
          '> Note: CodeRabbit is an incremental review system and does not re-review already reviewed commits. This command is applicable only when automatic reviews are paused.',
          '</details>',
        ].join('\n'),
      },
    };

    const result = provider.evaluate('issue_comment', payload);
    expect(result.kind).toBe('matched');
    if (result.kind === 'matched') {
      expect(result.status).toBe('skipped');
    }
  });

  it('does NOT misclassify "Reviews are available now." with rate-limits link as skipped', () => {
    const payload: WebhookPayload = {
      action: 'created',
      issue: { number: 30, pull_request: {} },
      comment: {
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '<!-- This is an auto-generated reply by CodeRabbit -->',
          'Your [plan](https://docs.coderabbit.ai/management/plans) includes PR reviews subject to [rate limits](https://docs.coderabbit.ai/management/plans#rate-limits). Reviews are available now.',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('issue_comment', payload).kind).toBe('ignored');
  });

  it('ignores "Review finished." command reply containing the standard automatic-reviews-paused note', () => {
    const payload: WebhookPayload = {
      action: 'edited',
      issue: { number: 3, pull_request: {} },
      comment: {
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '<!-- This is an auto-generated reply by CodeRabbit -->',
          '<details>',
          '<summary>Action performed</summary>',
          '',
          'Review finished.',
          '',
          '> Note: CodeRabbit is an incremental review system and does not re-review already reviewed commits. This command is applicable only when automatic reviews are paused.',
          '',
          '</details>',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('issue_comment', payload).kind).toBe('ignored');
  });

  it('ignores walkthrough and pre-merge check text mentioning skipped or rate limit', () => {
    const payload: WebhookPayload = {
      action: 'edited',
      issue: { number: 3, pull_request: {} },
      comment: {
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '<!-- This is an auto-generated comment: summarize by coderabbit.ai -->',
          '<!-- walkthrough_start -->',
          'Adds handling when review is skipped due to rate limit.',
          '<!-- walkthrough_end -->',
          '<!-- pre_merge_checks_walkthrough_start -->',
          '| Check skipped - rate limit test |',
          '<!-- pre_merge_checks_walkthrough_end -->',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('issue_comment', payload).kind).toBe('ignored');
  });

  it('marks recent_review_status with Outside diff range comments as changes-requested', () => {
    const payload: WebhookPayload = {
      action: 'edited',
      issue: { number: 31, pull_request: {} },
      comment: {
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '<!-- recent_review_status_start -->',
          '**⚠️ Outside diff range comments (1)**',
          '<!-- recent_review_status_end -->',
          '<!-- change_assessment_commit:"22949ec03caf2b45dd4cee75056861198ab282dd" -->',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('issue_comment', payload)).toEqual({
      kind: 'matched',
      status: 'changes-requested',
      reason: 'CodeRabbit recent review status reported actionable comments',
      targetCommitSha: '22949ec03caf2b45dd4cee75056861198ab282dd',
    });
  });

  it('marks recent_review_status with "Architecture findings still apply to this revision." as changes-requested and extracts commit SHA', () => {
    const payload: WebhookPayload = {
      action: 'edited',
      issue: { number: 56, pull_request: {} },
      comment: {
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '<!-- This is an auto-generated comment: summarize by coderabbit.ai -->',
          '<!-- recent_review_status_start -->',
          '',
          'Architecture findings still apply to this revision. See Security Architecture Review.',
          '',
          '<!-- recent_review_status_end -->',
          '<!-- final_review_risk_coverage:{"sourceCommitId":"6b17daec307a808a06df6625e2001ce7095ceb75","coveredCommitId":"6b17daec307a808a06df6625e2001ce7095ceb75","kind":"reviewed","pathFiltersExcludedFiles":true} -->',
          '<!-- change_assessment_commit:"6b17daec307a808a06df6625e2001ce7095ceb75" -->',
          'This update carried forward earlier architecture findings.',
          '**Architecture findings**',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('issue_comment', payload)).toEqual({
      kind: 'matched',
      status: 'changes-requested',
      reason: 'CodeRabbit recent review status reported architecture findings still apply',
      targetCommitSha: '6b17daec307a808a06df6625e2001ce7095ceb75',
    });
  });

  it('ignores walkthrough mentioning "Architecture findings still apply to this revision."', () => {
    const payload: WebhookPayload = {
      action: 'edited',
      issue: { number: 56, pull_request: {} },
      comment: {
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '<!-- walkthrough_start -->',
          'Detects "Architecture findings still apply to this revision." in recent review status.',
          '<!-- walkthrough_end -->',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('issue_comment', payload).kind).toBe('ignored');
  });

  it('ignores walkthrough mentioning Outside diff range comments', () => {
    const payload: WebhookPayload = {
      action: 'edited',
      issue: { number: 32, pull_request: {} },
      comment: {
        user: { login: 'coderabbitai[bot]' },
        body: [
          '<!-- coderabbit-ai-generated:v1 -->',
          '<!-- walkthrough_start -->',
          'Detects Outside diff range comments (1) in review body.',
          '<!-- walkthrough_end -->',
        ].join('\n'),
      },
    };

    expect(provider.evaluate('issue_comment', payload).kind).toBe('ignored');
  });

  it('ignores comments on regular issues (not PRs)', () => {
    const payload: WebhookPayload = {
      action: 'created',
      issue: { number: 5 },
      comment: {
        user: { login: 'coderabbitai[bot]' },
        body: 'Review rate limited.',
      },
    };

    expect(provider.evaluate('issue_comment', payload).kind).toBe('ignored');
  });
});

describe('CodeRabbitProvider unrecognized pull_request_review payloads', () => {
  it('marks unrecognized pull_request_review body (e.g., Failed pre-merge checks only) as unknown', () => {
    const payload: WebhookPayload = {
      action: 'submitted',
      review: {
        user: { login: 'coderabbitai[bot]' },
        state: 'COMMENTED',
        commit_id: 'abc1234',
        body: 'Failed pre-merge checks:\n- Conventional Commits: PR title failed validation',
      },
    };

    expect(provider.evaluate('pull_request_review', payload)).toEqual({
      kind: 'matched',
      status: 'unknown',
      reason: 'CodeRabbit pull_request_review did not contain a recognized review verdict',
      targetCommitSha: 'abc1234',
    });
  });

  it('returns unknown in evaluateFallback when current head review has unrecognized verdict', async () => {
    const octokit = {
      rest: {
        pulls: {
          listReviews: async () => ({
            data: [
              {
                user: { login: 'coderabbitai[bot]' },
                state: 'COMMENTED',
                commit_id: 'head-sha-1',
                submitted_at: '2026-12-08T08:00:00Z',
                body: 'Failed pre-merge checks only',
              },
            ],
          }),
        },
      },
    } as never;

    const result = await provider.evaluateFallback({
      eventName: 'check_run',
      payload: {},
      octokit,
      owner: 'asabon',
      repo: 'agent-worktree',
      prNumber: 13,
      headSha: 'head-sha-1',
    });

    expect(result).toEqual({
      kind: 'matched',
      status: 'unknown',
      reason: 'CodeRabbit pull_request_review did not contain a recognized review verdict',
      targetCommitSha: 'head-sha-1',
    });
  });

  it('returns unknown in evaluateFallback when newer Failed pre-merge checks (0) supersedes older failed-check-only review', async () => {
    const octokit = {
      rest: {
        pulls: {
          listReviews: async () => ({
            data: [
              {
                user: { login: 'coderabbitai[bot]' },
                state: 'COMMENTED',
                commit_id: 'head-sha-1',
                submitted_at: '2026-12-08T08:00:00Z',
                body: '**Failed pre-merge checks (2)**\n\n- `Linked Issues check`',
              },
              {
                user: { login: 'coderabbitai[bot]' },
                state: 'COMMENTED',
                commit_id: 'head-sha-1',
                submitted_at: '2026-12-08T08:05:00Z',
                body: '**Failed pre-merge checks (0)**',
              },
            ],
          }),
        },
      },
    } as never;

    const result = await provider.evaluateFallback({
      eventName: 'pull_request_review',
      payload: {},
      octokit,
      owner: 'asabon',
      repo: 'ai-review-status-labeler',
      prNumber: 44,
      headSha: 'head-sha-1',
    });

    expect(result).toEqual({
      kind: 'matched',
      status: 'unknown',
      reason: 'CodeRabbit pull_request_review did not contain a recognized review verdict',
      targetCommitSha: 'head-sha-1',
    });
  });

  it('still falls back to older actionable review after newer Failed pre-merge checks (0)', async () => {
    const octokit = {
      rest: {
        pulls: {
          listReviews: async () => ({
            data: [
              {
                user: { login: 'coderabbitai[bot]' },
                state: 'COMMENTED',
                commit_id: 'head-sha-1',
                submitted_at: '2026-12-08T08:00:00Z',
                body: '**Actionable comments posted: 1**',
              },
              {
                user: { login: 'coderabbitai[bot]' },
                state: 'COMMENTED',
                commit_id: 'head-sha-1',
                submitted_at: '2026-12-08T08:05:00Z',
                body: '**Failed pre-merge checks (0)**',
              },
            ],
          }),
        },
      },
    } as never;

    const result = await provider.evaluateFallback({
      eventName: 'pull_request_review',
      payload: {},
      octokit,
      owner: 'asabon',
      repo: 'ai-review-status-labeler',
      prNumber: 44,
      headSha: 'head-sha-1',
    });

    expect(result).toEqual({
      kind: 'matched',
      status: 'changes-requested',
      reason: 'CodeRabbit pull_request_review reported actionable findings',
      targetCommitSha: 'head-sha-1',
    });
  });

  it('prefers recognized verdict over unknown in evaluateFallback when both exist for head commit', async () => {
    const octokit = {
      rest: {
        pulls: {
          listReviews: async () => ({
            data: [
              {
                user: { login: 'coderabbitai[bot]' },
                state: 'COMMENTED',
                commit_id: 'head-sha-1',
                submitted_at: '2026-12-08T08:00:00Z',
                body: 'No actionable comments were generated in the recent review.',
              },
              {
                user: { login: 'coderabbitai[bot]' },
                state: 'COMMENTED',
                commit_id: 'head-sha-1',
                submitted_at: '2026-12-08T08:05:00Z',
                body: 'Failed pre-merge checks only',
              },
            ],
          }),
        },
      },
    } as never;

    const result = await provider.evaluateFallback({
      eventName: 'check_run',
      payload: {},
      octokit,
      owner: 'asabon',
      repo: 'agent-worktree',
      prNumber: 13,
      headSha: 'head-sha-1',
    });

    expect(result).toEqual({
      kind: 'matched',
      status: 'approved',
      reason: 'CodeRabbit pull_request_review reported no actionable findings',
      targetCommitSha: 'head-sha-1',
    });
  });

  it('returns ignored in evaluateFallback when no review exists for current head commit', async () => {
    const octokit = {
      rest: {
        pulls: {
          listReviews: async () => ({
            data: [
              {
                user: { login: 'coderabbitai[bot]' },
                state: 'COMMENTED',
                commit_id: 'older-sha',
                submitted_at: '2026-12-08T08:00:00Z',
                body: 'Failed pre-merge checks only',
              },
            ],
          }),
        },
      },
    } as never;

    const result = await provider.evaluateFallback({
      eventName: 'check_run',
      payload: {},
      octokit,
      owner: 'asabon',
      repo: 'agent-worktree',
      prNumber: 13,
      headSha: 'head-sha-2',
    });

    expect(result).toEqual({
      kind: 'ignored',
      reason: 'No CodeRabbit pull_request_review found for current head commit',
    });
  });

  it('paginates beyond 10 pages in evaluateFallback to find a recognized verdict', async () => {
    const olderPage = Array.from({ length: 100 }, () => ({
      user: { login: 'coderabbitai[bot]' },
      state: 'COMMENTED',
      commit_id: 'older-sha',
      submitted_at: '2026-12-08T07:00:00Z',
      body: 'Older review',
    }));

    const octokit = {
      rest: {
        pulls: {
          listReviews: async ({ page }: { page: number }) => {
            if (page <= 10) {
              return { data: olderPage };
            }
            return {
              data: [
                {
                  user: { login: 'coderabbitai[bot]' },
                  state: 'CHANGES_REQUESTED',
                  commit_id: 'head-sha-1',
                  submitted_at: '2026-12-08T08:00:00Z',
                  body: 'Actionable comments posted: 1',
                },
                {
                  user: { login: 'coderabbitai[bot]' },
                  state: 'COMMENTED',
                  commit_id: 'head-sha-1',
                  submitted_at: '2026-12-08T08:05:00Z',
                  body: 'Failed pre-merge checks',
                },
              ],
            };
          },
        },
      },
    } as never;

    const result = await provider.evaluateFallback({
      eventName: 'pull_request_review',
      payload: {},
      octokit,
      owner: 'asabon',
      repo: 'agent-worktree',
      prNumber: 13,
      headSha: 'head-sha-1',
    });

    expect(result).toEqual({
      kind: 'matched',
      status: 'changes-requested',
      reason: 'CodeRabbit pull_request_review reported actionable findings',
      targetCommitSha: 'head-sha-1',
    });
  });
});
