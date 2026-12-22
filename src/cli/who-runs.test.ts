import { describe, expect, it } from 'vitest';
import { type ProcessRow, type Who, whoRuns } from './owner.ts';

const START = 500;

// A program, or a program and its command line.
type Program = string | [string, string];

// The processes from the one that ran the command upwards. How the top ends: `ended`, its parent ran
// and is not listed any more; `first`, it is the system's first process (id 1).
function chain(programs: Program[], end: 'ended' | 'first'): ProcessRow[] {
  const id = (at: number) => {
    if (at === 0) return START;
    return end === 'first' && at === programs.length - 1 ? 1 : 800 + at;
  };
  return programs.map((program, at) => {
    const [name, command] = typeof program === 'string' ? [program, undefined] : program;
    const top = at === programs.length - 1;
    const parent = top ? (end === 'first' ? 0 : 999) : id(at + 1);
    return { pid: id(at), parent, name, ...(command ? { command } : {}) };
  });
}

const judged = (programs: Program[], end: 'ended' | 'first'): Who =>
  whoRuns(chain(programs, end), START);

const CODE = '/Applications/Visual Studio Code.app/Contents';
const ANTIGRAVITY = 'C:\\Users\\a\\AppData\\Local\\Programs\\Antigravity';

describe('whose a command is, from the programs above it', () => {
  it.each<[string, Program[], 'ended' | 'first']>([
    ['a Git Bash window', ['sh.exe', 'bash.exe', 'bash.exe', 'mintty.exe'], 'ended'],
    ['Git Bash in Windows Terminal', ['sh.exe', 'bash.exe', 'WindowsTerminal.exe'], 'ended'],
    ['PowerShell', ['powershell.exe', 'WindowsTerminal.exe', 'explorer.exe'], 'ended'],
    ['cmd', ['cmd.exe', 'explorer.exe'], 'ended'],
    [
      'cmd in a console host',
      ['cmd.exe', ['conhost.exe', 'C:\\Windows\\System32\\conhost.exe cmd.exe']],
      'ended',
    ],
    ['a shell opened with start', ['cmd.exe', 'cmd.exe', 'explorer.exe'], 'ended'],
    ['the VS Code terminal', ['pwsh.exe', 'Code.exe', 'Code.exe', 'explorer.exe'], 'ended'],
    [
      'the VS Code terminal on a Mac',
      ['zsh', `${CODE}/Frameworks/Code Helper.app/Contents/MacOS/Code Helper`, 'launchd'],
      'first',
    ],
    ['the Cursor terminal', ['pwsh.exe', 'Cursor.exe', 'Cursor.exe', 'explorer.exe'], 'ended'],
    [
      'the Antigravity terminal',
      [
        'pwsh.exe',
        ['Antigravity.exe', `"${ANTIGRAVITY}\\Antigravity.exe" --type=utility`],
        ['Antigravity.exe', `"${ANTIGRAVITY}\\Antigravity.exe"`],
        'explorer.exe',
      ],
      'ended',
    ],
    [
      'the Antigravity terminal on Linux',
      ['bash', ['antigravity', '/usr/share/antigravity/antigravity'], 'systemd'],
      'first',
    ],
    [
      'an npm script',
      [
        'cmd.exe',
        ['node.exe', 'node C:\\nodejs\\node_modules\\npm\\bin\\npm-cli.js run desk'],
        'pwsh.exe',
        'WindowsTerminal.exe',
      ],
      'ended',
    ],
    ['the desktop app', ['Otea.exe', 'explorer.exe'], 'ended'],
    ['the desktop app on Linux', ['otea-desktop', 'systemd'], 'first'],
    [
      'the desktop app on a Mac',
      ['/Applications/Otea.app/Contents/MacOS/Otea', 'launchd'],
      'first',
    ],
    ['tmux', ['zsh', 'tmux: server', 'launchd'], 'first'],
    ['screen', ['bash', 'screen', 'systemd'], 'first'],
    ['SSH', ['bash', 'sshd', 'sshd', 'systemd'], 'first'],
    ['SSH into Windows', ['cmd.exe', 'sshd-session.exe', 'sshd.exe', 'services.exe'], 'ended'],
    ['WSL', ['bash', 'Relay(8)', 'SessionLeader', 'init(Ubuntu)'], 'first'],
    ['the first WSL', ['bash', 'init', 'init'], 'first'],
    ['the Mac Terminal', ['zsh', 'login', 'Terminal', 'launchd'], 'first'],
    ['a Linux terminal emulator', ['bash', 'gnome-terminal-', 'systemd'], 'first'],
    ['a text console', ['bash', 'login', 'systemd'], 'first'],
    ['st', ['bash', 'st', 'systemd'], 'first'],
    ['Sakura', ['bash', 'sakura', 'systemd'], 'first'],
    ['Rio', ['bash', 'rio', 'systemd'], 'first'],
    ['COSMIC Terminal', ['bash', 'cosmic-term', 'systemd'], 'first'],
    ['Warp on a Mac', ['zsh', '/Applications/Warp.app/Contents/MacOS/stable', 'launchd'], 'first'],
    [
      'the terminal of a remote VS Code',
      [
        'bash',
        ['node', '/home/a/.vscode-server/bin/1a2b/node /home/a/.vscode-server/bin/1a2b/out/x.js'],
        'sh',
        'systemd',
      ],
      'first',
    ],
    ['SSH through Tailscale', ['bash', 'tailscaled', 'systemd'], 'first'],
    ['the Orca terminal', ['pwsh.exe', 'Orca.exe', 'explorer.exe'], 'ended'],
    [
      'a script in a folder called claude',
      [['node.exe', 'node C:\\work\\claude\\tools\\setup.mjs'], 'pwsh.exe', 'WindowsTerminal.exe'],
      'ended',
    ],
    [
      'a script in a folder called gemini',
      [['node', 'node /home/a/gemini/deploy.js'], 'bash', 'tmux: server', 'systemd'],
      'first',
    ],
    [
      'a terminal opened on a folder called claude',
      ['pwsh.exe', ['WindowsTerminal.exe', 'wt.exe -d C:\\work\\claude']],
      'ended',
    ],
  ])('is the person’s from %s', (_where, programs, end) => {
    expect(judged(programs, end)).toBe('person');
  });

  it.each<[string, Program[]]>([
    ['Claude Code', ['bash', 'claude', 'WindowsTerminal.exe']],
    [
      'Claude Code installed with npm',
      ['bash', ['node', 'node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js'], 'Terminal'],
    ],
    [
      'Claude Code on a versioned node, further up',
      [
        'bash',
        'some-runner',
        ['node22', 'node22 /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js'],
        'Terminal',
      ],
    ],
    [
      'Gemini installed with npm',
      ['sh', ['node', 'node /x/node_modules/@google/gemini-cli/dist/index.js'], 'Terminal'],
    ],
    ['Codex', ['sh', ['node', 'node /x/node_modules/@openai/codex/bin/codex.js'], 'Terminal']],
    ['the Antigravity CLI', ['bash', 'agy', 'Terminal']],
    [
      'the agent inside Antigravity',
      [
        'pwsh.exe',
        ['language_server.exe', `"${ANTIGRAVITY}\\resources\\bin\\language_server.exe"`],
        ['Antigravity.exe', `"${ANTIGRAVITY}\\Antigravity.exe"`],
        'explorer.exe',
      ],
    ],
  ])('is an agent’s under %s', (_what, programs) => {
    expect(judged(programs, 'ended')).toBe('agent');
  });

  it.each<[string, Program[], 'ended' | 'first']>([
    ['a versioned python under shells whose parent ended', ['sh', 'python3.12', 'sh'], 'ended'],
    ['a versioned node script under a shell', [['node22', 'node22 a.js'], 'bash', 'dash'], 'ended'],
    ['a busybox shell', ['ash', 'busybox'], 'ended'],
    ['a helper nothing knows, the chain broken', ['sh', 'some-helper'], 'ended'],
    ['a helper nothing knows, up to the system', ['zsh', 'some-helper', 'launchd'], 'first'],
    ['a scheduled job', ['bash', 'sh', 'cron', 'systemd'], 'first'],
    ['a program that is only called stable', ['zsh', 'stable', 'launchd'], 'first'],
    ['a script given Warp’s path', [['sh', 'sh /Applications/Warp.app/Contents/MacOS/x']], 'ended'],
    ['a Windows scheduled task', ['cmd.exe', 'svchost.exe', 'services.exe'], 'ended'],
    ['a Windows management process', ['cmd.exe', 'WmiPrvSE.exe', 'svchost.exe'], 'ended'],
    [
      'a console nobody sees',
      ['cmd.exe', ['conhost.exe', 'conhost.exe --headless --width 80']],
      'ended',
    ],
  ])('is nobody’s from %s', (_what, programs, end) => {
    expect(judged(programs, end)).toBe('detached');
  });
});
