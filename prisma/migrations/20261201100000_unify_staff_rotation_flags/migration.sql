-- Receives Leads is the single staff rotation control for both lead assignment
-- and incoming calls. Preserve the legacy column for compatibility while
-- aligning existing data and indexing the canonical flag.
UPDATE "memberships"
SET "availableForLeads" = "receivesLeads"
WHERE "availableForLeads" IS DISTINCT FROM "receivesLeads";

DROP INDEX IF EXISTS "memberships_organizationId_availableForLeads_voiceBusy_last_idx";

CREATE INDEX "memberships_organizationId_receivesLeads_voiceBusy_last_idx"
ON "memberships"("organizationId", "receivesLeads", "voiceBusy", "lastCallAssignedAt");
