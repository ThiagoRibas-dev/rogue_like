import type { JSX } from 'preact';
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';
import { scoreFuzzyTextMatch } from '../../../utils/fuzzy_match.ts';
import type { SelectOption } from './FormControls.tsx';

/** Threshold at which schema reference selects automatically upgrade to `<SearchableCombobox />`. */
export const COMBOBOX_AUTO_UPGRADE_THRESHOLD = 20;

/** Maximum visible ranked options rendered inside the open combobox dropdown list. */
export const MAX_COMBOBOX_VISIBLE_OPTIONS = 80;

/** Props for `<SearchableCombobox />`. */
export interface SearchableComboboxProps {
  /** Currently selected option value. */
  readonly value: string;
  /** Full candidate option list. */
  readonly options: ReadonlyArray<SelectOption>;
  /** Invoked when the user selects an option (or commits a custom value when `allowCustomValue` is true). */
  readonly onChange: (value: string) => void;
  /** Accessible label for the combobox button and search input. */
  readonly ariaLabel: string;
  /** Optional placeholder shown inside the search input. */
  readonly placeholder?: string | undefined;
  /** Disables user interaction when true. */
  readonly disabled?: boolean | undefined;
  /** Allows committing typed text that is not already in `options`. */
  readonly allowCustomValue?: boolean | undefined;
  /** Optional extra CSS class name. */
  readonly className?: string | undefined;
  /** Optional leading icon/thumbnail renderer shown in both the trigger and option rows. */
  readonly renderOptionLeading?: ((option: SelectOption) => JSX.Element | null) | undefined;
}

/**
 * Filters and ranks combobox options using canonical `scoreFuzzyTextMatch`.
 * Preserves input order when the query is blank.
 *
 * @param options Source option list.
 * @param query User search query.
 * @returns Ranked matching options.
 */
export function filterAndRankComboboxOptions(
  options: ReadonlyArray<SelectOption>,
  query: string
): ReadonlyArray<SelectOption> {
  const trimmed = query.trim();
  if (!trimmed) return options;

  const scored: Array<{ readonly opt: SelectOption; readonly score: number; readonly index: number }> = [];
  for (let i = 0; i < options.length; i++) {
    const opt = options[i]!;
    const labelScore = scoreFuzzyTextMatch(trimmed, opt.label);
    const valueScore = opt.value !== opt.label ? scoreFuzzyTextMatch(trimmed, opt.value) : null;
    const bestScore =
      labelScore !== null && valueScore !== null ? Math.max(labelScore, valueScore) : (labelScore ?? valueScore);
    if (bestScore !== null) {
      scored.push({ opt, score: bestScore, index: i });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.opt.label.length !== b.opt.label.length) return a.opt.label.length - b.opt.label.length;
    return a.index - b.index;
  });

  return scored.map((entry) => entry.opt);
}

/**
 * Controlled accessible searchable combobox powered by `scoreFuzzyTextMatch`.
 * Supports keyboard navigation (`ArrowDown`/`ArrowUp`/`Home`/`End`/`Enter`/`Escape`),
 * outside-click dismissal, optional custom value entry, and leading thumbnail slots.
 */
