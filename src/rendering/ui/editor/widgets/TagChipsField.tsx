import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import {
  CONSOLE_CREATURE_TYPE_TAG,
  CONSOLE_EFFECT_TAG,
  CONSOLE_LANG_TAG,
  CONSOLE_SUBTYPE_TAG,
  CONSOLE_TRAIT_TAG
} from '../../../../constants/protocol_keys.constants.ts';
import type { CampaignData } from '../../../../types/campaign.types.ts';
import { scoreFuzzyTextMatch } from '../../../../utils/fuzzy_match.ts';
import { FormField, type SelectOption } from '../../primitives/FormControls.tsx';

/** Props for `<TagChipsField />`. */
export interface TagChipsFieldProps {
  readonly label: string;
  readonly value: ReadonlyArray<string>;
  readonly doc: CampaignData;
  readonly extraOptions?: ReadonlyArray<SelectOption> | undefined;
  readonly hint?: string | undefined;
  readonly error?: string | null | undefined;
  readonly onChange: (next: string[]) => void;
}

interface TagSuggestion {
  readonly tag: string;
  readonly detail: string;
}

const PROTOCOL_TAG_SUGGESTIONS: ReadonlyArray<TagSuggestion> = [
  ...Object.values(CONSOLE_TRAIT_TAG).map((tag) => ({ tag, detail: 'protocol · trait' })),
  ...Object.values(CONSOLE_CREATURE_TYPE_TAG).map((tag) => ({ tag, detail: 'protocol · creature type' })),
  ...Object.values(CONSOLE_SUBTYPE_TAG).map((tag) => ({ tag, detail: 'protocol · subtype' })),
  { tag: CONSOLE_LANG_TAG.SpeakAll, detail: 'protocol · language' },
  { tag: CONSOLE_LANG_TAG.ComprehendAll, detail: 'protocol · language' },
  ...Object.values(CONSOLE_EFFECT_TAG).map((tag) => ({ tag, detail: 'protocol · effect' }))
];

const MAX_VISIBLE_SUGGESTIONS = 8;

/**
 * Searchable autocomplete tag chip editor combining `tagRegistry` entries and canonical
 * Tier 1 protocol-key tags with fuzzy matching via `scoreFuzzyTextMatch`.
 */
