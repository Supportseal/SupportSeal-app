"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";

import {
  addProductDomain,
  checkProductNameAndColour,
  createProduct,
  normalizeDomain,
} from "@/lib/products";
import {
  createWorkspace as createWorkspaceService,
  getPrimaryMembership,
  requireWorkspace,
} from "@/lib/workspace";
import { getSessionUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { isHostedMode } from "@/lib/hosting";
import {
  deserializePlanIntent,
  parsePlanIntent,
  PLAN_INTENT_COOKIE,
  planCheckoutPath,
  planOnboardingPath,
} from "@/lib/plan-intent";

export async function createProductAction(formData: FormData): Promise<void> {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=%2Fonboarding");
  // Hidden fields come from a plan picked just now; the sign-up cookie may be
  // older, so the fields win and the error redirect keeps them.
  const picked = parsePlanIntent(formData.get("plan"), formData.get("interval"));
  const retry = (error: string) =>
    `${picked ? `${planOnboardingPath(picked)}&` : "/onboarding/product?"}error=${encodeURIComponent(error)}`;

  const name = String(formData.get("name") ?? "");
  const color = String(formData.get("primaryColor") ?? "#2563eb");

  // The first Product step also creates the Workspace (and is the
  // self-hosted first run): its name arrives pre-filled on the same form.
  if (!(await getPrimaryMembership(user.id))) {
    // Check the Product fields first, so a refused Product leaves no
    // Workspace behind.
    const checked = checkProductNameAndColour({ name, primaryColor: color });
    if (!checked.ok) redirect(retry(checked.error));
    const created = await createWorkspaceService({
      userId: user.id,
      name: String(formData.get("workspaceName") ?? ""),
    });
    if (!created.ok) redirect(retry(created.error));
  }

  const ctx = await requireWorkspace("/onboarding");
  const result = await createProduct({ ctx, name, primaryColor: color });
  if (!result.ok) redirect(retry(result.error));
  revalidatePath("/", "layout");
  // A visitor who picked a paid plan on the pricing page goes to checkout
  // now that the Workspace exists; the billing page links back to setup.
  const cookieStore = await cookies();
  const intent = picked ?? deserializePlanIntent(cookieStore.get(PLAN_INTENT_COOKIE)?.value);
  cookieStore.delete(PLAN_INTENT_COOKIE);
  if (intent && isHostedMode()) redirect(planCheckoutPath(intent));
  redirect("/onboarding/domain");
}

export async function saveDomainsAction(formData: FormData): Promise<void> {
  const ctx = await requireWorkspace("/onboarding");
  const product = await prisma.product.findFirst({
    where: { workspaceId: ctx.workspace.id },
    orderBy: { createdAt: "asc" },
  });
  if (!product) redirect("/onboarding/product");

  const raw = String(formData.get("domains") ?? "");
  const allowLocalhost = String(formData.get("allowLocalhost") ?? "") === "on";
  const entries = raw
    .split(/[\n,]+/u)
    .map((entry) => entry.trim())
    .filter(Boolean);

  let added = 0;
  for (const entry of entries) {
    const domain = normalizeDomain(entry);
    if (!domain) continue;
    const result = await addProductDomain({ ctx, productId: product.id, domain });
    if (result.ok) added += 1;
  }
  if (allowLocalhost) {
    const result = await addProductDomain({ ctx, productId: product.id, domain: "localhost" });
    if (result.ok) added += 1;
  }
  revalidatePath("/", "layout");
  if (added === 0 && entries.length > 0) {
    redirect(`/onboarding/domain?error=invalid`);
  }
  redirect("/onboarding/install");
}

export async function skipDomainsAction(): Promise<void> {
  redirect("/onboarding/install");
}
