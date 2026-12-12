import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { API_ERROR_STATUS } from "@/lib/api-errors";
import { API_SCOPES, type ApiScope } from "@/lib/api-scopes";
import { DEFAULT_LIST_LIMIT, MAX_CURSOR_LENGTH, MAX_LIST_LIMIT } from "@/lib/api/query";
import { MAX_WEBHOOK_DESCRIPTION, webhookCreateBody, webhookPatchBody } from "@/lib/webhooks/api";
import { WEBHOOK_EVENT_TYPES } from "@/lib/webhooks/events";
import { conversationPatchBody, draftBody, MAX_SEARCH_LENGTH, MAX_TAG_NAME_LENGTH, messageBody, serializeConversation, serializeDraft, serializeMessage } from "@/lib/conversation-api";
import { CONTACT_EMAIL_REGEX } from "@/lib/contact-email";
import { contactPatchBody, serializeContact } from "@/lib/contact-api";
import { serializeTag } from "@/lib/tag-api";
import { createBody, MAX_BODY_BYTES, MAX_DOMAINS_PER_LIST, parseCreateBody, parsePatchBody, patchBody, serializeProduct } from "@/lib/product-api";
import { MAX_API_PRODUCTS_PER_WORKSPACE, type ProductWithDomains } from "@/lib/products";
import { WIDGET_RATE_LIMITS } from "@/lib/widget-rate-limit";

/**
 * Drift guard for docs/openapi.json and docs/api-quickstart.md. The spec is
 * hand-written, so these tests are what keep it true: every failure message
 * names the file to update.
 */

const DOCS = path.join(process.cwd(), "docs");
const SPEC_FIX = "Update docs/openapi.json in the same change as the route or schema.";
const HTTP_METHODS = ["GET", "PUT", "POST", "DELETE", "OPTIONS", "HEAD", "PATCH"] as const;

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- walking untyped OpenAPI JSON
const spec: Json = JSON.parse(readFileSync(path.join(DOCS, "openapi.json"), "utf8"));
const quickstart = readFileSync(path.join(DOCS, "api-quickstart.md"), "utf8");

