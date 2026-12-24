# weblog

A responsive web microblog. React + Vite frontend, Supabase (Postgres, Auth, Storage) for data, sign-in and media, Vercel functions for uploads.

```
frontend/    React + Vite app, on mock data for now
supabase/    config, migrations, pgTAP tests (the whole backend schema as code)
```

Status: the database layer and the media bucket are done and tested. The upload Vercel functions (`api/`) and the browser helper (`src/upload.js`) are written. Comments, comment and post likes, tag pages and tag subscriptions read and write Supabase for real posts (`src/social.js`, `src/posts.js`); seed posts keep them in memory. Follows and friends read and write Supabase (`fetchFollows`, `setFollow` in `src/social.js`). Saves still run on mock data.

## Frontend

React + Vite. One file of UI (`frontend/src/App.jsx`). It runs on mock data, so nothing is connected to Supabase yet.

```
cd frontend
npm install
npm run dev
npm run build
```

`vercel.json` rewrites every path to `index.html` so share links like `/u/<handle>/<id>` open the post page on a fresh load. Only the id finds the post: `/p/<id>` and links with an old handle still work, and the address is corrected to the current handle once the post loads.

### What is mocked

| In `App.jsx` | Replace with |
|---|---|
| `SEED`, `SEED_COMMENTS` | nothing: sample content shown next to real posts while the `show_seed_content` flag is on |
| Save button | insert / delete on `user_saves` |

### Text posts with images

A text post is written as blocks: text and images, added at the end with + Text and + Image and moved with the arrows (text moves between blocks by cut and paste). Up to 10 images, photos only. The post is stored as Markdown in `content`, where a paragraph that is only `![caption](media:N)` shows image N (its `post_media.sequence`) there, caption under it (`]` and `\` in a caption are stored as `\]` and `\\`); only the post's own images, never an outside address. A text post with no images is still a plain insert; with images it goes through `prepare_post` with type `text` and `p_content`, like a media post. After publishing, words and captions can be edited and images moved or removed, but not added; a removed image's file stays until the post is deleted.

### Drafts

The composer saves what you write as a draft, as you go and when it closes. Drafts stay in this browser (`src/drafts.js`, IndexedDB, files included), separately for each account. Publishing removes the draft; a media post keeps its draft until the upload finishes.

### Comments

`buildThreads()` groups the flat comment list into threads with one level of indentation, like YouTube. A deleted comment stays in the list (`deleted: true`, text blank), so it keeps its place and its replies stay under it. The UI shows "This comment was deleted." Matches the API: `delete_comment` blanks the text and the row stays readable.

### Blogs

`/` is the main page; signed in, it goes to your own blog, which is also where publishing a post lands you. `/feed` is the feed, open to guests. Signing in from a post, blog or tag page returns there.

`/u/<username>` is a user's blog; Profile in the nav opens your own. The owner's Customise button sets the blog name, description, layout (grid or feed), colour and animation, and every visitor sees the result. The colour defaults to Mist green; light or dark is up to the visitor. Animations (`src/effects.jsx`) are CSS only, play behind the posts, and are hidden for visitors whose system asks for reduced motion. These are real Supabase reads and writes (`src/blog.js`) on `user_blog_settings`, one optional row per user, where no row means defaults. A new customisation option is a new column there. The Follow button and the Friends tab are real (`user_connections`, `user_friends`).

### Saves

The bookmark button maps to `user_saves (user_id, post_id, created_at)`, held in `migrations_hold/user_saves.sql`. Folders (`save_folders`, plus `user_saves.save_folder_id`) are held separately in `migrations_hold/save_folders.sql` until there is a folder picker.

## Supabase

Everything the database needs, as code. No dashboard clicks for the schema.

```
supabase/
  config.jsonc        local config + Google sign-in + session limits
  migrations/         deployed: profiles (with username changes), blog settings, posts (media, stats, tags on posts), comments, likes, tag subscriptions, their RLS and functions; storage_* files for the media bucket
  migrations_hold/    written, not deployed: user_saves, save_folders
  tests/database/     pgTAP tests for what is deployed
  tests_hold/         tests for the held migrations; outside tests/ so `supabase test db` skips them
