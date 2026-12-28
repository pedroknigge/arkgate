/**
 * NestJS adapter for the ArkRun kernel (`arkgate/nestjs`).
 *
 * ```ts
 * import { ArkModule, InjectArk } from 'arkgate/nestjs';
 * import type { ArkKernel } from 'arkgate/runtime';
 *
 * @Module({ imports: [ArkModule.forRoot()] })
 * export class AppModule {}
 *
 * @Injectable()
 * export class PlaceOrderService {
 *   constructor(@InjectArk() private readonly ark: ArkKernel) {}
 * }
 * ```
 *
 * `@nestjs/common` is an optional peer dependency: this entry point is only
 * loaded when you import `arkgate/nestjs`. `@arkgate/runtime/nestjs` is deprecated.
 */
import { Inject, Module } from '@nestjs/common';
import type {
  DynamicModule,
  InjectionToken,
  OnApplicationShutdown,
  OptionalFactoryDependency,
} from '@nestjs/common';
import { createDrainableArkKernel } from '../kernel/runtime/createArkKernel';
import type { ArkKernel } from '../kernel/runtime/types';
import type { CreateArkKernelOptions } from '../kernel/runtime/types';

/** Injection token for the Ark kernel instance. */
export const ARK_KERNEL = Symbol('ARK_KERNEL');

const ARK_KERNEL_SHUTDOWN = Symbol('ARK_KERNEL_SHUTDOWN');

/** The kernels that this module made. A provider that replaces ARK_KERNEL is not here. */
const ownedKernels = new WeakMap<ArkKernel, () => Promise<void>>();

function createOwnedKernel(options?: CreateArkKernelOptions): ArkKernel {
  const { kernel, drain } = createDrainableArkKernel(options);
  ownedKernels.set(kernel, drain);
  return kernel;
}

/** Constructor-parameter decorator that injects the Ark kernel. */
export const InjectArk = (): ParameterDecorator => Inject(ARK_KERNEL);

export interface ArkModuleAsyncOptions {
  /** Factory that builds (or resolves) the kernel; supports Nest DI via `inject`. */
  useFactory: (...deps: never[]) => ArkKernel | Promise<ArkKernel>;
  inject?: Array<InjectionToken | OptionalFactoryDependency>;
}

@Module({})
export class ArkModule {
  /**
   * Registers a global Ark kernel. Pass options to create one strict kernel for each
   * application; the module shuts that kernel down at application shutdown
   * (`app.close()`, or a signal after `app.enableShutdownHooks()`) and waits for its
   * running work, at most `disposeTimeoutMs`. Pass an existing kernel to share it, or
   * replace `ARK_KERNEL` in a test; you own that kernel, so call `kernel.dispose()`
   * yourself.
   */
  static forRoot(kernelOrOptions?: ArkKernel | CreateArkKernelOptions): DynamicModule {
    if (kernelOrOptions && 'registry' in kernelOrOptions) {
      return {
        module: ArkModule,
        global: true,
        providers: [{ provide: ARK_KERNEL, useValue: kernelOrOptions }],
        exports: [ARK_KERNEL],
      };
    }
    return {
      module: ArkModule,
      global: true,
      providers: [
        // A factory, not a value: two applications built from one module class must
        // not share a kernel that the first shutdown disposes.
        { provide: ARK_KERNEL, useFactory: () => createOwnedKernel(kernelOrOptions) },
        {
          provide: ARK_KERNEL_SHUTDOWN,
          useFactory: (kernel: ArkKernel): OnApplicationShutdown => ({
            // NestJS 9 and 10 run this hook before the hooks of the application, and an
            // event that those hooks publish must reach its handlers. So the bus keeps
            // its subscriptions, and the kernel goes away with the application.
            onApplicationShutdown: () => ownedKernels.get(kernel)?.(),
          }),
          inject: [ARK_KERNEL],
        },
      ],
      exports: [ARK_KERNEL],
    };
  }

  /** The kernel comes from your factory, so the module never disposes it. */
  static forRootAsync(options: ArkModuleAsyncOptions): DynamicModule {
    return {
      module: ArkModule,
      global: true,
      providers: [
        {
          provide: ARK_KERNEL,
          useFactory: options.useFactory,
          inject: options.inject ?? [],
        },
      ],
      exports: [ARK_KERNEL],
    };
  }
}

export type { ArkKernel, CreateArkKernelOptions };
