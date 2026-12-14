import { isAbsolute, join } from 'node:path';
import { createNodeFileSystem, NodeProcessExecutor } from '@gobing-ai/ts-runtime';
import { readConfinedFileBytes } from '../workflow/run-record';

const MAX_PREVIEW_BYTES = 256 * 1024;
const MAX_INVENTORY_BYTES = 4 * 1024 * 1024;
const MAX_FILTER_RESULTS = 200;
const git = new NodeProcessExecutor({ defaultTimeout: 5_000, defaultMaxOutput: MAX_INVENTORY_BYTES });

const fileErrors = {
    NOT_FOUND: 'This project path is unavailable.',
    PAYLOAD_TOO_LARGE: 'This file exceeds the 256 KiB preview limit.',
    UNSUPPORTED_MEDIA_TYPE: 'This file is not supported as UTF-8 text.',
    SERVICE_UNAVAILABLE: 'The project file inventory is unavailable. Open a local Git working tree.',
} as const;

/** A file explorer refusal with a message safe to show in the Board. */
export class ProjectFilesError extends Error {
    constructor(readonly code: keyof typeof fileErrors) {
        super(fileErrors[code]);
    }
}

function eligible(path: string): boolean {
    if (isAbsolute(path) || /[\\:\uFFFD]/u.test(path) || path.includes('\0')) return false;

    return path.split('/').every((part) => {
        const name = part.toLowerCase();
        return (
            name !== '' &&
            name !== '.' &&
            name !== '..' &&
            !/^(?:\.git|\.spur|\.ssh|node_modules|\.npmrc|\.netrc|\.pypirc|\.aws|\.gnupg)$/.test(name) &&
            !/^\.env(?:$|\.)/.test(name) &&
            !/\.(?:pem|key|p12|pfx|kdbx|sqlite3?|db)$/.test(name)
        );
    });
}

async function inventory(root: string, path: string): Promise<string[]> {
    const result = await git.run({
        command: 'git',
        args: [
            '--literal-pathspecs',
            '-c',
            'core.fsmonitor=false',
            'ls-files',
            '-z',
            '--cached',
            '--others',
            '--exclude-standard',
            '--deduplicate',
            '--',
            ...(path ? [path] : []),
        ],
        cwd: root,
        forceBuffered: true,
    });
    const output = result.stdout;
    if (
        result.exitCode !== 0 ||
        Buffer.byteLength(output) >= MAX_INVENTORY_BYTES ||
        (output && !output.endsWith('\0'))
    ) {
        throw new ProjectFilesError('SERVICE_UNAVAILABLE');
    }
    return output.split('\0').filter(eligible);
}

function projectPath(cwd: string, path: string) {
    if (path && !eligible(path)) throw new ProjectFilesError('NOT_FOUND');
    const fs = createNodeFileSystem(cwd);
    const realPath = fs.realPath?.bind(fs);
    let root: string | undefined;
    try {
        root = realPath?.(cwd);
    } catch {
        throw new ProjectFilesError('SERVICE_UNAVAILABLE');
    }
    if (!root || !realPath) throw new ProjectFilesError('SERVICE_UNAVAILABLE');
    const target = join(root, path);
    try {
        if (realPath(target) === target) return { fs, root, target, realPath };
    } catch {
        throw new ProjectFilesError('NOT_FOUND');
    }
    throw new ProjectFilesError('NOT_FOUND');
}

/** List eligible immediate children (or matching nested files when `query` is non-empty) in the local project working tree. */
export async function listProjectFiles(cwd: string, path = '', query?: string) {
    const { fs, root, target, realPath } = projectPath(cwd, path);
    if (!(await fs.stat(target))?.isDirectory()) throw new ProjectFilesError('NOT_FOUND');
    const prefix = path ? `${path}/` : '';
    const needle = query?.trim().toLowerCase() ?? '';
    const files = await inventory(root, path);

    if (needle) {
        const matches = files
            .filter((file) => file.startsWith(prefix) && file !== path && file.toLowerCase().includes(needle))
            .sort((a, b) => a.localeCompare(b));
        const entries: { name: string; path: string; kind: 'directory' | 'file' }[] = [];
        for (const file of matches) {
            if (entries.length >= MAX_FILTER_RESULTS) break;
            const child = join(root, file);
            try {
                if (realPath(child) !== child) continue;
                const stat = await fs.stat(child);
                if (stat?.isFile()) {
                    const slash = file.lastIndexOf('/');
                    const name = slash >= 0 ? file.slice(slash + 1) : file;
                    entries.push({ name, path: file, kind: 'file' });
                }
            } catch {
                // A tracked file can be absent from the working tree.
            }
        }
        return entries;
    }

    const names = new Set(
        files
            .filter((file) => file.startsWith(prefix) && file !== path)
            .map((file) => file.slice(prefix.length).split('/')[0]),
    );

    const entries: { name: string; path: string; kind: 'directory' | 'file' }[] = [];
    for (const name of names) {
        if (!name) continue;
        const child = join(target, name);
        try {
            if (realPath(child) !== child) continue;
            const stat = await fs.stat(child);
            if (stat?.isDirectory()) entries.push({ name, path: prefix + name, kind: 'directory' });
            else if (stat?.isFile()) entries.push({ name, path: prefix + name, kind: 'file' });
        } catch {
            // A tracked file can be absent from the working tree.
        }
    }
    return entries.sort(
        (a, b) => Number(a.kind === 'file') - Number(b.kind === 'file') || a.name.localeCompare(b.name),
    );
}

/** Read a bounded, eligible UTF-8 file from the current local project working tree. */
export async function previewProjectFile(cwd: string, path: string): Promise<{ path: string; content: string }> {
    if (!path) throw new ProjectFilesError('NOT_FOUND');
    const { root, target } = projectPath(cwd, path);
    if (!(await inventory(root, path)).includes(path)) throw new ProjectFilesError('NOT_FOUND');

    const file = readConfinedFileBytes(root, target, MAX_PREVIEW_BYTES, true);
    if (!file) throw new ProjectFilesError('NOT_FOUND');
    if ('oversized' in file) throw new ProjectFilesError('PAYLOAD_TOO_LARGE');
    if (file.bytes.includes(0)) throw new ProjectFilesError('UNSUPPORTED_MEDIA_TYPE');
    try {
        return { path, content: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(file.bytes) };
    } catch {
        throw new ProjectFilesError('UNSUPPORTED_MEDIA_TYPE');
    }
}
