import { describe, expect, it } from 'vitest';
import { NoteMutationCoordinatorService } from '../../../server/src/services/note-mutation-coordinator.service';

describe('NoteMutationCoordinatorService', () => {
  it('waits for active mutations and prevents new mutations from overtaking a version switch', async () => {
    const coordinator = new NoteMutationCoordinatorService();
    const events: string[] = [];
    let releaseFirstMutation!: () => void;
    let releaseExclusive!: () => void;
    const firstMutationGate = new Promise<void>((resolve) => { releaseFirstMutation = resolve; });
    const exclusiveGate = new Promise<void>((resolve) => { releaseExclusive = resolve; });

    const firstMutation = coordinator.runMutation(async () => {
      events.push('mutation-1-start');
      await firstMutationGate;
      events.push('mutation-1-end');
    });
    await flushTasks();

    const exclusive = coordinator.runExclusive(async () => {
      events.push('exclusive-start');
      await exclusiveGate;
      events.push('exclusive-end');
    });
    const secondMutation = coordinator.runMutation(() => {
      events.push('mutation-2');
    });

    expect(events).toEqual(['mutation-1-start']);
    releaseFirstMutation();
    await firstMutation;
    await flushTasks();
    expect(events).toEqual(['mutation-1-start', 'mutation-1-end', 'exclusive-start']);

    releaseExclusive();
    await exclusive;
    await secondMutation;
    expect(events).toEqual([
      'mutation-1-start',
      'mutation-1-end',
      'exclusive-start',
      'exclusive-end',
      'mutation-2',
    ]);
  });

  it('allows normal mutations to run concurrently when there is no switch', async () => {
    const coordinator = new NoteMutationCoordinatorService();
    let active = 0;
    let maxActive = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const operation = () => coordinator.runMutation(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await gate;
      active -= 1;
    });

    const first = operation();
    const second = operation();
    await flushTasks();
    expect(maxActive).toBe(2);
    release();
    await Promise.all([first, second]);
  });
});

function flushTasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
