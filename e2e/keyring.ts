// A system keyring of the test's own: a private D-Bus session with gnome-keyring in it, unlocked, so
// the app can encrypt keys without touching the keyring of whoever runs the test.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

function start(command: string, args: string[], env: NodeJS.ProcessEnv, stdin: string): ChildProcess {
  const child = spawn(command, args, { env, stdio: ['pipe', 'pipe', 'ignore'] });
  child.on('error', () => {}); // reported by the checks below
  child.stdin?.on('error', () => {});
  child.stdin?.end(stdin);
  return child;
}

const NOT_STARTED = 'did not start. Install dbus, gnome-keyring and libsecret-1-0.';

/** The address dbus-daemon prints once it is up. */
async function busAddress(bus: ChildProcess) {
  const [output] = await Promise.race([
    once(bus.stdout!, 'data'),
    once(bus, 'exit').then(() => { throw new Error(`dbus-daemon ${NOT_STARTED}`); }),
  ]) as [Buffer];
  return output.toString().trim();
}

/** gnome-keyring says nothing when it is ready, so ask the bus until its service is there. */
async function waitForSecretService(env: NodeJS.ProcessEnv) {
  const ask = ['--session', '--print-reply', '--dest=org.freedesktop.DBus', '/', 'org.freedesktop.DBus.GetNameOwner', 'string:org.freedesktop.secrets'];
  for (let attempt = 0; attempt < 50; attempt++) {
    if (spawnSync('dbus-send', ask, { env, stdio: 'ignore' }).status === 0) return;
    await delay(100);
  }
  throw new Error(`gnome-keyring-daemon ${NOT_STARTED}`);
}

export async function startKeyring() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meetmind-keyring-'));
  const data = path.join(dir, 'data');
  const runtime = path.join(dir, 'runtime');
  for (const folder of [data, runtime]) fs.mkdirSync(folder, { mode: 0o700 });
  const env = { ...process.env, XDG_DATA_HOME: data, XDG_RUNTIME_DIR: runtime };

  const bus = start('dbus-daemon', ['--session', '--nofork', '--print-address'], env, '');
  const address = await busAddress(bus);
  const session = { ...env, DBUS_SESSION_BUS_ADDRESS: address };
  const keyring = start('gnome-keyring-daemon', ['--foreground', '--unlock', '--components=secrets'], session, 'e2e');
  await waitForSecretService(session);

  return {
    launch: { args: ['--password-store=gnome-libsecret'], env: { DBUS_SESSION_BUS_ADDRESS: address } },
    stop() {
      keyring.kill();
      bus.kill();
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}
