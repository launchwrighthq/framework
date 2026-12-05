// The prompt files of apps/ai/prompts render the same messages and the same prompt_hash in TS
// and in Python, and an edit of the fragment changes the hash in both.
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PromptLibrary } from '@launchwrighthq/llm';
import { promptFileTests } from '@launchwrighthq/llm/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { PLAYGROUND, REPO } from '../support/playground.mts';

const PROMPTS = join(PLAYGROUND, 'apps/ai/prompts');
const VARIABLES = { name: 'Ada', mood: 'warm', lines: ['first line', 'second line'] };

promptFileTests(PROMPTS);

interface Rendered {
  hash: string;
  task: string;
  messages: Array<{ role: string; content: string }>;
}

/** The render of `chat/reply` by the Python loader (`launchwright.llm.Library`). */
function renderPython(dir: string): Rendered {
  const script = [
    'import json, sys',
    'from pathlib import Path',
    'from launchwright.llm import Library',
    'call = Library(Path(sys.argv[1])).load("chat/reply")',
    'out = call.messages(**json.loads(sys.argv[2]))',
    'print(json.dumps({"hash": out.hash, "task": out.task, "messages": [dict(m) for m in out.messages]}))',
  ].join('\n');
  const run = spawnSync('uv', ['run', '--no-sync', 'python', '-c', script, dir, JSON.stringify(VARIABLES)], { cwd: REPO, encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`python render failed: ${run.stderr}`);
  return JSON.parse(run.stdout.trim().split('\n').at(-1) ?? '{}') as Rendered;
}

function renderTs(dir: string): Rendered {
  const out = new PromptLibrary(dir).load('chat/reply').messages(VARIABLES);
  return { hash: out.hash, task: out.task, messages: out.messages.map((m) => ({ role: m.role, content: m.content })) };
}

const scratch: string[] = [];
afterAll(async () => {
  for (const dir of scratch) await rm(dir, { recursive: true, force: true });
});

describe('prompt files in two languages', () => {
  it('render the same messages and prompt_hash in TS and Python', () => {
    const ts = renderTs(PROMPTS);
    expect(ts.task).toBe('chat.reply');
    expect(ts.messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(ts.messages[0]?.content).toContain('You are Ada. Speak as Ada in short sentences.');
    expect(ts.messages[1]?.content).toContain('Answer warmly.');
    expect(renderPython(PROMPTS)).toEqual(ts);
  });

  it('change prompt_hash in both languages when the fragment changes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lw-prompts-'));
    scratch.push(dir);
    await cp(PROMPTS, dir, { recursive: true });
    const before = renderTs(dir).hash;
    const fragment = join(dir, 'chat/_tone.prompt');
    await writeFile(fragment, (await readFile(fragment, 'utf8')).replace('short sentences', 'plain words'));
    const ts = renderTs(dir);
    expect(ts.hash).not.toBe(before);
    expect(renderPython(dir)).toEqual(ts);
  });
});
