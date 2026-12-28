# AI Review Status Labeler (`ai-review-status-labeler`)

[![CI](https://github.com/asabon/ai-review-status-labeler/actions/workflows/ci.yml/badge.svg)](https://github.com/asabon/ai-review-status-labeler/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js 24](https://img.shields.io/badge/node-24-339933.svg?logo=node.js&logoColor=white)](action.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6.svg?logo=typescript&logoColor=white)](tsconfig.json)

[English](README.md) | 日本語

AI コードレビュー（CodeRabbit など）の結果を解析し、Pull Request のステータスラベルを排他的に同期する GitHub Action です。レート制限によるスキップ、要修正、AI レビュー通過などの状態を PR 一覧から一目で把握できます。

---

## ✨ 主な機能と安全機構

- **排他的なステータスラベル管理:** 新しいラベルを付与する際、既存の管理対象ラベルを自動的に削除して常に最新の 1 つのみ維持します。
- **レート制限・スキップ検知:** レート制限やチェック失敗によるスキップ（`ai: skipped`）と、自動レビュー無効・未レビュー状態のスキップ（`check_run` の `skipped`、`< 10 stars` スキップバナー、自動レビュー一時停止時の `ai: not-reviewed`）を判別します。`@coderabbitai rate limits` への情報返信（`Reviews are available now.`）での誤検知も防ぎます。
- **競合状態（Race Condition）対策:** `approved` / `changes-requested` の判定をレビューおよびサマリーコメントイベントに委ね、`check_run`（`success`）が指摘内容を上書きしないようにしています。
- **古いコミットの結果をガード:** `check_run.head_sha`、`review.commit_id`、および CodeRabbit コメントに埋め込まれたコミットメタデータを GitHub API から取得したライブの PR `head.sha` と照合し、ワークフロー実行前に新しいコミットが Push された場合でも古いコミットの遅延結果を無視します。
- **Push 時の古いラベル遷移:** `pull_request` / `pull_request_target`（`synchronize`）に対応し、新しいコミットが Push された際に既存の AI ステータスラベルを `ai: not-reviewed` へ戻します（AI ステータスラベルが付いていない PR には手を付けません）。
- **不足ラベルの自動作成:** リポジトリに存在しないステータスラベルをデフォルトの色・説明付きで自動作成します。既存ラベルの色や説明がユーザーによってカスタマイズされている場合はそのまま保持します。
- **Fork PR 対応:** Fork からの PR で `pull_request (synchronize)` が読み取り専用の `GITHUB_TOKEN`（`403`）で実行された場合は警告ログを出して正常終了し、`issue_comment`、`pull_request_review`、`check_run` では引き続きラベルを同期します。

---

## 🏷️ ステータスラベル

| 状態 | デフォルトラベル | デフォルト色 | 適用条件（`coderabbit`） |
| :--- | :--- | :--- | :--- |
| **未レビュー（Not Reviewed）** | `ai: not-reviewed` | `#cfd3d7` | すでに AI ステータスラベル（`ai: approved`、`ai: changes-requested`、`ai: skipped`、`ai: unknown`、または `ai: not-reviewed`）が付与されている PR での `pull_request` / `pull_request_target`（`synchronize`）、または自動レビューが無効・スキップされた場合（`check_run` の `skipped`、`< 10 stars` スキップバナー、自動レビューの一時停止など）。ラベル未付与の PR は CodeRabbit のスキップイベントがない限り `synchronize` でもラベルは付きません。 |
| **スキップ / 制限（Skipped / Throttled）** | `ai: skipped` | `#fbca04` | `check_run` が `success` / `skipped` 以外で完了した場合（`failure`、`timed_out`、`cancelled` など）、またはレビュー・コメントでレート制限（`Review rate limited.`）が示された場合。 |
| **要修正（Actionable Findings）** | `ai: changes-requested` | `#d93f0b` | `pull_request_review` の状態が `changes_requested` である場合、対応が必要な指摘（`Actionable comments posted: N`（`N > 0`）、`Outside diff range comments (N)`（`N > 0`）、`Failed pre-merge checks (N)`（`N > 0`）、`## Actionable comments`、または `<!-- actionable-architecture-row:start -->` HTML マーカー付きの Architecture Findings — 見出し単体では一致しません）が報告された場合、あるいはレビューサマリーで対応が必要なコメントや `recent_review_status` ブロック内に `Architecture findings still apply to this revision.` が報告された場合。 |
| **承認 / 問題なし（Approved / Clean）** | `ai: approved` | `#0e8a16` | レビューサマリーまたは `pull_request_review` で `No actionable comments were generated` / `Actionable comments posted: 0`（または `Nitpick` / `Duplicate` のみの非アクションコメント、もしくは `actionable-findings-layout:v1` で `Additional comments` のみ）が報告された場合、あるいは `pull_request_review` の状態が `approved` である場合。 |
| **判定不能（Unknown Verdict）** | `ai: unknown` | `#d4c5f9` | 現在の HEAD コミットに対する CodeRabbit からの `pull_request_review` が存在するものの、本文・状態が既知のどの判定（`approved`、`changes-requested`、`skipped`、`not-reviewed`）にも一致しない場合。 |

---

## 🚀 クイックスタート

リポジトリに `.github/workflows/ai-review-status.yml` を作成します：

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
> **CodeRabbit なら設定不要:**
> `provider` のデフォルトは `'coderabbit'`、`github-token` のデフォルトは `${{ github.token }}` のため、標準的な CodeRabbit 構成では `with:` の指定は不要です。

### カスタムラベル（任意）

任意のラベル名を使いたい場合は `with:` で指定できます：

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
> Fork PR では `pull_request`（`synchronize`）に読み取り専用の `GITHUB_TOKEN` が渡されるため、`ai: not-reviewed` へのラベル遷移は警告を出してスキップされます（`issue_comment`、`pull_request_review`、`check_run` は引き続き書き込み権限で動作します）。外部コントリビューターが Fork PR に Push した際にも古いラベルを遷移させたい場合は、信頼されていない PR コードをチェックアウト・実行**しない**専用ジョブで `pull_request_target`（`types: [synchronize]`）をハンドルしてください。

### 特定の PR 作成者を無視する（任意）

自動更新ボットなど、特定の PR 作成者に対するラベル付与・更新を抑制したい場合は、カンマまたは改行区切りで `ignore-authors` を指定できます：

```yaml
      - name: Sync AI Review Status
        uses: asabon/ai-review-status-labeler@v1
        with:
          ignore-authors: |
            dependabot[bot]
            renovate[bot]
```

> [!NOTE]
> `ignore-authors` は本 Action によるラベル操作のみを抑制します。CodeRabbit 本体のレビュー実行自体は停止しないため、無料枠を節約したい場合は CodeRabbit 側の設定（`.coderabbit.yaml` 等）と併用してください。また、すでに AI ステータスラベルが付与されている PR の作成者を後から追加しても、既存ラベルの自動削除や `ai: not-reviewed` への遷移は行われないため、必要に応じて手動で整理してください。

### 必要な権限

| 権限 | 理由 |
| :--- | :--- |
| `pull-requests: write` | PR の HEAD SHA・ラベルの取得、およびステータスラベルの追加・削除 |
| `issues: write` | リポジトリに不足しているラベルの作成、および Issue/PR ラベルの管理 |
| `checks: read` | `check_run` イベントのメタデータと関連コミットの読み取り |

---

## ⚙️ Inputs & Outputs

### Inputs

| Input | 必須 | デフォルト | 説明 |
| :--- | :--- | :--- | :--- |
| `github-token` | Yes | `${{ github.token }}` | Octokit REST API 操作に使用する GitHub トークン。 |
| `provider` | No | `'coderabbit'` | AI レビューツールプロバイダー（`coderabbit`）。 |
| `label-not-reviewed` | No | `'ai: not-reviewed'` | 既存の AI ステータスラベルを持つ PR に新しいコミットが Push された際、または自動レビューがスキップ/無効化された際に付与するラベル。 |
| `label-skipped` | No | `'ai: skipped'` | レビューがスキップまたはレート制限された際に付与するラベル。 |
| `label-actionable` | No | `'ai: changes-requested'` | 対応が必要なコメントが見つかった際に付与するラベル。 |
| `label-approved` | No | `'ai: approved'` | 対応が必要な指摘なしでレビューを通過した際に付与するラベル。 |
| `label-unknown` | No | `'ai: unknown'` | 現在の HEAD コミットに対する `pull_request_review` が既知のどの判定にも一致しなかった際に付与するラベル。 |
| `auto-create-labels` | No | `'true'` | リポジトリに存在しないラベルを自動作成するかどうか（`'true'` / `'false'`）。既存ラベルの色と説明は保持されます。 |
| `ignore-authors` | No | `''` | ラベル付与・更新を無視する PR 作成者のログイン名リスト。カンマまたは改行区切りで指定でき、大文字・小文字は区別しません（例: `'dependabot[bot], renovate[bot]'`）。 |

### Outputs

| Output | 説明 |
| :--- | :--- |
| `status` | 判定されたステータス（`not-reviewed`、`skipped`、`changes-requested`、`approved`、`unknown`、または `ignored`）。 |
| `label` | Pull Request に適用されたラベル。`ignored` の場合は空文字。 |
| `pr-number` | 対象の Pull Request 番号。解決できなかった場合は空文字。 |

---

## 🔌 サポートしているプロバイダー

| プロバイダー | `provider` 値 | サポートイベント |
| :--- | :--- | :--- |
| **CodeRabbit** | `coderabbit` | `check_run`（`completed`）、`issue_comment`（`created`、`edited`）、`pull_request_review`（`submitted`） |

[`ProviderAdapter`](src/types.ts) を実装することで他のプロバイダーのアダプターも追加できます。詳細は [CONTRIBUTING.md](CONTRIBUTING.md) を参照してください。

---

## 📄 ライセンスと免責事項

[MIT License](LICENSE) の下で公開されています。

本プロジェクトは独立したコミュニティのオープンソースプロジェクトであり、CodeRabbit, Inc. または GitHub, Inc. との提携、後援、承認を受けたものではありません。
