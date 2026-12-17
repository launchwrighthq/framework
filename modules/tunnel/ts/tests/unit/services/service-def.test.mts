import { describe, expect, it } from 'vitest';
import { firewallRules, launchdAddressPlist, launchdProgramPlist, logonTask, serviceParts, servicePaths, serviceRemoval, systemdUnit } from '../../../src/services/local-access-api.mts';
import { makeService } from '../../support/local-access.mts';

const RULE_ONE = 'INPUT -p tcp -s 192.0.2.20 -d 192.0.2.10 --dport 443 -m comment --comment launchwright-tailnet -j ACCEPT';
const RULE_TWO = 'INPUT -p tcp -s 198.51.100.0/24 -d 192.0.2.10 --dport 443 -m comment --comment launchwright-tailnet -j ACCEPT';
const DEFENDER_RULE =
  "New-NetFirewallRule -DisplayName 'launchwright-tailnet' -Direction Inbound -Action Allow -Protocol TCP -LocalAddress '192.0.2.10' -LocalPort 443 -RemoteAddress '192.0.2.20','198.51.100.0/24' | Out-Null";

const UNIT = `[Unit]
Description=Launchwright dev tailnet local access
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
User=dev
AmbientCapabilities=CAP_NET_BIND_SERVICE
NoNewPrivileges=true
ExecStartPre=+/usr/sbin/iptables -I ${RULE_ONE}
ExecStartPre=+/usr/sbin/iptables -I ${RULE_TWO}
ExecStart=/usr/bin/node /machine/local-access.mjs --config /machine/local-access.json --listen 127.0.0.2:443 --listen 192.0.2.10:443
ExecStopPost=+-/usr/sbin/iptables -D ${RULE_ONE}
ExecStopPost=+-/usr/sbin/iptables -D ${RULE_TWO}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
`;

const PLIST_HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
`;

const PROGRAM_PLIST = `${PLIST_HEAD}  <key>Label</key><string>dev.launchwright.tailnet</string>
  <key>UserName</key><string>dev</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/node</string>
    <string>/machine/local-access.mjs</string>
    <string>--config</string>
    <string>/machine/local-access.json</string>
    <string>--inetd</string>
    <string>--log</string>
    <string>/machine/local-access.log</string>
  </array>
  <key>inetdCompatibility</key>
  <dict>
    <key>Wait</key><false/>
  </dict>
  <key>Sockets</key>
  <dict>
    <key>127.0.0.2:443</key>
    <dict>
      <key>SockNodeName</key><string>127.0.0.2</string>
      <key>SockServiceName</key><string>443</string>
    </dict>
    <key>192.0.2.10:443</key>
    <dict>
      <key>SockNodeName</key><string>192.0.2.10</string>
      <key>SockServiceName</key><string>443</string>
    </dict>
  </dict>
</dict>
</plist>
`;

const ADDRESS_PLIST = `${PLIST_HEAD}  <key>Label</key><string>dev.launchwright.tailnet.address</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>-c</string>
    <string>/sbin/ifconfig lo0 alias 127.0.0.2; /bin/launchctl bootout system/dev.launchwright.tailnet 2&gt;/dev/null; /bin/launchctl bootstrap system /Library/LaunchDaemons/dev.launchwright.tailnet.plist</string>
  </array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
`;

const TASK = `<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Launchwright dev tailnet local access</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled><UserId>BENCH\\dev user</UserId></LogonTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>BENCH\\dev user</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Hidden>true</Hidden>
  </Settings>
  <Actions Context="Author"><Exec><Command>C:\\node\\node.exe</Command><Arguments>"C:\\my machine\\local-access.mjs" --config C:\\machine\\local-access.json --listen 127.0.0.2:443 --listen 192.0.2.10:443 --log C:\\machine\\local-access.log</Arguments></Exec></Actions>
