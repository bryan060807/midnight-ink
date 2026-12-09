/** Never serialize TestError, request data, console output, attachments or storage state. */
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { loadBrowserManifest } from './browser-acceptance-runtime';

export default class BrowserSafeReporter implements Reporter {
  private checks: { id: string; project: string; status: string; durationMs: number; lastSafeStage: string }[] = [];
  private infrastructureErrors = 0;
  printsToStdio() { return true; } // Prevent Playwright from adding an unsanitized fallback reporter.
  onStdOut() { /* discard */ }
  onStdErr() { /* discard */ }
  onError() { this.infrastructureErrors++; }
  onTestEnd(test: TestCase, result: TestResult) {
    const project = test.parent.project()?.name;
    this.checks.push({ id: createHash('sha256').update(test.titlePath().join('\0')).digest('hex'),
      project: ['desktop','tablet','mobile'].includes(project ?? '') ? project! : 'unexpected',
      status: ['passed','failed','timedOut','skipped','interrupted'].includes(result.status) ? result.status : 'unexpected',
      durationMs: Math.round(result.duration),
      lastSafeStage: test.annotations.filter(a => a.type === 'safe-stage' && /^(start|sign_in|create_project|import_assets|select_layer|source_assets|placement|save_reopen|revision_restore|exports|prompt_flow|complete|prompt_enter|prompt_optimize|prompt_optimized_clicked|prompt_studio_missing|prompt_panel_missing|prompt_original_field_missing|prompt_original_field_present|prompt_original_value_changed|prompt_original_preserved|prompt_semantic_locator_ambiguous|prompt_optimized_verified|prompt_approve_optimized|prompt_verify_optimized|prompt_original|prompt_original_refilled|prompt_use_original_clicked|prompt_use_original_verified|prompt_approve_original|prompt_verify_original|prompt_consent|prompt_generate_unavailable|prompt_verify_response)$/.test(a.description ?? '')).at(-1)?.description ?? 'unmarked' });
  }
  async onEnd(result: FullResult) {
    const manifest = await loadBrowserManifest();
    const safe = { runId: manifest.runId, status: result.status, checks: this.checks,
      infrastructureErrors: this.infrastructureErrors, physicalPrintAccuracy: 'NOT VERIFIED',
      authentication: 'generated-key-mock-oidc-only', schemasRetained: true, cleanupRun: false };
    await writeFile(path.join(manifest.runRoot, 'playwright-summary.json'), JSON.stringify(safe, null, 2), { mode: 0o600 });
  }
}