const resolve = (node: Json): Json => {
  if (node && typeof node === "object" && typeof node.$ref === "string") {
    return node.$ref
      .replace(/^#\//u, "")
      .split("/")
      .reduce((acc: Json, key: string) => acc[key], spec);
  }
  return node;
};

type Operation = { method: string; path: string; op: Json };
const operations: Operation[] = Object.entries<Json>(spec.paths).flatMap(([route, item]) =>
  Object.entries<Json>(item)
    .filter(([key]) => (HTTP_METHODS as readonly string[]).includes(key.toUpperCase()))
    .map(([method, op]) => ({ method: method.toUpperCase(), path: route, op })),
);

describe("openapi.json vs the route files", () => {
  const routeModules = import.meta.glob(["../../app/api/products/**/route.ts", "../../app/api/v1/**/route.ts"]);

  it("documents exactly the methods each route file exports, and every documented path has a route", async () => {
    const exported = new Map<string, string[]>();
    for (const [file, load] of Object.entries(routeModules)) {
      const mod = (await load()) as Record<string, unknown>;
      const route = "/api/" + file.replace(/^.*\/app\/api\//u, "").replace(/\/route\.ts$/u, "").replace(/\[(\w+)\]/gu, "{$1}");
      exported.set(
        route,
        HTTP_METHODS.filter((m) => typeof mod[m] === "function").sort(),
      );
    }
    const documented = new Map<string, string[]>();
    for (const { method, path: route } of operations) {
      documented.set(route, [...(documented.get(route) ?? []), method].sort());
    }
    expect(
      Object.fromEntries([...documented].sort()),
      `docs/openapi.json documents different paths/methods than the route files under src/app/api/products and src/app/api/v1 export. ${SPEC_FIX}`,
    ).toEqual(Object.fromEntries([...exported].sort()));
  });
});

describe("openapi.json error codes", () => {
  it("lists exactly the codes and statuses of API_ERROR_STATUS", () => {
    const schema = spec.components.schemas.ErrorCode;
    expect(
      schema["x-error-status"],
      `ErrorCode.x-error-status differs from API_ERROR_STATUS in src/lib/api-errors.ts. ${SPEC_FIX}`,
    ).toEqual(API_ERROR_STATUS);
    expect([...schema.enum].sort(), `ErrorCode.enum differs from API_ERROR_STATUS. ${SPEC_FIX}`).toEqual(
      Object.keys(API_ERROR_STATUS).sort(),
    );
  });

  it("documents every code at its real status, with the headers clients rely on", () => {
    const seen = new Set<string>();
    for (const { method, path: route, op } of operations) {
      for (const [status, rawResponse] of Object.entries<Json>(op.responses)) {
        if (Number(status) < 400) continue;
        const response = resolve(rawResponse);
        const where = `${method} ${route} ${status}`;
        const content = response.content?.["application/json"];
        const codes = [content?.example, ...Object.values<Json>(content?.examples ?? {}).map((ex) => ex.value)]
          .filter((ex) => ex !== undefined)
          .map((ex) => ex.error?.code as keyof typeof API_ERROR_STATUS);
        expect(codes.length, `${where}: documents no example error code. ${SPEC_FIX}`).toBeGreaterThan(0);
        for (const code of codes) {
          expect(code in API_ERROR_STATUS, `${where}: example error code "${code}" is not in API_ERROR_STATUS. ${SPEC_FIX}`).toBe(true);
          expect(API_ERROR_STATUS[code], `${where}: example code "${code}" has a different status in API_ERROR_STATUS. ${SPEC_FIX}`).toBe(Number(status));
          seen.add(code);
        }
        const headers = Object.keys(response.headers ?? {}).map((h) => h.toLowerCase());
        if (status === "401") expect(headers, `${where}: 401 must document WWW-Authenticate. ${SPEC_FIX}`).toContain("www-authenticate");
        if (status === "429") expect(headers, `${where}: 429 must document Retry-After. ${SPEC_FIX}`).toContain("retry-after");
      }
    }
    expect(
      [...seen].sort(),
      `Some API_ERROR_STATUS codes have no documented response (or vice versa). ${SPEC_FIX}`,
    ).toEqual(Object.keys(API_ERROR_STATUS).sort());
  });
});

describe("openapi.json success contract", () => {
  it("documents Cache-Control on every response and Location on the 201", () => {
    for (const { method, path: route, op } of operations) {
      for (const [status, rawResponse] of Object.entries<Json>(op.responses)) {
        const headers = Object.keys(resolve(rawResponse).headers ?? {}).map((h) => h.toLowerCase());
        expect(headers, `${method} ${route} ${status} must document Cache-Control (productResponse/apiError always send it). ${SPEC_FIX}`).toContain("cache-control");
        if (status === "201") expect(headers, `${method} ${route} 201 must document Location. ${SPEC_FIX}`).toContain("location");
      }
    }
    const statuses = Object.fromEntries(operations.map(({ method, path: route, op }) => [`${method} ${route}`, Object.keys(op.responses).filter((s) => Number(s) < 300)]));
    expect(statuses, `Success statuses differ from the routes (POST creates 201, DELETE answers 204; the rest answer 200). ${SPEC_FIX}`).toEqual({
      "GET /api/products": ["200"],
      "POST /api/products": ["201"],
      "GET /api/products/{id}": ["200"],
      "PATCH /api/products/{id}": ["200"],
      "POST /api/products/{id}/widget-key/rotate": ["200"],
      "POST /api/products/{id}/inbound-email": ["200"],
      "GET /api/v1/whoami": ["200"],
      "GET /api/v1/conversations": ["200"],
      "GET /api/v1/conversations/{conversationId}": ["200"],
      "GET /api/v1/conversations/{conversationId}/messages": ["200"],
      "PATCH /api/v1/conversations/{conversationId}": ["200"],
      "DELETE /api/v1/conversations/{conversationId}": ["204"],
      "POST /api/v1/conversations/{conversationId}/messages": ["201"],
      "GET /api/v1/conversations/{conversationId}/draft": ["200"],
      "PUT /api/v1/conversations/{conversationId}/draft": ["200"],
      "DELETE /api/v1/conversations/{conversationId}/draft": ["204"],
      "GET /api/v1/contacts": ["200"],
      "GET /api/v1/contacts/{contactId}": ["200"],
      "PATCH /api/v1/contacts/{contactId}": ["200"],
      "GET /api/v1/tags": ["200"],
      "GET /api/v1/webhooks": ["200"],
      "POST /api/v1/webhooks": ["201"],
      "GET /api/v1/webhooks/{webhookId}": ["200"],
      "PATCH /api/v1/webhooks/{webhookId}": ["200"],
      "DELETE /api/v1/webhooks/{webhookId}": ["204"],
      "POST /api/v1/webhooks/{webhookId}/rotate-secret": ["200"],
      "POST /api/v1/products/{productId}/rotate-identity-secret": ["200"],
    });
  });
});

describe("openapi.json status codes per operation", () => {
  // The truth table, read from the routes and admin-api.ts. Adding or dropping a status in a route
  // means changing this table and docs/openapi.json together.
  const EXPECTED_STATUSES: Record<string, string[]> = {
    "GET /api/products": ["200", "401", "403", "429", "500"],
    "POST /api/products": ["201", "400", "401", "403", "409", "429", "500"],
    "GET /api/products/{id}": ["200", "401", "403", "404", "429", "500"],
    "PATCH /api/products/{id}": ["200", "400", "401", "403", "404", "409", "429", "500"],
    "POST /api/products/{id}/widget-key/rotate": ["200", "401", "403", "404", "409", "429", "500"],
    "POST /api/products/{id}/inbound-email": ["200", "401", "403", "404", "429", "500"],
    "GET /api/v1/whoami": ["200", "401", "429", "500"],
    "GET /api/v1/conversations": ["200", "400", "401", "403", "404", "429", "500"],
    "GET /api/v1/conversations/{conversationId}": ["200", "401", "403", "404", "429", "500"],
    "GET /api/v1/conversations/{conversationId}/messages": ["200", "400", "401", "403", "404", "429", "500"],
    "PATCH /api/v1/conversations/{conversationId}": ["200", "400", "401", "403", "404", "409", "429", "500"],
    "DELETE /api/v1/conversations/{conversationId}": ["204", "401", "403", "404", "429", "500"],
    "POST /api/v1/conversations/{conversationId}/messages": ["201", "400", "401", "402", "403", "404", "409", "429", "500"],
    // A draft is one row per Conversation: 404 for an unknown Conversation
    // (and, on GET, for one without a draft); only PUT takes a body (400).
    "GET /api/v1/conversations/{conversationId}/draft": ["200", "401", "403", "404", "429", "500"],
    "PUT /api/v1/conversations/{conversationId}/draft": ["200", "400", "401", "403", "404", "429", "500"],
    "DELETE /api/v1/conversations/{conversationId}/draft": ["204", "401", "403", "404", "429", "500"],
    // The list has no id to miss (no 404) but validates its query; the single
    // read takes no query (no 400) and answers unknown ids with the uniform 404.
    "GET /api/v1/contacts": ["200", "400", "401", "403", "429", "500"],
    "GET /api/v1/contacts/{contactId}": ["200", "401", "403", "404", "429", "500"],
    "PATCH /api/v1/contacts/{contactId}": ["200", "400", "401", "403", "404", "409", "429", "500"],
    // Same class as the Contacts list: query validation (400), no path id
    // (no 404). Tags take no filters beyond the shared page controls.
    "GET /api/v1/tags": ["200", "400", "401", "403", "429", "500"],
    // At most 10 endpoints: one page, no query (no 400). Create can hit the cap (409).
    "GET /api/v1/webhooks": ["200", "401", "403", "429", "500"],
    "POST /api/v1/webhooks": ["201", "400", "401", "403", "409", "429", "500"],
    "GET /api/v1/webhooks/{webhookId}": ["200", "401", "403", "404", "429", "500"],
    "PATCH /api/v1/webhooks/{webhookId}": ["200", "400", "401", "403", "404", "409", "429", "500"],
    "DELETE /api/v1/webhooks/{webhookId}": ["204", "401", "403", "404", "429", "500"],
    "POST /api/v1/webhooks/{webhookId}/rotate-secret": ["200", "401", "403", "404", "429", "500"],
    // No body (no 400); an archived Product is refused (409), like widget-key rotation.
    "POST /api/v1/products/{productId}/rotate-identity-secret": ["200", "401", "403", "404", "409", "429", "500"],
  };

  it("documents exactly the statuses each operation can return", () => {
    const documented = Object.fromEntries(
      operations.map(({ method, path: route, op }) => [`${method} ${route}`, Object.keys(op.responses).sort()]),
    );
    expect(
      documented,
      "A status was added to or dropped from an operation in docs/openapi.json. Update EXPECTED_STATUSES in openapi-drift.test.ts and the spec to match the routes.",
    ).toEqual(EXPECTED_STATUSES);
  });
});

describe("numbers quoted in the docs", () => {
  const sources = {
    "docs/openapi.json": JSON.stringify(spec),
    "docs/api-quickstart.md": quickstart,
    "docs/api-tokens.md": readFileSync(path.join(DOCS, "api-tokens.md"), "utf8"),
  };
  const facts = [
    { name: "writes per minute per token", re: /(\d+) writes?\b/gu, actual: WIDGET_RATE_LIMITS.apiTokenWrite, source: "WIDGET_RATE_LIMITS.apiTokenWrite" },
    { name: "reads per minute per token", re: /(\d+) reads?\b/gu, actual: WIDGET_RATE_LIMITS.apiTokenRead, source: "WIDGET_RATE_LIMITS.apiTokenRead" },
    { name: "/api/v1 requests per minute per IP", re: /(\d+) `\/api\/v1` requests\b/gu, actual: WIDGET_RATE_LIMITS.apiIp, source: "WIDGET_RATE_LIMITS.apiIp" },
    { name: "failed token attempts per minute per IP", re: /(\d+) (?:failed|failures)\b/gu, actual: WIDGET_RATE_LIMITS.apiTokenFailure, source: "WIDGET_RATE_LIMITS.apiTokenFailure" },
    { name: "domains per list", re: /(\d+) (?:domains per list|domains\b|entries)/gu, actual: MAX_DOMAINS_PER_LIST, source: "MAX_DOMAINS_PER_LIST" },
    { name: "Products per Workspace through the API", re: /(\d+) Products\b/gu, actual: MAX_API_PRODUCTS_PER_WORKSPACE, source: "MAX_API_PRODUCTS_PER_WORKSPACE" },
    { name: "body size limit in KiB", re: /(\d+) KiB/gu, actual: MAX_BODY_BYTES / 1024, source: "MAX_BODY_BYTES" },
    { name: "list page default", re: /default[": ]+(\d+)/gu, actual: DEFAULT_LIST_LIMIT, source: "DEFAULT_LIST_LIMIT" },
    { name: "list page maximum", re: /maximum[": ]+(\d+)/gu, actual: MAX_LIST_LIMIT, source: "MAX_LIST_LIMIT" },
    // The maxLength bounds live only in the spec's parameter schemas, so each regex
    // pins the parameter it names (JSON.stringify key order) rather than the number.
    {
      name: "cursor maximum length",
      re: /"name":"cursor","in":"query","description":"[^"]*","schema":\{"type":"string","maxLength":(\d+)\}/gu,
      actual: MAX_CURSOR_LENGTH,
      source: "MAX_CURSOR_LENGTH",
    },
    {
      name: "search maximum length",
      re: /"name":"q","in":"query","description":"[^"]*","schema":\{"type":"string","maxLength":(\d+)\}/gu,
      actual: MAX_SEARCH_LENGTH,
      source: "MAX_SEARCH_LENGTH",
    },
    {
      name: "tag name maximum length",
      re: /"name":"tag","in":"query","description":"[^"]*","schema":\{"type":"string","minLength":\d+,"maxLength":(\d+)\}/gu,
      actual: MAX_TAG_NAME_LENGTH,
      source: "MAX_TAG_NAME_LENGTH",
    },
  ];

  it.each(facts)("$name matches $source everywhere it is quoted", ({ re, actual, source, name }) => {
    let total = 0;
    for (const [file, text] of Object.entries(sources)) {
      for (const m of text.matchAll(re)) {
        total += 1;
        expect(Number(m[1]), `${file} says ${m[1]} for the ${name}, but ${source} is ${actual}. Update the docs.`).toBe(actual);
      }
    }
    expect(total, `No doc quotes the ${name} any more; the drift guard would pass vacuously.`).toBeGreaterThan(0);
  });
});

describe("openapi.json schemas vs the real zod schemas", () => {
  const input = (schema: z.ZodType) =>
    z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as { properties: Record<string, unknown>; required?: string[] };

  it("CreateProductRequest has the fields and required list of createBody", () => {
    const real = input(createBody);
    const doc = spec.components.schemas.CreateProductRequest;
    expect(Object.keys(doc.properties).sort(), `CreateProductRequest fields differ from createBody in src/lib/product-api.ts. ${SPEC_FIX}`).toEqual(
      Object.keys(real.properties).sort(),
    );
    expect([...doc.required].sort(), `CreateProductRequest.required differs from createBody. ${SPEC_FIX}`).toEqual([...(real.required ?? [])].sort());
  });

  it("PatchProductRequest has the fields of patchBody", () => {
    const real = input(patchBody);
    const doc = spec.components.schemas.PatchProductRequest;
    expect(Object.keys(doc.properties).sort(), `PatchProductRequest fields differ from patchBody in src/lib/product-api.ts. ${SPEC_FIX}`).toEqual(
      Object.keys(real.properties).sort(),
    );
    expect(real.required ?? [], "patchBody has required fields; mirror them in PatchProductRequest.required.").toEqual(doc.required ?? []);
  });

  it("domain lists carry the real maxItems", () => {
    const lists: [string, unknown, string][] = [
      ["CreateProductRequest", createBody, "domains"],
      ["PatchProductRequest", patchBody, "addDomains"],
      ["PatchProductRequest", patchBody, "removeDomains"],
    ];
    for (const [name, schema, field] of lists) {
      const real = input(schema as z.ZodType).properties[field] as { maxItems?: number };
      expect(real.maxItems, `${name}.${field} lost its limit in src/lib/product-api.ts; MAX_DOMAINS_PER_LIST is ${MAX_DOMAINS_PER_LIST}.`).toBe(MAX_DOMAINS_PER_LIST);
      expect(spec.components.schemas[name].properties[field].maxItems, `${name}.${field}.maxItems in docs/openapi.json differs from MAX_DOMAINS_PER_LIST (${MAX_DOMAINS_PER_LIST}). ${SPEC_FIX}`).toBe(MAX_DOMAINS_PER_LIST);
    }
  });

  it("Product has exactly the fields serializeProduct returns", () => {
    const product: ProductWithDomains = {
      id: "p",
      workspaceId: "w",
      name: "n",
      primaryColor: "#000000",
      widgetPublicKey: "pk_x",
      formPublicKey: "fk_x",
      inboundEmail: "e@x",
      inboundEmailVerified: null,
      supportEmail: null,
      archivedAt: null,
      diagnosticsEnabledAt: null,
      identitySecret: null,
      escalationEnabled: false,
      escalationAfterMinutes: 5,
      greeting: null,
      createdAt: new Date(0),
      domains: [{ id: "d", domain: "x.example" }],
    } as ProductWithDomains;
    const real = Object.keys(serializeProduct(product)).sort();
    const doc = spec.components.schemas.Product;
    expect(Object.keys(doc.properties).sort(), `Product fields differ from serializeProduct in src/lib/product-api.ts. ${SPEC_FIX}`).toEqual(real);
    expect([...doc.required].sort(), `Product.required differs from serializeProduct. ${SPEC_FIX}`).toEqual(real);
  });
});

describe("conversation schemas vs the real serializers and zod bodies", () => {
  const input = (schema: z.ZodType) =>
    z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as { properties: Record<string, unknown>; required?: string[] };

  it("MessageCreate and ConversationPatch have the fields of messageBody and conversationPatchBody", () => {
    for (const [name, schema] of [["MessageCreate", messageBody], ["ConversationPatch", conversationPatchBody], ["DraftPut", draftBody]] as const) {
      const real = input(schema);
      const doc = spec.components.schemas[name];
      expect(Object.keys(doc.properties).sort(), `${name} fields differ from the zod body in src/lib/conversation-api.ts. ${SPEC_FIX}`).toEqual(Object.keys(real.properties).sort());
      expect([...(doc.required ?? [])].sort(), `${name}.required differs from the zod body. ${SPEC_FIX}`).toEqual([...(real.required ?? [])].sort());
    }
  });

  it("the documented limits are the real ones", () => {
    const message = spec.components.schemas.MessageCreate.properties;
    const real = input(messageBody).properties as Record<string, { maxLength?: number; maxItems?: number }>;
    expect(message.body.maxLength, `MessageCreate.body.maxLength differs from MAX_MESSAGE_BODY. ${SPEC_FIX}`).toBe(real.body.maxLength);
    expect(message.attachmentIds.maxItems, `MessageCreate.attachmentIds.maxItems differs from MAX_MESSAGE_ATTACHMENTS. ${SPEC_FIX}`).toBe(real.attachmentIds.maxItems);
    const draft = spec.components.schemas.DraftPut.properties;
    const realDraft = input(draftBody).properties as Record<string, { maxLength?: number }>;
    expect(draft.body.maxLength, `DraftPut.body.maxLength differs from MAX_MESSAGE_BODY. ${SPEC_FIX}`).toBe(realDraft.body.maxLength);
    const patch = spec.components.schemas.ConversationPatch.properties;
    const realPatch = input(conversationPatchBody).properties as Record<string, { maxItems?: number }>;
    for (const field of ["addTags", "removeTags"]) {
      expect(patch[field].maxItems, `ConversationPatch.${field}.maxItems differs from MAX_TAGS_PER_PATCH. ${SPEC_FIX}`).toBe(realPatch[field].maxItems);
    }
  });

  it("Message and Conversation have exactly the fields the serializers return", () => {
    const message = serializeMessage(
      {
        id: "m",
        conversationId: "c",
        kind: "AGENT",
        body: "b",
        createdAt: new Date(0),
        author: null,
        authorToken: { id: "t", name: "n" },
        attachments: [{ id: "a", filename: "f", contentType: "text/plain", size: 1 }],
      },
      "sent",
    );
    const docMessage = spec.components.schemas.Message;
    expect(Object.keys(docMessage.properties).sort(), `Message fields differ from serializeMessage. ${SPEC_FIX}`).toEqual(Object.keys(message).sort());
    expect([...docMessage.required].sort(), `Message.required differs from serializeMessage. ${SPEC_FIX}`).toEqual(Object.keys(message).sort());
    expect(Object.keys(spec.components.schemas.Attachment.properties).sort(), `Attachment fields differ from serializeMessage. ${SPEC_FIX}`).toEqual(Object.keys(message.attachments[0]).sort());

    const conversation = serializeConversation({
      id: "c",
      ticketNumber: 1,
      productId: "p",
      contactId: "k",
      status: "OPEN",
      channel: "CHAT",
      subject: null,
      lastMessageAt: new Date(0),
      tags: [],
      draft: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    });
    const docConversation = spec.components.schemas.Conversation;
    expect(Object.keys(docConversation.properties).sort(), `Conversation fields differ from serializeConversation. ${SPEC_FIX}`).toEqual(Object.keys(conversation).sort());
    expect([...docConversation.required].sort(), `Conversation.required differs from serializeConversation. ${SPEC_FIX}`).toEqual(Object.keys(conversation).sort());

    const draft = serializeDraft({
      conversationId: "c",
      kind: "AGENT",
      body: "b",
      createdAt: new Date(0),
      updatedAt: new Date(0),
      authorUser: null,
      authorToken: { id: "t", name: "n" },
    });
    const docDraft = spec.components.schemas.Draft;
    expect(Object.keys(docDraft.properties).sort(), `Draft fields differ from serializeDraft. ${SPEC_FIX}`).toEqual(Object.keys(draft).sort());
    expect([...docDraft.required].sort(), `Draft.required differs from serializeDraft. ${SPEC_FIX}`).toEqual(Object.keys(draft).sort());
    expect(Object.keys(docDraft.properties.author.properties).sort(), `Draft.author fields differ from serializeDraft. ${SPEC_FIX}`).toEqual(Object.keys(draft.author).sort());
  });
});

/**
 * Issue #105: the same literal truth tables as Contact and Tag for the
 * remaining response schemas. Field-name checks cannot see a published
 * type, nullability or format drifting from what the serializers emit, and
 * the example checks validate against zod shapes, not this spec. Each
 * constraint below describes real output: ids from `@default(uuid())`
 * columns are uuids, a dashboard user's id (better-auth) is not, and the
 * Product limits are the ones `src/lib/products.ts` enforces on every write.
 */
describe("response schema constraints (issue #105)", () => {
  const described = { description: expect.any(String) };
  const nullableString = { type: ["string", "null"] };
  const uuid = { type: "string", format: "uuid" };
  const dateTime = { type: "string", format: "date-time" };

  it("pins Product's published types, nullability and limits", () => {
    expect(spec.components.schemas.Product, `Product constraints drifted from serializeProduct in src/lib/product-api.ts. ${SPEC_FIX}`).toEqual({
      type: "object",
      additionalProperties: false,
      required: ["id", "name", "archived", "primaryColor", "supportEmail", "greeting", "domains", "widgetKey", "formKey", "inboundEmail", "escalation", "diagnosticsEnabled", "identityVerification"],
      properties: {
        id: { type: "string", ...described },
        name: { type: "string", minLength: 1, maxLength: 60 },
        archived: { type: "boolean", ...described },
        primaryColor: { type: "string", pattern: "^#[0-9a-f]{6}$", ...described },
        supportEmail: { ...nullableString, maxLength: 254, ...described },
        greeting: { ...nullableString, maxLength: 240, ...described },
        domains: { type: "array", items: { type: "string" }, ...described },
        widgetKey: { type: "string", pattern: "^pk_[A-Za-z0-9_-]+$", ...described },
        formKey: { ...nullableString, pattern: "^fk_[A-Za-z0-9_-]+$", ...described },
        inboundEmail: { ...nullableString, ...described },
        escalation: {
          type: "object",
          additionalProperties: false,
          required: ["enabled", "afterMinutes"],
          properties: { enabled: { type: "boolean", ...described }, afterMinutes: { type: "integer", ...described } },
          ...described,
        },
        diagnosticsEnabled: { type: "boolean", ...described },
        identityVerification: {
          type: "object",
          additionalProperties: false,
          required: ["secretSet"],
          properties: { secretSet: { type: "boolean", ...described } },
          ...described,
        },
      },
    });
  });

  it("the Product patterns match what products.ts generates and stores", () => {
    const doc = spec.components.schemas.Product.properties;
    // Keys are pk_/fk_ + base64url (products.ts); colours are lower-cased #rrggbb.
    const key = `${Buffer.alloc(24, 255).toString("base64url")}`;
    expect(new RegExp(doc.widgetKey.pattern).test(`pk_${key}`)).toBe(true);
    expect(new RegExp(doc.formKey.pattern).test(`fk_${key}`)).toBe(true);
    expect(new RegExp(doc.primaryColor.pattern).test("#7367f0")).toBe(true);
  });

  it("pins Conversation's published types, enums and formats", () => {
    expect(spec.components.schemas.Conversation, `Conversation constraints drifted from serializeConversation in src/lib/conversation-api.ts. ${SPEC_FIX}`).toEqual({
      type: "object",
      additionalProperties: false,
      required: ["id", "ticket", "productId", "contactId", "status", "channel", "subject", "lastMessageAt", "tags", "hasDraft", "createdAt", "updatedAt"],
      properties: {
        id: uuid,
        ticket: { type: "string", examples: [expect.stringMatching(/^[A-Z]+-\d+$/u)] },
        productId: uuid,
        contactId: uuid,
        status: { enum: ["OPEN", "PENDING", "CLOSED"] },
        channel: { enum: ["CHAT", "EMAIL"], ...described },
        subject: { ...nullableString, ...described },
        lastMessageAt: { ...dateTime, ...described },
        tags: { type: "array", items: { type: "string" } },
        hasDraft: { type: "boolean", ...described },
        createdAt: dateTime,
        updatedAt: dateTime,
      },
    });
  });

  it("pins Message's published types, enums and formats, author and delivery included", () => {
    expect(spec.components.schemas.Message, `Message constraints drifted from serializeMessage in src/lib/conversation-api.ts. ${SPEC_FIX}`).toEqual({
      type: "object",
      additionalProperties: false,
      required: ["id", "conversationId", "kind", "body", "author", "attachments", "delivery", "createdAt"],
      properties: {
        id: uuid,
        conversationId: uuid,
        kind: { enum: ["customer", "reply", "note"], ...described },
        body: { type: "string" },
        author: {
          type: "object",
          additionalProperties: false,
          // serializeMessage always emits id and name (null for a customer).
          required: ["type", "id", "name"],
          properties: {
            type: { enum: ["customer", "user", "token"], ...described },
            // No uuid format: a dashboard user's id comes from better-auth.
            id: { ...nullableString, ...described },
            name: nullableString,
          },
        },
        attachments: { type: "array", items: { $ref: "#/components/schemas/Attachment" } },
        delivery: {
          type: "object",
          additionalProperties: false,
          required: ["state"],
          properties: { state: { enum: ["queued", "sent", "failed", "not_applicable"], ...described } },
        },
        createdAt: dateTime,
      },
    });
  });

  it("pins Attachment's published types and formats", () => {
    expect(spec.components.schemas.Attachment, `Attachment constraints drifted from serializeMessage in src/lib/conversation-api.ts. ${SPEC_FIX}`).toEqual({
      type: "object",
      additionalProperties: false,
      required: ["id", "filename", "contentType", "size", "contentPath"],
      properties: {
        id: uuid,
        filename: { type: "string" },
        contentType: { type: "string" },
        size: { type: "integer" },
        contentPath: { type: "string", ...described },
      },
    });
  });

  it("a dashboard user's author id is not a uuid, so the spec must not claim one", () => {
    const message = serializeMessage(
      {
        id: "m",
        conversationId: "c",
        kind: "AGENT",
        body: "b",
        createdAt: new Date(0),
        author: { id: "Xk2pQ9vLr7TzWm4bNc8sYd1hFg6jKa3e", name: "Dana" },
        authorToken: null,
        attachments: [],
      },
      "sent",
    );
    expect(message.author).toEqual({ type: "user", id: "Xk2pQ9vLr7TzWm4bNc8sYd1hFg6jKa3e", name: "Dana" });
    expect(spec.components.schemas.Message.properties.author.properties.id.format).toBeUndefined();
  });
});

describe("contact schemas vs the real serializer", () => {
  it("Contact has exactly the fields serializeContact returns", () => {
    const contact = serializeContact({ id: "c", name: "Dana Fisher", email: "dana@example.test", blockedAt: null, createdAt: new Date(0) });
    const doc = spec.components.schemas.Contact;
    expect(Object.keys(doc.properties).sort(), `Contact fields differ from serializeContact in src/lib/contact-api.ts. ${SPEC_FIX}`).toEqual(Object.keys(contact).sort());
    expect([...doc.required].sort(), `Contact.required differs from serializeContact. ${SPEC_FIX}`).toEqual(Object.keys(contact).sort());
  });

  // Field names alone cannot catch a published constraint drifting from the
  // serializer's real contract (FR-API-03): name and email are nullable and
  // the ids are uuids. email is deliberately a bare string, not
  // format: email — the Workspace's acceptance is permissive (a@b..com is
  // stored) and inbound senders are stored as parsed, so a strict format
  // would reject real responses. The example checks validate payloads
  // against the zod shape, not the published JSON schema, so this table is
  // what pins the spec side.
  it("ContactPatch has the fields of contactPatchBody", () => {
    const real = z.toJSONSchema(contactPatchBody, { io: "input" }) as { properties: Record<string, unknown>; required?: string[] };
    const doc = spec.components.schemas.ContactPatch;
    expect(Object.keys(doc.properties).sort(), `ContactPatch fields differ from contactPatchBody in src/lib/contact-api.ts. ${SPEC_FIX}`).toEqual(Object.keys(real.properties).sort());
    expect([...doc.required].sort(), `ContactPatch.required differs from contactPatchBody. ${SPEC_FIX}`).toEqual([...(real.required ?? [])].sort());
  });

  it("pins Contact's published types, nullability and formats", () => {
    expect(spec.components.schemas.Contact, `Contact constraints drifted from serializeContact in src/lib/contact-api.ts. ${SPEC_FIX}`).toEqual({
      type: "object",
      additionalProperties: false,
      required: ["id", "name", "email", "blocked", "createdAt"],
      properties: {
        id: { type: "string", format: "uuid" },
        name: { type: ["string", "null"], description: expect.any(String) },
        email: { type: ["string", "null"], description: expect.any(String) },
        blocked: { type: "boolean", description: expect.any(String) },
        createdAt: { type: "string", format: "date-time" },
      },
    });
  });

  it("accepts the addresses the Workspace accepts, which need no strict email shape", () => {
    // Regression (PR 104 review): the form accepts a@b..com, it is stored and
    // returned as-is, so the shape the guard validates against must not
    // demand a strictly-shaped mailbox.
    const contact = serializeContact({ id: "a91c3e5f-7d02-4b68-8f14-2e6a0c9d3b75", name: null, email: "a@b..com", blockedAt: null, createdAt: new Date(0) });
    expect(contactShape.safeParse(contact).error?.message, "contactShape is stricter than the Workspace's own email acceptance (src/lib/contact-email.ts).").toBeUndefined();
  });

  it("publishes the email filter's real constraint: the shared pattern, no length cap", () => {
    // The filter must accept every address the store can hold. Inbound mail
    // stores parsed senders as-is (no 254-character bound), so a published
    // maxLength — or a missing pattern — would let generated clients reject
    // requests the API itself answers.
    const emailParam = spec.paths["/api/v1/contacts"].get.parameters.find((parameter: Json) => parameter.name === "email");
    expect(emailParam.schema.pattern, `The published email pattern drifted from CONTACT_EMAIL_REGEX (src/lib/contact-email.ts). ${SPEC_FIX}`).toBe(CONTACT_EMAIL_REGEX.source);
    expect(emailParam.schema.maxLength ?? null, "The email filter deliberately has no maxLength: a stored inbound sender can be longer than the widget's 254-character entry bound and must stay searchable.").toBeNull();
  });
});

describe("tag schemas vs the real serializer", () => {
  it("Tag has exactly the fields serializeTag returns", () => {
    const tag = serializeTag({ id: "c", name: "billing" });
    const doc = spec.components.schemas.Tag;
    expect(Object.keys(doc.properties).sort(), `Tag fields differ from serializeTag in src/lib/tag-api.ts. ${SPEC_FIX}`).toEqual(Object.keys(tag).sort());
    expect([...doc.required].sort(), `Tag.required differs from serializeTag. ${SPEC_FIX}`).toEqual(Object.keys(tag).sort());
  });

  // The same literal truth-table idiom as Contact: the example checks
  // validate payloads against the zod shape, not the published JSON schema,
  // so this table is what pins the spec side. name is a plain string —
  // stored names are the Workspace's own normalized form (trimmed,
  // lower-cased, at most MAX_TAG_NAME_LENGTH), not a slug or an enum.
  it("pins Tag's published types and constraints", () => {
    expect(spec.components.schemas.Tag, `Tag constraints drifted from serializeTag in src/lib/tag-api.ts. ${SPEC_FIX}`).toEqual({
      type: "object",
      additionalProperties: false,
      required: ["id", "name"],
      properties: {
        id: { type: "string", format: "uuid" },
        name: { type: "string", description: expect.any(String) },
      },
    });
  });
});

/** Every request/response example in the spec and the quickstart, tagged with what it must satisfy. */
type Example = {
  where: string;
  kind:
    | "create"
    | "patch"
    | "messageCreate"
    | "conversationPatch"
    | "contactPatch"
    | "product"
    | "list"
    | "whoami"
    | "message"
    | "conversation"
    | "conversationList"
    | "messageList"
    | "draftPut"
    | "draft"
    | "contact"
    | "contactList"
    | "tagList"
    | "webhook"
    | "webhookList"
    | "webhookCreate"
    | "webhookPatch"
    | "identitySecret"
    | "emptyList"
    | "error";
  value: unknown;
};

const requestKind = (method: string, route: string): Example["kind"] =>
  route.includes("/api/v1/webhooks")
    ? method === "POST"
      ? "webhookCreate"
      : "webhookPatch"
    : route.includes("/api/v1/contacts")
    ? "contactPatch"
    : route.endsWith("/draft")
    ? "draftPut"
    : route.includes("/api/v1/conversations")
    ? method === "POST"
      ? "messageCreate"
      : "conversationPatch"
    : method === "POST"
      ? "create"
      : "patch";

function specExamples(): Example[] {
  const out: Example[] = [];
  for (const { method, path: route, op } of operations) {
    const body = op.requestBody?.content?.["application/json"];
    for (const [name, ex] of Object.entries<Json>(body?.examples ?? {})) {
      out.push({ where: `openapi ${method} ${route} request "${name}"`, kind: requestKind(method, route), value: ex.value });
    }
    for (const [status, rawResponse] of Object.entries<Json>(op.responses)) {
      const content = resolve(rawResponse).content?.["application/json"];
      const responseExamples = [content?.example, ...Object.values<Json>(content?.examples ?? {}).map((ex) => ex.value)].filter((ex) => ex !== undefined);
      for (const example of responseExamples) {
        const kind = Number(status) >= 400 ? "error" : bodyKind(example);
        out.push({ where: `openapi ${method} ${route} ${status} response`, kind, value: example });
      }
    }
  }
  return out;
}

const fences = (language: string): string[] =>
  [...quickstart.matchAll(new RegExp("```" + language + "\\n([\\s\\S]*?)```", "gu"))].map((m) => m[1]);

/** Every ```sh chunk starting at a `curl` line; later shell lines in the same fence ride along on the previous chunk. */
const curlCommands = (): string[] => fences("sh").flatMap((block) => block.split(/\n(?=curl )/u));

function quickstartExamples(): Example[] {
  const out: Example[] = [];
  for (const [i, command] of curlCommands().entries()) {
    const body = /-d '([^']*)'/u.exec(command)?.[1];
    if (body === undefined || command.includes("$SUPPORTSEAL_URL/api/widget/")) continue; // /api/widget/* (config probe, form post) predates this API and has its own error shape
    const method = /-X (\w+)/u.exec(command)?.[1];
    expect(method, `api-quickstart.md curl #${i + 1} sends a body without an explicit -X; add -X POST or -X PATCH so the drift guard picks the right parser.`).toBeDefined();
    out.push({
      where: `quickstart curl #${i + 1} (${method})`,
      kind: requestKind(method!, /"\$SUPPORTSEAL_URL(\/api\/[^"?]*)/u.exec(command)?.[1] ?? ""),
      value: JSON.parse(body),
    });
  }
  for (const [i, block] of fences("json").entries()) {
    const value = JSON.parse(block) as Record<string, unknown>;
    if ("availability" in value) continue; // GET /api/widget/config: the public widget endpoint, not this API
    out.push({
      where: `quickstart json block #${i + 1}`,
      kind: "error" in value ? "error" : bodyKind(value),
      value,
    });
  }
  return out;
}

