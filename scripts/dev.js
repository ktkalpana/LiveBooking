const { spawn } = require('node:child_process');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const rootDir = path.resolve(__dirname, '..');

function startService(name, prefix) {
  const child = spawn(npmCmd, ['--prefix', prefix, 'run', 'dev'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

  child.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      console.error(`[${name}] exited with code ${code}`);
    }
  });

  return child;
}

async function main() {
  let localPg = null;

  try {
    const localPgUrl = pathToFileURL(
      path.join(rootDir, 'server', 'src', 'db', 'localPostgres.js')
    ).href;
    const { startLocalPostgres } = await import(localPgUrl);
    localPg = await startLocalPostgres();
  } catch (error) {
    console.warn('[dev] Local embedded PostgreSQL unavailable, assuming external DB:', error.message);
  }

  const serverProc = startService('server', 'server');
  const clientProc = startService('client', 'client');

  let shuttingDown = false;
  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;

    serverProc.kill('SIGTERM');
    clientProc.kill('SIGTERM');

    if (localPg && localPg.cluster) {
      await localPg.cluster.stop().catch(() => {});
    }
    process.exit(0);
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[dev] Failed to start services:', err);
  process.exit(1);
});