```

Schemas: `public` holds the tables and the functions the API calls (`prepare_post`, `verify_media`, `delete_post`, …). `weblog` holds functions only the database calls: trigger functions, tag helpers, `add_media_item`, `confirm_media`, `finalize_post` and `app_setting_int`. `weblog` is not an API schema, so nothing outside the database can call them. New internal functions go in `weblog`.

### Local

```
supabase start
export GOOGLE_OAUTH_CLIENT_ID=...   # before start, for Google sign-in
supabase test db
supabase db reset        # re-run all migrations + seed
```

SSO is off unless `VITE_SSO_ENABLED=true`. With it off, the dev server skips Google sign-in: "Continue with Google" signs you in inside the browser only, without going to Google, and sends nothing to Supabase, so it also runs without `VITE_SUPABASE_URL`. Builds fail unless it is `true`, so set `VITE_SSO_ENABLED=true` in Vercel's environment variables (Production and Preview).

To test against the local database with a real session, run `npm run dev:local` (Vite mode `localdb`, settings in `.env.localdb`). Pretend sign-in then signs in as the dev user from `supabase/seed.sql`: the dev server mints its token with the local JWT secret (`/__dev/token` in `vite.config.js`, dev server and local Supabase only), so likes, comments, subscriptions, text posts and blog settings are written for real and checked by the database rules. The dev user has no profile until you pick a handle; `supabase db reset` starts it over.

### Hosted project

Login

```
npx supabase login
```

Link this project

```
npx supabase link --project-ref <SUPABASE_PROJECT_REF>
```

Preview what will be applied (supabase/migrations folder)

```
npx supabase db push --remote --dry-run
```

Push changes

```
npx supabase db push --remote --yes
```

1. `supabase link --project-ref <ref>` then `supabase db push`. This applies the migrations. CI does it on push to `master` (needs `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_PROJECT_REF`).
2. Auth settings in `config.jsonc` (Google provider, redirect URLs, sessions) are **not** applied by `db push`. This CLI has no command to push them. They sync through Supabase's GitHub integration (Project settings > Integrations), which needs a `[remotes.<name>]` entry for a persistent production branch. Otherwise set them once in the dashboard:
   - Auth > Providers > Google: enable, paste the client id (no secret needed)
   - Auth > URL configuration: site URL and redirect URLs
   - Auth > Sessions: time-box 720h, inactivity 168h (Pro plan)
   - Auth > Providers > Email: off
3. Storage > Settings: the global upload size limit must be at least 50 MB, or it caps the bucket's own limit. Migrations create the `media` bucket.

### Google sign-in

The app sends Google sign-in straight to Google, so Google's page names this site instead of `<project-ref>.supabase.co`. Google returns an ID token to `/auth/callback`, which passes it to Supabase's `signInWithIdToken`.

1. Set `VITE_GOOGLE_CLIENT_ID` (the OAuth Web client ID) in `.env` and in Vercel's environment variables (Production and Preview); builds fail without it. It must be the same client as Supabase > Auth > Providers > Google (and `GOOGLE_OAUTH_CLIENT_ID`), or Supabase rejects the token with an audience error. Supabase needs no client secret.
2. In Google Cloud > Clients > the Web client > **Authorized redirect URIs**, add `https://<site>/auth/callback` and `http://localhost:5173/auth/callback` (each dev port you use).
3. In Google Auth Platform > Branding > **Authorized domains**, add the site's domain (`vercel.app` itself isn't accepted; use the full `<name>.vercel.app`).

| Error | Fix |
|---|---|
| `redirect_uri_mismatch` | Click **error details** on Google's page, and add the `redirect_uri` shown exactly to step 2. Changes can take minutes to hours. |
| "Sign-in failed. Start again from this tab." | Sign-in was started in another tab or session. |

### Who can do what

Saves and save folders below are designed and tested but held in `migrations_hold/` (`user_saves.sql`, `save_folders.sql`). To deploy one, give the file a new timestamp later than the last applied migration and move its tests from `tests_hold/` to `tests/database/` (`user_saves.test.sql`; `save_folders.test.sql`, which replaces `user_saves.test.sql`). `save_folders` needs `user_saves` first. Apply migrations before deploying a frontend that uses them: the app reads `user_profiles.username_changed_at` at sign-in, for example.


