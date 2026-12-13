import { readFile, stat } from 'node:fs/promises';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import type { Platform } from '../../../src/index.mts';
import {
  type AdminChanges,
  adminCommand,
  adminScript,
  adminSummary,
  HOSTS_BEGIN,
  HOSTS_END,
  hostsPath,
  runAdminStep,
  serviceParts,
  serviceRemoval,
  writeAdminScript,
} from '../../../src/services/local-access-api.mts';
import { hostMode } from '../../support/file-mode.mts';
import { makeService } from '../../support/local-access.mts';
import { rejection } from '../../support/stubs.mts';

const BLOCK = [HOSTS_BEGIN, '127.0.0.2 shop-bench.tailnet.test', HOSTS_END].join('\n');
const PLATFORMS = ['linux', 'darwin', 'win32'] as const;

/** Each change that `local on` can ask for on `platform`. */
function install(platform: Platform): AdminChanges {
  return { platform, hosts: { path: hostsPath(platform), block: BLOCK }, parts: serviceParts(makeService(platform)) };
}

/** Each change that `local off` asks for on `platform`. */
function removal(platform: Platform): AdminChanges {
  return { platform, hosts: { path: hostsPath(platform), block: undefined }, parts: serviceRemoval(makeService(platform)) };
}

describe('adminScript', () => {
  it('writes the hosts block and the unit with its lines in one sh script on linux', () => {
    const script = adminScript(install('linux'));
    const unit = serviceParts(makeService('linux'))[0]?.text as string;
    expect(script.startsWith('#!/bin/sh\n')).toBe(true);
    expect(script).toContain('\nset -eu\n');
    expect(script).toContain("hosts='/etc/hosts'\n");
    expect(script).toContain(`cat >> "$hosts.lw-new" <<'LW_END_OF_TEXT'\n${BLOCK}\nLW_END_OF_TEXT\ncat "$hosts.lw-new" > "$hosts"\nrm -f "$hosts.lw-new"\n`);
    expect(script).toContain(
      [
        'systemctl stop launchwright-tailnet.service 2>/dev/null || true',
        "cat > '/etc/systemd/system/launchwright-tailnet.service' <<'LW_END_OF_TEXT'",
        `${unit}LW_END_OF_TEXT`,
        "chmod 644 '/etc/systemd/system/launchwright-tailnet.service'",
        'systemctl daemon-reload',
        'systemctl enable launchwright-tailnet.service',
        'systemctl restart launchwright-tailnet.service',
        '',
      ].join('\n'),
    );
  });

  it('writes the program daemon before it loads the address daemon on darwin', () => {
    const script = adminScript(install('darwin'));
    const program = script.indexOf('/Library/LaunchDaemons/dev.launchwright.tailnet.plist');
    const address = script.indexOf("launchctl bootstrap system '/Library/LaunchDaemons/dev.launchwright.tailnet.address.plist'");
    expect(program).toBeGreaterThan(0);
    expect(address).toBeGreaterThan(program);
    expect(script).not.toContain("launchctl bootstrap system '/Library/LaunchDaemons/dev.launchwright.tailnet.plist'");
  });

  it('gives a PowerShell script on win32 with the hosts block, the task and the Defender rule', () => {
    const script = adminScript(install('win32'));
    expect(script.split('\r\n').slice(0, 3)).toEqual([expect.stringMatching(/^# Written by "lw dev tailnet"\./), "$ErrorActionPreference = 'Stop'", "$hosts = 'C:\\Windows\\System32\\drivers\\etc\\hosts'"]);
    expect(script).toContain(`$kept += @('${HOSTS_BEGIN}', '127.0.0.2 shop-bench.tailnet.test', '${HOSTS_END}')\r\n`);
    // The hosts file stays UTF-8 with no byte order mark, so a line outside the block keeps a character outside ASCII.
    expect(script).toContain('foreach ($line in [System.IO.File]::ReadAllLines($hosts, (New-Object System.Text.UTF8Encoding $false))) {');
    expect(script).toContain('[System.IO.File]::WriteAllLines($hosts, [string[]]$kept, (New-Object System.Text.UTF8Encoding $false))');
    expect(script).not.toContain('-Encoding ascii');
    expect(script).toContain("[System.IO.File]::WriteAllLines('C:\\machine\\launchwright-tailnet-task.xml', [string[]]@('<Task version=");
    expect(script).toContain("Register-ScheduledTask -TaskName 'launchwright-tailnet'");
    expect(script).toContain("\r\nNew-NetFirewallRule -DisplayName 'launchwright-tailnet' -Direction Inbound");
    expect(script).not.toMatch(/[^\r]\n/);
  });

  it('holds the three removals of local off: the service, its file and the hosts block', () => {
    const script = adminScript(removal('linux'));
    expect(script).toContain("systemctl disable --now launchwright-tailnet.service 2>/dev/null || true\nrm -f '/etc/systemd/system/launchwright-tailnet.service'\nsystemctl daemon-reload\n");
    expect(script).toContain('awk -v b=');
    expect(script).not.toContain('LW_END_OF_TEXT');
    expect(adminSummary(removal('linux'))).toEqual(['removes the launchwright block from /etc/hosts', 'removes /etc/systemd/system/launchwright-tailnet.service']);
  });

  it.each(PLATFORMS)('removes each file of the service on %s', (platform) => {
    const script = adminScript(removal(platform));
    const remove = platform === 'win32' ? 'Remove-Item -LiteralPath ' : 'rm -f ';
    for (const part of serviceRemoval(makeService(platform))) expect(script).toContain(`${remove}'${part.path}'`);
  });

  it.each(PLATFORMS)('installs no sudoers line and no setuid file on %s', (platform) => {
    for (const script of [adminScript(install(platform)), adminScript(removal(platform))]) {
      expect(script).not.toMatch(/sudoers|visudo|setuid|setcap|NOPASSWD/i);
      expect(script).not.toMatch(/chmod\s+(?:[ugoa]*\+[rwx]*s|[2-7][0-7]{3})/);
      expect(script.match(/^chmod .*$/gm) ?? []).toEqual((script.match(/^chmod 644 '.*'$/gm) ?? []));
    }
  });

  it('refuses a file text that holds the line that ends a text', () => {
    const [unit] = serviceParts(makeService('linux'));
    const changes: AdminChanges = { platform: 'linux', hosts: undefined, parts: [{ ...(unit as NonNullable<typeof unit>), text: 'a\nLW_END_OF_TEXT\nreboot\n' }] };
    expect(() => adminScript(changes)).toThrow(expect.objectContaining({ code: 'tunnel.tailnet.admin.text' }));
  });
});

describe('adminSummary', () => {
  it('names the hosts file and each file that the script writes', () => {
    expect(adminSummary(install('darwin'))).toEqual([
      'writes the launchwright block in /etc/hosts',
      'writes /Library/LaunchDaemons/dev.launchwright.tailnet.plist',
      'writes /Library/LaunchDaemons/dev.launchwright.tailnet.address.plist',
    ]);
  });
});

describe('writeAdminScript', () => {
  it('writes the script with mode 0700 and gives its path', async () => {
    const dir = await tmpDir();
    const path = await writeAdminScript(dir, install('linux'));
    expect(path).toBe(`${dir}/lw-tailnet-admin.sh`);
    expect(await readFile(path, 'utf8')).toBe(adminScript(install('linux')));
    expect((await stat(path)).mode & 0o777).toBe(hostMode(0o700));
  });
});

describe('adminCommand', () => {
  it.each(['linux', 'darwin'] as const)('runs sudo sh with a terminal on %s', (platform) => {
    expect(adminCommand({ platform, isTTY: true, askpass: true }, '/steps/admin.sh')).toEqual({ file: 'sudo', args: ['sh', '/steps/admin.sh'] });
  });

  it.each(['linux', 'darwin'] as const)('runs sudo -A sh with no terminal and SUDO_ASKPASS on %s', (platform) => {
    expect(adminCommand({ platform, isTTY: false, askpass: true }, '/steps/admin.sh')).toEqual({ file: 'sudo', args: ['-A', 'sh', '/steps/admin.sh'] });
  });

  it('starts PowerShell as administrator on win32 and gives its exit code back', () => {
    expect(adminCommand({ platform: 'win32', isTTY: false, askpass: false }, 'C:\\step dir\\admin.ps1')).toEqual({
      file: 'powershell.exe',
      args: [
        '-NoProfile',
        '-Command',
        "$p = Start-Process -FilePath powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','\"C:\\step dir\\admin.ps1\"'; exit $p.ExitCode",
      ],
    });
  });

  it('gives no command with no terminal and no SUDO_ASKPASS', () => {
    expect(adminCommand({ platform: 'linux', isTTY: false, askpass: false }, '/steps/admin.sh')).toBeUndefined();
  });
});

describe('runAdminStep', () => {
  it('runs the command of the facts once and passes for exit code 0', async () => {
    const calls: string[] = [];
    await runAdminStep('/steps/admin.sh', { platform: 'linux', isTTY: true, askpass: false }, async (file, args) => {
      calls.push([file, ...args].join(' '));
      return 0;
    });
    expect(calls).toEqual(['sudo sh /steps/admin.sh']);
  });

  it('fails with tunnel.tailnet.admin and the script path when nothing can ask for the password', async () => {
    const calls: string[] = [];
    const err = await rejection(
      runAdminStep('/steps/admin.sh', { platform: 'darwin', isTTY: false, askpass: false }, async (file) => {
        calls.push(file);
        return 0;
      }),
    );
    expect(err.code).toBe('tunnel.tailnet.admin');
    expect(err.message).toContain("sudo sh '/steps/admin.sh'");
    expect(err.context).toEqual({ script: '/steps/admin.sh' });
    expect(calls).toEqual([]);
  });

  it('fails with tunnel.tailnet.admin.failed and the script path when the script exits with a code', async () => {
    const err = await rejection(runAdminStep('/steps/admin.sh', { platform: 'linux', isTTY: true, askpass: false }, async () => 3));
    expect(err.code).toBe('tunnel.tailnet.admin.failed');
    expect(err.message).toContain('/steps/admin.sh');
    expect(err.context).toEqual({ script: '/steps/admin.sh', code: 3 });
  });
});
