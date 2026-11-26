#!/usr/bin/env node
// Checks the localization catalogues against the source that uses them:
//   - every English key passed to t() in the extension host must exist in
//     extension/l10n/bundle.l10n.zh-cn.json, and every key used by a webview
//     bundle in extension/webviews-src/shared/locales/zh-cn.json;
//   - modules shared by both (provenanceLogic, trailers) must be translated in
//     both catalogues;
//   - each translation keeps the placeholders of its English key;
//   - every %key% in extension/package.json exists in package.nls.json and
//     package.nls.zh-cn.json.
//
// Translations nobody uses are reported but do not fail the check: a key can
// outlive its call site for a release without breaking anything.
//
// Usage: node scripts/check-l10n.mjs

import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Modules imported by both the host and the graph webview. */
const SHARED_SOURCES = [
  'extension/src/provenance/provenanceLogic.ts',
  'extension/src/system/trailers.ts',
];

const CATALOGUES = [
  {
    name: 'extension host',
    dictionary: 'extension/l10n/bundle.l10n.zh-cn.json',
    sources: ['extension/src'],
  },
  {
    name: 'webviews',
    dictionary: 'extension/webviews-src/shared/locales/zh-cn.json',
    sources: ['extension/webviews-src'],
  },
];

/** t('key') and t("key"), with a possibly escaped single- or double-quoted literal. */
const CALL = /\bt\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g;

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const file = path.join(dir, entry);
    if (statSync(file).isDirectory()) {
      if (entry === 'node_modules' || entry === 'dist' || entry === 'out') continue;
      files.push(...walk(file));
    } else if (file.endsWith('.ts') && !file.endsWith('.d.ts')) {
      files.push(file);
    }
  }
  return files;
}

/** A source literal's text, with its escapes resolved. */
function unescapeLiteral(escaped) {
  return escaped.replace(
    /\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g,
    (whole, escape) => {
      switch (escape) {
        case 'n':
          return '\n';
        case 'r':
          return '\r';
        case 't':
          return '\t';
        case 'b':
          return '\b';
        case 'f':
          return '\f';
        case 'v':
          return '\v';
        case '0':
          return '\0';
        default:
          if (/^u\{/.test(escape)) return String.fromCodePoint(parseInt(escape.slice(2, -1), 16));
          if (/^u/.test(escape)) return String.fromCharCode(parseInt(escape.slice(1), 16));
          if (/^x/.test(escape)) return String.fromCharCode(parseInt(escape.slice(1), 16));
          // Any other escape is the character it quotes: \\ \' \" \`.
          return escape;
      }
    },
  );
}

/** English keys in a file, each with the lines that use it. */
function keysIn(file) {
  const text = readFileSync(file, 'utf8');
  const keys = new Map();
  for (const match of text.matchAll(CALL)) {
    const key = unescapeLiteral(match[1] ?? match[2]);
    const line = text.slice(0, match.index).split('\n').length;
    if (!keys.has(key)) keys.set(key, []);
    keys.get(key).push(line);
  }
  return keys;
}

function placeholders(text) {
  return [...text.matchAll(/\{(\d+)\}/g)]
    .map((match) => match[1])
    .sort()
    .join(',');
}

function readJson(file, { optional = false } = {}) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (optional && error.code === 'ENOENT') return {};
    throw new Error(`cannot read ${file}: ${error.message}`, { cause: error });
  }
}

const problems = [];
const notes = [];
/** Every key the host or a webview can render, with where it is used. */
const shared = new Map();
for (const file of SHARED_SOURCES) {
  for (const [key, lines] of keysIn(path.join(repoRoot, file))) {
    if (!shared.has(key)) shared.set(key, []);
    for (const line of lines) shared.get(key).push(`${file}:${line}`);
  }
}

for (const catalogue of CATALOGUES) {
  const dictionary = readJson(path.join(repoRoot, catalogue.dictionary), { optional: true });
  const used = new Map(shared);
  for (const dir of catalogue.sources) {
    for (const file of walk(path.join(repoRoot, dir))) {
      const relative = path.relative(repoRoot, file).split(path.sep).join('/');
      if (SHARED_SOURCES.includes(relative)) continue;
      for (const [key, lines] of keysIn(file)) {
        if (!used.has(key)) used.set(key, []);
        for (const line of lines) used.get(key).push(`${relative}:${line}`);
      }
    }
  }

  for (const key of used.keys()) {
    if (key in dictionary) continue;
    const where = used.get(key).slice(0, 3).join(', ');
    problems.push(`${catalogue.dictionary}: missing ${JSON.stringify(key)} (used at ${where})`);
  }

  for (const [key, value] of Object.entries(dictionary)) {
    if (typeof value !== 'string') {
      problems.push(`${catalogue.dictionary}: ${JSON.stringify(key)} is not a string`);
      continue;
    }
    if (!used.has(key)) notes.push(`${catalogue.dictionary}: unused ${JSON.stringify(key)}`);
    if (placeholders(key) !== placeholders(value)) {
      problems.push(
        `${catalogue.dictionary}: placeholders differ for ${JSON.stringify(key)} -> ${JSON.stringify(value)}`,
      );
    }
  }
  notes.push(
    `${catalogue.name}: ${used.size} keys used, ${Object.keys(dictionary).length} translated`,
  );
}

const manifest = readFileSync(path.join(repoRoot, 'extension/package.json'), 'utf8');
const manifestKeys = new Set(
  [...manifest.matchAll(/%([^%]+)%/g)].map((match) => match[1].replace(/\\\\/g, '\\')),
);
const english = readJson(path.join(repoRoot, 'extension/package.nls.json'));
for (const key of manifestKeys) {
  if (!(key in english)) problems.push(`extension/package.nls.json: missing %${key}%`);
}
for (const key of Object.keys(english)) {
  if (!manifestKeys.has(key)) notes.push(`extension/package.nls.json: unused %${key}%`);
}
for (const language of ['zh-cn']) {
  const file = path.join(repoRoot, `extension/package.nls.${language}.json`);
  const translation = readJson(file, { optional: true });
  for (const key of manifestKeys) {
    if (!(key in translation))
      problems.push(`extension/package.nls.${language}.json: missing %${key}%`);
  }
  for (const [key, value] of Object.entries(translation)) {
    if (!(key in english))
      problems.push(`extension/package.nls.${language}.json: %${key}% has no English key`);
    const source = english[key];
    if (typeof source === 'string' && placeholders(source) !== placeholders(String(value))) {
      problems.push(`extension/package.nls.${language}.json: placeholders differ for %${key}%`);
    }
  }
}

for (const note of notes) console.log(`note: ${note}`);
for (const problem of problems) console.log(`problem: ${problem}`);
console.log(
  problems.length === 0 ? 'l10n check passed' : `l10n check failed: ${problems.length} problem(s)`,
);
process.exit(problems.length === 0 ? 0 : 1);
