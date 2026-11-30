# Dispatch: Supabase

Everything the database needs, as code. No dashboard clicks for the schema.

```
supabase/
  config.jsonc        local config + Google sign-in + session limits
  migrations/         7 files: profiles, posts/media, social, RLS, functions, saves, comments
  tests/database/     pgTAP tests (153 checks)
```

## Local

```
supabase start
export GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=...   # before start, for Google sign-in
supabase test db
supabase db reset        # re-run all migrations + seed
```

## Hosted project

1. `supabase link --project-ref <ref>` then `supabase db push`. This applies the migrations. CI does it on merge to `main` (needs `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_PROJECT_REF`).
2. Auth settings in `config.jsonc` (Google provider, redirect URLs, sessions) are **not** applied by `db push`. This CLI has no command to push them. They sync through Supabase's GitHub integration (Project settings > Integrations), which needs a `[remotes.<name>]` entry for a persistent production branch. Otherwise set them once in the dashboard:
   - Auth > Providers > Google: enable, paste client id and secret
   - Auth > URL configuration: site URL and redirect URLs
   - Auth > Sessions: time-box 720h, inactivity 168h (Pro plan)
   - Auth > Providers > Email: off

## Who can do what

| Caller | Allowed |
|---|---|
| anon | read profiles, posted posts, media, stats, comments (deleted ones are blank), follows |
| authenticated | create own profile once; insert text posts; edit title/content/caption; comment; like; save (private) and organise saves in folders; follow; `delete_post`, `delete_comment` |
| service_role (Vercel functions) | `prepare_post`, `finalize_post`, `cleanup_stale_drafts`, `list_purgeable_media`, `mark_media_purged` |

Photo, video and carousel posts can only be created through `prepare_post`, then published by `finalize_post`. Allowed values for `type`, `status`, `kind` and `relationship` are checked in code (`prepare_post` checks type, kind and mime).

## How the app calls this

There is no separate backend for plain CRUD. Supabase turns the tables into a REST API, and the grants plus RLS policies are the handlers: the browser reads and writes tables directly with the user's JWT, and Postgres decides what is allowed. Functions exist only where a table write is not enough.

| Action | How |
|---|---|
| Feed, post page, comments, stats | `select` on tables (no functions, no views) |
| Create profile, text post, comment, like, save, folder, follow | `insert` on the table |
| Edit post (title/content/caption), edit comment, rename folder, move a save | `update`, limited to those columns |
| Unlike, unsave, unfollow, delete folder | `delete` on the table |
| Delete post, delete comment | RPC `delete_post`, `delete_comment` (soft delete) |
| Photo / video / carousel post | service role only: `prepare_post`, `finalize_post` |
| Cleanup and purge | service role only: `cleanup_stale_drafts`, `list_purgeable_media`, `mark_media_purged` |

Not written yet: the Vercel functions that call the service-role functions, and the frontend calls themselves.

## Known gaps

- Deleting a user account is not designed. Foreign keys block deleting a user who has posts.
- A deleted comment stays readable with its text blanked, so it keeps its place in the thread and replies stay attached. The client shows "This comment was deleted." Its author id is still readable.
