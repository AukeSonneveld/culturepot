-- The Breeze community: people signing in with a breeze.social Google Workspace account join it.
-- Leaves an existing row (e.g. from the local seed) as it is.
INSERT INTO "communities" ("slug", "name", "email_domain")
VALUES ('breeze', 'Breeze', 'breeze.social')
ON CONFLICT ("slug") DO NOTHING;