export function TagChipsField({
  label,
  value,
  doc,
  extraOptions,
  hint,
  error,
  onChange
}: TagChipsFieldProps): JSX.Element {
  const [query, setQuery] = useState<string>('');
  const [open, setOpen] = useState<boolean>(false);

  const selectedSet = useMemo(() => new Set(value), [value]);

  const allSuggestions = useMemo<ReadonlyArray<TagSuggestion>>(() => {
    const byTag = new Map<string, TagSuggestion>();
    for (const [tag, def] of Object.entries(doc.tagRegistry ?? {})) {
      byTag.set(tag, { tag, detail: def.category ? `registry · ${def.category}` : 'registry' });
    }
    for (const opt of extraOptions ?? []) {
      if (!byTag.has(opt.value)) {
        byTag.set(opt.value, { tag: opt.value, detail: opt.label });
      }
    }
    for (const proto of PROTOCOL_TAG_SUGGESTIONS) {
      if (!byTag.has(proto.tag)) {
        byTag.set(proto.tag, proto);
      }
    }
    return Array.from(byTag.values()).sort((a, b) => a.tag.localeCompare(b.tag));
  }, [doc.tagRegistry, extraOptions]);

  const filteredSuggestions = useMemo<ReadonlyArray<TagSuggestion>>(() => {
    const trimmed = query.trim();
    const available = allSuggestions.filter((s) => !selectedSet.has(s.tag));
    if (!trimmed) return available.slice(0, MAX_VISIBLE_SUGGESTIONS);

    const scored: Array<{ readonly suggestion: TagSuggestion; readonly score: number }> = [];
    for (const s of available) {
      const score = scoreFuzzyTextMatch(trimmed, `${s.tag} ${s.detail}`);
      if (score !== null) {
        scored.push({ suggestion: s, score });
      }
    }
    scored.sort((a, b) => b.score - a.score || a.suggestion.tag.localeCompare(b.suggestion.tag));
    return scored.slice(0, MAX_VISIBLE_SUGGESTIONS).map((item) => item.suggestion);
  }, [allSuggestions, query, selectedSet]);

  const addTag = (rawTag: string): void => {
    const clean = rawTag.trim();
    if (!clean || selectedSet.has(clean)) {
      setQuery('');
      return;
    }
    onChange([...value, clean]);
    setQuery('');
  };

  const removeTag = (tag: string): void => {
    onChange(value.filter((v) => v !== tag));
  };

  return (
    <FormField label={label} hint={hint} error={error}>
      <div className="ui-editor-tag-chips" data-widget="tag-chips">
        <div className="ui-editor-tag-chips__list">
          {value.map((tag) => (
            <span key={tag} className="ui-editor-tag-chip" data-tag-chip={tag}>
              <span>{tag}</span>
              <button
                type="button"
                className="ui-editor-tag-chip__remove"
                aria-label={`Remove tag ${tag}`}
                onClick={() => removeTag(tag)}
              >
                ✕
              </button>
            </span>
          ))}
          <input
            type="text"
            className="ui-editor-tag-chips__input"
            value={query}
            placeholder={value.length === 0 ? 'Search or add tag…' : 'Add tag…'}
            aria-label={`${label} tag search`}
            onFocus={() => setOpen(true)}
            onBlur={() => {
              // Defer closing slightly so mousedown/click on suggestion executes cleanly
              if (typeof setTimeout === 'function') {
                setTimeout(() => setOpen(false), 120);
              } else {
                setOpen(false);
              }
            }}
            onInput={(e) => {
              setQuery((e.target as HTMLInputElement).value);
              setOpen(true);
            }}
            onKeyDown={(e) => {
              const liveValue = (e.currentTarget as HTMLInputElement).value;
              if (e.key === 'Enter') {
                e.preventDefault();
                const trimmed = liveValue.trim();
                if (!trimmed) return;
                const exact = filteredSuggestions.find((s) => s.tag.toLowerCase() === trimmed.toLowerCase());
                addTag(exact?.tag ?? (liveValue === query ? filteredSuggestions[0]?.tag : undefined) ?? trimmed);
              } else if (e.key === 'Backspace' && liveValue.length === 0 && value.length > 0) {
                const last = value[value.length - 1];
                if (last) removeTag(last);
              } else if (e.key === 'Escape') {
                setOpen(false);
              }
            }}
          />
        </div>

        {open && (filteredSuggestions.length > 0 || query.trim().length > 0) ? (
          <div className="ui-editor-tag-chips__dropdown" role="listbox" aria-label={`${label} tag suggestions`}>
            {filteredSuggestions.map((s) => (
              <button
                key={s.tag}
                type="button"
                role="option"
                className="ui-editor-tag-chips__option"
                onMouseDown={(e) => {
                  e.preventDefault();
                  addTag(s.tag);
                }}
              >
                <span className="ui-editor-tag-chips__option-tag">{s.tag}</span>
                <span className="ui-editor-tag-chips__option-detail">{s.detail}</span>
              </button>
            ))}
            {query.trim().length > 0 &&
            !selectedSet.has(query.trim()) &&
            !filteredSuggestions.some((s) => s.tag === query.trim()) ? (
              <button
                type="button"
                role="option"
                className="ui-editor-tag-chips__option ui-editor-tag-chips__option--custom"
                onMouseDown={(e) => {
                  e.preventDefault();
                  addTag(query.trim());
                }}
              >
                <span className="ui-editor-tag-chips__option-tag">+ Add custom tag "{query.trim()}"</span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </FormField>
  );
}
