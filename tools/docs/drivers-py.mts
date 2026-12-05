// Reads a Python driver contract file for the docs generator.
import { readFileSync } from 'node:fs';

export interface ContractFacts {
  summary: string;
  specVersion: string;
  interfaceName: string;
  capabilities: { name: string; meaning: string }[];
}

export function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return /^.*?[.!?](?=\s|$)/.exec(flat)?.[0] ?? flat;
}

function plain(text: string): string {
  return text.replace(/\s+/g, ' ').trim().replace(/``/g, '`');
}

export function pyDocstring(text: string): string {
  return (/^\s*(?:from __future__[^\n]*\n\s*)?"""([\s\S]*?)"""/.exec(text)?.[1] ?? '').replace(/``/g, '`');
}

function pyInterface(text: string): string {
  const classes = [...text.matchAll(/^class (\w+)\(([^)]*)\)/gm)].map((m) => ({ name: m[1] ?? '', bases: m[2] ?? '' }));
  const protocols = classes.filter((c) => /\bProtocol\b/.test(c.bases) && /Driver\b/.test(c.bases));
  const named = protocols.find((c) => c.name.endsWith('Driver')) ?? protocols[0];
  return (named ?? classes.find((c) => c.name.endsWith('Driver')))?.name ?? '';
}

type Capabilities = { name: string; meaning: string }[];

const DOCSTRING_CAPABILITY = /^[A-Z][A-Z0-9_]* = "([^"]+)"\s*\n"""Capability:\s*([\s\S]*?)"""/gm;
const CONSTANT = /^[A-Z][A-Z0-9_]* = "([^"]+)"\s*$/;
const CAPABILITY_SET = /^CAPABILITIES\b[^=]*=\s*\w*\(?[{[(](.*)[})\]]\)?\s*$/;
const BULLET = /^``(\w+)``:\s*(.*)$/;

function docstringCapabilities(text: string): Capabilities {
  return [...text.matchAll(DOCSTRING_CAPABILITY)].map((m) => ({ name: m[1] ?? '', meaning: plain(m[2] ?? '') }));
}

function commentBullets(comment: string[]): Map<string, string> {
  const meanings = new Map<string, string>();
  let current: string | null = null;
  for (const line of comment) {
    const bullet = BULLET.exec(line.trim());
    if (bullet) {
      current = bullet[1] ?? '';
      meanings.set(current, bullet[2] ?? '');
    } else if (current) {
      meanings.set(current, `${meanings.get(current)} ${line.trim()}`);
    }
  }
  return new Map([...meanings].map(([name, meaning]) => [name, plain(meaning)]));
}

function commentCapabilities(text: string): Capabilities {
  const found: Capabilities = [];
  let comment: string[] = [];
  for (const line of text.split('\n')) {
    const note = /^#: ?(.*)$/.exec(line);
    if (note) {
      comment.push(note[1] ?? '');
      continue;
    }
    const constant = CONSTANT.exec(line);
    const prose = comment.join(' ');
    if (constant && /^Capability:/.test(prose)) {
      found.push({ name: constant[1] ?? '', meaning: plain(prose.replace(/^Capability:\s*/, '')) });
    }
    const set = CAPABILITY_SET.exec(line);
    if (set) {
      const meanings = commentBullets(comment);
      for (const [, name] of (set[1] ?? '').matchAll(/"([^"]+)"/g)) found.push({ name: name ?? '', meaning: meanings.get(name ?? '') ?? '' });
    }
    comment = [];
  }
  return found;
}

function pyCapabilities(text: string): Capabilities {
  const merged = new Map<string, string>();
  for (const { name, meaning } of [...docstringCapabilities(text), ...commentCapabilities(text)]) merged.set(name, meaning);
  return [...merged].map(([name, meaning]) => ({ name, meaning }));
}

export function readPyContract(file: string): ContractFacts {
  const text = readFileSync(file, 'utf8');
  return {
    summary: firstSentence(pyDocstring(text)),
    specVersion: /^[A-Z][A-Z0-9_]*_SPEC_VERSION = "([^"]*)"/m.exec(text)?.[1] ?? '',
    interfaceName: pyInterface(text),
    capabilities: pyCapabilities(text),
  };
}
