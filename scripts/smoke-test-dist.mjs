import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const distEntrypoint = path.join(repoRoot, 'dist', 'index.js');

assert.ok(fs.existsSync(distEntrypoint), `Missing built entrypoint: ${distEntrypoint}`);

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-review-status-labeler-smoke-'));

try {
  const eventPath = path.join(tempDir, 'event.json');
  const outputPath = path.join(tempDir, 'github-output.txt');

  fs.writeFileSync(
    eventPath,
    JSON.stringify({
      repository: {
        name: 'ai-review-status-labeler',
        owner: {
          login: 'asabon',
        },
      },
    }),
    'utf8',
  );
  fs.writeFileSync(outputPath, '', 'utf8');

  const result = spawnSync(process.execPath, [distEntrypoint], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      'INPUT_GITHUB-TOKEN': 'smoke-test-token',
      INPUT_PROVIDER: 'coderabbit',
      'INPUT_AUTO-CREATE-LABELS': 'true',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_OUTPUT: outputPath,
      GITHUB_REPOSITORY: 'asabon/ai-review-status-labeler',
    },
  });

  if (result.error) {
    throw result.error;
  }

  assert.equal(
    result.status,
    0,
    `Expected dist/index.js to exit with 0, got ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );

  const outputContent = fs.readFileSync(outputPath, 'utf8');
  const hasIgnoredStatus =
    /status<<[^\r\n]+\r?\nignored\r?\n/.test(outputContent) || /^status=ignored$/m.test(outputContent);

  assert.ok(
    hasIgnoredStatus,
    `Expected GITHUB_OUTPUT to contain status=ignored, got:\n${outputContent}`,
  );

  console.log('Smoke test passed: dist/index.js exited 0 with status=ignored');
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
