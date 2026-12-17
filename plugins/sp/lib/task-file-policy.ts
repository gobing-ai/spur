/**
 * task-file-policy — the cheap local answer to "could this path possibly be a
 * task file?", shared by every platform's write guard.
 *
 * **Why this exists.** The write guards decide ownership by shelling
 * `spur task resolve --strict --json`, which costs a full CLI start — measured
 * 119-122ms with an installed binary, 187-238ms source-local — on *every* `Write`
 * and `Edit` tool call, the overwhelming majority of which target ordinary source
 * files that could never be task files. This predicate skips the subprocess for
 * those without weakening the guard.
 *
 * **Why it cannot produce a false allow.** `--strict` resolution matches a corpus
 * file through `TASK_FILENAME_RE` in `packages/app/src/services/task-locator.ts`
 * (`^(\d{4})_(.+)\.md$`), so a basename failing that pattern can never be reported
 * owned. This predicate is the same test, applied locally. If the corpus filename
 * convention ever changes, this must change with it — `task-file-policy.test.ts`
 * pins the two together.
 */

/** The corpus task filename convention: `<4-digit wbs>_<slug>.md` (case-insensitive for macOS/Windows). */
const TASK_FILENAME_RE = /^(\d{4})_(.+)\.md$/i;

/** Spur verify verdict artifact paths under `.spur/run/` or `.spur/memory/evidence/` (case-insensitive). */
const VERDICT_ARTIFACT_RE = /(?:^|\/)\.spur\/(?:run|memory\/evidence)\/[^/]+-verdict\.json$/i;

/** Lexically normalize slashes, `.`, and `..` segments without touching the filesystem. */
function normalizeLexicalPath(filePath: string): string {
    const unified = filePath.replace(/\\/g, '/');
    const absolute = unified.startsWith('/');
    const stack: string[] = [];
    for (const part of unified.split('/')) {
        if (part === '' || part === '.') continue;
        if (part === '..') {
            if (stack.length > 0 && stack[stack.length - 1] !== '..') {
                stack.pop();
            } else if (!absolute) {
                stack.push('..');
            }
            continue;
        }
        stack.push(part);
    }
    return `${absolute ? '/' : ''}${stack.join('/')}`;
}

/**
 * True when `filePath`'s basename could name a task file. A `false` result is
 * authoritative — no `spur task resolve --strict` call is needed. A `true` result
 * only means "ask the CLI"; folder membership is still the CLI's decision.
 */
export function couldBeTaskFile(filePath: string): boolean {
    const normalized = normalizeLexicalPath(filePath);
    const basename = normalized.split('/').pop() ?? '';
    return TASK_FILENAME_RE.test(basename);
}

/**
 * True when `filePath` targets a Spur verify verdict artifact (`.spur/run/<wbs>-verdict.json`
 * or `.spur/memory/evidence/<wbs>-verdict.json`). Agents must generate verdicts through
 * `spur task verdict` or `/sp:dev-verify`, never via raw Write/Edit (feature H54 / task 1567).
 */
export function isVerdictArtifactPath(filePath: string): boolean {
    return VERDICT_ARTIFACT_RE.test(normalizeLexicalPath(filePath));
}
