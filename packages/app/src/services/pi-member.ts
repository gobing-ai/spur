import { join } from 'node:path';
import { type AgentName, getAgentShim, TURN_SESSION_DRIVERS, type TurnSessionDriver } from '@gobing-ai/ts-ai-runner';

/** Refuse each shell-capable Fleet attempt unless its host enforces the shared guard. */
export function requireFleetShellPolicy(agent: AgentName): void {
    if (agent !== 'pi' && !getAgentShim(agent).textOnly) {
        throw new Error(`Fleet shell policy: ${agent} has no qualified unattended guard. Use Pi or run interactively.`);
    }
}

/** Resolve trusted Pi extensions from source or the packaged CLI, never the worker cwd. */
export function piExtension(name: 'pi-member' | 'pi-attribution'): string {
    const root = import.meta.dirname.endsWith('/packages/app/src/services')
        ? join(import.meta.dirname, '../../../..')
        : import.meta.dirname;
    const extension = join(root, 'plugins/sp/lib', `${name}.ts`);
    if (!process.getBuiltinModule('node:fs').existsSync(extension)) throw new Error(`Missing Pi extension: ${name}`);
    return extension;
}

/** Load the Fleet guard before restoring shell tools. */
export function piMemberArgs(args: string[]): string[] {
    const extension = piExtension('pi-member');
    return ['--tools', '-bash,-powershell', '--extension', extension, ...args];
}

/** Keep the SDK RPC protocol and qualify the same shell policy as a cold launch. */
export function piMemberDriver(): TurnSessionDriver {
    const driver = TURN_SESSION_DRIVERS.get('pi');
    if (!driver) throw new Error('Pi member RPC driver unavailable');
    return {
        ...driver,
        spawnArgv(binary, policy) {
            const command = driver.spawnArgv(binary, policy);
            return { ...command, args: piMemberArgs(command.args) };
        },
    };
}
