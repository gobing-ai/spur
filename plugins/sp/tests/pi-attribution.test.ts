import { expect, test } from 'bun:test';
import observe from '../lib/pi-attribution';

test('Pi exposes only the OpenCode response identity and final reported USD charge', () => {
    const usage = { cost: 0, opencode: { billing_source: 'go', list_cost: 1 } };
    const event = {
        api: 'openai-completions',
        provider: 'opencode',
        data: { id: 'msg-1', model: 'served-model', usage, choices: ['private'] },
    };
    const lines: string[] = [];
    observe(
        {
            on(name, listener) {
                expect(name).toBe('provider_stream_event');
                listener(event);
                listener({ ...event, provider: 'other' });
                listener({ ...event, api: 'other' });
                for (const invalid of [
                    null,
                    'private',
                    { ...event.data, model: undefined },
                    { ...event.data, id: '' },
                    { ...event.data, usage: undefined },
                ])
                    listener({ ...event, data: invalid });
                for (const invalid of [
                    { cost: 2 },
                    { ...usage, cost: -1 },
                    { ...usage, cost: Infinity },
                    { ...usage, cost: '2' },
                    { ...usage, opencode: { estimated: true } },
                ])
                    listener({ ...event, data: { ...event.data, usage: invalid } });
            },
        },
        (fd, line) => {
            expect(fd).toBe(1);
            lines.push(line);
        },
    );
    expect(lines.map((line) => JSON.parse(line))).toEqual([
        { type: 'spur_provider_usage', provider: 'opencode', id: 'msg-1', model: 'served-model', costUsd: 0 },
    ]);
});
