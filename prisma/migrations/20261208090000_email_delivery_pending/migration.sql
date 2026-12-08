-- Outbox intent for emailed agent replies (issue #103): the PENDING row is
-- written before the send, so a crash before an outcome is recorded is
-- visible on the delivery ledger.
ALTER TYPE "EmailDeliveryStatus" ADD VALUE 'PENDING';
