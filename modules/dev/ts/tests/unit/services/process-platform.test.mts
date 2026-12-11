import { PLATFORMS, type Platform } from '@launchwrighthq/tunnel';
import { describe, expect, it } from 'vitest';
import {
  forceAllowed,
  guardLine,
  identitySource,
  namesEntry,
  parseProcessRows,
  type ProcessRow,
  rentingNote,
  shellArg,
  shellCommand,
  splitCommandLine,
  stopLabel,
  surfaceAlive,
  surfaceCommand,
  sweepStep,
  treeAlive,
  win32ProcessQuery,
} from '../../../src/services/process-platform.mts';

const POSIX: Platform[] = ['linux', 'darwin'];

const row = (pid: number, ppid: number, start: number | null = 1000): ProcessRow => ({ pid, ppid, start, commandLine: '' });

/** A probe that records each signal target and answers from `live`. */
function probe(live: number[], rows: ProcessRow[] = []) {
  const signals: number[] = [];
  let listed = 0;
  return {
    signals,
    listed: () => listed,
    signal(pid: number) {
      signals.push(pid);
      return live.includes(pid);
    },
    rows() {
      listed += 1;
      return rows;
    },
  };
}

describe('shellCommand', () => {
  it.each(POSIX)('runs a command line with /bin/sh -c in its own process group on %s', (platform) => {
    expect(shellCommand(platform, 'node "my app/server.mjs" --port 1')).toEqual({
      file: '/bin/sh',
      args: ['-c', 'node "my app/server.mjs" --port 1'],
      options: { detached: true, windowsHide: true, windowsVerbatimArguments: false },
    });
  });

  it('runs a command line with cmd.exe /d /s /c on win32 and keeps a path with a space and a drive letter', () => {
    expect(shellCommand('win32', 'node "C:\\My Apps\\shop\\server.mjs" --port 1')).toEqual({
      file: 'cmd.exe',
      args: ['/d', '/s', '/c', '"node "C:\\My Apps\\shop\\server.mjs" --port 1"'],
      options: { detached: false, windowsHide: true, windowsVerbatimArguments: true },
    });
  });
});

describe('surfaceCommand', () => {
  const cmd = 'lw-gpu-broker --config {config} --env {envFile} --port {port}';
  const brokerPort = 4100;
  const fill = { port: brokerPort };

  it.each(POSIX)('quotes the env file and the config path in single quotes on %s', (platform) => {
    expect(surfaceCommand(platform, cmd, { envFile: "/tmp/my run/a'b.env", config: '/tmp/my run/gpu.json', ...fill })).toBe(
      "lw-gpu-broker --config '/tmp/my run/gpu.json' --env '/tmp/my run/a'\\''b.env' --port 4100",
    );
  });

  it('quotes a path with a space in double quotes on win32, so cmd.exe passes it as one argument', () => {
    const line = surfaceCommand('win32', cmd, { envFile: 'C:\\Users\\Dev One\\AppData\\Local\\Temp\\lw\\api.env', config: 'C:\\Users\\Dev One\\gpu.json', ...fill });
    expect(line).toBe('lw-gpu-broker --config "C:\\Users\\Dev One\\gpu.json" --env "C:\\Users\\Dev One\\AppData\\Local\\Temp\\lw\\api.env" --port 4100');
    expect(splitCommandLine(line)).toEqual([
      'lw-gpu-broker',
      '--config',
      'C:\\Users\\Dev One\\gpu.json',
      '--env',
      'C:\\Users\\Dev One\\AppData\\Local\\Temp\\lw\\api.env',
      '--port',
      '4100',
    ]);
  });

  it('leaves the config and the port empty when the surface has none', () => {
    expect(surfaceCommand('win32', 'node app.mjs {envFile} {config}{port}', { envFile: 'C:\\a.env' })).toBe('node app.mjs "C:\\a.env" ');
  });
});

describe('shellArg', () => {
  it.each(['C:\\100%\\a.env', 'C:\\say "hi"\\a.env'])('refuses a win32 path that cmd.exe cannot quote: %s', (path) => {
    expect(() => shellArg('win32', path)).toThrow(expect.objectContaining({ code: 'dev.surface.path' }));
  });

  it('keeps a percent sign in a POSIX path inside single quotes', () => {
    expect(shellArg('linux', '/tmp/100%/a.env')).toBe("'/tmp/100%/a.env'");
  });
});

