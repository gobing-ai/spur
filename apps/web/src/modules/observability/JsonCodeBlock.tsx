import { type ReactNode, useMemo } from 'react';

export interface FormattedJsonResult {
    text: string;
    isJson: boolean;
    parsed: unknown;
}

/**
 * Parse a JSON string (or serialize a JS value) into pretty-printed 2-space JSON.
 * Falls back gracefully to raw text when the input string is not valid JSON.
 */
export function formatJsonPretty(raw: string | null): FormattedJsonResult {
    if (raw === null || raw === '') {
        return { text: '', isJson: false, parsed: null };
    }
    try {
        const parsed: unknown = JSON.parse(raw);
        return { text: JSON.stringify(parsed, null, 2), isJson: true, parsed };
    } catch {
        return { text: raw, isJson: false, parsed: null };
    }
}

type JsonTokenKind = 'key' | 'string' | 'number' | 'boolean' | 'null' | 'punctuation';

const TOKEN_CLASSES: Record<JsonTokenKind, string> = {
    key: 'text-info font-medium',
    string: 'text-success',
    number: 'text-warning',
    boolean: 'text-accent font-medium',
    null: 'text-base-content/45 italic',
    punctuation: 'text-base-content/50',
};

const JSON_TOKEN_REGEX =
    /("(?:\\u[0-9a-fA-F]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}[\],:])/g;

function tokenizeJson(text: string): ReactNode[] {
    const nodes: ReactNode[] = [];
    let lastIndex = 0;
    let tokenIndex = 0;

    JSON_TOKEN_REGEX.lastIndex = 0;
    for (let match = JSON_TOKEN_REGEX.exec(text); match !== null; match = JSON_TOKEN_REGEX.exec(text)) {
        const start = match.index;
        const raw = match[0];

        if (start > lastIndex) {
            nodes.push(text.slice(lastIndex, start));
        }

        if (raw.startsWith('"') && raw.endsWith(':')) {
            const colonIndex = raw.lastIndexOf(':');
            const keyPart = raw.slice(0, colonIndex);
            const trailingPart = raw.slice(colonIndex);
            const wsLength = trailingPart.length - 1;
            const ws = wsLength > 0 ? trailingPart.slice(0, wsLength) : '';
            const colon = trailingPart.slice(wsLength);

            nodes.push(
                <span key={`t-${tokenIndex++}`} data-json-token="key" className={TOKEN_CLASSES.key}>
                    {keyPart}
                </span>,
            );
            if (ws) nodes.push(ws);
            nodes.push(
                <span key={`t-${tokenIndex++}`} data-json-token="punctuation" className={TOKEN_CLASSES.punctuation}>
                    {colon}
                </span>,
            );
        } else {
            let kind: JsonTokenKind = 'punctuation';
            if (raw.startsWith('"')) {
                kind = 'string';
            } else if (raw === 'true' || raw === 'false') {
                kind = 'boolean';
            } else if (raw === 'null') {
                kind = 'null';
            } else if (/^-?\d/.test(raw)) {
                kind = 'number';
            }

            nodes.push(
                <span key={`t-${tokenIndex++}`} data-json-token={kind} className={TOKEN_CLASSES[kind]}>
                    {raw}
                </span>,
            );
        }

        lastIndex = start + raw.length;
    }

    if (lastIndex < text.length) {
        nodes.push(text.slice(lastIndex));
    }

    return nodes;
}

export interface JsonCodeBlockProps {
    /** Raw JSON string or arbitrary JS value to pretty-print and highlight. */
    value: unknown;
    /** Optional `data-testid` placed on the `<pre>` container. */
    testId?: string;
    /** Optional Tailwind max-height class (e.g. `max-h-72`). */
    maxHeightClass?: string;
}

/**
 * Theme-safe JSON viewer using DaisyUI semantic tokens (no hex literals).
 * Preserves exact pretty-printed JSON in `textContent` for native copy/selection.
 */
export function JsonCodeBlock({ value, testId, maxHeightClass = 'max-h-80' }: JsonCodeBlockProps) {
    const formatted = useMemo<FormattedJsonResult>(() => {
        if (typeof value === 'string') {
            return formatJsonPretty(value);
        }
        try {
            const text = JSON.stringify(value, null, 2);
            return { text: text ?? 'null', isJson: true, parsed: value };
        } catch {
            return { text: String(value), isJson: false, parsed: null };
        }
    }, [value]);

    const tokens = useMemo(
        () => (formatted.isJson ? tokenizeJson(formatted.text) : null),
        [formatted.isJson, formatted.text],
    );

    return (
        <pre
            className={`text-xs font-mono bg-base-200/60 border border-base-content/10 rounded-lg p-3 overflow-auto whitespace-pre-wrap break-words leading-relaxed ${maxHeightClass}`}
            data-testid={testId}
        >
            <code>{tokens ?? formatted.text}</code>
        </pre>
    );
}
