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
import { recordSignupSource } from "@/lib/signup-source";
import { prisma } from "@/lib/prisma";
import { isHostedMode } from "@/lib/hosting";
import {
  deserializePlanIntent,
  parsePlanIntent,
  PLAN_INTENT_COOKIE,
  planOnboardingPath,
} from "@/lib/plan-intent";
import { rememberPlanOffer } from "@/lib/plan-offer";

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
  const firstRunForm = formData.has("workspaceName");
  const membership = await getPrimaryMembership(user.id);
  if (membership && firstRunForm) {
    // A stale first-run form: this account got a Workspace after the form
    // was shown (a double submit, or an invite accepted in another tab).
    // Resume setup instead of adding a Product to that Workspace.
    redirect("/onboarding");
  }
  if (!membership) {
    // Check the Product fields first, so a refused Product leaves no
    // Workspace behind.
    const checked = checkProductNameAndColour({ name, primaryColor: color });
    if (!checked.ok) redirect(retry(checked.error));
    const created = await createWorkspaceService({
      userId: user.id,
      name: String(formData.get("workspaceName") ?? ""),
    });
    if (!created.ok) redirect(retry(created.error));
    // A visitor who picked a paid plan on the pricing page starts on Free with
    // no card. The pick moves from the cookie to the Workspace, and the
    // dashboard offers its checkout after the first test message
    // (src/lib/plan-offer.ts). Saving it is best effort: setup continues.
    const cookieStore = await cookies();
    const intent = picked ?? deserializePlanIntent(cookieStore.get(PLAN_INTENT_COOKIE)?.value);
    cookieStore.delete(PLAN_INTENT_COOKIE);
    if (intent && isHostedMode()) {
      await rememberPlanOffer(created.workspaceId, intent).catch((error: unknown) => {
        console.error("[plan-offer] saving the plan picked at sign-up failed:", error);
      });
    }
  }

  const ctx = await requireWorkspace("/onboarding");
  const result = await createProduct({ ctx, name, primaryColor: color });
  if (!result.ok) redirect(retry(result.error));
  revalidatePath("/", "layout");
  redirect("/onboarding/domain");
}

export async function saveDomainsAction(formData: FormData): Promise<void> {
  const ctx = await requireWorkspace("/onboarding");
  const product = await prisma.product.findFirst({
    where: { workspaceId: ctx.workspace.id },
    orderBy: { createdAt: "asc" },
  });
  if (!product) redirect("/onboarding/product");

  // Optional "How did you find us?" answer (hosted only), never in the way of
  // setup.
  await recordSignupSource({
    userId: ctx.user.id,
    source: formData.get("signupSource"),
    detail: formData.get("signupSourceDetail"),
  }).catch((error: unknown) => {
    console.error(`failed to store the sign-up source for user ${ctx.user.id}:`, error);
  });

  const raw = String(formData.get("domains") ?? "");
  const allowLocalhost = String(formData.get("allowLocalhost") ?? "") === "on";
  const entries = raw
    .split(/[\n,]+/u)
    .map((entry) => entry.trim())
    .filter(Boolean);

  // Returning to this step submits the saved domains again: those count as
  // accepted, so an unchanged list continues to Install.
  const saved = await prisma.productDomain.findMany({
    where: { productId: product.id },
    select: { domain: true },
  });
  const allowed = new Set(saved.map((row) => row.domain));
  let accepted = 0;
  for (const entry of [...entries, ...(allowLocalhost ? ["localhost"] : [])]) {
    const domain = normalizeDomain(entry);
    if (!domain) continue;
    if (allowed.has(domain) || (await addProductDomain({ ctx, productId: product.id, domain })).ok) {
      accepted += 1;
    }
  }
  revalidatePath("/", "layout");
  if (accepted === 0 && entries.length > 0) {
    redirect(`/onboarding/domain?error=invalid`);
  }
  redirect("/onboarding/install");
}
