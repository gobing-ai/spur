import { describe, expect, test } from 'bun:test';
import {
    DEFAULT_FILE_ICON,
    FILE_ICON_BY_EXTENSION,
    getFileExtension,
    getFileIconSpec,
} from '../../../src/modules/files/file-icons';

describe('file-icons', () => {
    test('extracts lowercase extensions and ignores extensionless or dotfiles', () => {
        expect(getFileExtension('index.ts')).toBe('ts');
        expect(getFileExtension('README.MD')).toBe('md');
        expect(getFileExtension('archive.tar.gz')).toBe('gz');
        expect(getFileExtension('Makefile')).toBe('');
        expect(getFileExtension('.gitignore')).toBe('');
        expect(getFileExtension('.env.local')).toBe('local');
    });

    test('resolves known extensions from the extensible hash table', () => {
        expect(FILE_ICON_BY_EXTENSION.ts).toBeDefined();
        expect(getFileIconSpec('app.ts').kind).toBe('typescript');
        expect(getFileIconSpec('README.md').kind).toBe('markdown');
        expect(getFileIconSpec('package.json').kind).toBe('json');
        expect(getFileIconSpec('config.YAML').kind).toBe('config');
        expect(getFileIconSpec('logo.svg').kind).toBe('image');
    });

    test('falls back to DEFAULT_FILE_ICON for unknown or extensionless files', () => {
        expect(getFileIconSpec('raw.unknown')).toBe(DEFAULT_FILE_ICON);
        expect(getFileIconSpec('Makefile')).toBe(DEFAULT_FILE_ICON);
    });
});
