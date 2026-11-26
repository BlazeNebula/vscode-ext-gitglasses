// One door for user-facing text in the extension host. The English source is
// the key: the editor resolves it against l10n/bundle.l10n.<language>.json and
// falls back to the source text when the language has no entry for it.
//
// The translator is injected at activation instead of importing vscode here,
// so modules that stay vscode-free (confirmation text, panels' pure logic)
// can still be translated, and tests that never activate see the English
// source unchanged. Call t() inside functions: a module-level constant would
// bake in the language that happened to be active at import time.
//
// Placeholders follow the editor convention: t('Copied {0}', sha).

export type MessageArg = string | number | boolean;

type Translator = (message: string, args: readonly MessageArg[]) => string;

/** Substitutes {0}, {1}, ... the way the editor does. */
function format(message: string, args: readonly MessageArg[]): string {
  return message.replace(/\{(\d+)\}/g, (whole, index: string) => {
    const arg = args[Number(index)];
    return arg === undefined ? whole : String(arg);
  });
}

/** The shape of vscode.l10n, without importing vscode. */
export interface L10nApi {
  t(message: string, ...args: MessageArg[]): string;
}

let translator: Translator = format;

/** Points t() at the editor's l10n bundle; called once from each entry point. */
export function useVscodeL10n(api: L10nApi | undefined): void {
  translator = api ? (message, args) => api.t(message, ...(args as MessageArg[])) : format;
}

/** Translates one user-facing message. */
export function t(message: string, ...args: MessageArg[]): string {
  return translator(message, args);
}
