# AI Review Status Labeler (`ai-review-status-labeler`)

[![CI](https://github.com/asabon/ai-review-status-labeler/actions/workflows/ci.yml/badge.svg)](https://github.com/asabon/ai-review-status-labeler/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js 24](https://img.shields.io/badge/node-24-339933.svg?logo=node.js&logoColor=white)](action.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6.svg?logo=typescript&logoColor=white)](tsconfig.json)

English | [日本語](README.ja.md)

A GitHub Action that inspects AI code review results (e.g., CodeRabbit) and synchronizes mutually exclusive status labels on pull requests so you can see at a glance which PRs were skipped due to rate limits, require changes, or passed AI review.

---

## ✨ Features & Safeguards

- **Mutually Exclusive Status Labels:** Automatically removes stale managed labels before applying the newly resolved label.
- **Rate-Limit & Skip Detection:** Surfaces rate-limit / failure skips (`ai: skipped`) and unreviewed auto-skips (`ai: not-reviewed` for `check_run` `skipped`, `< 10 stars` skip banners, or paused automatic reviews) without false-positiving on informational replies like `@coderabbitai rate limits` (`Reviews are available now.`).
- **Race-Condition Safe:** Defers `approved` / `changes-requested` verdicts to review and summary comment events so a `check_run` (`success`) never overwrites actionable review findings.
- **Outdated-Commit Guard:** Verifies `check_run.head_sha`, `review.commit_id`, and embedded CodeRabbit commit metadata against the live PR `head.sha` (fetched via the GitHub API) to ignore delayed results from superseded commits even when a new commit is pushed before the workflow runs.
- **Stale Label Transition on Push:** Supports `pull_request` / `pull_request_target` (`synchronize`) to transition existing AI status labels to `ai: not-reviewed` when new commits are pushed, while leaving PRs without any AI status label untouched.
- **Auto-Create Missing Labels:** Creates missing status labels with default colors and descriptions while preserving any user-customized colors or descriptions on existing labels.
- **Fork PR Friendly:** Gracefully logs a warning and exits cleanly if a fork PR's `pull_request (synchronize)` event runs with a read-only `GITHUB_TOKEN` (`403`), while `issue_comment`, `pull_request_review`, and `check_run` continue to synchronize labels normally.

---

## 🏷️ Status Labels

| State | Default Label | Default Color | When Applied (`coderabbit`) |
| :--- | :--- | :--- | :--- |
| **Not Reviewed** | `ai: not-reviewed` | `#cfd3d7` | `pull_request` / `pull_request_target` (`synchronize`) when the PR already has an AI status label (`ai: approved`, `ai: changes-requested`, `ai: skipped`, `ai: unknown`, or `ai: not-reviewed`), or when automatic review is disabled/skipped (e.g., `check_run` `skipped`, `< 10 stars` skip banner, or automatic reviews paused). Unlabeled PRs without a CodeRabbit skip event remain unlabeled on `synchronize`. |
| **Skipped / Throttled** | `ai: skipped` | `#fbca04` | `check_run` concludes with non-`success` / non-`skipped` (e.g., `failure`, `timed_out`, `cancelled`), or review/comment indicates rate limiting (`Review rate limited.`). |
| **Actionable Findings** | `ai: changes-requested` | `#d93f0b` | `pull_request_review` has state `changes_requested` or reports actionable findings (`Actionable comments posted: N` (`N > 0`), `Outside diff range comments (N)` (`N > 0`), `Failed pre-merge checks (N)` (`N > 0`), `## Actionable comments`, or Architecture Findings marked with `<!-- actionable-architecture-row:start -->` — the heading alone does not match), or review summary reports actionable comments or `Architecture findings still apply to this revision.` in its recent review status block. |
| **Approved / Clean** | `ai: approved` | `#0e8a16` | Review summary or `pull_request_review` reports `No actionable comments were generated` / `Actionable comments posted: 0` (or only non-actionable `Nitpick` / `Duplicate` comments, or `Additional comments` only in `actionable-findings-layout:v1`), or `pull_request_review` has state `approved`. |
| **Unknown Verdict** | `ai: unknown` | `#d4c5f9` | A `pull_request_review` from CodeRabbit exists for the current head commit, but its body/state does not match any recognized verdict (`approved`, `changes-requested`, `skipped`, or `not-reviewed`). |

---

## 🚀 Quick Start

Create `.github/workflows/ai-review-status.yml` in your repository:

```yaml
name: AI Review Status Sync

on:
  issue_comment:
    types: [created, edited]
  pull_request_review:
    types: [submitted]
  check_run:
    types: [completed]
  pull_request:
    types: [synchronize]

permissions:
  pull-requests: write
  issues: write
  contents: read
  checks: read

concurrency:
  group: ai-review-status-${{ github.event.pull_request.number || github.event.issue.number || github.event.check_run.pull_requests[0].number || github.event.check_run.head_sha || github.run_id }}
  cancel-in-progress: false

jobs:
  label-sync:
    if: >
      (github.event_name == 'issue_comment' && github.event.issue.pull_request && github.event.comment.user.login == 'coderabbitai[bot]') ||
      (github.event_name == 'pull_request_review' && github.event.review.user.login == 'coderabbitai[bot]') ||
      (github.event_name == 'check_run' && github.event.check_run.app.slug == 'coderabbitai') ||
      (github.event_name == 'pull_request' && github.event.action == 'synchronize')
    runs-on: ubuntu-latest
    steps:
      - name: Sync AI Review Status
        uses: asabon/ai-review-status-labeler@v1
```

> [!TIP]
> **Zero configuration for CodeRabbit:**
> `provider` defaults to `'coderabbit'` and `github-token` defaults to `${{ github.token }}`, so standard CodeRabbit setups do not need any `with:` inputs.

### Custom Labels (Optional)

If you prefer custom label names, provide them via `with:`:

```yaml
      - name: Sync AI Review Status
        uses: asabon/ai-review-status-labeler@v1
        with:
          label-approved: 'ai/approved'
          label-actionable: 'ai/changes-requested'
          label-skipped: 'ai/skipped'
          label-not-reviewed: 'ai/not-reviewed'
          label-unknown: 'ai/unknown'
```

> [!NOTE]
> For fork PRs, `pull_request` (`synchronize`) receives a read-only `GITHUB_TOKEN`, so transitioning labels to `ai: not-reviewed` is skipped with a warning (while `issue_comment`, `pull_request_review`, and `check_run` still run with write permissions). If you also want stale labels transitioned when external contributors push to fork PRs, handle `pull_request_target` (`types: [synchronize]`) in a dedicated job that does **not** check out or execute untrusted PR code.

### Ignoring Specific PR Authors (Optional)

To suppress label updates for specific PR authors (such as automated dependency bots), pass a comma- or newline-separated list to `ignore-authors`:

```yaml
      - name: Sync AI Review Status
        uses: asabon/ai-review-status-labeler@v1
        with:
          ignore-authors: |
            dependabot[bot]
            renovate[bot]
```

> [!NOTE]
> `ignore-authors` only suppresses labeling performed by this Action; it does **not** stop CodeRabbit itself from running reviews. To save review quota, combine it with CodeRabbit's own configuration (e.g., `.coderabbit.yaml`). Existing AI status labels on PRs from newly ignored authors are not removed or transitioned automatically (for example on `synchronize`), so clear them manually if needed.

### Required Permissions

| Permission | Reason |
| :--- | :--- |
| `pull-requests: write` | Read PR head SHA / labels and add or remove status labels |
| `issues: write` | Create missing repository labels and manage issue/PR labels |
| `checks: read` | Read `check_run` event metadata and associated commits |

---

## ⚙️ Inputs & Outputs

### Inputs

| Input | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `github-token` | Yes | `${{ github.token }}` | GitHub token used for Octokit REST API operations. |
| `provider` | No | `'coderabbit'` | AI review tool provider (`coderabbit`). |
| `label-not-reviewed` | No | `'ai: not-reviewed'` | Label to assign when a PR with an existing AI status label has new commits pushed. |
| `label-skipped` | No | `'ai: skipped'` | Label to assign when review is skipped or throttled. |
| `label-actionable` | No | `'ai: changes-requested'` | Label to assign when actionable comments are found. |
| `label-approved` | No | `'ai: approved'` | Label to assign when review passes with no actionable issues. |
| `label-unknown` | No | `'ai: unknown'` | Label to assign when a `pull_request_review` on the current head commit does not match any recognized verdict. |
| `auto-create-labels` | No | `'true'` | Automatically create missing labels in the repository (`'true'` / `'false'`). Existing labels keep their current colors and descriptions. |
| `ignore-authors` | No | `''` | Comma- or newline-separated list of PR author logins to ignore (case-insensitive, e.g., `'dependabot[bot], renovate[bot]'`). |

### Outputs

| Output | Description |
| :--- | :--- |
| `status` | Resolved status (`not-reviewed`, `skipped`, `changes-requested`, `approved`, `unknown`, or `ignored`). |
| `label` | Label applied to the pull request, or empty string when `ignored`. |
| `pr-number` | Target pull request number, or empty string if not resolved. |

---

## 🔌 Supported Providers

| Provider | `provider` value | Supported Events |
| :--- | :--- | :--- |
| **CodeRabbit** | `coderabbit` | `check_run` (`completed`), `issue_comment` (`created`, `edited`), `pull_request_review` (`submitted`) |

Additional adapters can be added via [`ProviderAdapter`](src/types.ts). See [CONTRIBUTING.md](CONTRIBUTING.md) for details.

---

## 📄 License & Disclaimer

Released under the [MIT License](LICENSE).

This is an independent community open-source project and is not affiliated with, sponsored by, or endorsed by CodeRabbit, Inc. or GitHub, Inc.
