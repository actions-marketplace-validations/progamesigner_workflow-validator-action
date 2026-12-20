import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const source = path.resolve(import.meta.dirname, '..');
test('release preparation preserves main and produces a signed standalone tagged tree', async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'validator-release-test-'));
  const root = path.join(temporary, 'repo');
  await mkdir(root);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const release = (sha: string) => spawnSync(process.execPath, ['scripts/release.ts', sha], {
    cwd: root, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: '' },
  });
  try {
    for (const file of ['src', 'scripts', 'tests', '.github', '.gitignore', 'package.json',
      'package-lock.json', 'tsconfig.json', 'LICENSE', 'README.md', 'action.yaml']) {
      await cp(path.join(source, file), path.join(root, file), { recursive: true });
    }
    const version = '9.8.7';
    const tag = `v${version}`;
    for (const filename of ['package.json', 'package-lock.json']) {
      const file = path.join(root, filename);
      const metadata = JSON.parse(await readFile(file, 'utf8'));
      metadata.version = version;
      if (metadata.packages) metadata.packages[''].version = version;
      await writeFile(file, JSON.stringify(metadata, null, 2) + '\n');
    }
    git('init', '--quiet', '--initial-branch=main');
    git('config', 'user.name', 'Release test');
    git('config', 'user.email', 'release-test@example.invalid');
    const key = path.join(temporary, 'signing-key');
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key]);
    git('config', 'gpg.format', 'ssh');
    git('config', 'user.signingkey', key);
    git('add', '.');
    git('-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Fixture');
    const sha = git('rev-parse', 'HEAD');
    assert.notEqual(release('invalid').status, 0);
    assert.match(release('0'.repeat(40)).stderr, /clean main/);
    await writeFile(path.join(root, 'dirty'), 'dirty');
    assert.match(release(sha).stderr, /clean main/);
    await rm(path.join(root, 'dirty'));
    const prepared = release(sha);
    assert.equal(prepared.status, 0, prepared.stdout + prepared.stderr);
    const commit = git('rev-parse', `refs/heads/release/${tag}`);
    assert.equal(git('rev-parse', `${commit}^`), sha);
    assert.deepEqual(git('diff-tree', '--no-commit-id', '--name-only', '-r', commit).split('\n'),
      ['THIRD_PARTY_NOTICES', 'dist/index.js']);
    assert.match(git('cat-file', '-p', commit), /^gpgsig -----BEGIN SSH SIGNATURE-----/m);
    assert.equal(git('rev-parse', 'HEAD'), sha);
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(git('tag', '--list'), '');
    assert.equal(git('remote'), '');
    assert.equal(git('ls-tree', '-r', '--name-only', sha, 'dist'), '');
    assert.match(git('show', `${commit}:THIRD_PARTY_NOTICES`), /@actions\/languageservice@/);
    assert.equal(git('show', `${commit}:LICENSE`), (await readFile(path.join(root, 'LICENSE'), 'utf8')).trim());
    git('tag', '-s', tag, commit, '-m', tag);
    assert.match(git('cat-file', '-p', `refs/tags/${tag}`), /-----BEGIN SSH SIGNATURE-----/);
    assert.match(release(sha).stderr, /already exists/);
    const standalone = path.join(temporary, 'standalone');
    await mkdir(standalone);
    const archive = execFileSync('git', ['archive', tag], { cwd: root, maxBuffer: 16 * 1024 * 1024 });
    execFileSync('tar', ['-xf', '-', '-C', standalone], { input: archive });
    const action = spawnSync(process.execPath, [path.join(standalone, 'dist/index.js')], {
      cwd: temporary, encoding: 'utf8', env: { GITHUB_WORKSPACE: standalone },
    });
    assert.equal(action.status, 0, action.stdout + action.stderr);
    assert.match(action.stdout, /Checked 1 workflow\(s\): 0 error\(s\)/);
    assert.equal(git('status', '--porcelain'), '');
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
