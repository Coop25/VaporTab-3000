const { spawnSync } = require('node:child_process');
const { unpackExtension } = require('./harness');

const result = spawnSync('npx', ['web-ext', 'lint', '--source-dir', `"${unpackExtension('firefox')}"`], {
  cwd: __dirname,
  stdio: 'inherit',
  shell: true
});
process.exit(result.status ?? 1);
