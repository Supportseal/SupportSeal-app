-- Where a sign-up came from (docs/analytics.md): the `?ref=` slug of the
-- marketing link they followed, and their optional answer to "How did you
-- find us?" in the setup wizard. All nullable: existing accounts and
-- self-hosted installs have none.
ALTER TABLE "users" ADD COLUMN "signupRef" TEXT;
ALTER TABLE "users" ADD COLUMN "signupSource" TEXT;
ALTER TABLE "users" ADD COLUMN "signupSourceDetail" TEXT;
