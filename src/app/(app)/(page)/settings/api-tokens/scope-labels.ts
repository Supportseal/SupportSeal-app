import { SELECTABLE_SCOPES, effectiveSelectableScopes } from "@/lib/api-scopes";

const LABELS = new Map<string, string>(SELECTABLE_SCOPES.map((s) => [s.scope, s.label]));

/**
 * What a token can do, in words: every selectable scope its stored list
 * grants, implied ones included, so "Reply to customers" also shows "Read
 * conversations". "nothing" when it grants none.
 */
export function describeScopes(stored: readonly string[]): string {
  const labels = effectiveSelectableScopes(stored).map((scope) => LABELS.get(scope) ?? scope);
  return labels.length > 0 ? labels.join(", ") : "nothing";
}
