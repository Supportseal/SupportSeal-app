-- Paid plan picked at sign-up (src/lib/plan-offer.ts). Nullable: existing
-- Workspaces have no pending offer.
ALTER TABLE "workspaces" ADD COLUMN "pendingPlanOffer" TEXT;
