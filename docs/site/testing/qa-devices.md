---
title: QA Devices
sources:
  - modules/qa/README.md
  - modules/qa/module.toml
  - modules/qa/env.toml
  - modules/qa/ts/src/device/index.mts
  - modules/qa/ts/src/device/provider.mts
  - modules/qa/ts/src/commands/qa.command.mts
synced:
  commit: 1c9f602f6
  hash: sha256:c4eb15816c416b1ff647cd28afa75875c574533062108de3e319e4bcdbb2f5c0
---

# QA Devices

- [Introduction](#introduction)
- [Setting Up](#setting-up)
- [Rigs and Devices](#rigs-and-devices)
  - [Device Kinds](#device-kinds)
  - [Adding a Device Kind](#adding-a-device-kind)
- [Running a Leg on a Device](#running-a-leg-on-a-device)
- [Driving a Device](#driving-a-device)
  - [Ingress](#ingress)
  - [BrowserStack](#browserstack)
- [Testing](#testing)
- [Reference](#reference)

## Introduction {#introduction}

The device targets of the QA library run a QA pass on a real phone, an emulator, an iOS simulator
or a cloud phone. A desktop browser cannot answer every question: a safe-area inset, a back gesture
or the Mini App inside the real Telegram app needs a real host. The `qa` module carries them from
the public library `launchwrighthq/qa`: the device targets of the `qa.target` driver kind, and the
command `lw qa device`. This page runs the
episode page of the `podcasts` project on an Android phone. [QA Runs](qa-runs.md) covers the pass
itself.

## Setting Up {#setting-up}

The device targets need only the `qa` module. The device keys go in key `device` of section `qa`:

```ts
modules: {
  // ...
  qa: {
    baseUrls: { web: 'http://127.0.0.1:5173' },
    device: {
      rigs: { lab: { transport: 'ssh', host: 'rig-1.example.com', adbPort: 5038 } },
      devices: { 'device-1': { rig: 'lab', kind: 'android', serial: '0123456789ABCDEF' } },
    },
  },
},
```

`lw qa device`, `lw qa session run`, `lw qa states run` and `lw qa paths` always get the device
targets. A config section `qa-device` is no longer needed, and `lw qa` ignores it.

In an app, the device targets come from the opt-in submodule `device` of `qa`. Its provider does
not join by itself, so add `qaDeviceProvider` of `@launchwrighthq/qa-adapter/device` to the providers. At
boot, it adds the device targets to `QA_TARGETS` of `qa`. A bad key in `qa.device` fails the boot
with `qa.device.config`, and the message names each issue. Use this provider and not the one of the
library: the library reads its own copy of the kernel tokens.

The env keys `BROWSERSTACK_USERNAME` and `BROWSERSTACK_ACCESS_KEY` (block `QA devices`) come from the
`env.toml` of the `qa` module. The project maps them to `qa.device.browserstack.username` and
`qa.device.browserstack.accessKey`. When the config names neither key, `lw qa` reads the two env
keys from the process env. The run contract lists both as set or empty and never prints a value. No
app gets them.

## Rigs and Devices {#rigs-and-devices}

A rig is a host that holds devices. Its `transport` is `local`, `ssh` or `cloud`. The default rig is
`local: { transport: 'local' }`. An `ssh` rig gets one ssh master that carries every forward: adb,
the WebView CDP ports, the WebKit ports and the `scrcpy` video. A rig never asks for a password.

| Rig key | Meaning |
|---|---|
| `transport` | `local`, `ssh` or `cloud`. |
| `host` | The ssh host of an `ssh` rig. |
| `adbPort` | The adb server port of the rig. The local adb server uses 5037, so a rig uses another port. |
| `webkitPorts` | The ports of `ios_webkit_debug_proxy` on the rig. |
| `ingress` | `direct` (default) or `host-proxy`. [Ingress](#ingress) explains both. |
| `hostProxy` | `{ upstream, port }` for `ingress: 'host-proxy'`. `port` defaults to 8899. |

A device names its `rig` and its `kind`. The other keys depend on the kind. A device that names a
rig that `qa.device.rigs` does not hold fails with `qa.device.rig.unknown`.

### Device Kinds {#device-kinds}

| Kind | Target | Keys |
|---|---|---|
| `android` | `android-adb` | `serial`, `recorder` (`screenrecord` or `scrcpy`), `browserPackage` |
| `android-emulator` | `android-emulator` | `avd`, `port` (even, 5554 to 5682), `gpu`, `recorder`, `browserPackage` |
| `ios` | `ios-webkit` | `udid`, `match` |
| `ios-simulator` | `ios-simulator` | `udid`, `inputTool`, `inspectorPort` |
| `ios-safari`, `android-chrome` | `browserstack` | `model`, `os` |

A wrong key of a kind fails with `qa.device.config` and names the device and the kind.

### Adding a Device Kind {#adding-a-device-kind}

A kind is a set of traits, not a fixed list. `registerDeviceKind(name, kind)` adds a kind or
replaces one. The traits say how `lw` reaches the device (`access` is `adb`, `webkit` or
`webdriver`) and which `qa.target` driver runs a leg on it. The verbs, the doctor and the targets
read the traits and never the kind name:

```ts
import { registerDeviceKind } from '@launchwrighthq/qa-adapter/device';

registerDeviceKind('android-tv', { access: 'adb', target: 'android-adb' });
```

A device whose `kind` no one registered fails with `qa.device.config`. The message says that the
kind `is no registered device kind; registerDeviceKind adds one`.

Put the call in a project extension that `qa.extensions` lists ([QA Runs](qa-runs.md#setting-up)).
`lw qa` loads it before it reads `qa.device`. An extension can also declare the kind in
`deviceKinds`. Then a second extension, or a built-in kind, with the same name fails with
`qa.extension.clash`. App boot does not load `qa.extensions`. A device of an extension kind in the
config therefore fails the boot of the app.

## Running a Leg on a Device {#running-a-leg-on-a-device}

Two default legs of `qa` run on a device. `telegram-android` opens the Mini App in real Telegram
through `android-adb`. `safari-ios` opens the web client through `ios-webkit`.

A device leg names its device in `qa.legs.<leg>.device`. Point `telegram-android` at the phone:

```ts
qa: {
  legs: {
    'telegram-android': { surface: 'miniapp', target: 'android-adb', device: 'device-1', bot: 'example_dev_bot' },
  },
},
```

A device leg with no device is not ready, and the reason names the key `qa.legs.<leg>.device`. Then
run the pass as
[QA Runs](qa-runs.md#running-a-pass) shows:

```bash
lw qa session run docs/qa/episode-page.shots.json --legs telegram-android
```

A device row gets a video, and it has up to `qa.evidence.attempts` attempts. A row whose step the
target cannot run is `n/a` with the capability name. For example, `ios-webkit` has no input, so a
row with `act` is `n/a` with `input`.

## Driving a Device {#driving-a-device}

`lw qa device <verb> [--device <name>]` drives one device by hand, outside a pass. With one device
in `qa.device.devices`, `--device` may be left out. Start with `doctor`. It checks ssh, adb, the
Android SDK, `ios_webkit_debug_proxy`, `scrcpy`, `ffmpeg` and the pairing, and it names the fix of
each failure. It installs and starts nothing:

```bash
lw qa device doctor
lw qa device open --device device-1 --bot example_dev_bot
lw qa device eval --device device-1 @measure.js
lw qa device shot --device device-1 episode.png
lw qa device down --device device-1
```

| Verb | What it does |
|---|---|
| `list` | Lists the rigs and devices of `qa.device`. |
| `doctor` | Checks the tools and the pairing, and names each fix. |
| `open --bot <bot>`, `open --url <url>` | Boots the device, applies the ingress, opens the Mini App or the page, and attaches. |
| `eval <js>`, `eval @file` | Evaluates in the visible page. `--probe video` reads every `<video>`. |
| `logs [seconds]` | Prints page errors, console output and failed requests. The default is 15 s. |
| `mirror` | Shows the Android screen on this machine with `scrcpy`. |
| `tap <label> [--x 0..1]`, `point <x> <y>` | Taps a native control by its accessibility label, or a screen point. |
| `back`, `key <code>` | Sends the system back gesture, or an Android keyevent. |
| `shot [file]`, `record <seconds> [file]` | Takes a PNG or a video of the screen. A video stops at `qa.evidence.videoCapS`. |
| `snapshot [label]`, `restore [path] --force` | Copies the AVD folder on the rig, and puts a copy back. |
| `install [--force]` | Installs the Telegram APK. It refuses an APK whose SHA-256 differs from `qa.device.telegram.apkSha256`. |
| `down` | Stops the emulator, clears the ingress, closes the ssh master and ends a BrowserStack session. |
| `budget` | Prints the BrowserStack minutes used and the budget of one run. |

An unknown verb prints the usage and exits 2. A config error exits 2 with the message. The tools
come from `qa.device.tools` (`adb`, `ssh`, `scrcpy`, `ffmpeg`). A name is looked up on `PATH`, and a
path is used as it is. The doctor refuses a `scrcpy` older than `qa.device.tools.scrcpyVersion`
(default `3.1`).

> [!WARNING]
> A Telegram sign-in belongs to the operator. A target stops at the Telegram login screen, and it
> never installs or erases a signed-in Telegram without `--force`. Use `mirror` so that the
> operator can sign in.

### Ingress {#ingress}

The device must reach the dev server through the tunnel URL. With `ingress: 'direct'`, the device
opens the tunnel URL as it is. Some gateways do not hairpin. Then set `ingress: 'host-proxy'`. The
rig runs a host proxy, `adb reverse` maps its port into the device, and the proxy sends the tunnel
hostname to `hostProxy.upstream`:

```ts
rigs: {
  lab: { transport: 'ssh', host: 'rig-1.example.com', adbPort: 5038, ingress: 'host-proxy', hostProxy: { upstream: '192.0.2.10' } },
},
```

A missing ingress shows as a Telegram loading placeholder over a blank page, with no console error.
`down` removes the ingress.

### BrowserStack {#browserstack}

The kinds `ios-safari` and `android-chrome` run on BrowserStack Automate over W3C WebDriver. Each
open session spends Automate minutes. A run stops at `qa.device.browserstack.budgetMinutes`
(default 5) with `qa.device.browserstack.budget`. BrowserStack ends a session that sits idle for
`qa.device.browserstack.idleTimeoutS` seconds (default 120, at most 300). Always run `down` after a
session.

## Testing {#testing}

The device drivers and their contract suite live in the QA library `launchwrighthq/qa`, and its
tests run there on recorded transports. No test reaches a device, a rig or BrowserStack. The fake
target (`createFakeTarget` of `@launchwrighthq/qa-adapter/testing`) runs a leg in a project test with no
device. [Contract Suites](contract-suites.md) shows how a suite binds a driver.

Each subprocess call of the module states its time limit. `ProcessRunner.start` takes `timeoutMs`
in milliseconds, or `NO_TIMEOUT` for a process that runs until you stop it, such as the `scrcpy`
window of `mirror`. A custom `ProcessRunner` passes the option on.

## Reference {#reference}

- [QA Runs](qa-runs.md): plans, legs, evidence and the report of a pass.
- [QA Intake](qa-intake.md): bug reports that pick the legs of a pass.
- [Module qa](../reference/modules/qa.md): every config key, command and export.
- [The QA library](https://github.com/launchwrighthq/qa): the device targets and their contract.
- [Tunnels](../digging-deeper/tunnels.md): the tunnel URL that a device opens.
