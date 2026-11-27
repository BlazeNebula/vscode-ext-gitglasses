# Localization

GitGlasses shows its interface in the language of the editor. This page
describes where text lives, how a new language is added, and how the catalogues
stay in sync with the source.

## The English source is the key

Every translatable string is passed to a `t()` helper unchanged; the English
sentence itself is the key of the catalogue. Without a catalogue entry the
editor shows the English sentence, so a missing translation is a visible gap,
not a broken label or an empty option.

```ts
// extension/src/views/commitsView.ts
vscode.window.showInformationMessage(t('Copied {0}', shortSha(sha)));
```

Placeholders follow the editor convention: `{0}`, `{1}`, … in the English
sentence, replaced positionally by the arguments after it. A translation keeps
the same placeholders; their order in the sentence may change.

Two rules keep translations live:

- **Call `t()` inside functions.** A module-level constant is evaluated when
  the module loads, before the editor knows the display language, and freezes
  the first language forever. Need a shared list with translated labels? Export
  a function that builds it (`provenanceFilters()` in
  `src/provenance/provenanceLogic.ts`).
- **Only text people read goes through `t()`.** Git commands, branch names,
  shas, configuration keys, context keys, command ids, URLs, regular
  expressions, log lines, protocol fields and comment text stay as they are.

## Where the pieces live

| Piece                                  | File                                               |
| -------------------------------------- | -------------------------------------------------- |
| Host translator (`t`, `useVscodeL10n`) | `extension/src/system/l10n.ts`                     |
| Host catalogue, Simplified Chinese     | `extension/l10n/bundle.l10n.zh-cn.json`            |
| Webview translator (`t`)               | `extension/webviews-src/shared/i18n.ts`            |
| Webview catalogue, Simplified Chinese  | `extension/webviews-src/shared/locales/zh-cn.json` |
| Manifest, English                      | `extension/package.nls.json`                       |
| Manifest, Simplified Chinese           | `extension/package.nls.zh-cn.json`                 |

The host translator is injected at activation (`useVscodeL10n(vscode.l10n)` in
`extension.ts` and `web/extensionWeb.ts`) rather than importing `vscode`, so
modules that stay vscode-free can still be translated and tests that never
activate keep seeing the English source.

The webview bundles run in a browser page without the `vscode` API. Their
translator picks the dictionary from `<html lang>`, which the host sets in
`src/webviews/webviewHtml.ts` from `vscode.env.language`. `webviews-src` also
imports a few vscode-free modules from `src/` (`provenanceLogic`,
`trailers`); each webview entry points the shared translator at the webview
dictionary, so those modules are translated there too. Their keys therefore
appear in both catalogues.

Panel titles, quick picks, notifications, input boxes, progress titles and
status bar text are host text. Text drawn inside a webview — graph rows, the
details pane, the rebase editor, the line story, the timeline — is webview text.

## What this change touched

Localization wrapped existing text; it did not change behaviour. The diff reads
by area:

| Area            | Files                                                                              | What changed                                                                                                                                                                                           |
| --------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Host messages   | `extension/src/**` — about 1,100 strings                                           | Every `t()` call wraps a sentence that was already there. `commands/confirmations.ts` and `commands/ui.ts` were written first and show the shape; the rest follow it.                                  |
| Host translator | `extension/src/system/l10n.ts` (new)                                               | Imports nothing from `vscode`. `useVscodeL10n(vscode.l10n)` runs at activation from `extension.ts` and `web/extensionWeb.ts`; until then `t()` returns the English sentence with placeholders filled.  |
| Manifest        | `extension/package.json`, `extension/package.nls.json` (192 keys)                  | Command titles, view names, setting descriptions, enum descriptions and the custom-editor name became `%key%` references. Ids, defaults and behaviour are untouched.                                   |
| Webviews        | `extension/webviews-src/**` — about 270 strings                                    | `shared/i18n.ts` picks a dictionary from `<html lang>`, and `src/webviews/webviewHtml.ts` writes the language the editor runs in. Entry points call `t()` where the text is built, not at import time. |
| Shared modules  | `src/provenance/provenanceLogic.ts`, `src/system/trailers.ts`                      | Imported by the host and by webviews, so their keys sit in both catalogues. `PROVENANCE_FILTERS` became `provenanceFilters()`: a module constant would freeze the language of the first activation.    |
| Tooling         | `scripts/check-l10n.mjs` (new), `scripts/lib/readme-tables.mjs`                    | The check compares both catalogues with the `t()` calls. The README generator resolves `%key%` through `package.nls.json`, so generated tables keep English labels.                                    |
| Tests           | `test/hostL10n.test.ts`, `test/webviewI18n.test.ts` (new), `test/manifest.test.ts` | Cover the fallback to English, injection at activation, placeholder survival, dictionary choice by `lang`, and manifest assertions on resolved text.                                                   |

