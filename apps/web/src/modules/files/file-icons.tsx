import {
    Database,
    FileArchive,
    FileCode,
    FileCode2,
    FileCog,
    FileImage,
    FileJson,
    FileSpreadsheet,
    FileTerminal,
    FileText,
    FileType,
    Globe,
    type LucideIcon,
} from 'lucide-react';

/** Visual specification for a file entry icon resolved from its extension. */
export interface FileIconSpec {
    icon: LucideIcon;
    className: string;
    kind: string;
}

export const DEFAULT_FILE_ICON: FileIconSpec = {
    icon: FileText,
    className: 'text-base-content/60',
    kind: 'text',
};

const TS_ICON: FileIconSpec = { icon: FileCode2, className: 'text-sky-500', kind: 'typescript' };
const JS_ICON: FileIconSpec = { icon: FileCode2, className: 'text-amber-500', kind: 'javascript' };
const JSON_ICON: FileIconSpec = { icon: FileJson, className: 'text-yellow-500', kind: 'json' };
const MD_ICON: FileIconSpec = { icon: FileText, className: 'text-indigo-500', kind: 'markdown' };
const CONFIG_ICON: FileIconSpec = { icon: FileCog, className: 'text-purple-500', kind: 'config' };
const STYLE_ICON: FileIconSpec = { icon: FileType, className: 'text-pink-500', kind: 'style' };
const MARKUP_ICON: FileIconSpec = { icon: Globe, className: 'text-orange-500', kind: 'markup' };
const SHELL_ICON: FileIconSpec = { icon: FileTerminal, className: 'text-emerald-500', kind: 'shell' };
const CODE_ICON: FileIconSpec = { icon: FileCode, className: 'text-cyan-500', kind: 'code' };
const DB_ICON: FileIconSpec = { icon: Database, className: 'text-teal-500', kind: 'database' };
const SHEET_ICON: FileIconSpec = { icon: FileSpreadsheet, className: 'text-green-500', kind: 'spreadsheet' };
const IMAGE_ICON: FileIconSpec = { icon: FileImage, className: 'text-rose-500', kind: 'image' };
const ARCHIVE_ICON: FileIconSpec = { icon: FileArchive, className: 'text-stone-500', kind: 'archive' };

/**
 * Extensible extension-to-icon hash table (lowercase extension without leading dot).
 * Add new entries here to customize file tree icons by extension.
 */
export const FILE_ICON_BY_EXTENSION: Readonly<Record<string, FileIconSpec>> = {
    ts: TS_ICON,
    tsx: TS_ICON,
    mts: TS_ICON,
    cts: TS_ICON,
    js: JS_ICON,
    jsx: JS_ICON,
    mjs: JS_ICON,
    cjs: JS_ICON,
    json: JSON_ICON,
    jsonc: JSON_ICON,
    json5: JSON_ICON,
    md: MD_ICON,
    mdx: MD_ICON,
    markdown: MD_ICON,
    yaml: CONFIG_ICON,
    yml: CONFIG_ICON,
    toml: CONFIG_ICON,
    ini: CONFIG_ICON,
    env: CONFIG_ICON,
    conf: CONFIG_ICON,
    css: STYLE_ICON,
    scss: STYLE_ICON,
    sass: STYLE_ICON,
    less: STYLE_ICON,
    html: MARKUP_ICON,
    htm: MARKUP_ICON,
    astro: MARKUP_ICON,
    vue: MARKUP_ICON,
    svelte: MARKUP_ICON,
    sh: SHELL_ICON,
    bash: SHELL_ICON,
    zsh: SHELL_ICON,
    fish: SHELL_ICON,
    ps1: SHELL_ICON,
    py: CODE_ICON,
    go: CODE_ICON,
    rs: CODE_ICON,
    rb: CODE_ICON,
    java: CODE_ICON,
    kt: CODE_ICON,
    c: CODE_ICON,
    cpp: CODE_ICON,
    h: CODE_ICON,
    hpp: CODE_ICON,
    cs: CODE_ICON,
    php: CODE_ICON,
    swift: CODE_ICON,
    sql: DB_ICON,
    db: DB_ICON,
    sqlite: DB_ICON,
    csv: SHEET_ICON,
    tsv: SHEET_ICON,
    png: IMAGE_ICON,
    jpg: IMAGE_ICON,
    jpeg: IMAGE_ICON,
    gif: IMAGE_ICON,
    webp: IMAGE_ICON,
    svg: IMAGE_ICON,
    ico: IMAGE_ICON,
    bmp: IMAGE_ICON,
    zip: ARCHIVE_ICON,
    tar: ARCHIVE_ICON,
    gz: ARCHIVE_ICON,
    tgz: ARCHIVE_ICON,
    bz2: ARCHIVE_ICON,
    '7z': ARCHIVE_ICON,
    rar: ARCHIVE_ICON,
    txt: DEFAULT_FILE_ICON,
    log: DEFAULT_FILE_ICON,
    lock: DEFAULT_FILE_ICON,
};

/** Extract lowercase extension without leading dot; returns '' for extensionless or simple dotfiles. */
export function getFileExtension(fileName: string): string {
    const base = fileName.slice(fileName.lastIndexOf('/') + 1);
    const dotIndex = base.lastIndexOf('.');
    if (dotIndex <= 0 || dotIndex === base.length - 1) return '';
    return base.slice(dotIndex + 1).toLowerCase();
}

/** Resolve the icon specification for a file name using {@link FILE_ICON_BY_EXTENSION}. */
export function getFileIconSpec(fileName: string): FileIconSpec {
    const ext = getFileExtension(fileName);
    if (ext && Object.hasOwn(FILE_ICON_BY_EXTENSION, ext)) {
        return FILE_ICON_BY_EXTENSION[ext] ?? DEFAULT_FILE_ICON;
    }
    return DEFAULT_FILE_ICON;
}

/** Extension-based icon for a file tree entry. */
export function FileEntryIcon({ name, className = 'size-4 shrink-0' }: { name: string; className?: string }) {
    const spec = getFileIconSpec(name);
    const Icon = spec.icon;
    return <Icon aria-hidden="true" data-file-icon={spec.kind} className={`${className} ${spec.className}`} />;
}
