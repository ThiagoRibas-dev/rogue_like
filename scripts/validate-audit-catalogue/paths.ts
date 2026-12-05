/**
 * Shared repository and audit-workspace paths for catalogue validation modules.
 */

import { join } from 'node:path';
import { REPOSITORY_ROOT as auditRepositoryRoot } from '../audit-dnd35e-corpus/source_inventory.ts';

/** Repository root used by catalogue validation. */
export const REPOSITORY_ROOT = auditRepositoryRoot;

/** Root directory of the deterministic D&D 3.5e corpus audit workspace. */
export const AUDIT_ROOT = join(REPOSITORY_ROOT, 'docs/dnd35e/corpus/catalogue/audit');
