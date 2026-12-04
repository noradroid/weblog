# weblog

A responsive web microblog. React + Vite frontend, Supabase (Postgres, Auth) for data and sign-in, Vercel functions for uploads, object storage for media.

```
frontend/    React + Vite app, on mock data for now
supabase/    config, migrations, pgTAP tests (the whole backend schema as code)
```

Status: the database layer is done and tested. The frontend still runs on mock data. The Vercel functions and the frontend-to-Supabase wiring are not written yet.

## Frontend

React + Vite. One file of UI (`frontend/src/App.jsx`). It runs on mock data, so nothing is connected to Supabase yet.

```
cd frontend
npm install
npm run dev
npm run build
```

`vercel.json` rewrites every path to `index.html` so share links like `/p/<id>` open the post page on a fresh load.

### What is mocked

| In `App.jsx` | Replace with |
|---|---|
| `SEED`, `SEED_COMMENTS` | Supabase reads: posts joined with `post_media` and `post_stats`; comments for the post |
| Google sign-in button, handle screen | `supabase.auth.signInWithOAuth({ provider: "google" })`, then insert into `user_profiles` |
| Composer publish (text) | insert into `posts` as `type = 'text'` |
| Composer publish (photo / video / carousel) | Vercel functions: prepare and sign, PUT each file to storage, confirm each file, finalize (see "Upload flow") |
| Comment add / edit / delete | insert / update `comment` / `delete_comment` RPC |
| Save button | insert / delete on `user_saves` |
| `postUrl(id)` | already `${origin}/p/${id}`, uses the post uuid once real |

### Comments

`buildThreads()` groups the flat comment list into threads with one level of indentation, like YouTube. A deleted comment stays in the list (`deleted: true`, text blank), so it keeps its place and its replies stay under it. The UI shows "This comment was deleted." Matches the API: `delete_comment` blanks the text and the row stays readable.

### Saves

The bookmark button maps to `user_saves (user_id, post_id, save_folder_id, created_at)`. `save_folder_id` points at `save_folders (id, name, user_id, created_at, updated_at)`. There is no folder picker yet, so saves go in with no folder.

## Supabase

Everything the database needs, as code. No dashboard clicks for the schema.

```
supabase/
  config.jsonc        local config + Google sign-in + session limits
  migrations/         7 files: profiles, posts/media, social, RLS, functions, saves, comments
  tests/database/     pgTAP tests (207 checks)
```

### Local

```
supabase start
export GOOGLE_OAUTH_CLIENT_ID=... GOOGLE_OAUTH_CLIENT_SECRET=...   # before start, for Google sign-in
supabase test db
supabase db reset        # re-run all migrations + seed
```

### Hosted project

1. `supabase link --project-ref <ref>` then `supabase db push`. This applies the migrations. CI does it on push to `master` (needs `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_PROJECT_REF`).
2. Auth settings in `config.jsonc` (Google provider, redirect URLs, sessions) are **not** applied by `db push`. This CLI has no command to push them. They sync through Supabase's GitHub integration (Project settings > Integrations), which needs a `[remotes.<name>]` entry for a persistent production branch. Otherwise set them once in the dashboard:
   - Auth > Providers > Google: enable, paste client id and secret
   - Auth > URL configuration: site URL and redirect URLs
   - Auth > Sessions: time-box 720h, inactivity 168h (Pro plan)
   - Auth > Providers > Email: off

### Who can do what

| Caller | Allowed |
|---|---|
| anon | read profiles, posted posts, media, stats, comments (deleted ones are blank), follows |
| authenticated | create own profile once; insert text posts; edit title/content/caption; comment; like; save (private) and organise saves in folders; follow; `delete_post`, `delete_comment` |
| service_role (Vercel functions) | `prepare_post`, `confirm_media`, `finalize_post`, `replace_media`, `commit_post_media`, `discard_pending_post`, `cleanup_stale_drafts`, `list_purgeable_media`, `mark_media_purged` |

Allowed values for `type`, `status`, `kind` and `relationship` are plain text, checked in code (`prepare_post` checks type, kind and mime).

### Upload flow

Photo, video and carousel posts can only be created through `prepare_post`, then confirmed item by item with `confirm_media` as each upload completes (the caller HEADs the object first), then published by `finalize_post`, which refuses while any item is unconfirmed.

Swapping a file in a posted post: `replace_media` creates a hidden pending row in the same slot (clients keep seeing the old file), the new file is uploaded and `confirm_media`d, and `commit_post_media` runs when the user submits the post edit. It flags the old file deleted and returns its keys, so the caller deletes the objects right away and calls `mark_media_purged`. Swaps never committed are discarded by `cleanup_stale_drafts`; `list_purgeable_media` is the backstop.

Abandoning a post that never finished uploading: `discard_pending_post` soft-deletes the post and its media rows and returns every key, so the caller deletes the objects from the bucket immediately and then calls `mark_media_purged`. On reopen the client reads its own `pending_upload` post (the owner can select it), reopens the composer on it and asks only for the files not yet confirmed.

### Error codes

Errors are raised with PostgREST's custom `PTxxx` SQLSTATEs, so the HTTP status is the one you would expect. Plain codes such as `54000` or `55000` would come back as 500.

| Code | HTTP | Meaning |
|---|---|---|
| `PT404` | 404 | post, comment or media not found (or not yours) |
| `PT409` | 409 | media not uploaded, so the post or edit cannot be published yet |
| `PT429` | 429 | daily post or upload limit reached |
| `42501` | 401 / 403 | RLS or grant denied |
| `22023` | 400 | invalid type, kind, mime or size |

The frontend switches on the `code` field, never on the message text. Calls that go through a Vercel function get that function's own error shape.

### Limits

- 4 posts per user per calendar day in Singapore time (GMT+8, resets at 00:00 SGT), all post types. Deleted posts still count. Enforced by a trigger on `posts`, so it covers direct text posts and `prepare_post` alike.
- 40 media uploads per user per calendar day (GMT+8). Every media row counts: carousel items, replacements and deleted files. Max 10 items per post. Enforced by a trigger on `post_media`.
- No limits on comments, likes, saves or follows.

### How the app calls this

There is no separate backend for plain CRUD. Supabase turns the tables into a REST API (PostgREST), and the grants plus RLS policies are the handlers: the browser reads and writes tables directly with the user's JWT, and Postgres decides what is allowed. Functions exist only where a table write is not enough.

| Action | How |
|---|---|
| Feed, post page, comments, stats | `select` on tables (no functions, no views) |
| Create profile, text post, comment, like, save, folder, follow | `insert` on the table |
| Edit post (title/content/caption), edit comment, rename folder, move a save | `update`, limited to those columns |
| Unlike, unsave, unfollow, delete folder | `delete` on the table |
| Delete post, delete comment | RPC `delete_post`, `delete_comment` (soft delete) |
| Photo / video / carousel post, file swap, discard | service role only, via Vercel functions: `prepare_post`, `confirm_media`, `finalize_post`, `replace_media`, `commit_post_media`, `discard_pending_post` |
| Cleanup and purge | service role only: `cleanup_stale_drafts`, `list_purgeable_media`, `mark_media_purged` |

Not written yet: the Vercel functions that call the service-role functions, and the frontend calls themselves.

### Known gaps

- Deleting a user account is not designed. Foreign keys block deleting a user who has posts.
- A deleted comment stays readable with its text blanked, so it keeps its place in the thread and replies stay attached. The client shows "This comment was deleted." Its author id is still readable.
- The pgTAP tests have run on a plain Postgres stand-in, not yet on `supabase test db`. The CI workflow has not been run.