export function SearchableCombobox({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = 'Type to filter...',
  disabled = false,
  allowCustomValue = false,
  className,
  renderOptionLeading
}: SearchableComboboxProps): JSX.Element {
  const [open, setOpen] = useState<boolean>(false);
  const [query, setQuery] = useState<string>('');
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listboxId = useId();

  const selectedOption = useMemo<SelectOption>(
    () =>
      options.find((opt) => opt.value === value) ?? {
        value,
        label: value ? `${value}` : '— Select —'
      },
    [options, value]
  );

  const rankedOptions = useMemo(() => filterAndRankComboboxOptions(options, query), [options, query]);
  const visibleOptions = useMemo(() => rankedOptions.slice(0, MAX_COMBOBOX_VISIBLE_OPTIONS), [rankedOptions]);
  const clampedActive = visibleOptions.length > 0 ? Math.min(activeIndex, visibleOptions.length - 1) : 0;

  useEffect(() => {
    if (!open) return;
    searchInputRef.current?.focus();

    const handlePointerDown = (ev: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  const closeMenu = (restoreFocus = false): void => {
    setOpen(false);
    setQuery('');
    setActiveIndex(0);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  };

  const commitOption = (nextVal: string): void => {
    onChange(nextVal);
    closeMenu(true);
  };

  const trimmedQuery = query.trim();
  const canCommitCustom =
    allowCustomValue && trimmedQuery.length > 0 && !options.some((opt) => opt.value === trimmedQuery);

  const handleKeyDown = (ev: KeyboardEvent): void => {
    if (!open) {
      if (ev.key === 'ArrowDown' || ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (ev.key === 'Escape') {
      ev.preventDefault();
      closeMenu(true);
      return;
    }
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      setActiveIndex((prev) => (visibleOptions.length === 0 ? 0 : (prev + 1) % visibleOptions.length));
      return;
    }
    if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      setActiveIndex((prev) =>
        visibleOptions.length === 0 ? 0 : (prev - 1 + visibleOptions.length) % visibleOptions.length
      );
      return;
    }
    if (ev.key === 'Home') {
      ev.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (ev.key === 'End') {
      ev.preventDefault();
      setActiveIndex(Math.max(0, visibleOptions.length - 1));
      return;
    }
    if (ev.key === 'Enter') {
      ev.preventDefault();
      const chosen = visibleOptions[clampedActive];
      if (chosen && !chosen.disabled) {
        commitOption(chosen.value);
      } else if (canCommitCustom) {
        commitOption(trimmedQuery);
      }
    }
  };

  const rootClass = className ? `ui-combobox ${className}` : 'ui-combobox';

  return (
    <div ref={containerRef} className={rootClass} data-combobox-field={ariaLabel}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-haspopup="listbox"
        disabled={disabled}
        className="ui-select ui-combobox__trigger"
        onClick={() => {
          if (disabled) return;
          if (open) {
            closeMenu();
          } else {
            setQuery('');
            const currentIdx = options.findIndex((o) => o.value === value);
            setActiveIndex(currentIdx >= 0 && currentIdx < MAX_COMBOBOX_VISIBLE_OPTIONS ? currentIdx : 0);
            setOpen(true);
          }
        }}
        onKeyDown={handleKeyDown}
      >
        <span className="ui-combobox__value">
          {renderOptionLeading ? renderOptionLeading(selectedOption) : null}
          <span className="ui-combobox__label">{selectedOption.label}</span>
        </span>
        <span className="ui-combobox__caret" aria-hidden="true">
          ▾
        </span>
      </button>

      {open ? (
        <div className="ui-combobox__popover">
          <input
            ref={searchInputRef}
            type="search"
            className="ui-input ui-combobox__search"
            aria-label={`Search ${ariaLabel}`}
            placeholder={placeholder}
            value={query}
            onInput={(e) => {
              setQuery((e.target as HTMLInputElement).value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
          />
          <div id={listboxId} role="listbox" className="ui-combobox__list" aria-label={`${ariaLabel} options`}>
            {visibleOptions.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isActive = idx === clampedActive;
              const itemClasses = [
                'ui-combobox__option',
                isSelected ? 'is-selected' : '',
                isActive ? 'is-active' : '',
                opt.disabled ? 'is-disabled' : ''
              ]
                .filter(Boolean)
                .join(' ');
              return (
                <button
                  key={`${opt.value}_${idx}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={opt.disabled}
                  className={itemClasses}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    if (!opt.disabled) commitOption(opt.value);
                  }}
                >
                  {renderOptionLeading ? renderOptionLeading(opt) : null}
                  <span className="ui-combobox__option-label">{opt.label}</span>
                  {opt.value && opt.label !== opt.value ? (
                    <span className="ui-combobox__option-id">{opt.value}</span>
                  ) : null}
                </button>
              );
            })}
            {canCommitCustom ? (
              <button
                type="button"
                role="option"
                aria-selected={false}
                className="ui-combobox__option ui-combobox__option--custom"
                onClick={() => commitOption(trimmedQuery)}
              >
                <span className="ui-combobox__option-label">{`Use custom: "${trimmedQuery}"`}</span>
              </button>
            ) : null}
            {visibleOptions.length === 0 && !canCommitCustom ? (
              <div className="ui-combobox__empty">No matches for "{query}"</div>
            ) : null}
          </div>
          {rankedOptions.length > visibleOptions.length ? (
            <div className="ui-combobox__footer">
              {`Showing ${visibleOptions.length} of ${rankedOptions.length} — type to filter`}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
