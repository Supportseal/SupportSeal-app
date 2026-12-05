/**
 * Workspace API scopes (docs/agent-api-plan.md, Scopes). Each scope lists the
 * scopes it implies; implication is one-directional and transitive.
 * `scopesGrant` is the single check every API route uses.
 */
export const API_SCOPES = {
  "products:read": [],
  "products:write": ["products:read"],
  // Separate from products:write on purpose: it hands out a Product's
  // identity-verification secret, so an admin opts in to it explicitly.
  "products:secrets": [],
  "conversations:read": ["attachments:read"],
  "conversations:write": ["conversations:read"],
  "conversations:reply": ["conversations:read"],
  "conversations:assign": ["conversations:read"],
  "conversations:delete": ["conversations:read"],
  "contacts:read": [],
  "contacts:write": ["contacts:read"],
  "contacts:delete": ["contacts:read"],
  "saved-replies:read": [],
  "saved-replies:write": ["saved-replies:read"],
  "attachments:read": [],
  "webhooks:read": [],
  "webhooks:write": ["webhooks:read"],
  "tokens:admin": [],
  "audit:read": [],
  "workspace:read": [],
  "workspace:write": ["workspace:read"],
  "team:write": ["workspace:read"],
  "billing:write": ["workspace:read"],
} as const satisfies Record<string, readonly string[]>;

export type ApiScope = keyof typeof API_SCOPES;

export function isApiScope(value: string): value is ApiScope {
  return Object.hasOwn(API_SCOPES, value);
}

function closure(scope: ApiScope, into: Set<ApiScope>): void {
  if (into.has(scope)) return;
  into.add(scope);
  for (const implied of API_SCOPES[scope]) closure(implied, into);
}

/** True when any held scope is `needed` or implies it. Unknown stored strings grant nothing. */
export function scopesGrant(held: readonly string[], needed: ApiScope): boolean {
  const granted = new Set<ApiScope>();
  for (const scope of held) if (isApiScope(scope)) closure(scope, granted);
  return granted.has(needed);
}

/**
 * Scopes an admin can pick when creating a token in the dashboard (AA7 scope
 * picker): only scopes that some endpoint already checks, so a token never
 * carries a permission nobody can explain. `tokens:admin` stays out until the
 * token endpoints exist (AA9: never in a preset, warning when it lands).
 */
export const SELECTABLE_SCOPES = [
  { scope: "conversations:read", label: "Read conversations", description: "List and read conversations, their messages and tags." },
  { scope: "conversations:reply", label: "Reply to customers", description: "Send replies that reach the customer by chat or email." },
  { scope: "conversations:write", label: "Notes, status and tags", description: "Add internal notes, close or reopen conversations and change tags." },
  { scope: "conversations:delete", label: "Delete conversations", description: "Permanently delete a conversation and its attachments." },
  { scope: "contacts:read", label: "Read contacts", description: "List and read the people who contacted you." },
  { scope: "contacts:write", label: "Block senders", description: "Block or unblock a contact." },
  { scope: "products:read", label: "Read Products", description: "List Products and read their settings and keys." },
  { scope: "products:write", label: "Manage Products", description: "Create Products and change their settings and domains." },
  { scope: "webhooks:read", label: "Read webhooks", description: "List the webhook endpoints that receive events." },
  { scope: "webhooks:write", label: "Manage webhooks", description: "Add, change and remove webhook endpoints and rotate their secrets." },
  {
    scope: "products:secrets",
    label: "Rotate identity secrets",
    description: "Create a Product's identity-verification secret and read it once. Not in any preset.",
    optIn: true,
  },
] as const satisfies readonly { scope: ApiScope; label: string; description: string; optIn?: true }[];

export type SelectableScope = (typeof SELECTABLE_SCOPES)[number]["scope"];

/**
 * Scopes the dashboard's picker starts with (AA7). They match the interim
 * default every token got before the picker (maintainer instruction
 * 2026-10-31), so creating a token without changing anything behaves as it
 * did; the admin now narrows or widens them.
 */
export const DEFAULT_TOKEN_SCOPES = [
  "products:write",
  "conversations:reply",
  "conversations:write",
  "contacts:read",
] as const satisfies readonly SelectableScope[];

export const SCOPE_PRESETS = [
  {
    id: "read-only",
    label: "Read only",
    scopes: ["conversations:read", "contacts:read", "products:read"],
  },
  {
    id: "support-agent",
    label: "Support agent",
    scopes: ["conversations:reply", "conversations:write", "contacts:read", "products:read"],
  },
  {
    id: "full",
    label: "Full access",
    // Opt-in scopes (identity secrets) are never part of a preset.
    scopes: SELECTABLE_SCOPES.filter((s) => !("optIn" in s)).map((s) => s.scope),
  },
] as const satisfies readonly { id: string; label: string; scopes: readonly SelectableScope[] }[];

export function isSelectableScope(value: string): value is SelectableScope {
  return SELECTABLE_SCOPES.some((s) => s.scope === value);
}

/**
 * Validates a picked scope list: every entry must be selectable, at least one
 * is needed. Returns the set in registry order (deduplicated), so the stored
 * list is stable whatever order the form sent.
 */
export function normalizeSelectedScopes(
  picked: readonly string[],
): { ok: true; scopes: SelectableScope[] } | { ok: false; error: string } {
  if (picked.some((scope) => !isSelectableScope(scope))) {
    return { ok: false, error: "Choose permissions from the list." };
  }
  const wanted = new Set(picked);
  const scopes = SELECTABLE_SCOPES.map((s) => s.scope).filter((scope) => wanted.has(scope));
  if (scopes.length === 0) return { ok: false, error: "Choose at least one permission." };
  return { ok: true, scopes };
}

/**
 * The selectable scopes a stored list actually grants, implications included
 * (`conversations:reply` also reads conversations), in registry order. What
 * the dashboard shows as a token's "Can:" line.
 */
export function effectiveSelectableScopes(held: readonly string[]): SelectableScope[] {
  return SELECTABLE_SCOPES.map((s) => s.scope).filter((scope) => scopesGrant(held, scope));
}
