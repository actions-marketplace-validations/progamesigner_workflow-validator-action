import { readFile, realpath, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { registerLogger, validate } from '@actions/languageservice';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { diagnosticLevel, type Level } from './diagnostics.ts';

type Range = NonNullable<Parameters<TextDocument['getText']>[0]>;
export type Report = (level: Level, message: string, file?: string, range?: Range) => void;
type Diagnostic = Pick<Awaited<ReturnType<typeof validate>>[number], 'message' | 'severity'> & { range?: Range };

let loggedErrors: string[] | undefined;
registerLogger({
  error(message) { loggedErrors?.push(String(message)); },
  info() {},
  log() {},
  warn() {},
});

export async function workspacePath(root: string, relative: string) {
  const target = path.resolve(root, relative);
  const inside = (value: string) => value === root || value.startsWith(root + path.sep);
  if (!inside(target) || !inside(await realpath(target))) {
    throw new Error('Path escapes the workspace');
  }
  return target;
}

async function readWorkflow(root: string, relative: string) {
  const file = await workspacePath(root, relative);
  if (!(await stat(file)).isFile()) throw new Error('Workflow is not a regular file');
  return { name: pathToFileURL(file).href, content: await readFile(file, 'utf8') };
}

export async function validateWorkspace(workspace: string, report: Report) {
  const root = await realpath(workspace);
  const directory = await workspacePath(root, '.github/workflows');
  const files = (await readdir(directory)).filter(name => /\.ya?ml$/.test(name)).sort();
  if (!files.length) throw new Error('No workflows found in .github/workflows');
  const counts = { 'files-checked': 0, errors: 0, warnings: 0 };
  for (const name of files) {
    const relative = `.github/workflows/${name}`;
    const emit = (diagnostic: Diagnostic) => {
      const level = diagnosticLevel(diagnostic);
      if (level === 'error') counts.errors++;
      if (level === 'warning') counts.warnings++;
      report(level, typeof diagnostic.message === 'string' ? diagnostic.message : diagnostic.message.value,
        relative, diagnostic.range);
    };
    counts['files-checked']++;
    try {
      const file = await readWorkflow(root, relative);
      const document = TextDocument.create(file.name, 'github-actions-workflow', 1, file.content);
      const skippedRemote = new Set<string>();
      loggedErrors = [];
      const diagnostics = await validate(document, {
        fileProvider: {
          async getFileContent(ref) {
            if ('repository' in ref) {
              skippedRemote.add(`${ref.owner}/${ref.repository}/${ref.path}@${ref.version}`);
              throw new Error('Remote reusable workflow resolution is disabled');
            }
            if (!/^\.github\/workflows\/[^/\\]+\.ya?ml$/.test(ref.path)) {
              throw new Error('Only local reusable workflow files are supported');
            }
            return readWorkflow(root, ref.path);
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
      emit({ message: error instanceof Error ? error.message : String(error) });
    } finally {
      loggedErrors = undefined;
    }
  }
  return counts;
}