describe('stopLabel', () => {
  it('names the signals on linux and darwin, and the taskkill calls on win32', () => {
    expect(PLATFORMS.map((p) => [p, stopLabel(p, 'ask'), stopLabel(p, 'force')])).toEqual([
      ['linux', 'SIGTERM', 'SIGKILL'],
      ['darwin', 'SIGTERM', 'SIGKILL'],
      ['win32', 'taskkill', 'taskkill /F'],
    ]);
  });
});

describe('sweepStep', () => {
  it('sends SIGTERM to the group that a shell left behind, and gives no step on win32', () => {
    expect(PLATFORMS.map((p) => sweepStep(p, 4242))).toEqual([{ kind: 'signal', pid: -4242, signal: 'SIGTERM' }, { kind: 'signal', pid: -4242, signal: 'SIGTERM' }, null]);
  });
});

describe('forceAllowed', () => {
  it.each(PLATFORMS)('allows the forced stop of a surface that rents nothing on %s', (platform) => {
    expect(forceAllowed(platform, { renting: false, fleetStopEnded: false })).toBe(true);
  });

  it.each(POSIX)('never allows the forced stop of a renting surface on %s', (platform) => {
    expect([false, true].map((fleetStopEnded) => forceAllowed(platform, { renting: true, fleetStopEnded }))).toEqual([false, false]);
  });

  it('allows the forced stop of a renting surface on win32 only after the fleet stop ended', () => {
    expect([false, true].map((fleetStopEnded) => forceAllowed('win32', { renting: true, fleetStopEnded }))).toEqual([false, true]);
  });
});

describe('rentingNote', () => {
  it('says what a renting surface waits for on each platform', () => {
    expect(PLATFORMS.map((p) => rentingNote(p, ['gpu.control', 'renter']))).toEqual([
      'waiting for gpu.control, renter: it rents machines, so it is never killed',
      'waiting for gpu.control, renter: it rents machines, so it is never killed',
      'waiting for gpu.control, renter: it rents machines, so it gets no taskkill /F before the fleet stop ends',
    ]);
  });
});

