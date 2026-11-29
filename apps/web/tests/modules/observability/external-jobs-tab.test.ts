import { describe, expect, test } from 'bun:test';
import ExternalJobsTab, {
    formatAdmission,
    formatElapsed,
    formatProgress,
} from '../../../src/modules/observability/ExternalJobsTab';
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

describe('resource admission column (D95 R1)', () => {
    test('renders the slot state the operator can act on', () => {
        expect(formatAdmission({})).toBe('—');
        expect(formatAdmission({ admission: { resource: 'colab-gpu', state: 'waiting', held: 1, max: 1 } })).toBe(
            'colab-gpu (1/1)',
        );
        expect(formatAdmission({ admission: { resource: 'colab-gpu', state: 'held' } })).toBe('colab-gpu');
        expect(formatAdmission({ admission: { resource: 'colab-gpu', state: 'held', lost: true } })).toBe(
            'colab-gpu (lost)',
        );
        expect(formatAdmission({ admission: { resource: 'colab-gpu', state: 'released' } })).toBe(
            'colab-gpu (released)',
        );
    });
});