| Caller | Allowed |
|---|---|
| anon | read profiles, blog settings, posted public and profile posts (unlisted ones only by id, see Post visibility), their media, stats, tags and comments (deleted ones are blank) |
| authenticated | create own profile once (username: 3 to 30 of `a-z 0-9 . _`, at least two letters or digits, no leading, trailing or double dot, not reserved; change it at most once every 14 days, `weblog.username_change_days`, refused with `PT429` sooner); customise own blog (name up to 40 characters, description up to 300, layout `grid` or `feed`, palette `mist`, `heather` or `news`, effect `none`, `snow`, `rain`, `fire`, `sunny`, `leaves`, `food` or `cakes`); insert text posts; edit title/content/caption; comment; like; save (private); follow; see their own follows, followers and friends (not other users'); subscribe to tags (private); `delete_post`, `delete_comment`, `request_account_deletion`, `restore_account` |
| service_role (Vercel functions) | `prepare_post`, `confirm_media`, `finalize_post`, `replace_media`, `commit_post_media`, `discard_pending_post`, `cleanup_stale_drafts`, `list_purgeable_media`, `mark_media_purged`, `list_misplaced_media`, `list_accounts_to_delete`, `delete_account` |

Allowed values for `type`, `status`, `kind` and `relationship` are plain text, checked in code (`prepare_post` checks type, kind and mime).

### Account deletion

Settings > Delete account calls `request_account_deletion()`, which sets `user_profiles.deletion_requested_at`, then signs the user out everywhere. That column is both the "pending" flag and the queue; `deleted_at` isn't used, so nothing about the content changes.

- **While pending**, RLS hides the profile, blog settings, posts (with their media, stats and tags), comments and the notifications they caused from everyone else. The username stays taken (`username_taken()` counts it, since a select can't see the row). `api/account/media` moves the user's files from the public `media` bucket to the private `media_hidden` one, so direct file links stop working. A browser or CDN that already cached a file can keep showing its copy for a while.
- **Coming back**: a new Google sign-in calls `restore_account()`, which sets the column to null and moves the files back; each post is under its own visibility again. A session left over from before the deletion is signed out instead.
- **After 30 days** (`weblog.account_deletion_days`) the cleanup cron calls `delete_account`, which deletes the auth user and everything they made. A comment that someone else replied to stays as a blank deleted comment with no author. The same email can then sign up as a new account.

A new table that references `user_profiles` or `posts` must be added to `delete_account` (the held `user_saves` and `save_folders` too, when they are deployed). Drafts are only in the user's browser and stay there.

### Media storage

Files live in the Supabase Storage bucket `media`, created by `*_storage_media_bucket.sql`. Migrations whose name starts with `storage_` are about the bucket, not `public` tables.

- **Reads**: the bucket is public. Show a file with `mediaUrl(key)` from `src/upload.js` (the bucket's public URL). Keys never change, so uploads set a one-year cache. A preview key always ends in `.webp`, but browsers that can't encode WebP upload a JPEG there; the stored content type is `image/jpeg` and browsers show it correctly.
- **Writes**: there are no `storage.objects` policies, so a browser can never upload, overwrite or delete with its own JWT. A Vercel function checks the user's token, runs `prepare_post` or `replace_media` (which apply the daily limits), then creates a signed upload URL for each key. The browser uploads straight to Storage with it; the file never passes through Vercel.
- **Signed upload URL**: valid for one exact key and cannot overwrite an existing file. Storage keeps the token valid for 2 hours and that can't be shortened, so confirm enforces 1 hour: a file created more than an hour after `post_media.upload_signed_at` is deleted and refused (`upload_expired`); `sign` gives fresh URLs. The bucket rejects anything over 50 MiB or outside the allowed mime types.
- **Confirm**: `api/media/confirm` reads the uploaded object's size and type. If they don't match the row, it deletes the object (the same URL can upload again) and returns 422. Otherwise it calls `confirm_media`.
- **Bucket vs. limits**: the bucket's `file_size_limit` must stay at or above the max video size, and its mime list must match the one in `add_media_item`. Raising the video limit above 50 MiB needs a bucket migration too.

Endpoints (POST, `Authorization: Bearer <access token>`): `api/media/prepare`, `sign` (fresh URLs for a reopened draft), `confirm`, `finalize`, `discard`, `replace`, `commit`, and `api/posts/delete` (deletes any post and its files right away). `vite` does not serve `api/`; run `vercel dev` to try uploads locally.

Server-side env vars (Vercel, Production and Preview): `SUPABASE_SECRET_KEY` and `CRON_SECRET`, plus the existing `VITE_SUPABASE_URL`.

### Limits

Each limit is set per environment in two places that must match: a Vercel env var (read by the app or the API) and a database setting (read by the functions that enforce it). Unset, both fall back to the defaults.

| Limit | Default | Vercel env var | Database setting |
|---|---|---|---|
| Posts per day | 4 | `DAILY_POST_LIMIT` | `weblog.daily_post_limit` |
| Media files per day | 40 | (none, the database only) | `weblog.daily_upload_limit` |
| Max photo size | 10 MB | `VITE_MAX_IMAGE_MB` | `weblog.max_image_mb` |
| Max video size | 50 MB | `VITE_MAX_VIDEO_MB` | `weblog.max_video_mb` |
| Days before a deleted account is gone | 30 | (none, `DELETION_DAYS` in `src/account.js`) | `weblog.account_deletion_days` |
| Days between handle changes | 14 | (none, `HANDLE_CHANGE_DAYS` in `App.jsx`) | `weblog.username_change_days` |

Set a database setting (read by `weblog.app_setting_int`) in the SQL editor: `alter database postgres set weblog.daily_post_limit = '4';`. New connections use it. `VITE_*` values are built into the app, so changing one needs a redeploy.

### Cleanup

A Vercel cron calls `api/cron/cleanup` once a day, around 03:00 SGT (Hobby runs it some time within that hour; it checks `CRON_SECRET`):

1. `cleanup_stale_drafts`: posts still `pending_upload` after a day, and file swaps never committed, are soft-deleted.
2. `list_purgeable_media`: deleted media whose files are still in the bucket (no grace period) is removed, then `mark_media_purged`.
3. `list_accounts_to_delete`, then `delete_account` for each: accounts deleted 30 days ago. Then `list_misplaced_media`: files of deleted or restored accounts still in the wrong bucket.
4. `list_orphan_media_objects`: files in the bucket with no live row (for example an upload that finished after its post was discarded) are removed.

Deleting a post (`api/posts/delete`), discard and commit delete files right away; the cron is the backstop. A draft is stale 24 hours after it was created, not at a day boundary, so one made at 02:59 is left alone by that night's run and cleaned up the next.

### Upload flow

Photo, video and carousel posts can only be created through `prepare_post`. The browser uploads every file, then calls `media/finalize` once: `verify_media` checks all the post's files against `storage.objects` (size, content type, preview type and size, uploaded within the hour) in one database call, marks the matching ones uploaded and publishes the post with `finalize_post`. Files that don't match are returned, removed from the bucket by the endpoint and re-sent once by the browser. `finalize_post` still refuses while any item is unconfirmed.

Swapping a file in a posted post: `replace_media` creates a hidden pending row in the same slot (clients keep seeing the old file), the new file is uploaded and checked with `media/confirm` (`verify_media` for that one file), and `commit_post_media` runs when the user submits the post edit. It flags the old file deleted and returns its keys, so the caller deletes the objects right away and calls `mark_media_purged`. Swaps never committed are discarded by `cleanup_stale_drafts`; `list_purgeable_media` is the backstop.

Abandoning a post that never finished uploading: `discard_pending_post` soft-deletes the post and its media rows and returns every key, so the caller deletes the objects from the bucket immediately and then calls `mark_media_purged`. On reopen the client reads its own `pending_upload` post (the owner can select it), reopens the composer on it and asks only for the files not yet confirmed.

### Post visibility

`posts.visibility` says where a post shows. The author always sees all of their posts, with an icon on the ones that aren't public.

| Value | UI label | Feed and tag pages | Author's profile | Its link |
|---|---|---|---|---|
| `public` | Show in feed | yes | yes | yes |
| `friends` | Friends only | friends only | friends only | friends only |
| `profile` | Hide from feed | no | yes | yes |
| `unlisted` | Hide from feed and profile | no | no | yes |
| `private` | Only me | no | no | author only |

A friend is someone you follow who follows you back (`user_friends`); unfollowing ends it, and with it access to friends posts. For friends, a friends post shows like a public one; for everyone else it doesn't exist.

The feed, tag pages and Topics counts ask for `visibility in (public, friends)`. What keeps friends, unlisted and private posts from being listed is RLS (`posts_select`): a friends post is readable by the author's friends only, a private post by the author only, and an unlisted one is readable only in a request that names it in the `x-post-id` header, so knowing the id is what opens it. Media, stats, tags and comments are read through a check that the caller can see the post, so they follow. Requests about one post send the header (`forPost` in `src/posts.js`): the post page, its comments, adding a comment, and likes on the post or its comments.

The author sets visibility in the composer, in the post editor, or from the post menu. It's a plain update, and it doesn't make a post show "edited". Media files stay in the public bucket: no listing shows a hidden post's files, but anyone who already has a file's URL can still open it.

### Friends and tags

- **Friends** are two users who follow each other. `user_friends` is a view over `user_connections` (one row per direction, with `friends_since` = the later follow), so there is nothing to keep in sync. Unfollowing ends the friendship. Follows and friendships are private to the two users in them: `user_connections_select` shows you rows where you are user A, and follows where you are user B, so nobody can list who other people follow or are friends with.
- **Tags** on a post are the `#words` in its title, text or caption. There is no way to add one by hand. Triggers clean them (any script, 1 to 30 characters, letters, digits, marks, emoji and `_`; no whitespace of any width, punctuation, `$ + < = > ^ ` | ~` or invisible characters such as zero-width space, word joiner, BOM, soft hyphen, bidi controls and Hangul fillers; zero-width joiner and non-joiner only inside a tag; stored as Unicode NFC lowercase, no repeats; character rules come from the ICU collation, not the server locale) and write the result to `post_tags`, which clients can read but never write. At most 10 per post: title first, then text or caption, in order; #words past the 10th are ignored. A `#` inside a word, after `/` (URL fragment) or in `&#` is not a tag.
- **Tag subscriptions** live in `user_tag_subscriptions (user_id, tag, created_at)`, private to the user. Subscribing to a tag nobody has used yet is allowed.
- A tag page is `posts` filtered by `post_tags.tag`; Topics is the user's subscriptions with a post count each.

### Error codes

Errors are raised with PostgREST's custom `PTxxx` SQLSTATEs, so the HTTP status is the one you would expect. Plain codes such as `54000` or `55000` would come back as 500.

| Code | HTTP | Meaning |
|---|---|---|
| `PT404` | 404 | post, comment or media not found (or not yours) |
| `PT409` | 409 | media not uploaded, so the post or edit cannot be published yet |
| `PT429` | 429 | daily post or upload limit reached, or handle changed too recently |
| `42501` | 401 / 403 | RLS or grant denied |
| `22023` | 400 | invalid type, kind, mime or size |

The frontend switches on the `code` field, never on the message text. Calls that go through a Vercel function get that function's own error shape.

### Limits

- 4 posts per user per calendar day in Singapore time (GMT+8, resets at 00:00 SGT), all post types. Deleted posts still count. Enforced by a trigger on `posts`, so it covers direct text posts and `prepare_post` alike.
- 40 media uploads per user per calendar day (GMT+8). Every media row counts: carousel items, replacements and deleted files. Max 10 items per post. Enforced by a trigger on `post_media`.
- Files: images up to 10 MiB, videos up to 50 MiB (checked by `prepare_post`, and by the bucket).
- No limits on comments, likes, saves or follows.

### How the app calls this

There is no separate backend for plain CRUD. Supabase turns the tables into a REST API (PostgREST), and the grants plus RLS policies are the handlers: the browser reads and writes tables directly with the user's JWT, and Postgres decides what is allowed. Functions exist only where a table write is not enough.

| Action | How |
|---|---|
| Feed, post page, comments, stats | `select` on tables (no functions, no views) |
| Create profile, text post, comment, like, save, follow, tag subscription | `insert` on the table |
| Customise blog | upsert on `user_blog_settings` |
| Friends list, posts with a tag | `select` on `user_friends`, `post_tags` |
| Edit post (title/content/caption), edit comment | `update`, limited to those columns |
| Unlike, unsave, unfollow, unsubscribe | `delete` on the table |
| Delete post | `api/posts/delete` (Vercel, removes the files too); RPC `delete_post` also works but leaves the files for the cron |
| Delete comment | RPC `delete_comment` (soft delete) |
| Photo / video / carousel post, file swap, discard | service role only, via Vercel functions: `prepare_post`, `confirm_media`, `finalize_post`, `replace_media`, `commit_post_media`, `discard_pending_post` |
| Cleanup and purge | service role only: `cleanup_stale_drafts`, `list_purgeable_media`, `mark_media_purged`, `list_misplaced_media`, `list_accounts_to_delete`, `delete_account` |

The Vercel functions in `api/` call the service-role functions. Not written yet: the frontend calls for everything except blog settings and uploads.

### Known gaps

- TODO: `replace_media` (`api/media/replace`) doesn't check the kind of file swapped into a text post, so a video can replace an image. `add_media_item` should refuse anything but images when the post type is `text`, with a pgTAP test. The app has no button for this swap.
- Deleting a user account is not designed. Foreign keys block deleting a user who has posts.
- A deleted comment stays readable with its text blanked, so it keeps its place in the thread and replies stay attached. The client shows "This comment was deleted." Its author id is still readable.
- The pgTAP tests have run on a plain Postgres stand-in, not yet on `supabase test db`. The CI workflow has not been run.
