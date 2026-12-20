import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, symlink, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { after, test } from 'node:test';
import { buildPackage } from '../scripts/build.ts';
import { diagnosticLevel } from '../src/diagnostics.ts';

const staging = await mkdtemp(path.join(os.tmpdir(), 'validator-package-'));
await buildPackage(staging);
const bundle = path.join(staging, 'dist/index.js');
const base = 'on: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n    - run: echo OK\n';
const temporary: string[] = [staging];
after(async () => { await Promise.all(temporary.map(root => rm(root, { recursive: true, force: true }))); });
async function fixture(files: Record<string, string> = { 'valid.yaml': base }) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'validator-test-'));
  temporary.push(root);
  await mkdir(path.join(root, '.github/workflows'), { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    await writeFile(path.join(root, '.github/workflows', name), content);
  }
  return root;
}
async function run(root: string, input = 'false') {
  const output = path.join(root, 'output');
  await writeFile(output, '');
  const child = spawnSync(process.execPath, [bundle], {
    cwd: os.tmpdir(),
    encoding: 'utf8',
    env: { PATH: process.env.PATH, GITHUB_WORKSPACE: root, GITHUB_OUTPUT: output,
      'INPUT_FAIL-ON-WARNINGS': input },
  });
  return { ...child, outputs: await readFile(output, 'utf8') };
}

test('compiled action runs outside its repository and discovers both extensions only', async () => {
  const root = await fixture({ 'a.yaml': base, 'b.yml': base, 'ignore.txt': 'invalid' });
  await mkdir(path.join(root, '.github/workflows/nested'));
  await writeFile(path.join(root, '.github/workflows/nested/bad.yaml'), ': bad');
  const result = await run(root);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.outputs, /files-checked=2\nerrors=0\nwarnings=0/);
});

test('schema, dependency and expression errors fail, including missing severity', async () => {
  assert.equal(diagnosticLevel({}), 'error');
  for (const content of [base.replace('    steps:', '    timeuot-minutes: 3\n    steps:'),
    base.replace('    steps:', '    needs: missing\n    steps:'),
    base.replace('echo OK', 'echo "${{ github.ref == }}"'), 'on: [']) {
    const result = await run(await fixture({ 'bad.yaml': content }));
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stdout, /::error file=\.github\/workflows\/bad.yaml,line=/);
    assert.doesNotMatch(result.outputs, /errors=0/);
  }
});

test('warnings are optional failures', async () => {
  const root = await fixture({ 'warning.yaml': base.replace('on: push',
    "on:\n  schedule:\n  - cron: '* * * * *'") });
  const result = await run(root);
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /::warning/);
  assert.match(result.outputs, /warnings=[1-9]/);
  assert.equal((await run(root, 'true')).status, 1);
});

test('local reusable input validation and missing references', async () => {
  const callee = 'on:\n  workflow_call:\n    inputs:\n      text:\n        required: true\n        type: string\n' + base.slice(9);
  const caller = 'on: push\njobs:\n  call:\n    uses: ./.github/workflows/callee.yaml\n    with:\n      text: hello\n';
  const root = await fixture({ 'callee.yaml': callee, 'caller.yml': caller });
  assert.equal((await run(root)).status, 0);
  await writeFile(path.join(root, '.github/workflows/caller.yml'), caller.replace('text: hello', 'typo: hello'));
  const result = await run(root);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /input/);
  const missing = await run(await fixture({ 'caller.yaml': caller }));
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /Unable to find reusable workflow/);
});

