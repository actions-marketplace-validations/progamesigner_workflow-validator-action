import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
function command(program: string, args: string[], cwd = root, env = process.env) {
  return execFileSync(program, args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
const git = (...args: string[]) => command('git', args);
const expected = process.argv[2];
if (!expected || !/^[0-9a-f]{40}$/.test(expected)) throw new Error('Provide the full clean main SHA');
if (git('branch', '--show-current') !== 'main' || git('rev-parse', 'HEAD') !== expected ||
    git('rev-parse', 'refs/heads/main') !== expected || git('status', '--porcelain')) {
  throw new Error('Release preparation requires a clean main checkout at the supplied SHA');
}
if (git('ls-tree', '-r', '--name-only', expected, 'dist')) throw new Error('main must not contain dist');
const metadata: { version: string } = JSON.parse(await readFile('package.json', 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(metadata.version)) throw new Error('package.json must have an X.Y.Z version');
const tag = `v${metadata.version}`;
const branch = `refs/heads/release/${tag}`;
if (git('tag', '--list', tag) || git('for-each-ref', '--format=%(refname)', branch)) {
  throw new Error(`Release ${tag} already exists locally`);
}
const temporary = await mkdtemp(path.join(os.tmpdir(), 'validator-release-'));
try {
  const checkout = path.join(temporary, 'checkout');
  command('git', ['clone', '--quiet', '--no-hardlinks', '--no-checkout', root, checkout]);
  command('git', ['checkout', '--quiet', '--detach', expected], checkout);
  command('npm', ['ci', '--ignore-scripts'], checkout);
  command('npm', ['run', 'typecheck'], checkout);
  command(process.execPath, ['scripts/build.ts', '.build'], checkout);
  command(process.execPath, ['.build/dist/index.js'], checkout,
    { ...process.env, GITHUB_WORKSPACE: checkout, GITHUB_OUTPUT: '', 'INPUT_FAIL-ON-WARNINGS': 'false' });
  const env = { ...process.env, GIT_INDEX_FILE: path.join(temporary, 'index') };
  command('git', ['read-tree', expected], root, env);
  for (const file of ['dist/index.js', 'THIRD_PARTY_NOTICES']) {
    const object = git('hash-object', '-w', path.join(checkout, '.build', file));
    command('git', ['update-index', '--add', '--cacheinfo', `100644,${object},${file}`], root, env);
  }
  const tree = command('git', ['write-tree'], root, env);
  const commit = git('commit-tree', '-S', tree, '-p', expected, '-m', `Prepare ${tag} release`);
  git('update-ref', branch, commit, '0'.repeat(40));
  console.log(`Prepared ${tag}: ${commit}\nParent: ${expected}\nLocal branch: release/${tag}`);
  console.log(`Review, then publish manually:\ngit tag -s ${tag} ${commit} -m ${tag}\ngit push origin refs/tags/${tag}`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
