import { Injectable } from '@nestjs/common';

type Waiter = () => void;

@Injectable()
export class NoteMutationCoordinatorService {
  private activeMutations = 0;
  private exclusiveActive = false;
  private pendingExclusive = 0;
  private readonly mutationWaiters: Waiter[] = [];
  private readonly exclusiveWaiters: Waiter[] = [];

  async runMutation<T>(operation: () => Promise<T> | T): Promise<T> {
    const release = await this.acquireRead();
    try {
      return await operation();
    } finally {
      release();
    }
  }

  async runRead<T>(operation: () => Promise<T> | T): Promise<T> {
    const release = await this.acquireRead();
    try {
      return await operation();
    } finally {
      release();
    }
  }

  async acquireRead(): Promise<() => void> {
    await this.acquireMutation();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.releaseMutation();
    };
  }

  async runExclusive<T>(operation: () => Promise<T> | T): Promise<T> {
    await this.acquireExclusive();
    try {
      return await operation();
    } finally {
      this.releaseExclusive();
    }
  }

  private acquireMutation(): Promise<void> {
    if (!this.exclusiveActive && this.pendingExclusive === 0) {
      this.activeMutations += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.mutationWaiters.push(() => {
        this.activeMutations += 1;
        resolve();
      });
    });
  }

  private acquireExclusive(): Promise<void> {
    this.pendingExclusive += 1;
    if (!this.exclusiveActive && this.activeMutations === 0) {
      this.pendingExclusive -= 1;
      this.exclusiveActive = true;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.exclusiveWaiters.push(() => {
        this.pendingExclusive -= 1;
        this.exclusiveActive = true;
        resolve();
      });
    });
  }

  private releaseMutation(): void {
    this.activeMutations -= 1;
    if (this.activeMutations === 0) {
      this.grantNext();
    }
  }

  private releaseExclusive(): void {
    this.exclusiveActive = false;
    this.grantNext();
  }

  private grantNext(): void {
    if (this.exclusiveActive || this.activeMutations > 0) return;

    const exclusive = this.exclusiveWaiters.shift();
    if (exclusive) {
      exclusive();
      return;
    }

    while (this.mutationWaiters.length > 0 && this.pendingExclusive === 0) {
      this.mutationWaiters.shift()?.();
    }
  }
}
