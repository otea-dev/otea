import { describe, expect, it, vi } from 'vitest';
import { processesOf } from '../../test/testing-table.ts';
import { statStart } from '../app/process-start.ts';
import { endServerProcess, endWrapper, startedWrapper } from './daemon.ts';

// What Linux says of a process: the name may hold spaces and parentheses, field 22 is the start.
describe('a start read from /proc', () => {
  it('is field 22, whatever the name holds', () => {
    const line = `42 (a ) b (c)) S ${Array.from({ length: 18 }, () => 1).join(' ')} 8675 0 0\n`;

    expect(statStart(line)).toBe(86_750);
    expect(statStart('nothing of the kind')).toBeUndefined();
  });
});

// Windows: the server that never answered is ended with its whole tree, only if it is still the one
// that was started.
describe('ending a server that never answered', () => {
  const started = 1_000_000_000_000;
  const PID = 2_000_000_200;
  const running = (start: number) =>
    processesOf({ pid: PID, parent: 1, name: 'cmd.exe', started: start });
  const end = async (printed: string, start: number) => {
    const wrapper = startedWrapper(printed);
    const force = vi.fn();
    const said = await endWrapper(wrapper?.[0] ?? 0, wrapper?.[1], force, running(start));
    return { said, force };
  };

  it('ends the one it started', async () => {
    const { said, force } = await end(`${PID} ${started}`, started);

    expect(force).toHaveBeenCalledOnce();
    expect(said).toBe('');
  });

  it('ends nothing when the id is another process’s', async () => {
    const { said, force } = await end(`${PID} ${started}`, started + 3_600_000);

    expect(force).not.toHaveBeenCalled();
    expect(said).toBe('');
  });

  it('ends nothing without its start, and says what to do', async () => {
    const { said, force } = await end(`${PID}`, started);

    expect(force).not.toHaveBeenCalled();
    expect(said).toContain('otea serve status');
    expect(said).toContain('otea serve stop');
    expect(said).toContain(`end process ${PID}`);
  });
});

// An id that ends a server may be another program's a moment later (Windows hands one out within
// seconds): what is forced is only the process that was read, told apart by when it started. The
// table is the test's own: nothing here signals a real process.
describe('ending a server by its id', () => {
  const home = () => process.env.OTEA_HOME as string;
  const PID = 2_000_000_100;
  const server = { pid: PID, parent: 1, name: 'node', started: 1_000_000_000_000 };
  // The first signal is the request to end; `after` is what the system says once it was sent.
  const ending = (after: (table: Map<number, typeof server | { pid: number }>) => void) => {
    const processes = processesOf({ ...server });
    const { signal } = processes;
    processes.signal = (pid, name) => {
      signal(pid, name);
      if (name === undefined) after(processes.table as never);
      else processes.table.delete(pid);
    };
    return processes;
  };
  const end = (processes: ReturnType<typeof processesOf>) =>
    endServerProcess(PID, home(), processes, 200);

  it('forces the very server that would not end', async () => {
    const processes = ending(() => {});

    await end(processes);

    expect(processes.signals).toEqual([`SIGTERM ${PID}`, `SIGKILL ${PID}`]);
  });

  // Between the look that identified it and the request to end it, seconds can pass.
  it('asks nothing of a process that took the id before it was asked to end', async () => {
    const processes = ending(() => {});
    processes.table.set(PID, { ...server, started: server.started + 3_600_000 });

    const outcome = await endServerProcess(
      PID,
      home(),
      processes,
      200,
      Promise.resolve(server.started),
    );

    expect(processes.signals).toEqual([]);
    // Nothing was ended: the command must not say it stopped a server.
    expect(outcome).toBe('gone');
  });

  it('says it found the server gone when the request to end reaches no process', async () => {
    const processes = processesOf({ ...server });
    processes.signal = () => {
      processes.table.delete(PID);
      throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
    };

    await expect(end(processes)).resolves.toBe('gone');
  });

  it('says it stopped the server it asked to end', async () => {
    await expect(end(ending((table) => table.delete(PID)))).resolves.toBe('stopped');
  });

  it('asks once more, with more time, before it gives up on reading a start', async () => {
    const processes = ending(() => {});
    const read = processes.startOf;
    processes.startOf = async (pid: number, sure?: boolean) =>
      processes.signals.length > 0 && !sure ? undefined : read(pid);

    await end(processes);

    expect(processes.signals).toEqual([`SIGTERM ${PID}`, `SIGKILL ${PID}`]);
  });

  it('forces nothing once the id is another process’s: the server has ended', async () => {
    const processes = ending((table) => {
      table.set(PID, { ...server, started: server.started + 3_600_000 });
    });

    await end(processes);

    expect(processes.signals).toEqual([`SIGTERM ${PID}`]);
  });

  it('forces nothing when the start cannot be read, and says so', async () => {
    const processes = ending((table) => {
      table.set(PID, { pid: PID });
    });

    await expect(end(processes)).rejects.toThrow('was not forced');

    expect(processes.signals).toEqual([`SIGTERM ${PID}`]);
  });
});