</Task>
`;

describe('systemdUnit', () => {
  it('gives the system unit of the developer with the bind capability and one iptables rule per allowed entry', () => {
    expect(systemdUnit(makeService('linux'))).toBe(UNIT);
  });

  it('gives a unit with no iptables line when lan.firewall is none', () => {
    const unit = systemdUnit(makeService('linux', { lan: { address: '192.0.2.10', allow: ['192.0.2.20'], firewall: 'none' } }));
    expect(unit).not.toContain('iptables');
    expect(unit).toContain('--listen 192.0.2.10:443');
  });

  it('quotes a path with a space and doubles a percent sign', () => {
    expect(systemdUnit(makeService('linux', { program: '/my machine/100%/local-access.mjs' }))).toContain('ExecStart=/usr/bin/node "/my machine/100%%/local-access.mjs" --config');
  });
});

describe('launchdProgramPlist', () => {
  it('gives the inetd daemon of the developer with one socket per address and port', () => {
    expect(launchdProgramPlist(makeService('darwin'))).toBe(PROGRAM_PLIST);
  });
});

describe('launchdAddressPlist', () => {
  it('gives the daemon that adds the loopback address to lo0 at boot', () => {
    expect(launchdAddressPlist(makeService('darwin'))).toBe(ADDRESS_PLIST);
  });
});

describe('logonTask', () => {
  it('gives the logon task of the developer with no raised privilege', () => {
    expect(logonTask(makeService('win32', { user: 'BENCH\\dev user', program: 'C:\\my machine\\local-access.mjs' }))).toBe(TASK);
  });
});

describe('firewallRules', () => {
  it('gives one iptables insert per allowed entry with source, destination and port on linux', () => {
    expect(firewallRules(makeService('linux'))).toEqual([`/usr/sbin/iptables -I ${RULE_ONE}`, `/usr/sbin/iptables -I ${RULE_TWO}`]);
  });

  it('gives one Defender rule with source, destination and port on win32', () => {
    expect(firewallRules(makeService('win32'))).toEqual([DEFENDER_RULE]);
  });

  it('puts each port of several into one rule', () => {
    expect(firewallRules(makeService('linux', { ports: [443, 8443] }))[0]).toContain('-d 192.0.2.10 -m multiport --dports 443,8443 -m comment');
    expect(firewallRules(makeService('win32', { ports: [443, 8443] }))[0]).toContain('-LocalPort 443,8443 -RemoteAddress');
  });

  it.each(['linux', 'darwin', 'win32'] as const)('gives no rule on %s when lan.firewall is none', (platform) => {
    expect(firewallRules(makeService(platform, { lan: { address: '192.0.2.10', allow: ['192.0.2.20'], firewall: 'none' } }))).toEqual([]);
  });

  it('gives no rule on darwin, with LAN access off, and on a linux machine with no iptables', () => {
    expect(firewallRules(makeService('darwin'))).toEqual([]);
    expect(firewallRules(makeService('win32', { lan: { address: undefined, allow: [], firewall: 'auto' } }))).toEqual([]);
    expect(firewallRules(makeService('linux', { iptables: undefined }))).toEqual([]);
  });

  it.each([
    ['lan.allow', { lan: { address: '192.0.2.10', allow: ['192.0.2.20; reboot'], firewall: 'auto' as const } }],
    ['lan.address', { lan: { address: 'example.test', allow: [], firewall: 'auto' as const } }],
    ['local.address', { address: '127.0.0.2 x' }],
    ['ports', { ports: [70000] }],
    ['user', { user: 'dev\nUser=root' }],
  ])('refuses a bad value of %s', (key, overrides) => {
    expect(() => firewallRules(makeService('linux', overrides))).toThrow(expect.objectContaining({ code: 'tunnel.tailnet.service.value', context: { key } }));
  });
});

describe('serviceParts', () => {
  it('gives the unit on linux with a stop of the old unit before the write', () => {
    expect(serviceParts(makeService('linux'))).toEqual([
      {
        path: '/etc/systemd/system/launchwright-tailnet.service',
        text: UNIT,
        install: {
          before: ['systemctl stop launchwright-tailnet.service 2>/dev/null || true'],
          after: ['systemctl daemon-reload', 'systemctl enable launchwright-tailnet.service', 'systemctl restart launchwright-tailnet.service'],
        },
        remove: { before: ['systemctl disable --now launchwright-tailnet.service 2>/dev/null || true'], after: ['systemctl daemon-reload'] },
      },
    ]);
  });

  it('writes the program daemon first and lets the address daemon load it on darwin', () => {
    const [program, address] = serviceParts(makeService('darwin'));
    // launchd binds the sockets of the program when it loads it, so only the address daemon loads it, after the alias.
    expect(program).toEqual({
      path: '/Library/LaunchDaemons/dev.launchwright.tailnet.plist',
      text: PROGRAM_PLIST,
      install: { before: ['launchctl bootout system/dev.launchwright.tailnet 2>/dev/null || true'], after: [] },
      remove: { before: ['launchctl bootout system/dev.launchwright.tailnet 2>/dev/null || true'], after: [] },
    });
    expect(address).toEqual({
      path: '/Library/LaunchDaemons/dev.launchwright.tailnet.address.plist',
      text: ADDRESS_PLIST,
      install: {
        before: ['launchctl bootout system/dev.launchwright.tailnet.address 2>/dev/null || true'],
        after: [
          "launchctl bootstrap system '/Library/LaunchDaemons/dev.launchwright.tailnet.address.plist'",
          "for i in 1 2 3 4 5 6 7 8 9 10; do /usr/sbin/netstat -an -p tcp | grep -q '127.0.0.2.443 ' && break; sleep 1; done",
        ],
      },
      remove: { before: ['launchctl bootout system/dev.launchwright.tailnet.address 2>/dev/null || true'], after: ['/sbin/ifconfig lo0 -alias 127.0.0.2 2>/dev/null || true'] },
    });
  });

  it('gives the logon task and the record of the Defender rule on win32', () => {
    const [task, firewall] = serviceParts(makeService('win32'));
    expect(task?.path).toBe('C:\\machine\\launchwright-tailnet-task.xml');
    expect(task?.install.after).toEqual([
      "Register-ScheduledTask -TaskName 'launchwright-tailnet' -Xml (Get-Content -Raw -LiteralPath 'C:\\machine\\launchwright-tailnet-task.xml') -Force | Out-Null",
      "Stop-ScheduledTask -TaskName 'launchwright-tailnet' -ErrorAction SilentlyContinue",
      "Start-ScheduledTask -TaskName 'launchwright-tailnet'",
    ]);
    expect(firewall).toEqual({
      path: 'C:\\machine\\launchwright-tailnet-firewall.ps1',
      text: `${DEFENDER_RULE}\n`,
      install: { before: ["Remove-NetFirewallRule -DisplayName 'launchwright-tailnet' -ErrorAction SilentlyContinue"], after: [DEFENDER_RULE] },
      remove: { before: ["Remove-NetFirewallRule -DisplayName 'launchwright-tailnet' -ErrorAction SilentlyContinue"], after: [] },
    });
  });

  it('wants no record of a Defender rule when lan.firewall is none', () => {
    const parts = serviceParts(makeService('win32', { lan: { address: '192.0.2.10', allow: ['192.0.2.20'], firewall: 'none' } }));
    expect(parts[1]?.text).toBeUndefined();
  });
});

describe('serviceRemoval', () => {
  it.each(['linux', 'darwin', 'win32'] as const)('wants no file of the service on %s', (platform) => {
    const parts = serviceRemoval(makeService(platform));
    expect(parts.map((part) => part.path)).toEqual(servicePaths(platform, makeService(platform).machineDir));
    expect(parts.map((part) => part.text)).toEqual(parts.map(() => undefined));
  });
});
