// Copies tables of a module README into its reference page as they are.

function sectionLines(readme: string, heading: RegExp): string[] {
  const lines = readme.split('\n');
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return end < 0 ? rest : rest.slice(0, end);
}

function headCells(line: string): string[] {
  return line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
}

// The table of `lines` whose head row starts with `head`, up to the first line that is no row.
function tableWithHead(lines: string[], head: string[]): string[] {
  const start = lines.findIndex((line) => line.startsWith('|') && head.every((cell, i) => headCells(line)[i] === cell));
  if (start < 0) return [];
  const rest = lines.slice(start);
  const end = rest.findIndex((line) => !line.startsWith('|'));
  return end < 0 ? rest : rest.slice(0, end);
}

// "## What it gives" in most modules, "## What the kernel gives" in the kernel.
export function readmeExports(readme: string): string[] {
  return sectionLines(readme, /^## What .+ gives\s*$/).filter((line) => line.startsWith('|'));
}

const CONFIG = /^## Config keys\s*$/;

export function readmeDriverKeys(readme: string): string[] {
  return tableWithHead(sectionLines(readme, CONFIG), ['Kind', 'Driver', 'Keys']);
}

export function readmePythonKeys(readme: string): string[] {
  return tableWithHead(sectionLines(readme, CONFIG), ['Python key']);
}
