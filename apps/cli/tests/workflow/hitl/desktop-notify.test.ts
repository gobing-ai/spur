import { describe, expect, test } from 'bun:test';
import notifier from 'node-notifier';
import { desktopNotify } from '../../../src/workflow/hitl/desktop-notify';

describe('desktopNotify', () => {
    test('is a fire-and-forget function that never throws', () => {
        // Posts one real (non-blocking) notification on macOS; on headless/CI platforms
        // node-notifier degrades internally. Either way the wrapper must not throw.
        expect(() => desktopNotify('Spur test', 'coverage probe')).not.toThrow();
    });

    test('swallows notifier errors when notification delivery throws', () => {
        const descriptor = Object.getOwnPropertyDescriptor(notifier, 'notify');
        let calls = 0;
        const throwingNotify = () => {
            calls += 1;
            throw new Error('notifier unavailable');
        };
        Object.defineProperty(notifier, 'notify', {
            configurable: true,
            enumerable: descriptor?.enumerable ?? true,
            writable: true,
            value: throwingNotify,
        });
        try {
            expect(() => desktopNotify('Spur test', 'failure probe')).not.toThrow();
            expect(calls).toBe(1);
        } finally {
            if (descriptor) {
                Object.defineProperty(notifier, 'notify', descriptor);
            } else {
                delete (notifier as unknown as Record<string, unknown>).notify;
            }
        }
    });

    test('exports a callable function (not undefined)', () => {
        expect(typeof desktopNotify).toBe('function');
    });
});
