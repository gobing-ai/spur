import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { setEnvVar } from '@gobing-ai/spur-config';
import { writePrivateFileAtomic } from '@gobing-ai/spur-domain';
import { createNodeFileSystem, type FileSystem } from '@gobing-ai/ts-runtime';
import { resolveGlobalConfigDir, type SeedContext } from './global-seed';

/**
 * Machine-wide environment file `~/.config/spur/.env` (ADR-120 deployment plane).
 *
 * One file holds the settings that belong to the *machine* rather than a project or a shell
 * profile — gateway port, MCP/A2A bearer tokens, allow-lists — so the CLI, the LaunchAgent
 * gateway and every child it spawns read the same values. Template: `.env.example`.
 *
 * Precedence is dotenv-standard: a variable already present in the process environment (an
 * explicit `export`, a project or cwd `.env` loaded by Bun, a LaunchAgent plist) wins and the
 * file only fills the gaps. Values are applied to the live process environment, so spawned
 * children inherit them.
 */

/** File name inside the global config root. */
export const GLOBAL_ENV_FILE = '.env';

/** Outcome of one load pass — `skipped` names variables the process environment already owned. */
export interface GlobalEnvLoadResult {
    path: string;
    applied: string[];
    skipped: string[];
}

/** Absolute path of the machine-wide env file, honouring the same relocation as the global layer. */
export function globalEnvFilePath(ctx: SeedContext): string {
    return join(resolveGlobalConfigDir(ctx), GLOBAL_ENV_FILE);
}

/**
 * Parse dotenv text into assignments.
 *
 * Supported: `KEY=value`, `export KEY=value`, `#` comment lines, blank lines, single/double
 * quoting, and `=` inside a value. Not supported (deliberately — this is not a shell):
 * interpolation, multi-line values, and inline comments, so `KEY=value # note` keeps `# note`.
 * Unparseable lines are dropped rather than failing the boot.
 */
export function parseEnvFile(text: string): Record<string, string> {
    const vars: Record<string, string> = {};
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (line.length === 0 || line.startsWith('#')) continue;
        const body = line.startsWith('export ') ? line.slice('export '.length).trim() : line;
        const eq = body.indexOf('=');
        if (eq <= 0) continue;
        const key = body.slice(0, eq).trim();
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
        vars[key] = unquote(body.slice(eq + 1).trim());
    }
    return vars;
}

/** Strip one matching pair of surrounding quotes; anything else is taken literally. */
function unquote(value: string): string {
    const first = value[0];
    const quoted = value.length >= 2 && (first === '"' || first === "'") && value.endsWith(first);
    return quoted ? value.slice(1, -1) : value;
}

/** Variable the shipped global config names in `server.auth.tokenEnv`. */
const MCP_TOKEN_ENV = 'SPUR_MCP_TOKEN';

/**
 * Generate the MCP bearer token the shipped config requires, unless one is already exported or in
 * the env file. Call it before writing that config: a failure then leaves no config behind, so the
 * next run retries. Every other line is kept and the file ends up mode 0600.
 *
 * Returns the env file path when a token was written, else `null`. The value is never returned.
 */
export async function ensureMcpToken(
    ctx: SeedContext,
    fs: Pick<FileSystem, 'exists' | 'readFile'>,
): Promise<string | null> {
    if (ctx.env[MCP_TOKEN_ENV]) return null;
    const path = globalEnvFilePath(ctx);
    const text = (await fs.exists(path)) ? await fs.readFile(path) : '';
    const current = parseEnvFile(text)[MCP_TOKEN_ENV];
    if (current) return null;

    const token = randomBytes(32).toString('hex');
    const next =
        current === undefined
            ? `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${MCP_TOKEN_ENV}=${token}\n`
            : text.replace(/^([ \t]*(?:export[ \t]+)?SPUR_MCP_TOKEN[ \t]*=)[^\r\n]*/gm, `$1${token}`);
    writePrivateFileAtomic(path, next);
    return path;
}

/**
 * Load the machine-wide env file into the process environment.
 *
 * Returns `null` when no file exists (a fresh machine is not an error) or when it cannot be read;
 * a failed read must never block a CLI invocation.
 */
export async function loadGlobalEnvFile(
    ctx: SeedContext,
    fs: Pick<FileSystem, 'readFile'> = createNodeFileSystem(),
): Promise<GlobalEnvLoadResult | null> {
    const path = globalEnvFilePath(ctx);
    let text: string;
    try {
        text = await fs.readFile(path);
    } catch {
        return null;
    }

    const applied: string[] = [];
    const skipped: string[] = [];
    for (const [key, value] of Object.entries(parseEnvFile(text))) {
        // An empty string is a set value: never let the file blank an intentional export.
        if (ctx.env[key] !== undefined) {
            skipped.push(key);
            continue;
        }
        setEnvVar(key, value);
        applied.push(key);
    }
    return { path, applied, skipped };
}
