/** Non-mutating process-boundary probes; no environment values or application imports. */
import { spawn, spawnSync, fork } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

if (process.argv.includes('--child')) {
  process.send?.('child-ok');
  process.exit(0);
}

console.log(JSON.stringify({ platform: process.platform, arch: process.arch, node: process.version, cwd: process.cwd() }));
const spawned = spawnSync(process.execPath, ['-e', 'process.exit(0)'], { timeout: 5000, stdio: 'ignore', windowsHide: true });
console.log(JSON.stringify({ probe: 'spawn-node', exit: spawned.status, error: spawned.error?.code }));
await new Promise(resolve => {
  try {
    const child = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    child.once('error', error => { console.log(JSON.stringify({ probe: 'spawn-piped', error: error.code })); resolve(); });
    child.once('exit', code => { console.log(JSON.stringify({ probe: 'spawn-piped', exit: code })); resolve(); });
  } catch (error) { console.log(JSON.stringify({ probe: 'spawn-piped', error: error.code })); resolve(); }
});
await new Promise(resolve => {
  let child;
  try { child = fork(fileURLToPath(import.meta.url), ['--child'], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true }); }
  catch (error) { console.log(JSON.stringify({ probe: 'fork-ipc', error: error.code })); resolve(); return; }
  const timer = setTimeout(() => child.kill(), 5000);
  child.once('error', error => { clearTimeout(timer); console.log(JSON.stringify({ probe: 'fork-ipc', error: error.code })); resolve(); });
  child.once('exit', (code, signal) => { clearTimeout(timer); console.log(JSON.stringify({ probe: 'fork-ipc', exit: code, signal })); resolve(); });
});
await new Promise(resolve => {
  try {
    const worker = new Worker('process.exit(0)', { eval: true });
    worker.once('error', error => { console.log(JSON.stringify({ probe: 'worker-thread', error: error.code ?? error.name })); resolve(); });
    worker.once('exit', code => { console.log(JSON.stringify({ probe: 'worker-thread', exit: code })); resolve(); });
  } catch (error) { console.log(JSON.stringify({ probe: 'worker-thread', error: error.code ?? error.name })); resolve(); }
});
