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
