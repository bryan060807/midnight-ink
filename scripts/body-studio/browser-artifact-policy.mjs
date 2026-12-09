// Explicit preload in the operator-owned Playwright process and its workers only.
// Playwright writes error-context even with tracing disabled. Never persist its contents.
import fs from 'node:fs';
import path from 'node:path';
export function safeArtifactContent(filename, data, outputRoot) {
  if (typeof filename !== 'string' || path.basename(filename) !== 'error-context.md') return data;
  const relative = path.relative(outputRoot, path.resolve(filename));
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('browser_artifact_path_rejected');
  return 'Browser acceptance failure context withheld by privacy policy. See safe check status.\n';
}
if (process.env.BODY_STUDIO_BROWSER_ARTIFACT_POLICY === 'enabled') {
  const outputRoot = process.env.BODY_STUDIO_BROWSER_OUTPUT;
  if (!outputRoot || !path.isAbsolute(outputRoot)) throw new Error('browser_artifact_policy_rejected');
  const original = fs.promises.writeFile.bind(fs.promises);
  fs.promises.writeFile = (filename, data, options) => original(filename, safeArtifactContent(filename, data, outputRoot), options);
}
