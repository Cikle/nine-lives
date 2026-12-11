'use strict';
// Hook time per call, as Claude Code runs it: one fresh node process per tool call.
// Usage: node tests/bench.js [path/to/guard.js]   (default: this checkout's guard)
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const GUARD = path.resolve(process.argv[2] || path.join(__dirname, '..', 'hooks', 'guard.js'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-bench-'));
const env = { ...process.env, HOME: tmp, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', CLAUDE_PROJECT_DIR: tmp };
['NINE_LIVES_OFF', 'NINE_LIVES_PRESET', 'NINE_LIVES_UNATTENDED'].forEach((k) => delete env[k]);
const git = (...a) => cp.execFileSync('git', ['-C', tmp, ...a], { env, stdio: 'ignore' });
git('init', '-q', '-b', 'main');
fs.writeFileSync(path.join(tmp, 'a.txt'), 'x\n');
git('add', 'a.txt'); git('-c', 'user.name=b', '-c', 'user.email=b@example.invalid', 'commit', '-q', '-m', 'i');
git('switch', '-q', '-c', 'feature');

const median = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const time = (args, input, n = 15) => median(Array.from({ length: n }, () => {
  const t = process.hrtime.bigint();
  cp.spawnSync(process.execPath, args, { input, env, encoding: 'utf8' });
  return Number(process.hrtime.bigint() - t) / 1e6;
}));
const pre = (command) => JSON.stringify({ cwd: tmp, session_id: 'bench', tool_name: 'Bash', tool_input: { command } });
const big = ('lorem ipsum dolor sit amet <div class="x">text</div> ').repeat(4000).slice(0, 200 * 1024);
const rows = [
  ['node startup only (floor)', ['-e', ''], ''],
  ['bash: ls -la', [GUARD, 'bash'], pre('ls -la')],
  ['bash: git status', [GUARD, 'bash'], pre('git status')],
  ['bash: git diff --stat && npm test', [GUARD, 'bash'], pre('git diff --stat && npm test')],
  ['bash: git push origin feature', [GUARD, 'bash'], pre('git push origin feature')],
  ['bash: git commit -m x (secret scan)', [GUARD, 'bash'], pre('git commit -m x')],
  ['bash: gh pr view -R x/nine-lives --json state', [GUARD, 'bash'], pre('gh pr view 1 -R x/nine-lives --json state')],
  ['post: 200 KB Bash output', [GUARD, 'post'], JSON.stringify({ cwd: tmp, tool_name: 'Bash', tool_input: { command: 'cat x' }, tool_response: { stdout: big } })],
];
console.log(`guard: ${GUARD}`);
rows.forEach(([label, args, input]) => console.log(`${time(args, input).toFixed(1).padStart(7)} ms  ${label}`));
fs.rmSync(tmp, { recursive: true, force: true });
