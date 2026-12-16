-- The Data API serves schema api and nothing else.
--
-- A new Supabase project serves public and graphql_public, and the dashboard
-- has a setting for it ("Exposed schemas"). The choice is stored here, in the
-- database, instead: it travels with the code, so no project can be left
-- serving the default schemas because a click was forgotten. PostgREST prefers
-- configuration stored in the database to its other configuration.
alter role authenticator set pgrst.db_schemas = 'api';

-- Tell the running Data API to pick the change up.
notify pgrst, 'reload config';
notify pgrst, 'reload schema';
