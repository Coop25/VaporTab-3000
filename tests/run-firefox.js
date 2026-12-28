// Sets the variables here so the same command works in every shell.
const { spawnSync } = require('node:child_process');

const result = spawnSync(process.execPath, ['--test', 'extension.test.js'], {
  cwd: __dirname,
  stdio: 'inherit',
  env: { ...process.env, TEST_BROWSER: 'firefox', MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' }
});
process.exit(result.status ?? 1);
