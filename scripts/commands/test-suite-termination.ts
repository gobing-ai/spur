function assertOwnedChildPid(pid: number): void {
    if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid || pid === process.ppid) {
        throw new Error('test-suite termination requires an owned child PID');
    }
}

/** Bound Windows tree cleanup; only the suite PID captured from our own spawn may be passed here. */
export function windowsTestSuiteTermination(pid: number) {
    assertOwnedChildPid(pid);
    return {
        cmd: ['taskkill', '/PID', String(pid), '/T', '/F'],
        stdin: 'ignore' as const,
        stdout: 'ignore' as const,
        stderr: 'ignore' as const,
        timeout: 1000,
    };
}

/** Snapshot the suite's own group leaders before signalling the root can orphan parallel workers. */
export function unixTestSuiteGroups(pid: number): number[] {
    assertOwnedChildPid(pid);
    const snapshot = Bun.spawnSync(['ps', '-axo', 'pid=,ppid=,pgid='], {
        stdout: 'pipe',
        stderr: 'ignore',
        timeout: 1000,
    });
    if (snapshot.exitCode !== 0) {
        process.stderr.write('run-tests: could not inspect suite descendants; terminating the root group\n');
        return [pid];
    }
    const children = new Map<number, { pid: number; group: number }[]>();
    for (const line of snapshot.stdout.toString().split('\n')) {
        const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*$/.exec(line);
        if (!match) continue;
        const child = { pid: Number(match[1]), group: Number(match[3]) };
        const parent = Number(match[2]);
        const siblings = children.get(parent) ?? [];
        siblings.push(child);
        children.set(parent, siblings);
    }
    const groups = new Set<number>();
    const pending = [pid];
    while (pending.length > 0) {
        const parent = pending.pop();
        if (parent === undefined) break;
        for (const child of children.get(parent) ?? []) {
            if (child.pid === child.group && child.pid > 1) groups.add(child.group);
            pending.push(child.pid);
        }
    }
    return [...groups, pid];
}

/** Signal only the group leaders captured from this suite's descendant tree. */
export function signalUnixTestSuiteGroups(groups: readonly number[], signal: 'SIGTERM' | 'SIGKILL'): void {
    for (const group of groups) {
        try {
            process.kill(-group, signal);
        } catch {
            // The owned group already exited.
        }
    }
}
