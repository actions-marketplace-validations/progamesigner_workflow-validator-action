import { diagnosticLevel } from './diagnostics.js';
import { readFile, realpath, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { registerLogger, validate } from '@actions/languageservice';
import { TextDocument } from 'vscode-languageserver-textdocument';

let loggedErrors;
registerLogger({
  error(message) { loggedErrors?.push(String(message)); },
  info() {},
  log() {},
  warn() {},
});

export async function workspacePath(root, relative) {
  const target = path.resolve(root, relative);
  const inside = value => value === root || value.startsWith(root + path.sep);
  if (!inside(target) || !inside(await realpath(target))) {
    throw new Error('Path escapes the workspace');
  }
  return target;
}


export async function validateWorkspace(workspace, report) {
  const root = await realpath(workspace);
  const directory = await workspacePath(root, '.github/workflows');
  const files = (await readdir(directory)).filter(name => /\.ya?ml$/.test(name)).sort();
  if (!files.length) throw new Error('No workflows found in .github/workflows');
  const counts = { 'files-checked': 0, errors: 0, warnings: 0 };
  for (const name of files) {
    const relative = `.github/workflows/${name}`;
    const emit = diagnostic => {
      const level = diagnosticLevel(diagnostic);
      if (level === 'error') counts.errors++;
      if (level === 'warning') counts.warnings++;
      report(level, diagnostic.message, relative, diagnostic.range);
    };
    counts['files-checked']++;
    try {
      const file = await workspacePath(root, relative);
      if (!(await stat(file)).isFile()) throw new Error('Workflow is not a regular file');
      const document = TextDocument.create(pathToFileURL(file).href, 'github-actions-workflow', 1,
        await readFile(file, 'utf8'));
      const skippedRemote = new Set();
      loggedErrors = [];
      const diagnostics = await validate(document, {
        fileProvider: {
          async getFileContent(ref) {
            if (ref.repository) {
              skippedRemote.add(`${ref.owner}/${ref.repository}/${ref.path}@${ref.version}`);
              throw new Error('Remote reusable workflow resolution is disabled');
            }
            if (!/^\.github\/workflows\/[^/\\]+\.ya?ml$/.test(ref.path)) {
              throw new Error('Only local reusable workflow files are supported');
            }
            const target = await workspacePath(root, ref.path);
            if (!(await stat(target)).isFile()) throw new Error('Workflow is not a regular file');
            return { name: pathToFileURL(target).href, content: await readFile(target, 'utf8') };
          },
        },
      });
      for (const diagnostic of diagnostics) {
        // The service treats every unavailable remote as an error; offline validation skips it.
        if (diagnostic.message === 'Unable to find reusable workflow' && diagnostic.range &&
            skippedRemote.has(document.getText(diagnostic.range).replace(/^['"]|['"]$/g, ''))) continue;
        emit(diagnostic);
      }
      for (const message of loggedErrors) emit({ message: `Language service: ${message}` });
    } catch (error) {
      emit({ message: error.message });
    } finally {
      loggedErrors = undefined;
    }
  }
  return counts;
}
