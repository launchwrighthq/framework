// The questions of `lw tg` on a terminal: a plain line, and a line that the terminal does not show.
import { createInterface } from 'node:readline/promises';
import { LaunchwrightError } from '@launchwrighthq/kernel';

export interface Prompts {
  ask(question: string): Promise<string>;
  /** Asks for a secret. The terminal shows nothing of it. */
  askHidden(question: string): Promise<string>;
}

const ENTER = new Set(['\r', '\n', '\u0004']);
const ERASE = new Set(['\u007f', '\b']);
const CANCEL = '\u0003';

async function ask(question: string): Promise<string> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await terminal.question(question)).trim();
  } finally {
    terminal.close();
  }
}

function askHidden(question: string): Promise<string> {
  const { stdin, stdout } = process;
  stdout.write(question);
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  stdin.resume();
  return new Promise((resolve, reject) => {
    let text = '';
    const stop = (): void => {
      stdin.off('data', read);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
    };
    const read = (chunk: string): void => {
      for (const char of chunk) {
        if (ENTER.has(char) || char === CANCEL) {
          stop();
          if (char === CANCEL) reject(new LaunchwrightError('telegram.command.cancelled', 'The question was cancelled.'));
          else resolve(text);
          return;
        }
        text = ERASE.has(char) ? text.slice(0, -1) : text + char;
      }
    };
    stdin.on('data', read);
  });
}

/** The prompts of this terminal. Throws when standard input is no terminal: a person types the answers. */
export function terminalPrompts(): Prompts {
  if (!process.stdin.isTTY) throw new LaunchwrightError('telegram.command.terminal', 'This command asks questions, and standard input is not a terminal. Run it in a terminal yourself.');
  return { ask, askHidden };
}
