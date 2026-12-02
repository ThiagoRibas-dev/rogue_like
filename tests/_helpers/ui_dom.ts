/**
 * @file Shared DOM & KeyboardEvent harness helpers for UI/input tests (`Rule #23`).
 */

/** Constructs a synthetic KeyboardEvent mock tracking `defaultPrevented` for keymap and modal tests. */
export function makeKeyEvent(
  key: string,
  options: {
    readonly code?: string | undefined;
    readonly shiftKey?: boolean | undefined;
    readonly ctrlKey?: boolean | undefined;
    readonly altKey?: boolean | undefined;
    readonly metaKey?: boolean | undefined;
    readonly target?: EventTarget | null | undefined;
  } = {}
): KeyboardEvent & { readonly defaultPrevented: boolean } {
  let prevented = false;
  return {
    key,
    code: options.code ?? '',
    shiftKey: options.shiftKey ?? false,
    ctrlKey: options.ctrlKey ?? false,
    altKey: options.altKey ?? false,
    metaKey: options.metaKey ?? false,
    target: options.target ?? null,
    preventDefault: (): void => {
      prevented = true;
    },
    get defaultPrevented(): boolean {
      return prevented;
    }
  } as unknown as KeyboardEvent & { readonly defaultPrevented: boolean };
}

/** Default maximum duration (ms) for deterministic test condition polling. */
const DEFAULT_WAIT_TIMEOUT_MS = 1500;

/** Default polling cadence (ms) for deterministic test condition checks. */
const DEFAULT_WAIT_INTERVAL_MS = 5;

/**
 * Polls `predicate` until it returns `true` or `timeoutMs` elapses.
 * Eliminates brittle fixed `setTimeout` races under parallel worker CPU contention
 * while resolving faster than fixed sleeps when effects settle immediately.
 *
 * @param predicate Condition to wait for.
 * @param options Optional timeout and poll interval overrides.
 * @returns Resolves once `predicate()` is true or timeout expires.
 */
export async function waitForCondition(
  predicate: () => boolean,
  options: { readonly timeoutMs?: number; readonly intervalMs?: number } = {}
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? DEFAULT_WAIT_INTERVAL_MS;
  const deadline = performance.now() + timeoutMs;

  while (!predicate() && performance.now() < deadline) {
    await new Promise<void>((resolve) => setTimeout(resolve, intervalMs));
  }
}
