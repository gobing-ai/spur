/**
 * Copy a checkout's `config/` tree into a package's bundled config dir for the npm tarball,
 * excluding test fixtures and OS junk, then inject `$schema` directives so end users get IDE
 * validation via the published schemas (A93 1355: app-owned, resolves from an explicit source root).
 *
 * Source config files MAY already carry a `$schema` directive — those are
 * left untouched. Files without one get an unquoted `$schema:` prepended so
 * end-user IDE validation resolves against the schemas shipped with the CLI.
 */
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

// Skip anything that is not a shippable config asset. `cp`'s filter runs per
// entry: returning false prunes the entry (and, for a directory, its subtree).
// `fixtures` = authoring smoke samples (spur-cli operations.md convention:
// .spur/rules/fixtures/<rule-id>/should-{fire,pass}.*), never shipped.
const EXCLUDE = /(^|\/)(\.DS_Store|fixtures)($|\/)/;

/**
 * 1155 R1: resolve aliases even when the destination's final directories do not exist yet — only a
 * genuine ENOENT is walked up, so EACCES/ENOTDIR/ELOOP propagate instead of degrading to a lexical
 * answer. Same algorithm as `bundle-web`'s private helper, kept local (no shared abstraction).
 */
async function canonicalPath(path: string): Promise<string> {
    const absolute = resolve(path);
    try {
        return await realpath(absolute);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        return join(await canonicalPath(dirname(absolute)), basename(absolute));
    }
}

/** Empty relative path, `..` exactly, or a `..` segment — never a bare `startsWith('..')`. */
function contains(parent: string, child: string): boolean {
    const path = relative(parent, child);
    return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`));
}

/** Bundle `config/` into `target`, excluding authoring fixtures and OS junk, then inject `$schema`. */
export async function bundleConfig(
    target: string,
    options: { sourceRoot: string },
): Promise<{ target: string; source: string; injected: number }> {
    const SOURCE = join(options.sourceRoot, 'config');
    if (!target) {
        throw new Error('Usage: spur builder bundle-config <out-dir> [--source-root <dir>]');
    }
    // The target is wiped first, so resolve BOTH sides physically before any removal and refuse
    // overlap in either direction (1155 R1). A lexical check misses a symlinked parent that aliases
    // the repo, which deleted the real `config/` before `cp` even failed.
    const sourcePath = await canonicalPath(SOURCE);
    const targetPath = await canonicalPath(target);
    if (contains(sourcePath, targetPath) || contains(targetPath, sourcePath)) {
        throw new Error(`bundle-config: refusing to replace ${resolve(target)} — it contains the source ${SOURCE}`);
    }
    // Stage into a sibling directory and swap only after copy + schema injection succeed, so a
    // failed copy or partial removal (e.g. EPERM in a restricted environment) never leaves `target`
    // half-deleted.
    const targetParent = dirname(targetPath);
    await mkdir(targetParent, { recursive: true });
    const staged = await mkdtemp(join(targetParent, '.bundle-config-'));
    const backup = `${staged}.bak`;
    let injected: number;
    let movedOld = false;
    try {
        await cp(SOURCE, staged, {
            recursive: true,
            filter: (src) => !EXCLUDE.test(src.slice(SOURCE.length)),
        });

        // Inject $schema directives so end-user IDE validation resolves against
        // the schemas shipped alongside the CLI in the npm package. Files that
        // already carry a $schema directive are skipped to avoid duplicate keys.
        injected = await injectSchemas(staged, '');

        try {
            await rename(targetPath, backup);
            movedOld = true;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }

        try {
            await rename(staged, targetPath);
        } catch (error) {
            if (movedOld) await rename(backup, targetPath);
            throw error;
        }
    } catch (error) {
        await rm(staged, { recursive: true, force: true });
        throw error;
    }
    if (movedOld) {
        await rm(backup, { recursive: true, force: true });
    }

    return { target, source: SOURCE, injected };
}

const SCHEMA_PREFIX = '@gobing-ai/spur/schemas/';

/** Map a YAML file path (relative to config root) to its $schema specifier. */
function schemaFor(relPath: string): string | null {
    if (basename(relPath) === 'config.global.yaml') return null; // already has $schema
    if (relPath.startsWith('workflows/')) return `${SCHEMA_PREFIX}state-machine-workflow.schema.json`;
    if (relPath.startsWith('decisions/')) return `${SCHEMA_PREFIX}decision-catalog.schema.json`;
    // Presets are at the rules/ root; rule files live in category subdirs.
    if (dirname(relPath) === 'rules') return `${SCHEMA_PREFIX}preset.schema.json`;
    if (relPath.startsWith('rules/')) return `${SCHEMA_PREFIX}rule-file.schema.json`;
    return null;
}

async function injectSchemas(dir: string, relPrefix: string): Promise<number> {
    let count = 0;
    for (const entry of await readdir(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
            count += await injectSchemas(full, rel);
        } else if (entry.name.endsWith('.yaml')) {
            const schema = schemaFor(rel);
            if (schema) {
                const content = await readFile(full, 'utf-8');
                // Skip files that already carry a $schema directive (quoted or
                // unquoted) — duplicating it produces a "Map keys must be
                // unique" YAMLParseError in every bundled workflow that has one.
                if (/^\s*(?:\$schema|"\$schema")\s*:/m.test(content)) continue;
                await writeFile(full, `$schema: "${schema}"\n${content}`);
                count++;
            }
        }
    }
    return count;
}
