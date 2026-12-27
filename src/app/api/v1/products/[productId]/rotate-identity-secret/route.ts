import { apiError, PRIVATE_NO_STORE } from "@/lib/api-errors";
import { v1Route } from "@/lib/api/v1-route";
import { rotateProductIdentitySecret } from "@/lib/products";

export const dynamic = "force-dynamic";

/**
 * Create or replace a Product's identity-verification secret (VQ3, maintainer
 * override 2026-12-05; dashboard counterpart: Product settings "Rotate secret").
 * The secret is returned once, in this response, and nowhere else in the API.
 * Same core as the dashboard: immediate, refused while archived. Needs
 * `products:secrets`, a scope no preset includes. Not replayable: an
 * idempotency store would keep a copy of the secret.
 */
export const POST = v1Route<{ productId: string }>(
  { operationId: "rotateProductIdentitySecret", scope: "products:secrets" },
  async ({ db, scope, params, auditResource }) => {
    // The scoped read answers another Workspace's id with the uniform 404.
    const product = await db.product.findUniqueOrThrow({ where: { id: params.productId }, select: { id: true } });
    auditResource("product", product.id);
    const rotated = await rotateProductIdentitySecret({
      ctx: { workspace: { id: scope.workspaceId }, role: "ADMIN" },
      productId: product.id,
    });
    if (!rotated.ok) {
      return rotated.kind === "archived"
        ? apiError("conflict", "This Product is archived; unarchive it first.")
        : apiError("internal_error", "Could not rotate the identity secret. Retry.");
    }
    return Response.json({ productId: product.id, identitySecret: rotated.identitySecret }, { headers: PRIVATE_NO_STORE });
  },
);
