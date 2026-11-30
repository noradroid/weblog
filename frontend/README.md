# Dispatch frontend

React + Vite. One file of UI (`src/App.jsx`). It runs on mock data, so nothing is connected to Supabase yet.

```
npm install
npm run dev
npm run build
```

`vercel.json` rewrites every path to `index.html` so share links like `/p/<id>` open the post page on a fresh load.

## What is mocked

| In `App.jsx` | Replace with |
|---|---|
| `SEED`, `SEED_COMMENTS` | Supabase reads: posts joined with `post_media` and `post_stats`; comments for the post |
| Google sign-in button, handle screen | `supabase.auth.signInWithOAuth({ provider: "google" })`, then insert into `user_profiles` |
| Composer publish (text) | insert into `posts` as `type = 'text'` |
| Composer publish (photo / video / carousel) | `/api/sign-upload`, PUT to R2, `/api/finalize` |
| Comment add / edit / delete | insert / update `comment` / `delete_comment` RPC |
| Save button | insert / delete on `user_saves` |
| `postUrl(id)` | already `${origin}/p/${id}`, uses the post uuid once real |

## Comments

`buildThreads()` groups the flat comment list into threads with one level of indentation, like YouTube. A deleted comment stays in the list (`deleted: true`, text blank), so it keeps its place and its replies stay under it. The UI shows "This comment was deleted." Matches the API: `delete_comment` blanks the text and the row stays readable.

## Saves

The bookmark button maps to `user_saves (user_id, post_id, save_folder_id, created_at)`. `save_folder_id` points at `save_folders (id, name, user_id, created_at, updated_at)`. There is no folder picker yet, so saves go in with no folder.
