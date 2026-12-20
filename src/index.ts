import { appendFile } from 'node:fs/promises';
import { validateWorkspace, type Report } from './validator.ts';

const escapeData = (value: unknown) => String(value).replaceAll('%', '%25').replaceAll('\r', '%0D')
  .replaceAll('\n', '%0A');
const escapeProperty = (value: unknown) => escapeData(value).replaceAll(':', '%3A').replaceAll(',', '%2C');

const report: Report = (level, message, file, range) => {
  const properties = [];
  if (file) properties.push(`file=${escapeProperty(file)}`);
  if (range) {
    properties.push(`line=${range.start.line + 1}`, `col=${range.start.character + 1}`);
  }
  console.log(`::${level}${properties.length ? ' ' + properties.join(',') : ''}::${escapeData(message)}`);
};;

let counts = { 'files-checked': 0, errors: 0, warnings: 0 };
try {
  const input = process.env['INPUT_FAIL-ON-WARNINGS']?.trim() || 'false';
  if (!['true', 'false'].includes(input)) throw new Error('fail-on-warnings must be true or false');
  if (!process.env.GITHUB_WORKSPACE) throw new Error('GITHUB_WORKSPACE is required');
  counts = await validateWorkspace(process.env.GITHUB_WORKSPACE, report);
  if (counts.errors || (input === 'true' && counts.warnings)) process.exitCode = 1;
} catch (error) {
  counts.errors++;
  report('error', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
try {
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT,
      Object.entries(counts).map(([key, value]) => `${key}=${value}\n`).join(''));
  }
} catch (error) {
  report('error', `Cannot write outputs: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
console.log(`Checked ${counts['files-checked']} workflow(s): ${counts.errors} error(s), ${counts.warnings} warning(s).`);