describe('identitySource', () => {
  it.each(POSIX)('reads /proc on %s where it exists, else two ps calls', (platform) => {
    expect(identitySource(platform, 77, { hasProc: true })).toEqual({ kind: 'proc', stat: '/proc/77/stat', cmdline: '/proc/77/cmdline' });
    expect(identitySource(platform, 77, { hasProc: false })).toEqual({
      kind: 'ps',
      start: { file: 'ps', args: ['-o', 'lstart=', '-p', '77'] },
      args: { file: 'ps', args: ['-o', 'command=', '-p', '77'] },
    });
  });

  it('asks PowerShell once for the Win32_Process row of the pid on win32', () => {
    const source = identitySource('win32', 77, { hasProc: false });
    expect(source).toEqual({ kind: 'query', query: win32ProcessQuery(77) });
    expect(win32ProcessQuery(77)).toEqual({
      file: 'powershell.exe',
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Filter 'ProcessId=77' | Select-Object ProcessId,ParentProcessId,@{n='Start';e={([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()}},CommandLine | ConvertTo-Json -Compress",
      ],
    });
  });

  it('asks for every row when the query names no pid', () => {
    expect(win32ProcessQuery().args.at(-1)).toContain('Get-CimInstance Win32_Process | Select-Object');
  });
});

describe('parseProcessRows', () => {
  it('reads one object, an array and no text', () => {
    const one = '{"ProcessId":77,"ParentProcessId":4,"Start":1765360800123,"CommandLine":"node server.mjs"}\r\n';
    expect(parseProcessRows(one)).toEqual([{ pid: 77, ppid: 4, start: 1765360800123, commandLine: 'node server.mjs' }]);
    expect(parseProcessRows(`[${one.trim()},{"ProcessId":0,"ParentProcessId":0,"Start":null,"CommandLine":null}]`)).toEqual([
      { pid: 77, ppid: 4, start: 1765360800123, commandLine: 'node server.mjs' },
      { pid: 0, ppid: 0, start: null, commandLine: '' },
    ]);
    expect(parseProcessRows('  \r\n')).toEqual([]);
  });

  it('refuses output that is no JSON with dev.process.check', () => {
    expect(() => parseProcessRows('Get-CimInstance : Access denied')).toThrow(expect.objectContaining({ code: 'dev.process.check' }));
  });
});

describe('splitCommandLine', () => {
  it('splits a Windows command line by the quote and backslash rules', () => {
    expect(splitCommandLine('"C:\\Program Files\\nodejs\\node.exe" C:\\work\\lw\\main.mjs dev --env "my env"')).toEqual(['C:\\Program Files\\nodejs\\node.exe', 'C:\\work\\lw\\main.mjs', 'dev', '--env', 'my env']);
    expect(splitCommandLine('tool "C:\\data dir\\\\" say \\"hi\\" ""')).toEqual(['tool', 'C:\\data dir\\', 'say', '"hi"', '']);
    expect(splitCommandLine('  ')).toEqual([]);
  });
});

describe('treeAlive', () => {
  it('finds the root or one of its child processes in the list', () => {
    expect(treeAlive(10, [row(10, 1)])).toBe(true);
    expect(treeAlive(10, [row(11, 10)])).toBe(true);
    expect(treeAlive(10, [row(11, 12), row(12, 1)])).toBe(false);
  });

  it('takes a row with the pid of a root that exited, and a child that started later, as another process', () => {
    expect(treeAlive(10, [row(10, 1, 5000)], 2000)).toBe(false);
    expect(treeAlive(10, [row(11, 10, 5000)], 2000)).toBe(false);
    expect(treeAlive(10, [row(11, 10, 1500)], 2000)).toBe(true);
  });
});

describe('surfaceAlive', () => {
  it.each(POSIX)('sends signal 0 to the process group on %s and reads no process list', (platform) => {
    const up = probe([-4242]);
    expect(surfaceAlive(platform, 4242, up)).toBe(true);
    expect(surfaceAlive(platform, 4243, up)).toBe(false);
    expect({ signals: up.signals, listed: up.listed() }).toEqual({ signals: [-4242, -4243], listed: 0 });
  });

  it('takes a root that answers signal 0 as alive on win32 and reads no process list', () => {
    const up = probe([4242]);
    expect(surfaceAlive('win32', 4242, up)).toBe(true);
    expect({ signals: up.signals, listed: up.listed() }).toEqual({ signals: [4242], listed: 0 });
  });

  it('finds a child process of a root that is gone in the process list on win32', () => {
    expect(surfaceAlive('win32', 4242, probe([], [row(4300, 4242)]))).toBe(true);
    expect(surfaceAlive('win32', 4242, probe([], [row(4300, 1)]))).toBe(false);
  });

  it('sends no signal to the pid of a root that exited on win32', () => {
    const gone = probe([4242], [row(4242, 1, 9000)]);
    expect(surfaceAlive('win32', 4242, gone, 5000)).toBe(false);
    expect(gone.signals).toEqual([]);
  });
});

describe('namesEntry', () => {
  it.each(POSIX)('knows lw and the entry script on %s, also as a relative path', (platform) => {
    const entry = '/work/shop/node_modules/lw/dist/main.mjs';
    expect(['/usr/local/bin/lw', entry, './dist/main.mjs', 'dist/main.mjs'].map((arg) => namesEntry(platform, arg, entry))).toEqual([true, true, true, true]);
    expect(['node', '/work/other/main.mjs', ''].map((arg) => namesEntry(platform, arg, entry))).toEqual([false, false, false]);
    expect(namesEntry(platform, 'dist/main.mjs', undefined)).toBe(false);
  });

  it('knows lw.cmd and the entry script on win32 with either separator and any case', () => {
    const entry = 'C:\\Work Dir\\shop\\node_modules\\lw\\dist\\main.mjs';
    expect(['C:\\tools\\lw.cmd', 'LW.EXE', 'c:/work dir/shop/node_modules/lw/dist/main.mjs', '.\\dist\\main.mjs'].map((arg) => namesEntry('win32', arg, entry))).toEqual([true, true, true, true]);
    expect(['node.exe', 'C:\\other\\main.mjs', 'slw.cmd'].map((arg) => namesEntry('win32', arg, entry))).toEqual([false, false, false]);
  });
});

describe('guardLine', () => {
  it.each(POSIX)('holds the process group by its pid on %s', (platform) => {
    expect(guardLine(platform, 4242)).toBe('+4242');
  });

  it('adds the taskkill steps of the process tree on win32', () => {
    const line = guardLine('win32', 4242);
    expect(line.slice(0, 6)).toBe('+4242 ');
    expect(JSON.parse(line.slice(6))).toEqual({
      ask: { kind: 'run', file: 'taskkill', args: ['/PID', '4242', '/T'] },
      force: { kind: 'run', file: 'taskkill', args: ['/PID', '4242', '/T', '/F'] },
    });
  });
});
