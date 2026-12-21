import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { buildValidationQuickFixes } from '../../../editor/validation_quick_fixes.ts';
import { Button, IconButton } from '../primitives/Button.tsx';
import { TextInput } from '../primitives/FormControls.tsx';
import { toastService } from '../primitives/dialog_service.ts';
import { dedupeValidationDiagnostics, editorStore, useEditorSelector } from './editor_store.ts';

type SeverityFilter = 'all' | 'error' | 'warning';

/**
 * Collapsible bottom validation diagnostics dock listing shallow schema errors and deep audit findings,
 * with severity filters, text search, click-to-jump navigation, and one-click undoable Quick Fixes.
 */
export function ValidationDock(): JSX.Element | null {
  const isOpen = useEditorSelector((s) => s.validationDockOpen);
  const controller = useEditorSelector((s) => s.controller);
  const errors = useEditorSelector((s) => s.errors);
  const deepReport = useEditorSelector((s) => s.deepReport);
  const isValidatingDeep = useEditorSelector((s) => s.isValidatingDeep);
  const isRunningFuzzer = useEditorSelector((s) => s.isRunningFuzzer);
  const docVersion = useEditorSelector((s) => s.documentVersion);
  void docVersion;

  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');

  if (!isOpen) return null;

  const allIssues = dedupeValidationDiagnostics(errors, deepReport);
  const errorCount = allIssues.filter((i) => i.severity === 'error').length;
  const warningCount = allIssues.filter((i) => i.severity === 'warning').length;
  const lowerTerm = searchTerm.trim().toLowerCase();

  const filteredIssues = allIssues.filter((issue) => {
    if (severityFilter !== 'all' && issue.severity !== severityFilter) return false;
    if (!lowerTerm) return true;
    return issue.path.toLowerCase().includes(lowerTerm) || issue.message.toLowerCase().includes(lowerTerm);
  });

  const doc = controller?.getDocument();

  return (
    <section className="ui-editor-validation-dock" aria-label="Campaign Validation Diagnostics">
      <div className="ui-editor-validation-dock__header">
        <div className="ui-editor-row">
          <strong className="ui-tabular">
            Problems · {errorCount} Error{errorCount === 1 ? '' : 's'} · {warningCount} Warning
            {warningCount === 1 ? '' : 's'}
          </strong>
          {isRunningFuzzer ? (
            <span className="ui-editor-muted">Running Fuzzer QA...</span>
          ) : isValidatingDeep ? (
            <span className="ui-editor-muted">Checking references...</span>
          ) : null}
          <div className="ui-editor-segmented" role="tablist" aria-label="Filter problems by severity">
            <button
              type="button"
              role="tab"
              aria-selected={severityFilter === 'all'}
              className={`ui-editor-segmented__btn${severityFilter === 'all' ? ' is-active' : ''}`}
              onClick={() => setSeverityFilter('all')}
            >
              All ({allIssues.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={severityFilter === 'error'}
              className={`ui-editor-segmented__btn${severityFilter === 'error' ? ' is-active' : ''}`}
              onClick={() => setSeverityFilter('error')}
            >
              Errors ({errorCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={severityFilter === 'warning'}
              className={`ui-editor-segmented__btn${severityFilter === 'warning' ? ' is-active' : ''}`}
              onClick={() => setSeverityFilter('warning')}
            >
              Warnings ({warningCount})
            </button>
          </div>
        </div>
        <div className="ui-editor-row">
          <TextInput
            type="search"
            value={searchTerm}
            placeholder="Filter path or message..."
            ariaLabel="Filter validation problems"
            className="ui-editor-validation-dock__search"
            onInput={setSearchTerm}
          />
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              const ctrl = editorStore.getSnapshot().controller;
              if (ctrl) void editorStore.runDeepValidation(ctrl.getDocument(), ctrl);
            }}
          >
            Re-run Check
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={isRunningFuzzer}
            onClick={() => {
              const ctrl = editorStore.getSnapshot().controller;
              if (!ctrl) return;
              void editorStore.runFuzzerQA(ctrl).then((errs) => {
                toastService.push(
                  errs.length === 0
                    ? 'Fuzzer QA passed (0 failures).'
                    : `Fuzzer QA found ${errs.length} issue${errs.length === 1 ? '' : 's'}.`,
                  errs.length === 0 ? 'success' : 'danger'
                );
              });
            }}
          >
            Run Fuzzer QA
          </Button>
          <IconButton ariaLabel="Close validation dock" onClick={() => editorStore.setValidationDockOpen(false)}>
            ✕
          </IconButton>
        </div>
      </div>

      {filteredIssues.length === 0 ? (
        <div className="ui-editor-muted">
          {allIssues.length === 0
            ? 'No validation errors or warnings detected.'
            : 'No validation problems match the current filter.'}
        </div>
      ) : (
        <ul className="ui-editor-validation-dock__list">
          {filteredIssues.map((issue, idx) => {
            const quickFixes = doc ? buildValidationQuickFixes(doc, issue) : [];
            return (
              <li key={`${issue.path}_${idx}`} className="ui-editor-validation-dock__row">
                <button
                  type="button"
                  className={`ui-editor-validation-dock__btn is-${issue.severity}`}
                  onClick={() => editorStore.navigateToPath(issue.path)}
                >
                  <span className={`ui-editor-severity-label is-${issue.severity}`}>
                    {issue.severity.toUpperCase()}
                  </span>
                  <span className="ui-editor-validation-dock__path ui-tabular">{issue.path || '/'}</span>
                  <span className="ui-editor-validation-dock__msg">{issue.message}</span>
                  {issue.fixSuggestion ? (
                    <span className="ui-editor-validation-dock__fix">{issue.fixSuggestion}</span>
                  ) : null}
                </button>
                {controller && quickFixes.length > 0 ? (
                  <div className="ui-editor-validation-dock__quick-fixes">
                    {quickFixes.map((fix) => (
                      <Button
                        key={fix.id}
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          controller.applyOperations([...fix.ops], false);
                          toastService.push(`Applied fix: ${fix.label}`, 'success');
                        }}
                      >
                        Apply: {fix.label}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
