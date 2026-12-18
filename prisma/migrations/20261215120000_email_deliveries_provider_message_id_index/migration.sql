-- The inbound loop guard looks up outbound SES Message-IDs across every
-- Product. The unique index puts productId between direction and
-- providerMessageId, so it cannot serve that lookup.
CREATE INDEX "email_deliveries_direction_providerMessageId_idx" ON "email_deliveries"("direction", "providerMessageId");
