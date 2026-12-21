import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const helper = fileURLToPath(new URL('../src/exec-helper.mjs', import.meta.url));

// PowerShell redirection leaves protocol pipes inherited by a
// background service, even after the native CLI has been killed at completion.
for (const lateFailure of [false, true]) {
  test('completed exec retires while a Windows background process holds its pipes' + (lateFailure ? ' (late failure)' : ''), {
    skip: process.platform !== 'win32', timeout: 20_000,
  }, async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'codex-completion-drain-'));
    const profileHome = join(root, 'profile');
    await mkdir(profileHome);
    const nativePidFile = join(root, 'native.pid');
    const backgroundPidFile = join(root, 'background.pid');
    const fixture = join(root, 'native.mjs');
    await writeFile(fixture, `
      import { spawn } from 'node:child_process';
      import { once } from 'node:events';
      import { writeFileSync } from 'node:fs';
      writeFileSync(${JSON.stringify(nativePidFile)}, String(process.pid));
      process.stdin.resume();
      const shell = spawn('powershell.exe', ['-NoProfile', '-Command',
        "$p=Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile','-Command','Start-Sleep -Seconds 30' -WindowStyle Hidden -RedirectStandardOutput 'background.out' -RedirectStandardError 'background.err' -PassThru; [IO.File]::WriteAllText('background.pid',[string]$p.Id)"
      ], { cwd: ${JSON.stringify(root)}, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
      const [code] = await once(shell, 'exit');
      if (code !== 0) process.exit(code);
      const send = value => console.log(JSON.stringify(value));
      send({ type: 'thread.started', thread_id: '00000000-0000-4000-8000-000000000001' });
      send({ type: 'turn.started', turn_id: 'fixture-turn' });
      send({ type: 'item.completed', item: { type: 'agent_message', id: 'answer', text: 'done' } });
      send({ type: 'turn.completed', turn_id: 'fixture-turn' });
      ${lateFailure ? "setTimeout(() => send({ type: 'turn.failed' }), 50);" : ''}
      setInterval(() => {}, 1000);
    `);
    const inputFile = join(root, 'input.json');
    await writeFile(inputFile, JSON.stringify({
      command: process.execPath, args: [fixture], workspace: root,
      profileHome, runHome: root, hostHome: root, accountMode: 'native',
      instructions: 'Isolated completion fixture.', prompt: 'fixture',
    }));
    const child = spawn(process.execPath, [helper], {
      cwd: root, env: { ...process.env, AGENT_ADAPTER_INPUT_FILE: inputFile }, windowsHide: true,
    });
    const closed = once(child, 'close');
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    t.after(async () => {
      for (const file of [nativePidFile, backgroundPidFile]) {
        const pid = Number(await readFile(file, 'utf8').catch(() => ''));
        if (pid > 0) {
          try { process.kill(pid); } catch (error) { if (error.code !== 'ESRCH') throw error; }
        }
      }
      child.kill();
      await closed;
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    });
    const records = [];
    const output = (async () => {
      let pending = '';
      for await (const chunk of child.stdout) {
        pending += chunk;
        let end;
        while ((end = pending.indexOf('\n')) !== -1) {
          const frame = JSON.parse(pending.slice(0, end));
          pending = pending.slice(end + 1);
          records.push(frame);
          if (frame.kind === 'prepared') child.stdin.end(JSON.stringify({ text: 'fixture' }));
        }
      }
    })();
    const deadline = new AbortController();
    const retired = await Promise.race([
      closed.then(() => true),
      delay(10_000, false, { signal: deadline.signal }).catch(() => false),
    ]);
    deadline.abort();
    assert.ok(records.some(frame => frame.value?.type === 'turn.completed'), stderr);
    assert.equal(retired, true, 'completion grace must close inherited pipes after retiring the native process');
    await output;
    assert.equal((await closed)[0], lateFailure ? 1 : 0, stderr);
    assert.equal(records.some(frame => frame.kind === 'completed'), !lateFailure);
    const nativePid = Number(await readFile(nativePidFile, 'utf8'));
    assert.throws(() => process.kill(nativePid, 0), { code: 'ESRCH' });
    const backgroundPid = Number(await readFile(backgroundPidFile, 'utf8'));
    assert.doesNotThrow(() => process.kill(backgroundPid, 0), 'the background process must still hold the pipes');
  });
}
