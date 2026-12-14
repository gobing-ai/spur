import { oc } from '@orpc/contract';
import { z } from 'zod';

const projectFileEntrySchema = z.object({
    name: z.string(),
    path: z.string(),
    kind: z.enum(['directory', 'file']),
});

/** A directory or file in the project's browsable working tree. */
export type ProjectFileEntry = z.infer<typeof projectFileEntrySchema>;

/** Read-only tree and source preview routes for the local Board. */
export const projectFilesContract = {
    list: oc
        .route({ method: 'GET', path: '/project/files', summary: 'List project directory entries', tags: ['board'] })
        .input(z.object({ path: z.string().max(4096).optional(), query: z.string().max(256).optional() }))
        .output(z.object({ entries: z.array(projectFileEntrySchema) })),
    preview: oc
        .route({ method: 'GET', path: '/project/files/preview', summary: 'Read project file source', tags: ['board'] })
        .input(z.object({ path: z.string().min(1).max(4096) }))
        .output(z.object({ path: z.string(), content: z.string() })),
};
