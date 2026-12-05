// The run output line of the project `.gitignore`. `ah install` adds the hook state line itself.

export const GITIGNORE_FILE = '.gitignore';

/** The devbox client writes its run output, such as the RunPod reports, here. */
export const DEVBOX_IGNORE = '/.build/';
const DEVBOX_FORMS = [DEVBOX_IGNORE, '/.build', '.build/', '.build'];

/** `.gitignore` with the line `/.build/` added at the end, unless a line ignores that folder already. */
export function withRunOutputIgnored(current: string | null): string {
  const text = current ?? '';
  if (text.split('\n').some((entry) => DEVBOX_FORMS.includes(entry.trim()))) return text;
  const base = text === '' || text.endsWith('\n') ? text : `${text}\n`;
  return `${base}${DEVBOX_IGNORE}\n`;
}
