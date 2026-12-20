import { readFile, mkdir, writeFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

export async function buildPackage(destination: string) {
  const result = await build({
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    bundle: true,
    entryPoints: ['src/index.ts'],
    format: 'esm',
    legalComments: 'inline',
    metafile: true,
    outfile: 'dist/index.js',
    platform: 'node',
    target: 'node24',
    write: false,
  });
  const packages = [...new Set(Object.keys(result.metafile.inputs)
    .map(file => file.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1])
    .filter((name): name is string => name !== undefined))].sort();
  let notices = 'Third-party software bundled in dist/index.js\n';
  for (const name of packages) {
    const directory = `node_modules/${name}`;
    const metadata = JSON.parse(await readFile(`${directory}/package.json`, 'utf8'));
    let license: string | undefined;
    for (const filename of ['LICENSE', 'LICENSE.txt', 'License.txt', 'LICENSE.md']) {
      try { license = await readFile(`${directory}/${filename}`, 'utf8'); break; } catch {}
    }
    if (!license) throw new Error(`Missing license text for ${name}`);
    notices += `\n${'='.repeat(72)}\n${name}@${metadata.version} (${metadata.license})\n\n${license.trim()}\n`;
  }
  await mkdir(path.join(destination, 'dist'), { recursive: true });
  await writeFile(path.join(destination, 'dist/index.js'), result.outputFiles[0].contents);
  await writeFile(path.join(destination, 'THIRD_PARTY_NOTICES'), notices);
  await copyFile('action.yaml', path.join(destination, 'action.yaml'));
  await copyFile('LICENSE', path.join(destination, 'LICENSE'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildPackage(process.argv[2] || '.build');
}
