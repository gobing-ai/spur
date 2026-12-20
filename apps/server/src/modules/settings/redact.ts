import { inlineSecretValues, redactSettingsPayload, settingsSecrets } from '@gobing-ai/spur-app';

/**
 * Settings redaction helpers now live in the shared app boundary (feature A861) so the CLI and Board
 * collectors redact with the exact same rule. Re-exported here for existing server call sites.
 */
export { inlineSecretValues, redactSettingsPayload, settingsSecrets };
