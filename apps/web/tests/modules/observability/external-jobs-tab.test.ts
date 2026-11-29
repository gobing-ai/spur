import { describe, expect, test } from 'bun:test';
import ExternalJobsTab, { formatElapsed, formatProgress } from '../../../src/modules/observability/ExternalJobsTab';
import { OBSERVABILITY_TABS } from '../../../src/modules/observability/tabs';

describe('ExternalJobsTab (D93 R3 / task 1480)', () => {
    test('is registered as the external-jobs observability tab', () => {
        const tab = OBSERVABILITY_TABS.find((entry) => entry.id === 'external-jobs');
        expect(tab?.label).toBe('External jobs');
        expect(tab?.component).toBe(ExternalJobsTab);
        expect(typeof ExternalJobsTab).toBe('function');
    });

    test('formats progress and elapsed for the table cells', () => {
        expect(formatProgress(null)).toBe('—');
        expect(formatProgress(0.42)).toBe('42%');
        expect(formatElapsed(12_000)).toBe('12s');
        expect(formatElapsed(150_000)).toBe('3m');
    });
});
