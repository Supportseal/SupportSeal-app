import Link from "next/link";
import { IconChevronRight } from "@tabler/icons-react";

import { ProductMark } from "@/components/product-identity";
import { Badge } from "@/components/ui/badge";
import { listProducts, type ProductWithDomains } from "@/lib/products";
import { requireWorkspace } from "@/lib/workspace";
import { SettingsHeader } from "../settings-header";
import { CreateProductDialog } from "./create-product-dialog";

export const metadata = { title: "Products" };

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ create?: string }> }) {
  const [ctx, { create }] = await Promise.all([requireWorkspace("/settings/products"), searchParams]);
  const products = await listProducts(ctx.workspace.id);
  // Keyed on the URL so the sidebar's "Create product" link also opens it from this page.
  const createButton =
    ctx.role === "ADMIN" ? <CreateProductDialog key={create ?? "closed"} defaultOpen={create !== undefined} /> : null;

  return (
    <div className="space-y-6">
      <SettingsHeader title="Products" action={products.length > 0 ? createButton : null} />

      {products.length === 0 ? (
        <div className="space-y-4 rounded-lg border border-dashed border-border p-8 text-center">
          <p className="font-medium text-heading">No products yet</p>
          {createButton}
        </div>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {products.map((product) => (
            <ProductRow key={product.id} product={product} />
          ))}
        </ul>
      )}
    </div>
  );
}

function ProductRow({ product }: { product: ProductWithDomains }) {
  return (
    <li>
      <Link href={`/settings/products/${product.id}`} className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-hover">
        <ProductMark name={product.name} color={product.primaryColor} size="sm" />
        <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3">
          <span className="flex min-w-0 items-center gap-2 sm:w-2/5">
            <span className="truncate font-medium text-heading">{product.name}</span>
            {product.archivedAt ? (
              <Badge variant="light" color="secondary">
                Archived
              </Badge>
            ) : null}
          </span>
          <span className="block min-w-0 truncate text-body sm:flex-1">
            {product.domains.map((d) => d.domain).join(", ")}
          </span>
        </span>
        <IconChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
      </Link>
    </li>
  );
}