## Decisions worth keeping

- **The English sentence is the key.** There is no registry of invented names
  to keep in step with the code: the call site and the catalogue entry are the
  same words. Changing the English wording renames the key, so the catalogues
  must change in the same commit — `check-l10n` fails until they do.
- **The translator is injected, not imported.** `src/system/l10n.ts` reaches
  no editor API, which is what lets vscode-free modules and webview-shared
  modules be translated at all, and what keeps unit tests in English without a
  fake editor.
- **`t()` is called where the text is used.** A translated constant at module
  level would be computed before the editor reports its language. Lists of
  labels with translations are exported as functions
  (`provenanceFilters()`), not as constants.
- **Three catalogues, because the editor loads three different things.** Host
  messages come from `l10n/` when the extension activates, manifest strings
  from `package.nls.json` before activation, and webview text from a
  dictionary bundled into each webview script. One shared file would need a
  build step to split it back into three.
- **Plural wording stays at the call site.** A `plural()` helper was removed
  during this change: each call site picks a complete sentence (`{0}+ commits`
  versus `All commits`), which is what Chinese, with no plural inflection,
  wants anyway.
- **Keys used by both worlds live in both catalogues.** `check-l10n` fails if
  either copy is missing, so the two dictionaries cannot drift apart silently.

## Still in English

These stay English on purpose; a future translation should change the design,
not wrap them in `t()`:

- Walkthrough markdown in `media/walkthrough/`. The manifest links one page
  per step for every language.
- Month and day ticks in the timeline: `webviews-src/timeline/timelineLogic.ts`
  builds them from a fixed month array, and its tests pin the English labels.
  Localizing them needs a locale-aware formatter instead of a new key.
- Pull request and issue comments written by `src/reviews/suggestLogic.ts`
  (they are posted to GitHub, not shown in the editor) and the AI system
  prompts in `src/ai/prompts.ts` and `src/ai/contextBuilder.ts`.
- Git command lines, branch names, shas, configuration keys, command ids,
  context keys, URLs, regular expressions, log lines and engine protocol
  fields. The status bar inserts a zero-width space after `$(`
  (`src/annotations/blameFormat.ts`) so a branch called `$(x)` cannot turn
  into a codicon.

## The manifest

`extension/package.json` stores no display text: every title, description and
setting label is a `%key%` reference, resolved from `package.nls.json` (English)
and `package.nls.<locale>.json`. Keys are derived from the identifier they
belong to:

| What                                                                        | Key                                                                        |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Command title                                                               | `command.<id without gitglasses.>.title`                                   |
| Command category                                                            | `command.category`                                                         |
| View container title                                                        | `viewsContainers.<id>.title`                                               |
| View name                                                                   | `views.<id without gitglasses.views.>.name`                                |
| Walkthrough title/description                                               | `walkthrough.<id>.title`, `walkthrough.<id>.description`                   |
| Walkthrough step                                                            | `walkthrough.<id>.<stepId>.title`, `walkthrough.<id>.<stepId>.description` |
| Custom editor name                                                          | `customEditors.<viewType>.displayName`                                     |
| Setting                                                                     | `configuration.<full setting name>.description`, plus                      |
| `markdownDescription`, `markdownDeprecationMessage`, `enumDescriptions.<i>` |
| Settings page title                                                         | `configuration.title`                                                      |

## Adding a language

1. Copy `extension/package.nls.json` to `extension/package.nls.<locale>.json`
   and translate the values, not the keys.
2. Copy `extension/l10n/bundle.l10n.zh-cn.json` to
   `extension/l10n/bundle.l10n.<locale>.json` and translate the values.
3. Copy `extension/webviews-src/shared/locales/zh-cn.json` to
   `<locale>.json` in the same folder, translate it, and register the file in
   `shared/i18n.ts`:

   ```ts
   import zhCn from './locales/zh-cn.json';
   import de from './locales/de.json';

   const dictionaries: Record<string, Record<string, string>> = { zh: zhCn, de };
   ```

The webview translator keys dictionaries by the language part of `<html lang>`
(`zh-cn` → `zh`), so a regional variant shares the dictionary of its base
language until it gets its own.

## Checking

```
node scripts/check-l10n.mjs
```

The check fails when the source uses a key a catalogue is missing, when a
translation drops or invents a placeholder, or when the manifest references a
`%key%` that `package.nls.json` does not define. Translations nothing uses are
reported but do not fail: a key can outlive its call site for a release.

## Tests

Unit tests never activate the extension, so `t()` returns the English source
and assertions keep reading English. `test/manifest.test.ts` resolves `%key%`
through `package.nls.json` the way the editor does, so manifest assertions also
stay in English.
