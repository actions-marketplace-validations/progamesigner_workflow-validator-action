import { build } from 'esbuild';
import { readFile, mkdir, writeFile } from 'node:fs/promises';

const result = await build({
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  bundle: true,
  entryPoints: ['src/index.js'],
  format: 'esm',
  legalComments: 'inline',
  metafile: true,
  outfile: 'dist/index.js',
  platform: 'node',
  target: 'node24',
  write: false,
});
const packages = [...new Set(Object.keys(result.metafile.inputs)
  .map(file => file.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1]).filter(Boolean))].sort();
let notices = 'Third-party software bundled in dist/index.js\n';
for (const name of packages) {
  const directory = `node_modules/${name}`;
  const metadata = JSON.parse(await readFile(`${directory}/package.json`, 'utf8'));
  let license;
  for (const filename of ['LICENSE', 'LICENSE.txt', 'License.txt', 'LICENSE.md']) {
    try { license = await readFile(`${directory}/${filename}`, 'utf8'); break; } catch {}
  }
  if (!license) throw new Error(`Missing license text for ${name}`);
  notices += `\n${'='.repeat(72)}\n${name}@${metadata.version} (${metadata.license})\n\n${license.trim()}\n`;
}
const artifacts = [['dist/index.js', result.outputFiles[0].contents],
  ['THIRD_PARTY_NOTICES', Buffer.from(notices)]];
if (process.argv.includes('--check')) {
  for (const [filename, expected] of artifacts) {
    if (!Buffer.from(await readFile(filename)).equals(Buffer.from(expected))) {
      throw new Error(`${filename} is stale; run npm run build`);
    }
  }
} else {
  await mkdir('dist', { recursive: true });
  for (const [filename, content] of artifacts) await writeFile(filename, content);
}
