import { computeMaxLearnableManeuverLevel } from '../../../../rulesets/dnd35e/combat/initiator.ts';
import { parseParameterizedFeatId } from '../../../../rulesets/dnd35e/effect_bundle.ts';
import { evaluatePrerequisiteAST, type PrerequisiteEvalContext } from '../../../../rulesets/dnd35e/prerequisites.ts';
import type {
  DnD35ClassDefinition,
  DnD35ManeuverDefinition,
  DnD35MartialDiscipline,
  DnD35SystemContent
} from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import { scoreFuzzyTextMatch } from '../../../../utils/fuzzy_match.ts';
import { ALL_MARTIAL_DISCIPLINES } from './DnD35eManeuverRowAndInspector.tsx';
import type { FeatManeuverGrantEntry } from './DnD35eManeuverSubpanes.tsx';

/** Derived maneuver/stance catalog, filters, and prerequisite evaluator for `<DnD35eSharedManeuversStep />`. */
export function buildManeuverCatalogState(params: {
  readonly sys: DnD35SystemContent;
  readonly classDef: DnD35ClassDefinition | undefined;
  readonly initiatorLevel: number;
  readonly priorKnownManeuvers: ReadonlyArray<string>;
  readonly selectedManeuvers: ReadonlyArray<string>;
  readonly selectedStances: ReadonlyArray<string>;
  readonly selectedFeats: ReadonlyArray<string> | undefined;
  readonly disciplineFilter: string;
  readonly searchQuery: string;
  readonly inspectedId: string;
  readonly buildPrereqContext: (
    accumulatedManeuvers: ReadonlyArray<string>,
    accumulatedStances: ReadonlyArray<string>
  ) => PrerequisiteEvalContext;
}): {
  readonly maxLearnLvl: number;
  readonly featEntries: ReadonlyArray<FeatManeuverGrantEntry>;
  readonly hasFeatManeuverGrants: boolean;
  readonly hasFeatStanceGrants: boolean;
  readonly allowedDisciplines: ReadonlyArray<DnD35MartialDiscipline>;
  readonly stanceCandidates: ReadonlyArray<DnD35ManeuverDefinition>;
  readonly maneuverCandidates: ReadonlyArray<DnD35ManeuverDefinition>;
  readonly resolvedInspected: DnD35ManeuverDefinition | undefined;
  readonly evaluateCandidatePrereqs: (candidate: DnD35ManeuverDefinition) => boolean;
  readonly eligibleSwapReplacements: ReadonlyArray<DnD35ManeuverDefinition>;
  readonly featTargetIds: ReadonlySet<string>;
} {
  const {
    sys,
    classDef,
    initiatorLevel,
    priorKnownManeuvers,
    selectedManeuvers,
    selectedStances,
    selectedFeats,
    disciplineFilter,
    searchQuery,
    inspectedId,
    buildPrereqContext
  } = params;

  const initProf = classDef?.initiatorProfile;
  const maxLearnLvl = computeMaxLearnableManeuverLevel(initiatorLevel);

  const featEntries: FeatManeuverGrantEntry[] = (selectedFeats ?? [])
    .map((rawFeat, featIdx): FeatManeuverGrantEntry | null => {
      const parsed = parseParameterizedFeatId(rawFeat);
      const featDef = sys.feats[parsed.baseFeatId];
      if (!featDef?.grantsManeuverSelection) return null;
      return {
        featIdx,
        rawFeat,
        baseFeatId: parsed.baseFeatId,
        targetId: parsed.targetId,
        featDef,
        grantKind: featDef.grantsManeuverSelection.kind
      };
    })
    .filter((entry): entry is FeatManeuverGrantEntry => entry !== null);

  const hasFeatManeuverGrants = featEntries.some((f) => f.grantKind === 'maneuver');
  const hasFeatStanceGrants = featEntries.some((f) => f.grantKind === 'stance');
  const allowedDisciplines: ReadonlyArray<DnD35MartialDiscipline> =
    featEntries.length > 0 ? ALL_MARTIAL_DISCIPLINES : (initProf?.disciplines ?? []);

  const allDisciplineEntries = Object.values(sys.maneuvers ?? {})
    .filter((m) => allowedDisciplines.includes(m.discipline))
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));

  const trimmedQuery = searchQuery.trim();
  const matchesFilters = (m: DnD35ManeuverDefinition): boolean => {
    if (disciplineFilter !== 'all' && m.discipline !== disciplineFilter) return false;
    if (trimmedQuery.length > 0) {
      const candidate = `${m.name} ${m.discipline} ${m.maneuverType} ${m.description}`;
      if (scoreFuzzyTextMatch(trimmedQuery, candidate) === null) return false;
    }
    return true;
  };

  const stanceCandidates = allDisciplineEntries.filter((m) => m.maneuverType === 'stance' && matchesFilters(m));
  const maneuverCandidates = allDisciplineEntries.filter((m) => m.maneuverType !== 'stance' && matchesFilters(m));

  const resolvedInspected =
    (inspectedId && sys.maneuvers?.[inspectedId]) ||
    stanceCandidates[0] ||
    maneuverCandidates[0] ||
    allDisciplineEntries[0];

  const evaluateCandidatePrereqs = (candidate: DnD35ManeuverDefinition): boolean => {
    if (candidate.level > maxLearnLvl) return false;
    if (!candidate.prerequisites) return true;
    const accM = selectedManeuvers.filter((id) => id !== candidate.id);
    const accS = selectedStances.filter((id) => id !== candidate.id);
    return evaluatePrerequisiteAST(candidate.prerequisites, buildPrereqContext(accM, accS));
  };

  const eligibleSwapReplacements = allDisciplineEntries.filter(
    (m) =>
      m.maneuverType !== 'stance' &&
      m.level <= maxLearnLvl &&
      (initProf ? initProf.disciplines.includes(m.discipline) : true) &&
      !priorKnownManeuvers.includes(m.id) &&
      !selectedManeuvers.includes(m.id) &&
      evaluateCandidatePrereqs(m)
  );

  const featTargetIds = new Set(featEntries.map((f) => f.targetId).filter((id): id is string => Boolean(id)));

  return {
    maxLearnLvl,
    featEntries,
    hasFeatManeuverGrants,
    hasFeatStanceGrants,
    allowedDisciplines,
    stanceCandidates,
    maneuverCandidates,
    resolvedInspected,
    evaluateCandidatePrereqs,
    eligibleSwapReplacements,
    featTargetIds
  };
}
