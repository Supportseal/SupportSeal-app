import { authorizeAdminApi } from "@/lib/admin-api";
import { apiError, guardApi } from "@/lib/api-errors";
import { productResponse } from "@/lib/product-api";
import { ensureProductInboundEmail, getProductForWorkspace } from "@/lib/products";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Allocate the Product's inbound email address when it has none (dashboard
 * counterpart: Email tab "Generate inbound address"). Products created since
 * inbound addresses existed already have one, and then this returns the
 * Product unchanged, so it is safe to call again. Token-only; another
 * Workspace's id answers 404 exactly like an unknown id.
 */
export function POST(request: Request, { params }: RouteContext) {
  return guardApi(async () => {
    const auth = await authorizeAdminApi(request, "products:write");
    if (!auth.ok) return auth.response;

    const { id } = await params;
    const ctx = { workspace: { id: auth.ctx.workspaceId }, role: "ADMIN" as const };
    const result = await ensureProductInboundEmail({ ctx, productId: id });
    if (!result.ok) {
      return result.error === "Product not found."
        ? apiError("not_found", "Product not found.")
        : apiError("internal_error", "Could not allocate an inbound address. Retry.");
    }
    const product = await getProductForWorkspace(auth.ctx.workspaceId, id);
    if (!product) return apiError("not_found", "Product not found.");
    return productResponse(product);
  });
}