test('offline remote references skip resolution for quoted and unquoted values', async () => {
  for (const reference of ['owner/repo/.github/workflows/build.yaml@v1',
    "'owner/repo/.github/workflows/build.yaml@v1'", '"owner/repo/.github/workflows/build.yaml@v1"']) {
    const content = `on: push\njobs:\n  call:\n    uses: ${reference}\n    with:\n      arbitrary: hello\n`;
    const result = await run(await fixture({ 'remote.yaml': content, 'local.yaml': base }));
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});

test('empty discovery and malformed boolean fail', async () => {
  assert.equal((await run(await fixture({}))).status, 1);
  assert.equal((await run(await fixture(), 'yes')).status, 1);
});

test('symlinks cannot read outside workspace at file or directory level', async () => {
  const outside = await fixture();
  const root = await fixture({});
  await symlink(path.join(outside, '.github/workflows/valid.yaml'),
    path.join(root, '.github/workflows/link.yaml'));
  const result = await run(root);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Path escapes the workspace/);
  const directoryRoot = await mkdtemp(path.join(os.tmpdir(), 'validator-dir-'));
  temporary.push(directoryRoot);
  await symlink(path.join(outside, '.github'), path.join(directoryRoot, '.github'));
  assert.equal((await run(directoryRoot)).status, 1);
});

test('annotation properties and messages escape command injection', async () => {
  const filename = 'bad,colon:%\n::error::.yaml';
  const result = await run(await fixture({ [filename]: base.replace('    steps:',
    '    invalid: "value%\\n::warning::forged"\n    steps:') }));
  assert.equal(result.status, 1);
  assert.match(result.stdout, /file=.*%2C.*%3A%25%0A/);
  assert.equal(result.stdout.split('\n').filter(line => line.startsWith('::warning::forged')).length, 0);
});

test('language service logged exceptions fail instead of returning a false pass', async () => {
  const { build } = await import('esbuild');
  const root = await fixture();
  const mockBundle = path.join(root, 'mock.mjs');
  await build({
    bundle: true,
    entryPoints: [new URL('../src/index.ts', import.meta.url).pathname],
    format: 'esm',
    outfile: mockBundle,
    platform: 'node',
    plugins: [{
      name: 'failed-language-service',
      setup(builder) {
        builder.onResolve({ filter: /^@actions\/languageservice$/ }, () =>
          ({ path: 'service', namespace: 'mock' }));
        builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents:
          `let logger;
           export function registerLogger(value) { logger = value; }
           export async function validate() {
             logger.error('Unhandled error while validating: simulated failure');
             return [];
           }` }));
      },
    }],
  });
  const result = spawnSync(process.execPath, [mockBundle], {
    encoding: 'utf8', env: { GITHUB_WORKSPACE: root },
  });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /::error .*Language service: Unhandled error/);
});

test('notice severity and missing environment or unwritable outputs are handled', async () => {
  assert.equal(diagnosticLevel({ severity: 2 }), 'warning');
  assert.equal(diagnosticLevel({ severity: 3 }), 'notice');
  assert.equal(diagnosticLevel({ severity: 4 }), 'notice');
  const missing = spawnSync(process.execPath, [bundle], { encoding: 'utf8', env: {} });
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /GITHUB_WORKSPACE is required/);
  const root = await fixture();
  const output = spawnSync(process.execPath, [bundle], {
    encoding: 'utf8', env: { GITHUB_WORKSPACE: root, GITHUB_OUTPUT: root },
  });
  assert.equal(output.status, 1);
  assert.match(output.stdout, /Cannot write outputs/);
});

test('non-files and reusable symlink escapes fail without suppressing local errors', async () => {
  const root = await fixture({
    'remote.yaml': 'on: push\njobs:\n  call:\n    uses: owner/repo/.github/workflows/a.yaml@v1\n',
    'caller.yaml': 'on: push\njobs:\n  call:\n    uses: ./.github/workflows/link.yaml\n',
  });
  const outside = await fixture();
  await symlink(path.join(outside, '.github/workflows/valid.yaml'),
    path.join(root, '.github/workflows/link.yaml'));
  await mkdir(path.join(root, '.github/workflows/directory.yaml'));
  const result = await run(root);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Workflow is not a regular file/);
  assert.match(result.stdout, /Path escapes the workspace/);
  assert.match(result.stdout, /Unable to find reusable workflow/);
});