/** Which paged list a non-empty envelope is, by its first item; empty ones check the envelope only (emptyList). */
const listKind = (item: object): Example["kind"] =>
  "events" in item
    ? "webhookList"
    : "kind" in item
    ? "messageList"
    : "ticket" in item
      ? "conversationList"
      : "email" in item
        ? "contactList"
        : // The Contact check comes first, so a remaining `name` marks a Tag
          // item: { id, name } and nothing else. (Products list under a
          // `products` key, never in an items envelope.)
          "name" in item
          ? "tagList"
          : "product";

const bodyKind = (value: object): Example["kind"] => {
  const items = (value as { items?: unknown }).items;
  if (Array.isArray(items)) {
    // An empty page is a valid list response; with no item to inspect, only the
    // envelope can be checked. Classifying it as a Product (the old fall-through)
    // failed such an example with a misleading error.
    if (items.length === 0) return "emptyList";
    if (typeof items[0] === "object" && items[0] !== null) return listKind(items[0]);
  }
  return "identitySecret" in value
    ? "identitySecret"
    : "events" in value
    ? "webhook"
    : "products" in value
    ? "list"
    : "workspace" in value
      ? "whoami"
      : "delivery" in value
        ? "message"
        : "author" in value
          ? "draft"
          : "ticket" in value
          ? "conversation"
          : "email" in value
            ? "contact"
            : "product";
};

