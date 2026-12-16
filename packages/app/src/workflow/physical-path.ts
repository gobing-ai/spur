import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { FileSystem } from '@gobing-ai/ts-runtime';

/**
 * Resolve a path beneath a launch worktree and prove its physical location.
 *
 * `FileSystem.realPath` follows symlinks for existing entries. For a missing
 * leaf, walk up to the nearest existing ancestor and reject a dangling link
 * before rebuilding the missing suffix. This keeps artifact validation and
 * artifact writes on the same physical tree without rejecting ordinary names
 * such as `..notes`.
 */
export async function resolveConfinedPath(fs: FileSystem, root: string, requested: string): Promise<string> {
    if (requested === '') throw new Error('physical path is empty');
    const rootPath = resolve(root);
    const canonicalRoot = canonical(fs, rootPath);
    const lexical = isAbsolute(requested) ? resolve(requested) : resolve(rootPath, requested);
    // Allow either the caller's lexical root spelling OR its canonical physical root spelling
    // (e.g. macOS `/var/...` vs `/private/var/...` when a caller passes `realpathSync(file)`).
    if (!isLexicallyInside(rootPath, lexical) && !isLexicallyInside(canonicalRoot, lexical)) {
        throw new Error(`physical path '${lexical}' escapes its workspace`);
    }

    let probe = lexical;
    const missing: string[] = [];
    while (!(await fs.exists(probe))) {
        const parent = dirname(probe);
        if (parent === probe) throw new Error(`physical path '${requested}' is missing outside its workspace`);
        // A dangling symlink reports as absent through stat/exists. Listing its
        // parent lets us distinguish it from a genuinely missing leaf.
        try {
            if ((await fs.readDir(parent)).includes(basename(probe))) {
                throw new Error(`physical path '${requested}' is a dangling symlink`);
            }
        } catch (error) {
            if (error instanceof Error && /dangling symlink/.test(error.message)) throw error;
        }
        missing.unshift(basename(probe));
        probe = parent;
    }

    const canonicalAnchor = canonical(fs, probe);
    assertPhysicallyConfined(canonicalRoot, canonicalAnchor, requested);
    const physical = missing.length === 0 ? canonicalAnchor : join(canonicalAnchor, ...missing);
    assertPhysicallyConfined(canonicalRoot, physical, requested);
    // Keep the caller's absolute spelling (rather than macOS's `/private`
    // canonical alias) after proving the target's physical location. The
    // filesystem operation still follows the same checked path.
    return lexical;
}

function canonical(fs: FileSystem, path: string): string {
    try {
        return fs.realPath?.(path) ?? path;
    } catch {
        throw new Error(`physical path '${path}' cannot be resolved`);
    }
}

function isLexicallyInside(root: string, target: string): boolean {
    const relation = relative(root, target);
    return !(relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation));
}

function assertPhysicallyConfined(root: string, target: string, requested: string): void {
    const relation = relative(root, target);
    if (relation === '..' || relation.startsWith(`..${sep}`) || isAbsolute(relation)) {
        throw new Error(`physical path '${requested}' escapes its workspace`);
    }
}
