import { execFileSync } from 'node:child_process';

const steps = new Set(['daemon_identity', 'load_pm2', 'connect_existing_rpc', 'read_target']);
const errors = new Set(['PM2_TARGET_DRIFT', 'RPC_MODE_REJECTED', 'PM2_DAEMON_PID_INVALID',
  'PM2_MUTATION_UNCERTAIN',
  'PM2_PIPE_IDENTITY_UNPROVEN', 'PM2_PRESTOP_IDENTITY_DRIFT',
  'PM2_PRESTART_IDENTITY_DRIFT', 'PM2_PRESTOP_LISTENER_DRIFT',
  'PM2_RPC_ACCESS_DENIED', 'PM2_DAEMON_NOT_ALIVE', 'PM2_RPC_FAILED', 'PM2_RPC_TIMEOUT']);

// Child output is untrusted. Never propagate raw messages, stderr, or extra fields.
export function parsePm2Failure(stdout) {
  if (typeof stdout !== 'string' || stdout.length > 1024) return null;
  try {
    const value = JSON.parse(stdout);
    if (!value || Array.isArray(value) || typeof value !== 'object' ||
        Object.keys(value).length !== 2 || !steps.has(value.step) || !errors.has(value.error)) return null;
    return { step: value.step, error: value.error };
  } catch { return null; }
}

export function runPm2Child(args, options, checks, execute = execFileSync) {
  try { return execute(process.execPath, args, options); }
  catch (cause) {
    if(args.some(v=>v==='stop29'||v==='restart29')) {
      checks.pm2FailureError='PM2_MUTATION_UNCERTAIN';
      throw new Error('PM2_MUTATION_UNCERTAIN');
    }
    const safe = parsePm2Failure(cause?.stdout);
    if (safe) {
      checks.pm2FailureStep = safe.step;
      checks.pm2FailureError = safe.error;
      throw new Error(safe.error);
    }
    throw new Error(['EPERM', 'EACCES'].includes(cause?.code)
      ? 'CHILD_PROCESS_ACCESS_DENIED' : 'PM2_CHILD_FAILURE_UNCLASSIFIED');
  }
}
