import { listProjectFiles, ProjectFilesError, previewProjectFile } from '@gobing-ai/spur-app';
import { contract } from '@gobing-ai/spur-contracts';
import { implement, ORPCError } from '@orpc/server';
import type { ServerContext } from '../../context';

const os = implement(contract).projectFiles;

async function read<T>(cwd: string | undefined, run: (root: string) => Promise<T>): Promise<T> {
    if (!cwd) throw new ORPCError('SERVICE_UNAVAILABLE', { message: 'The local project is unavailable.' });
    try {
        return await run(cwd);
    } catch (error) {
        if (error instanceof ProjectFilesError) throw new ORPCError(error.code, { message: error.message });
        throw error;
    }
}

/** Bind the Files procedures to this server's project directory. */
export function createProjectFilesHandlers(ctx?: Pick<ServerContext, 'cwd'>) {
    return {
        list: os.list.handler(async ({ input }) =>
            read(ctx?.cwd, async (root) => ({
                entries: await listProjectFiles(root, input.path, input.query),
            })),
        ),
        preview: os.preview.handler(({ input }) => read(ctx?.cwd, (root) => previewProjectFile(root, input.path))),
    };
}