const json = (value: unknown, method: string) =>
  new Request("http://localhost/api/products", { method, body: JSON.stringify(value), headers: { "content-type": "application/json" } });

const productShape = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1).max(60),
  archived: z.boolean(),
  primaryColor: z.string().regex(/^#[0-9a-f]{6}$/u),
  supportEmail: z.string().email().nullable(),
  greeting: z.string().min(1).max(240).nullable(),
  domains: z.array(z.string()),
  widgetKey: z.string().regex(/^pk_[A-Za-z0-9_-]+$/u),
  formKey: z.string().regex(/^fk_[A-Za-z0-9_-]+$/u).nullable(),
  inboundEmail: z.string().email().nullable(),
  escalation: z.strictObject({ enabled: z.boolean(), afterMinutes: z.number().int().min(5).max(1440) }),
  diagnosticsEnabled: z.boolean(),
  identityVerification: z.strictObject({ secretSet: z.boolean() }),
});
const identitySecretShape = z.strictObject({
  productId: z.uuid(),
  identitySecret: z.string().regex(/^is_[A-Za-z0-9_-]{43}$/u),
});
const whoamiShape = z.strictObject({
  workspace: z.strictObject({ id: z.uuid(), name: z.string().min(1) }),
  token: z.strictObject({ id: z.uuid(), name: z.string().min(1), scopes: z.array(z.enum(Object.keys(API_SCOPES) as [ApiScope])), expiresAt: z.iso.datetime().nullable() }),
});
const attachmentShape = z.strictObject({
  id: z.uuid(),
  filename: z.string(),
  contentType: z.string(),
  size: z.number().int(),
  contentPath: z.string().startsWith("/api/v1/attachments/"),
});
const messageShape = z
  .strictObject({
    id: z.uuid(),
    conversationId: z.uuid(),
    kind: z.enum(["customer", "reply", "note"]),
    body: z.string(),
    author: z.strictObject({ type: z.enum(["customer", "user", "token"]), id: z.string().min(1).nullable(), name: z.string().nullable() }),
    attachments: z.array(attachmentShape),
    delivery: z.strictObject({ state: z.enum(["queued", "sent", "failed", "not_applicable"]) }),
    createdAt: z.iso.datetime(),
  })
  // serializeMessage fills id/name only from authorToken or the agent User; a
  // customer message has neither, so its author is always bare. ("user" with
  // nulls is legal: the author's account was deleted, agentUserId SetNull.)
  .superRefine((message, ctx) => {
    if (message.author.type === "customer" && (message.author.id !== null || message.author.name !== null)) {
      ctx.addIssue({ code: "custom", path: ["author"], message: "a customer message's author carries no id or name" });
    }
  });
