import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MAX_SOURCE_FILE_LINES = 600;
export const MAX_DIST_CHUNK_BYTES = 500_000;

const SYNTAX_ROOTS = ['src', 'demo', 'sheets', 'scripts', 'test', 'test-support', 'test-browser'];
const SOURCE_EXTENSIONS = new Set(['.mjs', '.js', '.cjs', '.ts', '.mts', '.cts', '.jsx', '.tsx']);

export function isDistChunkPath(path) {
  return /(?:^|\/)dist\//u.test(path);
}

export function countLines(buffer) {
  if (buffer.length === 0) return 0;
  let lines = 1;
  for (let index = 0; index < buffer.length; index += 1) {
    if (buffer[index] === 10) lines += 1;
  }
  return buffer[buffer.length - 1] === 10 ? lines - 1 : lines;
}

export function evaluateBaseBudgets(entries, {
  maxLines = MAX_SOURCE_FILE_LINES,
  maxDistBytes = MAX_DIST_CHUNK_BYTES,
} = {}) {
  const violations = [];
  for (const { path, bytes } of entries) {
    if (isDistChunkPath(path)) {
      if (bytes.length === 0 || bytes.length >= maxDistBytes) {
        violations.push(`${path}: dist chunk ${bytes.length} B violates (0, ${maxDistBytes}) B budget`);
      }
      continue;
    }
    if (bytes.length >= maxDistBytes) {
      violations.push(`${path}: ${bytes.length} B >= ${maxDistBytes} B budget`);
    }
    if (SOURCE_EXTENSIONS.has(extname(path))) {
      const lines = countLines(bytes);
      if (lines > maxLines) {
        violations.push(`${path}: ${lines}L > ${maxLines}L budget`);
      }
    }
  }
  return violations;
}

function collectSyntaxModules(rootDir) {
  const files = [];
  function visit(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const fullPath = join(directory, entry.name);
      if (entry.isDirectory()) visit(fullPath);
      else if (entry.isFile() && entry.name.endsWith('.mjs')) files.push(fullPath);
    }
  }
  for (const directory of SYNTAX_ROOTS) visit(join(rootDir, directory));
  return files.sort();
}

export function checkSyntaxAndBudgets(repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')) {
  const modules = collectSyntaxModules(repoRoot);
  for (const modulePath of modules) {
    const result = spawnSync(process.execPath, ['--check', modulePath], { encoding: 'utf8' });
    if (result.status !== 0) {
      throw new Error(result.stderr || result.stdout || `Syntax check failed: ${modulePath}`);
    }
  }

  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
  const entries = tracked.map(path => ({
    path,
    bytes: readFileSync(join(repoRoot, path)),
  }));
  const violations = evaluateBaseBudgets(entries);
  if (violations.length > 0) {
    throw new Error(`Base file/chunk budget exceeded:\n${violations.join('\n')}`);
  }
  const distChunks = entries.filter(entry => isDistChunkPath(entry.path)).length;
  return { checkedModules: modules.length, checkedFiles: entries.length, checkedDistChunks: distChunks };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { checkedModules, checkedFiles, checkedDistChunks } = checkSyntaxAndBudgets();
    process.stdout.write(
      `Syntax and budget OK: ${checkedModules} JavaScript modules, ${checkedFiles} tracked files, ${checkedDistChunks} dist chunks\n`
    );
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}
