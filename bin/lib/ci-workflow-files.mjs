/**
 * Where GitHub reads the workflows of a project, and in which directory their commands run.
 * GitHub runs workflows only from the top directory of the Git repository. A project in a
 * subdirectory shares them with its siblings, so each command must name the project it checks.
 */
import fs from 'node:fs';
import path from 'node:path';

/**
 * `ark start` plans in a temporary copy that has no parent directories. The value is the JSON
 * array [copy, project]: the repository and the workspace of the copy are those of the project.
 */
export const PLANNED_PROJECT_ENV = 'ARK_PLANNED_PROJECT';

function realPath(target) {
  try {
    return fs.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

/** The project that `root` stands for: `root` itself, except in the copy that `ark start` plans in. */
export function plannedProjectRoot(root, env = process.env) {
  const resolved = realPath(root);
  try {
    const [copy, project] = JSON.parse(env[PLANNED_PROJECT_ENV] ?? '[]');
    if (copy && project && realPath(copy) === resolved) return realPath(project);
  } catch {
    // Not written by `ark start`.
  }
  return resolved;
}

/** Top directory of the Git repository that contains the project, or null outside a repository. */
function repositoryTop(project) {
  for (let dir = project; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

/** POSIX path of the project below the repository top. `.` at the top and outside a repository. */
export function projectDirInRepository(root) {
  const project = plannedProjectRoot(root);
  const top = repositoryTop(project) ?? project;
  return path.relative(top, project).split(path.sep).join('/') || '.';
}

/** Directory whose `.github/workflows` GitHub reads for this project. */
export function ciRepositoryRoot(root) {
  // The planning copy of a project at the repository top holds the files of this plan.
  return projectDirInRepository(root) === '.' ? path.resolve(root) : repositoryTop(plannedProjectRoot(root));
}

/**
 * Workflows that GitHub reads for this project. `path` is relative to the project.
 * @returns {{ file: string, path: string, text: string }[]}
 */
export function ciWorkflowFiles(root) {
  const directory = path.join(ciRepositoryRoot(root), '.github', 'workflows');
  const depth = projectDirInRepository(root).split('/').filter((part) => part !== '.').length;
  let names;
  try {
    names = fs.readdirSync(directory).filter((name) => /\.ya?ml$/i.test(name));
  } catch {
    return [];
  }
  return names.flatMap((file) => {
    try {
      // A Windows checkout can have CRLF; the readers of this text look for `\n`.
      const text = fs.readFileSync(path.join(directory, file), 'utf8').replaceAll('\r\n', '\n');
      return [{ file, path: `${'../'.repeat(depth)}.github/workflows/${file}`, text }];
    } catch {
      return [];
    }
  });
}

const WORKSPACE = /^(?:\$\{\{\s*github\.workspace\s*\}\}|\$GITHUB_WORKSPACE|\$\{GITHUB_WORKSPACE\})(?=\/|$)/;
const CURRENT = /^(?:\$PWD|\$\{PWD\}|\$\(pwd\))(?=\/|$)/;

/**
 * Repository-relative directory that `target` names from `from`. Null when only the runner
 * knows it (variable, matrix value, absolute path).
 * @param {string | null} from
 * @param {string} target
 * @returns {string | null}
 */
export function resolveRunDirectory(from, target) {
  const text = String(target).trim().replace(/^(['"])(.*)\1$/, '$2');
  const inWorkspace = WORKSPACE.test(text);
  const base = inWorkspace ? '.' : from;
  const rest = text.replace(inWorkspace ? WORKSPACE : CURRENT, '.');
  if (base === null || !rest || rest.startsWith('/') || /[$`*?~\\]/.test(rest)) return null;
  return path.posix.join(base, rest).replace(/(?<=.)\/$/, '');
}

const CHANGES_DIRECTORY = /(?:^|\s)(?:cd|pushd|popd)(?=\s|$)/;
const SIMPLE_CD = /^cd\s+("[^"]*"|'[^']*'|[^\s"']+)$/;

/** Follows `cd` and subshells through the commands of one `run:` step. */
export function trackRunDirectory(initial) {
  const outer = [];
  let current = initial;
  let previous = null;
  return {
    /** Directory in which this shell segment runs. */
    enter(segment) {
      const nesting = segment.split('(').length - segment.split(')').length;
      const directory = current;
      for (let level = 0; level < nesting; level += 1) outer.push([current, previous]);
      const command = segment.replace(/^[\s({]+/, '').replace(nesting < 0 ? /[\s)}]+$/ : /\s+$/, '');
      if (CHANGES_DIRECTORY.test(command)) {
        const target = command.match(SIMPLE_CD)?.[1];
        const next = target === '-' ? previous : target === undefined ? null : resolveRunDirectory(current, target);
        previous = current;
        current = next;
      }
      for (let level = 0; level > nesting; level -= 1) [current, previous] = outer.pop() ?? [current, previous];
      return directory;
    },
  };
}
