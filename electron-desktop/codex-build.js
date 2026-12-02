const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createHash, createHmac, timingSafeEqual } = require('node:crypto');
const { limitText } = require('./sidecar-core');

const workspace = 'probonokeyrealty-cyber/PbkDesign-main';
const action = 'codex_build';
const timeoutMs = 10 * 60 * 1000;

function sign(secret, kind, data) {
  return createHmac('sha256', secret).update(JSON.stringify([kind, data])).digest('hex');
}

function createCodexBuildRunner({ repo, executable, jobs, secret, sidecarId }) {
  if (secret?.length < 32 || !secret || ![repo, executable, jobs].every((value) => value && path.isAbsolute(value))) return null;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(path|pathext|systemroot|windir|comspec|temp|tmp|userprofile|appdata|localappdata|programfiles|programfiles\(x86\)|programdata|username|userdomain|home)$/i.test(key)));
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_CONFIG_NOSYSTEM = '1';
  let activeId = '';

  async function run(command, args, cwd, { input, signal, disableGitConfig = false } = {}) {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        cwd,
        env: disableGitConfig ? { ...env, GIT_CONFIG_GLOBAL: path.join(jobs, 'empty-git-config') } : env,
        windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'],
      });
      let output = '';
      const capture = (data) => { output = (output + data.toString()).slice(-10000); };
      child.stdout.on('data', capture);
      child.stderr.on('data', capture);
      child.stdin.on('error', () => {});
      child.stdin.end(input);
      const stop = () => {
        if (!child.pid) return;
        if (process.platform === 'win32') {
          const kill = spawn(path.join(env.SystemRoot || env.SYSTEMROOT || 'C:/Windows', 'System32', 'taskkill.exe'),
            ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          kill.on('error', () => child.kill());
        } else child.kill('SIGKILL');
      };
      signal?.addEventListener('abort', stop, { once: true });
      if (signal?.aborted) stop();
      child.once('error', reject);
      child.once('close', (code) => {
        signal?.removeEventListener('abort', stop);
        if (signal?.aborted) reject(signal.reason);
        else if (code === 0) resolve(output.trim());
        else reject(new Error(`${path.basename(command)} exited with code ${code ?? 'unknown'}`));
      });
    });
  }

  return async ({ id, command, commandDigest, approvalId, expiresAt, signature }) => {
    if (!/^[a-f\d]{64}$/i.test(String(signature || '')) || !approvalId ||
        !Number.isSafeInteger(expiresAt) || expiresAt < Date.now() || expiresAt > Date.now() + 120000 ||
        !timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(sign(secret, 'dispatch',
          [id, command, commandDigest, approvalId, expiresAt, sidecarId, workspace]), 'hex'))) return null;
    const respond = (ok, payload, error = '') => {
      const receipt = { ok, payload, error };
      return { ...receipt, commandDigest, signature: sign(secret, 'result', [id, commandDigest, sidecarId, receipt]) };
    };
    if (activeId === id) return null;
    if (activeId) return respond(false, {}, 'A Codex build is already running on this desktop.');
    activeId = id;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new Error('The build reached its 10-minute limit. Review the partial worktree before retrying.')), timeoutMs);
    timeout.unref?.();
    let worktree = '';
    let cancelPoll;
    try {
      const root = await fs.realpath(repo);
      const git = (args, cwd = root) => run('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], cwd,
        { signal: controller.signal, disableGitConfig: true });
      const origin = await git(['remote', 'get-url', 'origin']);
      if (![
        `https://github.com/${workspace}`,
        `git@github.com:${workspace}`,
      ].includes(origin.replace(/\.git$/i, ''))) throw new Error('This desktop is configured for a different repository.');
      await fs.mkdir(jobs, { recursive: true });
      const jobDir = path.join(await fs.realpath(jobs), createHash('sha256').update(id).digest('hex'));
      try {
        await fs.mkdir(jobDir);
      } catch (error) {
        if (error.code === 'EEXIST') return null;
        throw error;
      }
      cancelPoll = setInterval(() => {
        void fs.access(path.join(jobDir, 'cancel')).then(
          () => controller.abort(new Error('Build cancelled on the desktop. Review the partial worktree before retrying.')),
          () => {},
        );
      }, 500);
      cancelPoll.unref?.();
      const revision = await git(['rev-parse', '--verify', 'refs/remotes/origin/main^{commit}']);
      const checkout = path.join(jobDir, 'worktree');
      await git(['worktree', 'add', '--detach', checkout, revision]);
      worktree = checkout;
      const reply = path.join(jobDir, 'result.txt');
      const platformSandbox = process.platform === 'win32' ? ['-c', 'windows.sandbox="unelevated"'] : [];
      await run(executable, ['-a', 'never', 'exec', '--ignore-user-config', '--ignore-rules', '--ephemeral', '-s', 'workspace-write',
        ...platformSandbox,
        '-c', 'sandbox_workspace_write.network_access=false', '-c', 'sandbox_workspace_write.exclude_slash_tmp=true',
        '-c', 'sandbox_workspace_write.exclude_tmpdir_env_var=true', '-c', 'mcp_servers={}', '-c', 'features.hooks=false',
        '-C', worktree, '-o', reply, '-'], worktree, {
        signal: controller.signal,
        input: 'Implement the approved PBK brief below in this worktree. Stay within the brief. Run focused local checks and report their exact outcome. Work for review only. Do not deploy, push, use provider integrations, read secrets, or contact anyone.\n\n' + command,
      });
      const summary = limitText(await fs.readFile(reply, 'utf8'), 6000);
      const files = limitText(await git(['status', '--short'], worktree), 2500);
      const payload = { output: `${summary}\n\nWorktree: ${worktree}\nBase: ${revision}\n${files || 'No changed files'}` };
      return files ? respond(true, payload) : respond(false, payload, 'Codex returned without changes. Review its report.');
    } catch (error) {
      return respond(false, { output: worktree ? `Review partial worktree: ${worktree}` : '' }, limitText(error.message, 1000));
    } finally {
      clearInterval(cancelPoll);
      clearTimeout(timeout);
      activeId = '';
    }
  };
}

module.exports = { createCodexBuildRunner, action };
