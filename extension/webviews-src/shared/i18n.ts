// Webview bundles run in a browser page without the vscode API, so their text
// comes from small per-language dictionaries keyed by the English source. The
// host puts the editor's language on <html lang> in webviewHtml.ts; a language
// without a dictionary, and unit tests (no document), fall back to the English
// source. Placeholders follow the same {0}, {1} convention as the host side.

import zhCn from './locales/zh-cn.json';
import { useVscodeL10n } from '../../src/system/l10n';

export type MessageArg = string | number;

const dictionaries: Record<string, Record<string, string>> = { zh: zhCn };

function currentLanguage(): string {
  // The host also type-checks the modules it shares with webviews, without the
  // DOM lib, so the page is read through globalThis rather than a bare document.
  const page = (globalThis as { document?: { documentElement?: { lang?: string } } }).document;
  const lang = page?.documentElement?.lang || 'en';
  return lang.toLowerCase().split('-')[0];
}

function format(message: string, args: readonly MessageArg[]): string {
  return message.replace(/\{(\d+)\}/g, (whole, index: string) => {
    const arg = args[Number(index)];
    return arg === undefined ? whole : String(arg);
  });
}

/** Translates one user-facing string of a webview bundle. */
export function t(message: string, ...args: MessageArg[]): string {
  return format(dictionaries[currentLanguage()]?.[message] ?? message, args);
}

// Modules shared with the extension host (provenanceLogic, trailers) translate
// through the host helper, which knows nothing about the page. Point it at this
// dictionary so those shared strings are translated inside webviews too; their
// keys therefore live in both catalogues.
useVscodeL10n({ t: (message, ...args) => t(message, ...(args as MessageArg[])) });
