import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { Button } from './Button.tsx';

/** Action or divider entry rendered inside `<MenuDropdown />`. */
export type MenuDropdownItem =
  | { readonly kind: 'divider'; readonly id: string }
  | {
      readonly kind: 'action';
      readonly id: string;
      readonly label: string;
      readonly icon?: string | undefined;
      readonly shortcut?: ComponentChildren;
      readonly danger?: boolean | undefined;
      readonly disabled?: boolean | undefined;
      readonly onSelect: () => void;
    };

/** Props for `<MenuDropdown />`. */
export interface MenuDropdownProps {
  /** Visible trigger button text. */
  readonly label: string;
  /** Optional accessible label override for the trigger button. */
  readonly ariaLabel?: string | undefined;
  /** Ordered list of actions and dividers. */
  readonly items: ReadonlyArray<MenuDropdownItem>;
  /** Optional custom content rendered at the top of the menu (e.g., Base Campaign selector). */
  readonly headerContent?: ComponentChildren;
  /** Horizontal popover alignment relative to the trigger button. */
  readonly align?: 'start' | 'end' | undefined;
  /** Optional trigger button size. */
  readonly size?: 'sm' | 'md' | undefined;
}

/**
 * Accessible single-level dropdown action menu supporting Escape and outside-click dismissal.
 */
export function MenuDropdown({
  label,
  ariaLabel,
  items,
  headerContent,
  align = 'start',
  size = 'sm'
}: MenuDropdownProps): JSX.Element {
  const [open, setOpen] = useState<boolean>(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (ev: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={`ui-menu-dropdown ui-menu-dropdown--${align}`}>
      <Button size={size} variant="secondary" ariaLabel={ariaLabel ?? label} onClick={() => setOpen((prev) => !prev)}>
        {`${label} ▾`}
      </Button>
      {open ? (
        <div id={menuId} role="menu" className="ui-menu-dropdown__panel" aria-label={ariaLabel ?? label}>
          {headerContent ? <div className="ui-menu-dropdown__header">{headerContent}</div> : null}
          {items.map((item) => {
            if (item.kind === 'divider') {
              return <div key={item.id} role="separator" className="ui-menu-dropdown__divider" />;
            }
            const classes = [
              'ui-menu-dropdown__item',
              item.danger ? 'is-danger' : '',
              item.disabled ? 'is-disabled' : ''
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                className={classes}
                onClick={() => {
                  if (item.disabled) return;
                  setOpen(false);
                  item.onSelect();
                }}
              >
                <span className="ui-menu-dropdown__item-main">
                  {item.icon ? <span aria-hidden="true">{item.icon}</span> : null}
                  <span>{item.label}</span>
                </span>
                {item.shortcut ? <span className="ui-menu-dropdown__shortcut">{item.shortcut}</span> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
