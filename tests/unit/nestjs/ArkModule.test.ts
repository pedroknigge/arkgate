import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { ArkModule, ARK_KERNEL, InjectArk } from '../../../src/nestjs/index';
import { createArkKernel } from '../../../src/index';
import type { ArkKernel } from '../../../src/index';
import type { OnApplicationShutdown } from '@nestjs/common';

interface Provider {
  provide: unknown;
  useValue?: unknown;
  useFactory?: (...deps: unknown[]) => unknown;
  inject?: unknown[];
}

function providerOf(module: ReturnType<typeof ArkModule.forRoot>) {
  return (module.providers as Provider[])[0];
}

/** Build the providers of one application, as the Nest container does. */
function boot(module: ReturnType<typeof ArkModule.forRoot>, override?: { kernel: unknown }) {
  const instances = new Map<unknown, unknown>();
  for (const declared of module.providers as Provider[]) {
    // As `overrideProvider(ARK_KERNEL).useValue(...)` does.
    const provider =
      override && declared.provide === ARK_KERNEL
        ? { provide: ARK_KERNEL, useValue: override.kernel }
        : declared;
    const deps = (provider.inject ?? []).map((token) => instances.get(token));
    instances.set(
      provider.provide,
      provider.useFactory ? provider.useFactory(...deps) : provider.useValue
    );
  }
  return {
    kernel: instances.get(ARK_KERNEL) as ArkKernel,
    async close() {
      for (const instance of instances.values()) {
        await (instance as Partial<OnApplicationShutdown> | undefined)?.onApplicationShutdown?.();
      }
    },
  };
}

describe('ArkModule (NestJS adapter)', () => {
  it('forRoot() creates a strict kernel and exposes it globally under ARK_KERNEL', () => {
    const module = ArkModule.forRoot();
    expect(module.module).toBe(ArkModule);
    expect(module.global).toBe(true);
    expect(module.exports).toEqual([ARK_KERNEL]);

    const provider = providerOf(module);
    expect(provider.provide).toBe(ARK_KERNEL);
    const { kernel } = boot(module);
    expect(typeof kernel.manifest).toBe('function');
    expect(kernel.registry).toBeDefined();
  });

  it('forRoot(kernel) reuses an existing kernel instance', () => {
    const kernel = createArkKernel();
    const module = ArkModule.forRoot(kernel);
    expect(providerOf(module).useValue).toBe(kernel);
  });

  it('forRoot(options) passes kernel options through', () => {
    const module = ArkModule.forRoot({ instanceId: 'test-instance' });
    const { kernel } = boot(module);
    expect(kernel.instanceId).toBe('test-instance');
  });

  it('disposes the kernel that it created at application shutdown, one per application', async () => {
    let released = 0;
    const module = ArkModule.forRoot({
      broker: { send: () => undefined, onInbound: () => () => void (released += 1) },
    });
    const first = boot(module);
    const second = boot(module);
    expect(second.kernel).not.toBe(first.kernel);
    await first.close();
    expect(released).toBe(1);
    await expect(first.kernel.startInspector()).rejects.toThrow('disposed');
    second.kernel.workflowEngine.register({ name: 'W', steps: [] });
    expect((await second.kernel.workflowEngine.start('W', {})).status).toBe('completed');
    await second.close();
    expect(released).toBe(2);
  });

  it('never disposes a kernel that the application passed in', async () => {
    let released = 0;
    const kernel = createArkKernel({
      broker: { send: () => undefined, onInbound: () => () => void (released += 1) },
    });
    await boot(ArkModule.forRoot(kernel)).close();
    await boot(ArkModule.forRootAsync({ useFactory: () => kernel })).close();
    expect(released).toBe(0);
    await kernel.dispose();
    expect(released).toBe(1);
  });

  it('does not touch a kernel that replaces ARK_KERNEL', async () => {
    for (const mock of [{ publisher: () => undefined }, undefined, null]) {
      await expect(boot(ArkModule.forRoot(), { kernel: mock }).close()).resolves.toBeUndefined();
    }
    const own = createArkKernel();
    await boot(ArkModule.forRoot(), { kernel: own }).close();
    own.workflowEngine.register({ name: 'W', steps: [{ name: 'a', execute: () => undefined }] });
    expect((await own.workflowEngine.start('W', {})).status).toBe('completed');
    await own.dispose();
  });

  it('waits for running work, and an event of a later shutdown hook reaches its handler', async () => {
    const app = boot(ArkModule.forRoot({ strict: false }));
    const { eventBus, registry, workflowEngine } = app.kernel;
    const Ship = registry.define<'Domain.Ship', object>('Domain.Ship');
    let shipped = 0;
    eventBus.subscribe(Ship, () => void (shipped += 1));
    workflowEngine.register({
      name: 'W',
      steps: [
        {
          name: 'a',
          execute: async (_payload, bus) => {
            await new Promise((resolve) => setTimeout(resolve, 20));
            await bus.publish(Ship, {});
          },
        },
      ],
    });
    const run = workflowEngine.start('W', {});
    await new Promise((resolve) => setTimeout(resolve, 5));
    await app.close();
    expect(shipped).toBe(1);
    expect((await run).status).toBe('completed');
    // NestJS 9 and 10 run the hooks of the application after the hook of a global module.
    await eventBus.publish(Ship, {});
    expect(shipped).toBe(2);
    await app.kernel.dispose();
    await eventBus.publish(Ship, {});
    expect(shipped).toBe(2);
  });

  it('forRootAsync wires the factory and inject list', () => {
    const kernel = createArkKernel();
    const module = ArkModule.forRootAsync({
      useFactory: () => kernel,
      inject: ['SOME_DEP'],
    });
    const provider = (module.providers as Array<{
      provide: unknown;
      useFactory: () => unknown;
      inject: unknown[];
    }>)[0];
    expect(provider.provide).toBe(ARK_KERNEL);
    expect(provider.useFactory()).toBe(kernel);
    expect(provider.inject).toEqual(['SOME_DEP']);
  });

  it('InjectArk() returns a parameter decorator', () => {
    expect(typeof InjectArk()).toBe('function');
  });
});
