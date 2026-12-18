/**
 * Cron misfire lookup for `bootstrap.scheduler.jobs[].misfireWindowMs` (task 1616).
 *
 * Why a local copy of the grammar: `@gobing-ai/ts-infra` keeps `scheduler/cron.js`
 * unexported and only computes `nextCronTime` (strictly after the current minute).
 * Catch-up needs the previous occurrence, so this mirrors that grammar exactly —
 * wildcard, `*\/N`, comma lists, non-wrapping ranges, day-of-week `7` → `0`, local
 * wall-clock fields, OR semantics when both day fields are restricted.
 */

interface CronField {
    wildcard: boolean;
    values: Set<number>;
}

interface CronSpec {
    minute: CronField;
    hour: CronField;
    dayOfMonth: CronField;
    month: CronField;
    dayOfWeek: CronField;
}

function parseField(raw: string, min: number, max: number): CronField {
    const trimmed = raw.trim();
    if (trimmed === '*') return { wildcard: true, values: new Set() };
    if (/^[A-Za-z@?]/.test(trimmed)) {
        throw new RangeError(`unsupported cron field "${raw}": names/macros are not supported`);
    }
    const stepMatch = trimmed.match(/^\*\/(\d+)$/);
    if (stepMatch) {
        const step = Number(stepMatch[1]);
        if (step <= 0) throw new RangeError(`unsupported cron field "${raw}": step must be a positive integer`);
        const values = new Set<number>();
        for (let v = min; v <= max; v += step) values.add(v);
        return { wildcard: false, values };
    }
    const members = trimmed.split(',');
    if (members.some((m) => m.trim() === '')) {
        throw new RangeError(`unsupported cron field "${raw}": empty list member`);
    }
    const values = new Set<number>();
    for (const rawMember of members) {
        const member = rawMember.trim();
        if (member.includes('-')) {
            const rangeParts = member.split('-');
            if (rangeParts.length !== 2 || rangeParts.some((p) => p === '' || !/^\d+$/.test(p))) {
                throw new RangeError(`unsupported cron field "${raw}": invalid range "${rawMember}"`);
            }
            const lo = Number(rangeParts[0]);
            const hi = Number(rangeParts[1]);
            if (lo > hi) throw new RangeError(`unsupported cron field "${raw}": descending range "${rawMember}"`);
            if (lo < min || hi > max) {
                throw new RangeError(`cron field "${raw}" value out of range [${min}-${max}] in range "${rawMember}"`);
            }
            for (let v = lo; v <= hi; v++) values.add(v);
        } else {
            if (!/^\d+$/.test(member)) {
                throw new RangeError(`unsupported cron field "${raw}": invalid value "${rawMember}"`);
            }
            const v = Number(member);
            if (v < min || v > max) {
                throw new RangeError(
                    `unsupported cron field "${raw}" value out of range [${min}-${max}]: ${rawMember}`,
                );
            }
            values.add(v);
        }
    }
    return { wildcard: false, values };
}

function parseCronExpression(source: string): CronSpec {
    const parts = source.trim().split(/\s+/);
    if (parts.length !== 5) {
        throw new RangeError(`unsupported cron expression "${source}": expected exactly 5 fields, got ${parts.length}`);
    }
    const [rawMinute, rawHour, rawDom, rawMonth, rawDow] = parts as [string, string, string, string, string];
    const minute = parseField(rawMinute, 0, 59);
    const hour = parseField(rawHour, 0, 23);
    const dayOfMonth = parseField(rawDom, 1, 31);
    const month = parseField(rawMonth, 1, 12);
    let dayOfWeek = parseField(rawDow, 0, 7);
    if (!dayOfWeek.wildcard && dayOfWeek.values.has(7)) {
        const values = new Set(dayOfWeek.values);
        values.delete(7);
        values.add(0);
        dayOfWeek = { wildcard: false, values };
    }
    return { minute, hour, dayOfMonth, month, dayOfWeek };
}

function matchesCron(date: Date, expr: CronSpec): boolean {
    if (!expr.minute.wildcard && !expr.minute.values.has(date.getMinutes())) return false;
    if (!expr.hour.wildcard && !expr.hour.values.has(date.getHours())) return false;
    if (!expr.month.wildcard && !expr.month.values.has(date.getMonth() + 1)) return false;
    const domWild = expr.dayOfMonth.wildcard;
    const dowWild = expr.dayOfWeek.wildcard;
    if (domWild && dowWild) return true;
    const domMatch = domWild || expr.dayOfMonth.values.has(date.getDate());
    const dowMatch = dowWild || expr.dayOfWeek.values.has(date.getDay());
    if (domWild) return dowMatch;
    if (dowWild) return domMatch;
    return domMatch || dowMatch;
}

/** Hard ceiling on the backward minute scan — the same 8-calendar-year span `nextCronTime` uses. */
const MAX_LOOKBACK_MINUTES = 8 * 366 * 24 * 60;

/**
 * The most recent minute matching `cron` at or before `nowMs`, within `maxLookbackMs` of it.
 *
 * Scanning starts at the current minute's epoch boundary (inclusive — a boot at 05:03:15
 * still sees the 05:03 tick, matching `nextCronTime`'s "strictly after" as its mirror) and
 * steps back one fixed 60 000 ms at a time, reading local wall-clock fields per instant, so
 * DST transitions behave exactly as the scheduler's own matching does.
 *
 * @returns epoch ms of the matched minute, or `null` when nothing matches inside the window.
 */
export function previousCronTime(cron: string, nowMs: number, maxLookbackMs: number): number | null {
    const expr = parseCronExpression(cron);
    const currentMinute = Math.floor(nowMs / 60_000) * 60_000;
    const minutes = Math.min(Math.floor(maxLookbackMs / 60_000), MAX_LOOKBACK_MINUTES);
    const floor = currentMinute - minutes * 60_000;
    for (let t = currentMinute; t >= floor; t -= 60_000) {
        if (matchesCron(new Date(t), expr)) return t;
    }
    return null;
}