const conversationShape = z.strictObject({
  id: z.uuid(),
  ticket: z.string().regex(/^[A-Z]+-\d+$/u),
  productId: z.uuid(),
  contactId: z.uuid(),
  status: z.enum(["OPEN", "PENDING", "CLOSED"]),
  channel: z.enum(["CHAT", "EMAIL"]),
  subject: z.string().nullable(),
  lastMessageAt: z.iso.datetime(),
  tags: z.array(z.string()),
  hasDraft: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
const draftShape = z.strictObject({
  conversationId: z.uuid(),
  kind: z.enum(["reply", "note"]),
  body: z.string().min(1),
  author: z.strictObject({ type: z.enum(["user", "token"]), id: z.string().min(1).nullable(), name: z.string().nullable() }),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
/** A paged list envelope; `T` is the item shape each page carries. */
const listOf = <T extends z.ZodType>(item: T) =>
  z.strictObject({ items: z.array(item).min(1), nextCursor: z.string().min(1).nullable() });
const conversationListShape = listOf(conversationShape);
const messageListShape = listOf(messageShape);
const contactShape = z.strictObject({
  id: z.uuid(),
  name: z.string().nullable(),
  // Not z.email(): the Workspace's acceptance is permissive and inbound
  // senders are stored as parsed, so stored addresses need no strict shape.
  email: z.string().nullable(),
  blocked: z.boolean(),
  createdAt: z.iso.datetime(),
});
const contactListShape = listOf(contactShape);
const tagShape = z.strictObject({
  id: z.uuid(),
  // Stored names are normalizeTagName's output: trimmed, lower-cased, 1..40
  // (internal spaces survive; only the ends are trimmed).
  name: z.string().min(1).max(MAX_TAG_NAME_LENGTH).regex(/^[^A-Z]*$/u, { message: "stored tag names are lower-cased" }),
});
const tagListShape = listOf(tagShape);
/** An empty page: a valid list response with no item whose shape could be checked. */
const emptyListShape = z.strictObject({ items: z.array(z.unknown()).length(0), nextCursor: z.string().min(1).nullable() });
const webhookShape = z.strictObject({
  id: z.uuid(),
  url: z.url({ protocol: /^https$/u }),
  description: z.string().max(MAX_WEBHOOK_DESCRIPTION).nullable(),
  events: z.array(z.enum(WEBHOOK_EVENT_TYPES)).min(1),
  enabled: z.boolean(),
  disabledReason: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  // Only on creation and rotation.
  secret: z.string().regex(/^whsec_[A-Za-z0-9_-]+$/u).optional(),
});
const webhookListShape = z.strictObject({ items: z.array(webhookShape.omit({ secret: true })).min(1), nextCursor: z.null() });
const errorShape = z.strictObject({
  error: z.strictObject({
    code: z.enum(Object.keys(API_ERROR_STATUS) as [keyof typeof API_ERROR_STATUS]),
    message: z.string(),
    details: z.array(z.strictObject({ field: z.string(), message: z.string() })).optional(),
  }),
});

describe.each([
  ["openapi.json", specExamples],
  ["api-quickstart.md", quickstartExamples],
])("examples in %s", (file, collect) => {
  const examples = collect();

  it("has examples to check", () => {
    expect(examples.length, `docs/${file} has no extractable examples; the drift guard would pass vacuously.`).toBeGreaterThan(3);
  });

  it("request bodies pass the real parsers and responses match the real shapes", async () => {
    for (const { where, kind, value } of examples) {
      const hint = `${where} is out of date. Update docs/${file} to match the route that serves it (src/lib/product-api.ts, src/app/api/v1).`;
      if (kind === "create") expect((await parseCreateBody(json(value, "POST"))).ok, hint).toBe(true);
      else if (kind === "patch") expect((await parsePatchBody(json(value, "PATCH"))).ok, hint).toBe(true);
      else if (kind === "messageCreate") expect(messageBody.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "conversationPatch") expect(conversationPatchBody.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "contactPatch") expect(contactPatchBody.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "draftPut") expect(draftBody.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "draft") expect(draftShape.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "message") expect(messageShape.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "conversation") expect(conversationShape.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "product") expect(productShape.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "list") {
        const list = z.strictObject({ products: z.array(productShape) }).safeParse(value);
        expect(list.error?.message, hint).toBeUndefined();
      } else if (kind === "whoami") expect(whoamiShape.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "conversationList") expect(conversationListShape.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "messageList") expect(messageListShape.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "contact") expect(contactShape.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "contactList") expect(contactListShape.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "tagList") expect(tagListShape.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "webhook") expect(webhookShape.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "webhookList") expect(webhookListShape.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "webhookCreate") expect(webhookCreateBody.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "webhookPatch") expect(webhookPatchBody.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "identitySecret") expect(identitySecretShape.safeParse(value).error?.message, hint).toBeUndefined();
      else if (kind === "emptyList") expect(emptyListShape.safeParse(value).error?.message, hint).toBeUndefined();
      else expect(errorShape.safeParse(value).error?.message, hint).toBeUndefined();
    }
  });
});

describe("api-quickstart.md vs the spec", () => {
  it("shows an empty page, so the emptyList classification is exercised", () => {
    const kinds = quickstartExamples().map((example) => example.kind);
    expect(
      kinds,
      "api-quickstart.md no longer shows an empty page ({ items: [], nextCursor: null }); add one back so the drift guard's emptyList branch is not vacuous.",
    ).toContain("emptyList");
  });

  it("only calls documented methods on documented paths", () => {
    const documented = new Set(operations.map(({ method, path: route }) => `${method} ${route}`));
    const called = new Set<string>();
    for (const command of curlCommands()) {
      const url = /"\$SUPPORTSEAL_URL(\/api\/[^"?]*)/u.exec(command)?.[1];
      // The widget config and the live spec itself are public endpoints, not operations of this API.
      if (!url || url.startsWith("/api/widget/") || url === "/api/openapi.json") continue;
      const method = /-X (\w+)/u.exec(command)?.[1] ?? "GET";
      called.add(`${method} ${url.replace("/api/v1/products/$PRODUCT_ID", "/api/v1/products/{productId}").replace("$PRODUCT_ID", "{id}").replace("$CONVERSATION_ID", "{conversationId}").replace("$CONTACT_ID", "{contactId}").replace("$WEBHOOK_ID", "{webhookId}")}`);
    }
    expect(called.size, "No curl calls found in api-quickstart.md.").toBeGreaterThan(0);
    for (const call of called) {
      expect(documented.has(call), `api-quickstart.md calls "${call}", which docs/openapi.json does not document. Fix the quickstart or the spec.`).toBe(true);
    }
    expect(called.size, "The quickstart no longer exercises every documented operation.").toBe(documented.size);
  });

  it("hard-codes no server URL outside the variables block (snippets use WIDGET_SERVER_URL / WIDGET_KEY)", () => {
    const [variables] = fences("sh");
    const rest = quickstart.replace(variables, "");
    expect(
      rest,
      "api-quickstart.md contains the literal hosted URL outside the first variables block. Curl blocks must use $SUPPORTSEAL_URL and HTML/JSX snippets the WIDGET_SERVER_URL / WIDGET_KEY placeholders, so a self-hosted copy-paste cannot ship the wrong server.",
    ).not.toContain("dashboard.supportseal.app");
    for (const block of [...fences("html"), ...fences("jsx")]) {
      expect(block, "Embed snippets must use WIDGET_SERVER_URL/widget.js and data-key=\"WIDGET_KEY\" placeholders.").toMatch(/WIDGET_SERVER_URL\/widget\.js[\s\S]*WIDGET_KEY/u);
    }
  });

  it("points readers at the live spec route", () => {
    expect(quickstart, "api-quickstart.md must link the live spec at $SUPPORTSEAL_URL/api/openapi.json (src/app/api/openapi.json/route.ts).").toContain("$SUPPORTSEAL_URL/api/openapi.json");
  });

  it("uses $SUPPORTSEAL_URL everywhere and never a literal host in curl commands", () => {
    for (const command of curlCommands()) {
      if (!command.startsWith("curl")) continue;
      expect(command, "api-quickstart.md curl examples must use $SUPPORTSEAL_URL, not a literal host.").toMatch(/\$SUPPORTSEAL_URL/u);
    }
  });
});
