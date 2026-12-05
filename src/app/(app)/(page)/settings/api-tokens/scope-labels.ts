import { SELECTABLE_SCOPES } from "@/lib/api-scopes";

const LABELS = new Map<string, string>(SELECTABLE_SCOPES.map((s) => [s.scope, s.label]));

/** Human label for a stored scope; an unknown or legacy one shows as stored. */
export function scopeLabel(scope: string): string {
  return LABELS.get(scope) ?? scope;
}
