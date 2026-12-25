import React, { useState, useRef, useEffect, useLayoutEffect, useReducer } from "react";
import {
  Sun, Moon, Heart, MessageCircle, Bookmark, Play, X, ChevronLeft, ChevronRight,
  Bold, Italic, Link as LinkIcon, Quote, Code, ArrowUp, ArrowDown, ImagePlus,
  Film, Images, Volume2, VolumeX, Share2, ArrowLeft, Scissors, Pause, MoreHorizontal, Lock, EyeOff, Link2, Users, Settings, Plus, AlignLeft,
} from "lucide-react";
import { useAuth } from "./auth.jsx";
import { startMediaJob } from "./media.js";
import { useFlag, getFlag } from "./flags.js";
import { supabase } from "./supabase.js";
import { publishMediaPost, deletePost, fetchQuota } from "./upload.js";
import { logAction } from "./log.js";
import { fetchPosts, fetchPostsByTag, fetchUserPosts, fetchPost, updatePost, createTextPost, toDbType } from "./posts.js";
import { listDrafts, putDraft, deleteDraft, newDraftId } from "./drafts.js";
import { fetchComments, addComment, editComment, deleteComment, likePost, likeComment, fetchLikedPosts, fetchTagSubs, setTagSub, fetchTagCounts, fetchFollows, setFollow } from "./social.js";
import { DEFAULT_BLOG, NAME_MAX, DESCRIPTION_MAX, fetchBlog, saveBlog } from "./blog.js";
import { hasUnread, fetchNotifications, markAllRead, fetchNotifySettings, saveNotifySetting } from "./notifications.js";
import { DELETION_DAYS } from "./account.js";
import { EFFECTS, EFFECTS_CSS, BlogEffect } from "./effects.jsx";

/*
  strayblog.

  The feed is a log: posts are grouped by day, with no cards or pills.
  Two looks (Journal: centred, airy, Literata. Zine: day in the left margin,
  compact, Bricolage Grotesque) and three palettes (Mist green, Heather grey,
  Newsprint red), each with its own dark mode.
*/

// ----------------------------------------------------------------- looks ----
// Two looks (layout, type and spacing) and three palettes. Dark mode has its own
// hand-tuned colours for each palette.
const PALETTES = [
  { id: "mist",    name: "Mist green",    bg: "#eaf0ec", ink: "#26302a", accent: "#2f6f57", dark: { bg: "#131d18", ink: "#dfe9e3", accent: "#7fc4a4" } },
  { id: "heather", name: "Heather grey",  bg: "#eeedf2", ink: "#2c2b37", accent: "#5b4fc4", dark: { bg: "#1b1a24", ink: "#e6e4ee", accent: "#a89dff" } },
  { id: "news",    name: "Newsprint red", bg: "#f7f7f7", ink: "#1a1a1a", accent: "#d1242f", dark: { bg: "#161616", ink: "#f2f2f2", accent: "#ff6b6b" } },
];
const LOOKS = [
  { id: "journal", name: "Journal" }, // centred column, airy, Literata
  { id: "zine",    name: "Zine" },    // day in the margin, compact, Bricolage Grotesque
];
const DEFAULT_LOOK = { look: "journal", palette: "mist" };
const PALETTE_CSS = PALETTES.map((p) =>
  `.dp[data-palette="${p.id}"]{--p-bg:${p.bg};--p-ink:${p.ink};--p-ac:${p.accent}}` +
  (p.dark ? `\n.dp[data-palette="${p.id}"][data-theme="dark"]{--bg:${p.dark.bg};--ink:${p.dark.ink};--accent:${p.dark.accent}}` : "")
).join("\n");

// ---------------------------------------------------------------- styles ----
const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Literata:ital,opsz,wght@0,7..72,400;0,7..72,600;1,7..72,400&family=Public+Sans:wght@400;500;600&family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700&family=Instrument+Sans:wght@400;500;600&display=swap');

.dp{--serif:'Literata',Georgia,serif;--display:'Literata',Georgia,serif;--sans:'Public Sans',system-ui,-apple-system,'Segoe UI',sans-serif;--title:26px;
  --r-btn:6px;--r-md:6px;--r-lg:12px;--post-pad:40px;--prose:18px;
  --s1:4px;--s2:8px;--s3:12px;--s4:16px;--s5:24px;--s6:32px;--s7:48px;--rail:112px;--gap:24px;position:relative;min-height:100vh;background:var(--bg);color:var(--ink);
  font-family:var(--sans);font-size:16px;line-height:1.5;-webkit-font-smoothing:antialiased}
.dp[data-theme="light"]{--bg:var(--p-bg);--ink:var(--p-ink);--accent:var(--p-ac);--danger:#c4261d;color-scheme:light}
.dp[data-theme="dark"]{--bg:var(--p-ink);--ink:var(--p-bg);--accent:color-mix(in srgb,var(--p-ac) 50%,#fff);--danger:#ff8f86;color-scheme:dark}
.dp[data-theme]{--ink2:color-mix(in srgb,var(--ink) 74%,var(--bg));--ink3:color-mix(in srgb,var(--ink) 58%,var(--bg));--rule:color-mix(in srgb,var(--ink) 15%,var(--bg));--soft:color-mix(in srgb,var(--ink) 8%,var(--bg))}

.dp *,.dp *::before,.dp *::after{box-sizing:border-box}
:where(.dp) button{font:inherit;color:inherit;background:none;border:0;padding:0;margin:0;cursor:pointer;text-align:inherit}
:where(.dp) button:disabled{cursor:not-allowed}
:where(.dp) :is(input,textarea){font:inherit;color:inherit;background:transparent;border:0;outline:0;width:100%;margin:0;padding:0}
:where(.dp) ::placeholder{color:var(--ink3);opacity:1}
.dp :focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
:where(.dp) :is(h1,h2,h3,h4,p,ol,ul,blockquote){margin:0;padding:0}
:where(.dp) ol{list-style:none}
.dp .dp-hide{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}
@media (prefers-reduced-motion:reduce){.dp *{scroll-behavior:auto!important;transition:none!important}}

/* frame */
.dp-top{position:sticky;top:0;z-index:20;background:var(--bg)}
.dp-top-in,.dp-wrap{max-width:792px;margin:0 auto;padding:0 var(--s4)}
@media (min-width:760px){.dp-top-in,.dp-wrap{padding:0 var(--s5)}}
.dp-top-in{height:56px;display:flex;align-items:center;justify-content:space-between}
.dp-wordmark{font-family:var(--display);font-size:24px;font-weight:600;letter-spacing:-0.015em;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-right:var(--s4)}
.dp-right{display:flex;align-items:center;gap:var(--s5)}
.dp-nav{display:none;align-items:center;gap:var(--s5)}
.dp-link{font-size:15px;color:var(--ink3)}
.dp-link:hover,.dp-link[aria-current="page"]{color:var(--ink)}
.dp-icon{width:36px;height:36px;display:grid;place-items:center;border-radius:var(--r-btn);color:var(--ink2)}
.dp-icon:hover{background:var(--soft);color:var(--ink)}
.dp-wrap{padding-bottom:96px}
@media (min-width:760px){.dp-nav{display:flex}.dp-wrap{padding-bottom:72px}}

.dp-row{display:block}
@media (min-width:760px){
  .dp-row,.dp-day{display:grid;grid-template-columns:var(--rail) minmax(0,1fr);column-gap:var(--gap)}
  .dp-row>.dp-main{grid-column:2}
}

.dp-bottom{position:fixed;left:0;right:0;bottom:0;z-index:20;display:flex;background:var(--bg);border-top:1px solid var(--rule);padding-bottom:env(safe-area-inset-bottom,0px)}
.dp-bottom button{flex:1;text-align:center;padding:var(--s4) 0;font-size:15px;font-weight:500;color:var(--ink3)}
.dp-bottom button[aria-current="page"]{color:var(--ink);font-weight:600}
@media (min-width:760px){.dp-bottom{display:none}}

/* feed */
.dp-note{padding:var(--s4) 0 0;color:var(--ink2);font-size:15px}
.dp-textlink{color:var(--accent);text-decoration:underline;text-underline-offset:3px}
.dp-tabs{display:flex;gap:var(--s5);overflow-x:auto;scrollbar-width:none;border-bottom:1px solid var(--rule)}
.dp-tabs::-webkit-scrollbar{display:none}
.dp-tab{flex:none;padding:var(--s3) 0;margin-bottom:-1px;font-size:15px;color:var(--ink3);border-bottom:2px solid transparent;white-space:nowrap}
.dp-tab:hover{color:var(--ink)}
.dp-tab[aria-selected="true"]{color:var(--ink);font-weight:600;border-bottom-color:var(--ink)}

.dp-daylabel{position:sticky;top:56px;z-index:5;background:var(--bg);padding:var(--s3) 0 var(--s2);align-self:start}
.dp-daylabel b{font-size:15px;font-weight:600;margin-right:var(--s2)}
.dp-daylabel span{font-size:14px;color:var(--ink3)}
.dp-day+.dp-day{border-top:1px solid var(--rule)}
.dp-posts{display:grid}
.dp-post{padding:var(--post-pad) 0}
.dp-post+.dp-post{border-top:1px solid var(--rule)}
.dp-post[data-status="pending_upload"]{opacity:.5}
.dp-posts>.dp-post:first-child{padding-top:var(--s2)}
@media (min-width:760px){
  .dp-daylabel{top:80px;padding:var(--s2) 0 0}
  .dp-daylabel b,.dp-daylabel span{display:block;margin:0}
  .dp-daylabel b{margin-bottom:var(--s1)}
}

.dp-meta{display:flex;align-items:baseline;gap:var(--s2)}
.dp-handle{font-size:15px;font-weight:600}
.dp-time{font-size:14px;color:var(--ink3);font-variant-numeric:tabular-nums}
.dp-title{margin-top:8px;font-family:var(--display);font-size:var(--title);line-height:1.18;font-weight:600;letter-spacing:-0.015em;text-wrap:balance}
.dp-prose{margin-top:8px;font-family:var(--serif);font-size:var(--prose);line-height:1.62;max-width:34em}
.dp-prose p,.dp-prose ul,.dp-prose ol,.dp-prose blockquote{margin:0 0 .9em}
.dp-prose ol{list-style:decimal;padding-left:1.5em}
.dp-prose>:last-child{margin-bottom:0}
.dp-clamp[data-open="false"]{max-height:calc(6 * 1.62 * var(--prose) + 8px);overflow:hidden}
@media (min-width:760px){.dp-clamp[data-open="false"]{max-height:calc(12 * 1.62 * var(--prose) + 8px)}}
.dp-more{margin-top:var(--s2);font-size:15px;font-weight:500;color:var(--accent);text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:1px}
.dp-prose ul{padding-left:1.25em}
.dp-prose h4{font-size:1.1em;font-weight:600;margin:0 0 .5em}
.dp-prose a,.dp-url{color:var(--accent);text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:1px;overflow-wrap:anywhere}
.dp-prose blockquote{padding-left:16px;border-left:2px solid var(--ink3);color:var(--ink2);font-style:italic}
.dp-prose code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.8em;background:var(--soft);padding:.12em .38em;border-radius:3px}
.dp-caption{margin-top:var(--s3);font-size:15px;color:var(--ink2);max-width:36em}
.dp-actions{display:flex;gap:var(--s5);margin-top:var(--s2)}
.dp-act{display:inline-flex;align-items:center;gap:var(--s2);padding:var(--s2) 0;font-size:14px;color:var(--ink3);font-variant-numeric:tabular-nums}
.dp-act:hover{color:var(--ink)}
.dp-act[aria-pressed="true"]{color:var(--accent)}
/* Like and save feedback. Plays only on a press, never when a liked post first renders. */
.dp-ico{position:relative;display:inline-grid;place-items:center}
.dp-ico svg{display:block}
[data-pop="like"] .dp-ico svg{animation:dp-like .42s cubic-bezier(.2,.9,.3,1.3)}
[data-pop="like"] .dp-ico::before{content:"";position:absolute;inset:-7px;border-radius:50%;border:2px solid currentColor;animation:dp-ring .45s ease-out both}
[data-pop="like"] .dp-ico::after{content:"";position:absolute;left:50%;top:50%;width:3px;height:3px;margin:-1.5px;border-radius:50%;color:inherit;animation:dp-spark .5s ease-out both}
[data-pop="save"] .dp-ico svg{animation:dp-save .38s cubic-bezier(.2,.9,.3,1.2)}
[data-pop="off"] .dp-ico svg{animation:dp-off .16s ease-out}
@keyframes dp-like{0%{transform:scale(1)}30%{transform:scale(.8)}60%{transform:scale(1.3)}100%{transform:scale(1)}}
@keyframes dp-ring{0%{transform:scale(.3);opacity:.7}100%{transform:scale(1.15);opacity:0;border-width:0}}
@keyframes dp-spark{0%{opacity:0;box-shadow:0 0 0 0 currentColor}20%{opacity:1}100%{opacity:0;box-shadow:0 -14px 0 0 currentColor,12px -7px 0 0 currentColor,12px 7px 0 0 currentColor,0 14px 0 0 currentColor,-12px 7px 0 0 currentColor,-12px -7px 0 0 currentColor}}
@keyframes dp-save{0%{transform:translateY(0) scaleY(1)}35%{transform:translateY(-4px) scaleY(1.15)}70%{transform:translateY(1px) scaleY(.94)}100%{transform:none}}
@keyframes dp-off{50%{transform:scale(.85)}}
@media (prefers-reduced-motion:reduce){[data-pop] .dp-ico svg,[data-pop] .dp-ico::before,[data-pop] .dp-ico::after{animation:none!important}}
.dp-empty{padding:var(--s7) 0;color:var(--ink3)}

/* share + comments */
.dp-back{display:inline-flex;align-items:center;gap:var(--s2);padding:var(--s4) 0 var(--s2);font-size:14px;color:var(--ink3)}
.dp-back:hover{color:var(--ink)}
.dp-permalink{color:inherit;text-decoration:none}
.dp-permalink:hover .dp-time{text-decoration:underline}
.dp-post[data-detail="true"]{padding-top:var(--s2);border-bottom:1px solid var(--rule)}
.dp-cs{padding-top:var(--s5)}
.dp-cs-h{font-size:17px;font-weight:600;margin-bottom:var(--s4)}
.dp-cbox textarea{display:block;resize:none;overflow:hidden;min-height:34px;padding:var(--s2) 0;border-bottom:1px solid var(--rule);font-size:15px;line-height:1.5}
.dp-cbox textarea:focus{border-bottom-color:var(--ink)}
.dp .dp-cbox textarea:focus-visible{outline:0}
.dp-cbox-bar{display:flex;align-items:center;justify-content:flex-end;gap:var(--s2);padding-top:var(--s2)}
.dp-cbox-count{margin-right:auto;font-size:13px;color:var(--ink3)}
.dp-spin{display:inline-block;width:1.15em;height:1.15em;flex:none;vertical-align:-0.2em;animation:dp-rot .75s linear infinite,dp-fade .15s ease-out .12s both}
@keyframes dp-rot{to{transform:rotate(360deg)}}
@keyframes dp-fade{from{opacity:0}to{opacity:1}}
button[aria-busy="true"]{position:relative;pointer-events:none}
button[aria-busy="true"] > .dp-lbl{visibility:hidden}
button[aria-busy="true"] > .dp-spin{position:absolute;inset:0;margin:auto}
.dp-loading{display:grid;place-items:center;min-height:180px;color:var(--ink3);font-size:22px}
.dp-uploading{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--ink3)}
.dp-btn-s{padding:var(--s2) var(--s4);border-radius:var(--r-btn);font-size:14px;font-weight:600}
.dp-btn-s:hover{background:var(--soft)}
.dp-btn-s[data-primary]{background:var(--ink);color:var(--bg)}
.dp-btn-s[data-primary]:hover{opacity:.9}
.dp-btn-s[data-primary]:disabled{opacity:.35}
.dp-btn-s[data-danger]{color:var(--danger)}
.dp-signin-c{display:block;width:100%;padding:var(--s3) 0;border-bottom:1px solid var(--rule);font-size:15px;color:var(--ink3)}
.dp-signin-c:hover{color:var(--ink2)}
.dp-clist,.dp-replies,.dp-one{list-style:none}
.dp-clist{margin-top:var(--s5);display:grid;gap:var(--s5)}
.dp-c-meta{display:flex;align-items:baseline;gap:var(--s2);flex-wrap:wrap}
.dp-c-text{margin-top:2px;font-size:15px;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere}
.dp-mention,.dp-prose a.dp-mention{color:var(--accent);text-decoration:none}
.dp-mention:hover,.dp-prose a.dp-mention:hover{text-decoration:underline;text-underline-offset:3px}
.dp-tag{color:var(--accent);text-decoration:none}
.dp-tag:hover{text-decoration:underline;text-underline-offset:3px}
.dp-prose a.dp-tag{text-decoration:none}
.dp-prose a.dp-tag:hover{text-decoration:underline}
.dp-prose + .dp-caption{margin-top:0}
button.dp-handle:hover{text-decoration:underline;text-underline-offset:3px}
.dp-follow{height:38px;padding:0 var(--s4);border-radius:var(--r-btn);background:var(--ink);color:var(--bg);font-size:15px;font-weight:600;white-space:nowrap;border:1px solid var(--ink)}
.dp-follow[aria-pressed="true"]{background:transparent;color:var(--ink);border-color:var(--rule)}
.dp-pill{display:inline-block;font-size:13px;padding:2px 9px;border-radius:999px;background:var(--soft);color:var(--ink2);margin-left:var(--s2);vertical-align:middle;font-family:var(--sans);font-weight:500;letter-spacing:0}
.dp-ptabs{display:flex;gap:var(--s5);border-bottom:1px solid var(--rule);margin-top:var(--s4)}
.dp-ptabs button{padding:var(--s2) 0;color:var(--ink3);border-bottom:2px solid transparent;margin-bottom:-1px;font-size:15px}
.dp-ptabs button[aria-selected="true"]{color:var(--ink);border-bottom-color:var(--ink)}
.dp-list{list-style:none;margin:0;padding:0}
.dp-li{display:flex;align-items:center;gap:var(--s3);border-bottom:1px solid var(--rule)}
.dp-li-main{flex:1;min-width:0;display:grid;gap:2px;padding:var(--s3) 0;text-align:left}
.dp-li-main b{font-weight:600;font-size:16px}
.dp-li-main :is(b,span){overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dp-li-main span{font-size:14px;color:var(--ink3)}
.dp-li-main:hover b{text-decoration:underline;text-underline-offset:3px}
.dp-c-acts{display:flex;align-items:center;gap:var(--s4);margin-top:var(--s1)}
.dp-c-act{display:inline-flex;align-items:center;gap:6px;min-height:32px;font-size:13px;font-weight:500;color:var(--ink3);font-variant-numeric:tabular-nums}
.dp-c-act:hover{color:var(--ink)}
.dp-c-act[aria-pressed="true"]{color:var(--accent)}
.dp-c-gone{font-size:15px;font-style:italic;color:var(--ink3)}
.dp-replies{margin-top:var(--s2);padding-left:var(--s4);border-left:1px solid var(--rule);display:grid;gap:var(--s4)}
.dp-own{margin-left:auto;display:flex;gap:var(--s4)}
.dp-edit{display:grid;gap:var(--s3);margin-top:var(--s2)}
.dp-edit :is(input,textarea){border-bottom:1px solid var(--rule);padding:var(--s2) 0}
.dp-edit :is(input,textarea):focus{border-bottom-color:var(--ink)}
.dp .dp-edit :is(input,textarea):focus-visible{outline:0}
.dp-edit textarea{display:block;resize:none;overflow:hidden}
.dp-edit .dp-tools{margin-bottom:0}
.dp-edit-title{font-family:var(--display);font-size:var(--title);line-height:1.18;font-weight:600;letter-spacing:-0.015em}
.dp-edit-body{font-family:var(--serif);font-size:var(--prose);line-height:1.62}
.dp-edit-cap{font-size:15px}
.dp-edit .dp-gate-bar{margin-top:0}
.dp-act-del:hover{color:var(--danger)}
.dp-confirm{margin-top:var(--s2);padding:var(--s3) var(--s4);border:1px solid var(--rule);border-radius:var(--r-md);font-size:14px;color:var(--ink2)}
.dp-confirm p{margin:0}
.dp-confirm-btns{display:flex;justify-content:flex-end;gap:var(--s2);margin-top:var(--s3)}
.dp-btn-s[data-danger-solid]{background:var(--danger);color:var(--bg)}
.dp-btn-s[data-danger-solid]:hover{background:var(--danger);opacity:.9}
.dp-quota{margin-left:auto;margin-right:var(--s3);font-size:13px;color:var(--ink3);font-variant-numeric:tabular-nums}
.dp-quota[data-out="true"]{color:var(--danger)}
.dp-c-confirm{display:flex;align-items:center;flex-wrap:wrap;gap:var(--s2);margin-top:var(--s2);font-size:14px;color:var(--ink2)}
.dp-c .dp-cbox{margin-top:var(--s2)}

/* media */
.dp-mv{margin-top:var(--s3)}
.dp-media{position:relative;background:var(--soft);border-radius:var(--r-md);overflow:hidden}
.dp-media img,.dp-media video{display:block;width:100%;aspect-ratio:4/3;object-fit:cover}
.dp-play{position:absolute;inset:0;display:grid;place-items:center;width:100%}
.dp-play span{width:56px;height:56px;border-radius:50%;background:rgba(10,12,16,.6);color:#fff;display:grid;place-items:center;padding-left:3px}
.dp-dur{position:absolute;left:10px;bottom:10px;font-size:12px;color:#fff;background:rgba(10,12,16,.65);padding:2px 7px;border-radius:4px;font-variant-numeric:tabular-nums}
.dp-car{position:relative}
.dp-car-box{position:relative;border-radius:var(--r-md);overflow:hidden}
.dp-track{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}
.dp-track::-webkit-scrollbar{display:none}
.dp-slide{flex:0 0 100%;scroll-snap-align:center}
.dp-slide .dp-media{border-radius:0}
.dp-count{position:absolute;top:10px;right:10px;font-size:12px;color:#fff;background:rgba(10,12,16,.65);padding:2px 9px;border-radius:999px;font-variant-numeric:tabular-nums;pointer-events:none}
.dp-dots{display:flex;justify-content:center;gap:var(--s2);margin-top:var(--s3)}
.dp-dots i{width:6px;height:6px;border-radius:50%;background:var(--rule)}
.dp-dots i[data-on="true"]{background:var(--ink)}
.dp-arrow{display:none;position:absolute;top:50%;transform:translateY(-50%);width:36px;height:36px;place-items:center;border-radius:50%;background:rgba(10,12,16,.6);color:#fff}
.dp-arrow[data-side="left"]{left:10px}.dp-arrow[data-side="right"]{right:10px}
@media (hover:hover){.dp-arrow{display:grid}}
.dp-zoom{display:block;width:100%;cursor:zoom-in}
.dp-lb{position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;background:#000;touch-action:pan-y}
.dp-lb img,.dp-lb video{display:block;max-width:100%;max-height:100%;object-fit:contain}
.dp-lb-x{position:absolute;top:max(12px,env(safe-area-inset-top,0px));left:max(12px,env(safe-area-inset-left,0px));width:40px;height:40px;display:grid;place-items:center;border-radius:50%;background:rgba(255,255,255,.16);color:#fff}
.dp-lb-x:hover{background:rgba(255,255,255,.26)}
.dp-lb-n{position:absolute;top:max(20px,calc(env(safe-area-inset-top,0px) + 8px));right:max(16px,env(safe-area-inset-right,0px));font-size:13px;color:#fff;font-variant-numeric:tabular-nums;pointer-events:none}
.dp-lb .dp-arrow{background:rgba(255,255,255,.16)}
.dp-zoomer{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;overflow:hidden;touch-action:none;cursor:zoom-in;user-select:none}
.dp-zoomer[data-zoomed="true"]{cursor:grab}
.dp-zoomer img{transform-origin:center;will-change:transform}

/* buttons */
.dp-primary{height:40px;padding:0 var(--s4);border-radius:var(--r-btn);background:var(--ink);color:var(--bg);font-size:15px;font-weight:600}
.dp-primary:disabled{opacity:.3}
.dp-quiet{font-size:15px;color:var(--ink2);padding:var(--s2) 0}
.dp-quiet:hover{color:var(--ink)}

/* composer */
.dp-scrim-c{align-items:center;padding:var(--s4)}
.dp-gate{width:100%;max-width:360px;background:var(--bg);border-radius:var(--r-lg);padding:var(--s5)}
.dp-gate-h{font-family:var(--display);font-size:20px;font-weight:600;letter-spacing:-0.01em}
.dp-gate-p{margin-top:var(--s2);font-size:15px;color:var(--ink2)}
.dp-gate-bar{display:flex;justify-content:flex-end;gap:var(--s2);margin-top:var(--s5)}
.dp-scrim{position:fixed;inset:0;z-index:40;display:flex;justify-content:center;background:rgba(12,14,18,.5)}
.dp-egg{max-width:560px;text-align:center}
.dp-egg .dp-gate-h{color:var(--accent)}
.dp-egg-vid{position:relative;aspect-ratio:16/9;background:#000;margin-top:var(--s4);border-radius:var(--r-btn);overflow:hidden}
.dp-egg-vid iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
.dp-egg .dp-gate-bar{justify-content:space-between;align-items:center}
.dp-egg .dp-gate-bar p{font-size:15px;color:var(--ink2)}
.dp-egg a{color:var(--accent)}
.dp-confetti{position:fixed;inset:0;z-index:95;pointer-events:none}
.dp-sheet{width:100%;max-width:660px;height:100%;overflow:auto;background:var(--bg);display:flex;flex-direction:column}
@media (min-width:760px){.dp-scrim{align-items:center}.dp-sheet{height:auto;max-height:88vh;border-radius:var(--r-lg)}}
.dp-sheet-h{position:sticky;top:0;z-index:2;display:flex;justify-content:space-between;align-items:center;padding:var(--s3) var(--s4);background:var(--bg)}
.dp-sheet .dp-tabs{padding:0 var(--s4)}
.dp-sheet-b{padding:var(--s5) var(--s4) var(--s6);display:grid;gap:var(--s4);align-content:start}
.dp-in-title{font-family:var(--display);font-size:30px;font-weight:600;line-height:1.2;letter-spacing:-0.015em}
.dp-in-body{font-family:var(--serif);font-size:19px;line-height:1.62;min-height:9.7em;resize:none;display:block;overflow:hidden}
/* the caret marks focus in the writing fields; a ring hugging the text reads as a box */
.dp-in-title:focus,.dp-in-body:focus{outline:none}
.dp-blist{list-style:none;display:grid;gap:var(--s3)}
.dp-block{position:relative;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:var(--s2);align-items:start}
.dp-block-text{min-height:3.3em}
.dp-blist .dp-block:only-child .dp-block-text{min-height:9.7em}
.dp-block-img{margin:0;display:grid;gap:var(--s2)}
.dp-block-img img{width:100%;max-height:360px;object-fit:contain;background:var(--soft);border-radius:var(--r-md)}
.dp-block-cap{font:inherit;font-size:14px;color:var(--ink2);border:0;border-bottom:1px solid var(--rule);padding:var(--s1) 0;background:none}
.dp-block-cap:focus{outline:none;border-bottom-color:var(--accent)}
.dp-block-a{display:flex;flex-direction:column;gap:2px}
.dp-block-a button{width:32px;height:32px;display:grid;place-items:center;border-radius:var(--r-btn);color:var(--ink3)}
.dp-block-a button:hover:not(:disabled){background:var(--soft);color:var(--ink)}
.dp-block-a button:disabled{opacity:.35}
.dp-addblock{display:flex;gap:var(--s2);margin-top:var(--s3)}
.dp-addblock :is(button,label){display:inline-flex;align-items:center;gap:6px;padding:7px 12px;border:1px dashed var(--rule);border-radius:var(--r-btn);font-size:14px;color:var(--ink2);cursor:pointer}
.dp-addblock :is(button,label):hover{border-color:var(--ink3);color:var(--ink)}
.dp-fig{margin:var(--s4) 0}
/* In the feed, a clamped post with images shows its first image whole before Read more. */
.dp-clamp[data-open="false"]:has(.dp-fig){max-height:calc(6 * 1.62 * var(--prose) + 380px)}
.dp-clamp .dp-fig img{max-height:70vh;object-fit:contain;background:var(--soft)}
.dp-fig img{display:block;width:100%;height:auto;border-radius:var(--r-md)}
.dp-fig figcaption{margin-top:var(--s2);font-family:var(--sans);font-size:14px;color:var(--ink3);text-align:center}
/* underlined fields show focus by darkening their line, not with a ring around the text */
.dp .dp-in-cap:focus-visible,.dp .dp-handle-in input:focus-visible{outline:0}
.dp-in-cap:focus{border-bottom-color:var(--ink)}
.dp-in-cap{font-size:15px;padding-bottom:var(--s2);border-bottom:1px solid var(--rule)}
.dp-tools{display:flex;align-items:center;gap:2px;padding-bottom:var(--s1);margin-bottom:var(--s3);border-bottom:1px solid var(--rule)}
.dp-tools button{width:36px;height:36px;display:grid;place-items:center;border-radius:var(--r-btn);color:var(--ink2)}
.dp-tools button:hover{background:var(--soft);color:var(--ink)}
.dp-tools button:disabled{opacity:.35;background:none}
.dp-grow{flex:1}
.dp-modes{flex:none;display:flex;gap:var(--s4);font-size:14px}
.dp-tools > button:first-child{margin-left:-9px}
.dp-tools .dp-modes button{width:auto;height:36px;padding:0 2px;color:var(--ink3)}
.dp-tools .dp-modes button:hover{background:none;color:var(--ink)}
.dp-tools .dp-modes button[aria-pressed="true"]{color:var(--ink);font-weight:600}
.dp-drop{display:flex;flex-direction:column;align-items:center;gap:var(--s2);padding:var(--s6) var(--s4);border:1.5px dashed var(--ink3);border-radius:var(--r-md);color:var(--ink2);text-align:center;cursor:pointer}
.dp-drop:hover,.dp-drop:focus-within{border-color:var(--ink);color:var(--ink)}
.dp-drop small{font-size:13px;color:var(--ink3)}
.dp-preview{display:block;width:100%;max-height:360px;object-fit:contain;background:var(--soft);border-radius:var(--r-md)}
.dp-inline{display:flex;align-items:baseline;gap:var(--s5);font-size:15px}
.dp-inline label{color:var(--accent);cursor:pointer;text-decoration:underline;text-underline-offset:3px}
.dp-files{display:grid}
.dp-file{display:grid;grid-template-columns:56px minmax(0,1fr) auto;gap:var(--s4);align-items:center;padding:var(--s3) 0;border-bottom:1px solid var(--rule)}
.dp-thumb{position:relative;width:56px;height:56px;border-radius:var(--r-md);overflow:hidden;background:var(--soft)}
.dp-thumb img,.dp-thumb video{width:100%;height:100%;object-fit:cover;display:block}
.dp-idx{position:absolute;left:3px;top:3px;min-width:18px;height:18px;padding:0 4px;border-radius:9px;background:rgba(10,12,16,.7);color:#fff;font-size:11px;display:grid;place-items:center}
.dp-file-t{min-width:0;display:grid}
.dp-file-t span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:15px}
.dp-file-t em{font-style:normal;font-size:13px;color:var(--ink3)}
.dp-mstat{font-size:13px;color:var(--ink3);font-variant-numeric:tabular-nums}
.dp-mstat[data-state="error"]{color:var(--danger)}
.dp-mute{display:inline-flex;align-items:center;gap:6px;font-size:14px;color:var(--ink2);cursor:pointer}
.dp-mute input{width:auto;accent-color:var(--ink)}
.dp-inline .dp-mute{color:var(--ink2);text-decoration:none}
.dp-trim-btn{display:inline-flex;align-items:center;gap:6px;font-size:14px;color:var(--ink2);justify-self:start}
.dp-trim{position:fixed;inset:0;z-index:80;display:flex;flex-direction:column;background:#000;color:#fff;padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}
.dp-trim-h{display:flex;align-items:center;justify-content:space-between;gap:var(--s3);padding:var(--s3) var(--s4)}
.dp-trim-h .dp-quiet{color:#fff}
.dp-trim-h strong{font-size:16px}
.dp-trim video{flex:1;min-height:0;width:100%;object-fit:contain;background:#000}
.dp-trim-c{width:100%;max-width:660px;margin:0 auto;box-sizing:border-box;display:grid;gap:var(--s2);padding:var(--s4) max(20px,env(safe-area-inset-right,0px)) var(--s5) max(20px,env(safe-area-inset-left,0px))}
.dp-trim-row{display:flex;align-items:center;gap:var(--s4)}
.dp-trim-play{flex:none;width:40px;height:40px;border-radius:50%;display:grid;place-items:center;background:rgba(255,255,255,.16);color:#fff}
.dp-trim-bar{position:relative;flex:1;height:48px;margin:0 22px;touch-action:none;cursor:pointer}
.dp-trim-bar::before{content:"";position:absolute;left:0;right:0;top:50%;height:6px;margin-top:-3px;border-radius:3px;background:rgba(255,255,255,.22)}
.dp-trim-sel{position:absolute;top:50%;height:6px;margin-top:-3px;background:#fff}
.dp-trim-head{position:absolute;top:10px;bottom:10px;width:2px;margin-left:-1px;background:var(--accent);pointer-events:none}
.dp-trim-hd{position:absolute;top:50%;width:44px;height:44px;margin:-22px 0 0 -22px;display:grid;place-items:center;touch-action:none;cursor:ew-resize;outline:none}
.dp-trim-hd::after{content:"";width:14px;height:30px;border-radius:4px;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.5)}
.dp-trim-hd:focus-visible::after{outline:2px solid var(--accent);outline-offset:2px}
.dp-trim-t{display:flex;justify-content:space-between;gap:var(--s3);font-size:13px;color:rgba(255,255,255,.75);font-variant-numeric:tabular-nums}
.dp-trim-t button{color:#fff;text-decoration:underline;text-underline-offset:3px}
.dp-inline{flex-wrap:wrap;align-items:center;row-gap:var(--s2)}
.dp-inline .dp-mstat{white-space:nowrap}
.dp-seg2{display:inline-flex;border:1px solid var(--rule);border-radius:var(--r-btn);overflow:hidden;font-size:13px}
.dp-seg2 button{padding:5px 12px;color:var(--ink3)}
.dp-seg2 button[aria-pressed="true"]{background:var(--soft);color:var(--ink);font-weight:600}
.dp-seg2 button:disabled{opacity:.45}
.dp-viewbar{display:flex;align-items:center;gap:var(--s3);font-size:13px;color:var(--ink3)}
.dp-file-a{display:flex}
.dp-file-a button{width:34px;height:34px;display:grid;place-items:center;border-radius:var(--r-btn);color:var(--ink2)}
.dp-file-a button:hover:not(:disabled){background:var(--soft);color:var(--ink)}
.dp-file-a button:disabled{opacity:.25}

/* profile */
.dp-prof-h{display:flex;justify-content:space-between;align-items:flex-start;padding:var(--s5) 0 var(--s4)}
.dp-handle-lg{font-family:var(--display);font-size:36px;font-weight:600;letter-spacing:-0.02em;line-height:1.1;overflow-wrap:anywhere}
.dp-sr{position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.dp-prof-meta{margin-top:0}
.dp-prof-h+.dp-ptabs{margin-top:0}
.dp-prof-a{display:flex;align-items:center;gap:var(--s4);flex:none}
.dp-blog-desc{margin-top:var(--s3);color:var(--ink2);white-space:pre-line;max-width:36em;overflow-wrap:anywhere}
.dp-blog-ed{display:grid;gap:var(--s5);padding:var(--s4) 0 var(--s5);border-top:1px solid var(--rule)}
.dp-blog-ed label{display:grid;gap:var(--s1)}
.dp-fl{display:flex;justify-content:space-between;font-size:13px;color:var(--ink3);margin-bottom:var(--s1)}
.dp-blog-ed :is(input,textarea){border-bottom:1px solid var(--rule);padding:var(--s2) 0;font-size:16px}
.dp-blog-ed textarea{resize:vertical;min-height:64px}
.dp-blog-ed :is(input,textarea):focus{border-bottom-color:var(--ink)}
.dp-chips{display:flex;flex-wrap:wrap;gap:var(--s2)}
.dp-chips button{display:inline-flex;align-items:center;gap:var(--s2);padding:var(--s1) var(--s3);border:1px solid var(--rule);border-radius:var(--r-btn);font-size:14px}
.dp-chips button[aria-checked="true"]{border-color:var(--ink);font-weight:600}
.dp-blog-ed .dp-gate-bar{margin-top:0}
.dp-set-top{display:flex;justify-content:space-between;align-items:baseline;gap:var(--s4);padding:var(--s3) 0 var(--s2)}
.dp-set-sec{padding-top:var(--s6)}
.dp-set-h{font-size:13px;font-weight:600;color:var(--ink3);text-transform:uppercase;letter-spacing:.06em;margin-bottom:var(--s3)}
.dp-set-note{font-size:14px;color:var(--ink2);margin-bottom:var(--s3)}
.dp-feedtags{padding:var(--s5) 0 var(--s4)}
.dp-feedtags>.dp-chips{display:contents}
.dp .dp-feedtags-more{border-style:dashed;color:var(--ink2)}
.dp-author{display:grid;gap:var(--s3);padding:var(--s6) 0 var(--s4)}
.dp-author-h{display:flex;justify-content:space-between;align-items:flex-start;gap:var(--s4)}
.dp-author-k{font-size:13px;font-weight:600;color:var(--ink3);text-transform:uppercase;letter-spacing:.06em;margin-bottom:var(--s1)}
.dp-author-name{font-family:var(--display);font-size:24px;font-weight:600;line-height:1.2;text-align:left;overflow-wrap:anywhere}
.dp-author-name:hover{text-decoration:underline;text-underline-offset:3px}
.dp-author .dp-blog-desc{margin-top:0}
.dp-pn{display:grid;grid-template-columns:1fr 1fr;gap:var(--s4);padding:var(--s4) 0 var(--s5);border-bottom:1px solid var(--rule)}
.dp-pn a{display:grid;gap:2px;min-width:0;color:inherit;text-decoration:none}
.dp-pn span{font-size:13px;color:var(--ink3)}
.dp-pn b{font-family:var(--display);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dp-pn a:hover b{text-decoration:underline;text-underline-offset:3px}
.dp-pn-new{grid-column:2;text-align:right}
.dp-blog-err{color:var(--danger);font-size:14px}
.dp-ink3{color:var(--ink3);font-size:15px;margin-top:var(--s1)}
.dp-setting{display:flex;justify-content:space-between;align-items:center;gap:var(--s4);padding:var(--s4) 0;border-top:1px solid var(--rule);border-bottom:1px solid var(--rule);font-size:15px;cursor:pointer;position:relative}
.dp-setting input{position:absolute;opacity:0;width:1px;height:1px}
.dp-switch{flex:none;position:relative;width:40px;height:24px;border-radius:12px;background:var(--rule);transition:background .15s}
.dp-switch::after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:var(--bg);transition:transform .15s}
.dp-setting input:checked+.dp-switch{background:var(--ink)}
.dp-setting input:checked+.dp-switch::after{transform:translateX(16px)}
.dp-setting input:focus-visible+.dp-switch{outline:2px solid var(--accent);outline-offset:2px}
.dp-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:var(--s1);margin-top:var(--s5)}
.dp-tile{position:relative;aspect-ratio:1/1;background:var(--soft);overflow:hidden;border-radius:var(--r-md)}
.dp-tile img,.dp-tile video{width:100%;height:100%;object-fit:cover;display:block}
.dp-tile-text{display:block;padding:var(--s3);font-family:var(--serif);font-size:14px;line-height:1.3;color:var(--ink);overflow:hidden;max-height:100%}
.dp-vis{display:inline-flex;align-items:center;color:var(--ink3);margin-left:2px}
.dp-story-h .dp-vis{color:inherit;opacity:.8}
.dp-vis-tile{position:absolute;top:7px;left:7px;margin:0;color:#fff;filter:drop-shadow(0 1px 2px rgba(0,0,0,.6))}
.dp-tile-text ~ .dp-vis-tile{color:var(--ink3);filter:none}
.dp-visp{display:grid;gap:var(--s1)}
.dp-sheet-h-r{display:flex;align-items:center;gap:var(--s2);min-width:0}
.dp-visp-c{font:inherit;font-size:14px;color:var(--ink);background:var(--bg);border:1px solid var(--rule);border-radius:var(--r-btn);padding:7px 8px;max-width:48vw;min-width:0;text-overflow:ellipsis}
.dp-sheet-info{display:flex;gap:var(--s3);align-items:baseline;padding:0 var(--s4) var(--s2);font-size:13px;color:var(--ink3)}
.dp-sheet-info .dp-quota{margin:0 0 0 auto;text-align:right}
.dp-visp label{display:flex;align-items:center;gap:var(--s3);flex-wrap:wrap}
.dp-visp .dp-fl{margin:0}
.dp-visp select{font:inherit;font-size:15px;color:var(--ink);background:var(--bg);border:1px solid var(--rule);border-radius:var(--r-btn);padding:6px 10px}
.dp-visp-hint{font-size:13px;color:var(--ink3)}
.dp-pmenu li .dp-pmenu-vis{display:flex;gap:var(--s3);align-items:flex-start}
.dp-pmenu-vis-i{width:16px;flex:none;padding-top:3px;color:var(--ink2)}
.dp-pmenu-vis b{display:block;font-weight:500}
.dp-pmenu-vis small{display:block;font-size:13px;color:var(--ink3)}
.dp-pmenu-vis[aria-pressed="true"] b{font-weight:700}
.dp-badge{position:absolute;top:7px;right:7px;color:#fff;filter:drop-shadow(0 1px 2px rgba(0,0,0,.6))}

/* viewer */
.dp-story{position:fixed;inset:0;z-index:50;background:var(--bg);display:flex;flex-direction:column}
.dp-seg{display:flex;gap:var(--s1);padding:var(--s3) var(--s4) 0}
.dp-seg i{flex:1;height:2px;border-radius:1px;background:var(--rule)}
.dp-seg i[data-on="true"]{background:var(--ink)}
.dp-seg i{position:relative;overflow:hidden}
.dp-seg b{position:absolute;inset:0;background:var(--ink);transform-origin:left;transform:scaleX(var(--to,1))}
.dp-seg b[data-anim="true"]{animation:dp-seg-fill linear forwards}
@keyframes dp-seg-fill{from{transform:scaleX(var(--from,0))}to{transform:scaleX(var(--to,1))}}
.dp-story-h{display:flex;align-items:center;gap:var(--s2);padding:var(--s2) var(--s2) var(--s2) var(--s3)}
.dp-story-h .dp-meta{flex:1;min-width:0;padding-left:var(--s1)}
.dp-story-h .dp-quiet{padding:var(--s2) var(--s3);font-size:14px}
.dp-stage{position:relative;flex:1;min-height:0;display:flex;justify-content:center}
.dp-story-body{flex:1;max-width:660px;overflow:auto;overscroll-behavior:contain;padding:var(--s2) var(--s4) calc(var(--s6) + env(safe-area-inset-bottom,0px));display:flex;flex-direction:column}
/* Centred while it fits; from the top, scrollable, once it doesn't. */
.dp-story-text{margin:auto 0}
.dp-story[data-kind="text"] .dp-story-body[data-more="true"]{-webkit-mask-image:linear-gradient(#000 calc(100% - 64px),transparent);mask-image:linear-gradient(#000 calc(100% - 64px),transparent)}
.dp-snav{position:absolute;top:50%;z-index:7;transform:translateY(-50%);width:40px;height:40px;border-radius:50%;display:grid;place-items:center;background:color-mix(in srgb,var(--bg) 72%,transparent);color:var(--ink);box-shadow:0 1px 4px rgba(0,0,0,.18);opacity:0;animation:dp-snav-hint 2.6s ease-out .3s;transition:opacity .15s}
.dp-snav[data-side="left"]{left:max(8px,env(safe-area-inset-left,0px))}
.dp-snav[data-side="right"]{right:max(8px,env(safe-area-inset-right,0px))}
.dp-snav:focus-visible{opacity:1}
@media (hover:hover){.dp-stage:hover .dp-snav{opacity:.85}.dp-snav:hover{opacity:1}}
@keyframes dp-snav-hint{0%,70%{opacity:.85}100%{opacity:0}}
@media (prefers-reduced-motion:reduce){.dp-snav{animation:none}}
.dp-story[data-kind="media"] .dp-snav{background:rgba(0,0,0,.45);color:#fff}
.dp-stage,.dp-snav{-webkit-tap-highlight-color:transparent}
.dp-story .dp-arrow{display:none}
.dp-story .dp-mv{margin-top:0}
.dp-story .dp-media img,.dp-story .dp-media video{aspect-ratio:auto;height:min(60vh,600px);object-fit:contain}
.dp-story .dp-title{font-size:30px;margin:0 0 var(--s3)}
.dp-story .dp-prose{font-size:21px;margin-top:0}
.dp-story .dp-caption{margin-top:var(--s3)}
/* media posts fill the screen; header, caption and hint float over the media */
.dp-story[data-kind="media"]{background:#000;color:#fff}
.dp-story[data-kind="media"] .dp-shead{position:absolute;top:0;left:0;right:0;z-index:10;padding-top:env(safe-area-inset-top,0px);padding-bottom:var(--s5);background:linear-gradient(rgba(0,0,0,.6),transparent)}
.dp-story[data-kind="media"] .dp-seg i{background:rgba(255,255,255,.35)}
.dp-story[data-kind="media"] .dp-seg :is(i[data-on="true"],b){background:#fff}
.dp-story[data-kind="media"] :is(.dp-icon,.dp-quiet,.dp-handle){color:#fff}
.dp-story[data-kind="media"] .dp-time{color:rgba(255,255,255,.75)}
.dp-story[data-kind="media"] .dp-icon:hover{background:rgba(255,255,255,.16)}
.dp-story[data-kind="media"] .dp-stage{position:absolute;inset:0}
.dp-story[data-kind="media"] .dp-story-body{max-width:none;padding:0;overflow:hidden;justify-content:stretch}
.dp-story[data-kind="media"] :is(.dp-mv,.dp-car,.dp-car-box,.dp-track,.dp-slide,.dp-media){height:100%}
.dp-story[data-kind="media"] :is(.dp-media,.dp-car-box){background:#000;border-radius:0}
.dp-story[data-kind="media"] .dp-media :is(img,video){width:100%;height:100%;aspect-ratio:auto;object-fit:contain}
.dp-story[data-kind="media"] .dp-dots{display:none}
.dp-story[data-kind="media"] .dp-count{top:calc(env(safe-area-inset-top,0px) + 84px);right:max(16px,env(safe-area-inset-right,0px))}
.dp-over{position:absolute;left:0;right:0;bottom:0;z-index:6;pointer-events:none;padding:var(--s7) max(16px,env(safe-area-inset-right,0px)) calc(var(--s3) + env(safe-area-inset-bottom,0px)) max(16px,env(safe-area-inset-left,0px));background:linear-gradient(transparent,rgba(0,0,0,.7))}
.dp-over > *{max-width:640px;margin-left:auto;margin-right:auto}
.dp-over .dp-title{color:#fff;font-size:24px;margin:0 auto}
.dp-over .dp-caption{color:rgba(255,255,255,.88);margin-top:var(--s2)}
.dp-story-h .dp-time{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.dp-story-h .dp-meta{overflow:hidden}
@media (max-width:759px){
  .dp-story .dp-title{font-size:24px}
  .dp-story .dp-prose{font-size:17px}
  .dp-over .dp-title{font-size:20px}
  .dp-over .dp-caption{font-size:14px}
}

/* sign in */
.dp-auth{min-height:100vh;max-width:440px;margin:0 auto;padding:var(--s7) var(--s5);display:flex;flex-direction:column;justify-content:center;gap:var(--s6)}
.dp-auth h1{font-family:var(--display);font-size:clamp(38px,10vw,52px);line-height:1.04;font-weight:500;letter-spacing:-0.025em;text-wrap:balance}
.dp-auth p{color:var(--ink2);font-size:17px;max-width:30em}
.dp-stack{display:grid;gap:var(--s3)}
.dp-oauth{height:50px;border-radius:var(--r-btn);border:1px solid var(--ink);font-weight:600;text-align:center}
.dp-oauth[data-solid="true"]{background:var(--ink);color:var(--bg)}
.dp-corner{position:absolute;top:var(--s3);right:var(--s4)}
.dp-handle-in{display:flex;align-items:baseline;gap:var(--s1);padding:var(--s2) 0;border-bottom:2px solid var(--ink);font-family:var(--display);font-size:30px}
.dp-handle-in[data-state="ok"]{border-bottom-color:var(--accent)}
.dp-handle-in:is([data-state="taken"],[data-state="reserved"],[data-state="invalid"],[data-state="unchecked"],[data-state="unsaved"]){border-bottom-color:var(--danger)}
.dp-handle-in span{color:var(--ink3)}
.dp-status{font-size:14px;color:var(--ink3);min-height:21px}
.dp-handle-row{display:flex;align-items:baseline;gap:var(--s4);font-size:16px}
.dp-handle-ed{display:grid;gap:var(--s2)}
.dp :is(.dp-blog-ed,.dp-set-sec) .dp-handle-in{font-size:20px;border-bottom-width:1px;padding:var(--s1) 0}
.dp :is(.dp-blog-ed,.dp-set-sec) .dp-handle-in input{border:0;padding:0;font-size:inherit}
.dp-handle-note{font-size:14px;color:var(--ink2);max-width:36em}
.dp-status:is([data-state="taken"],[data-state="reserved"],[data-state="invalid"],[data-state="unchecked"],[data-state="unsaved"]){color:var(--danger)}
.dp-auth .dp-primary{height:50px;border-radius:var(--r-btn);font-size:16px}

 .dp[data-look="zine"]{--serif:'Instrument Sans',system-ui,sans-serif;--display:'Bricolage Grotesque',system-ui,sans-serif;--sans:'Instrument Sans',system-ui,sans-serif;--title:34px;--post-pad:var(--s4);--prose:16px}
@media (min-width:760px){
  .dp[data-look="journal"] .dp-row,.dp[data-look="journal"] .dp-day{display:block}
  .dp[data-look="journal"] .dp-top-in,.dp[data-look="journal"] .dp-wrap{max-width:688px}
  .dp[data-look="journal"] .dp-daylabel{top:56px;padding:var(--s3) 0 var(--s2)}
  .dp[data-look="journal"] .dp-daylabel b,.dp[data-look="journal"] .dp-daylabel span{display:inline}
  .dp[data-look="journal"] .dp-daylabel b{margin:0 var(--s2) 0 0}
}
.dp-controls{display:flex;align-items:center;gap:var(--s1)}
.dp-pal{position:relative}
.dp-sw{display:flex;flex:none;width:36px;height:20px;border-radius:4px;overflow:hidden;border:1px solid var(--rule)}
.dp-sw i{flex:1}
.dp-menu{position:fixed;right:var(--s4);top:60px;z-index:30;width:min(272px,calc(100vw - 32px));max-height:calc(100vh - 80px);overflow:auto;background:var(--bg);border:1px solid var(--rule);border-radius:var(--r-md);padding:var(--s2)}
@media (min-width:760px){.dp-menu{position:absolute;right:0;top:calc(100% + var(--s2))}}
.dp-menu button{display:flex;align-items:center;gap:var(--s3);width:100%;padding:var(--s2);border-radius:6px;font-size:15px}
.dp-menu button:hover{background:var(--soft)}
.dp-mh{font-size:13px;color:var(--ink3);margin:var(--s4) var(--s2) var(--s2)}
.dp-mh:first-child{margin-top:var(--s2)}
.dp-opts{display:flex;flex-wrap:wrap;gap:var(--s2);padding:0 var(--s2)}
.dp-menu .dp-opts button{display:block;width:auto;padding:var(--s1) var(--s3);border:1px solid var(--rule);border-radius:var(--r-btn);font-size:14px}
.dp-menu .dp-opts button[aria-checked="true"]{border-color:var(--ink);font-weight:600}

.dp-menu button[aria-checked="true"]{font-weight:600}
.dp-mnote{padding:0 var(--s2) var(--s2);font-size:14px;color:var(--ink2)}
.dp-sheet-note{font-size:14px;color:var(--ink3)}
.dp-drafts-h{display:flex}
.dp-scrim-m{z-index:60;align-items:flex-end}
.dp-pmenu{width:100%;max-width:420px;background:var(--bg);color:var(--ink);border-radius:var(--r-lg) var(--r-lg) 0 0;padding:var(--s2) var(--s2) calc(var(--s2) + env(safe-area-inset-bottom,0px))}
@media (min-width:760px){.dp-scrim-m{align-items:center}.dp-pmenu{border-radius:var(--r-lg)}}
.dp-pmenu ul{list-style:none}
.dp-pmenu li button{display:block;width:100%;padding:var(--s3) var(--s4);border-radius:var(--r-btn);font-size:16px;text-align:left}
.dp-pmenu li button:hover{background:var(--soft)}
.dp-pmenu li button[data-danger]{color:var(--danger)}
.dp-pmenu li:last-child button{color:var(--ink3)}
.dp-pmenu-c{padding:var(--s3) var(--s3) var(--s2);font-size:15px}
.dp-tile{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
.dp-toast{position:fixed;left:50%;transform:translateX(-50%);bottom:80px;z-index:70;background:var(--ink);color:var(--bg);padding:var(--s3) var(--s4);border-radius:var(--r-btn);font-size:14px;font-weight:500}
@media (min-width:760px){.dp-toast{bottom:var(--s6)}}

/* activity */
.dp-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--accent);flex:none}
.dp-nav-dot{margin-left:6px;vertical-align:middle;position:relative;top:-1px}
.dp-bottom button.dp-nav-act{flex:1.2}
.dp-acts{display:grid;padding:var(--s1) 0}
.dp-al{position:relative;display:grid;grid-template-columns:16px minmax(0,1fr) auto;column-gap:var(--s2);padding:var(--s3) var(--s2);margin:0 calc(-1*var(--s2));border-radius:var(--r-md)}
.dp-al:hover{background:var(--soft)}
.dp-al-open{position:absolute;inset:0;border-radius:inherit}
.dp-al>.dp-dot{margin-top:9px}
.dp-al-body{min-width:0}
.dp-al-body .dp-handle{position:relative;z-index:1;font-size:inherit}
.dp-al-what{display:block}
.dp-al-title{font-family:var(--serif)}
.dp-al-text{display:block;font-family:var(--serif);font-size:17px;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dp-al-time{font-size:14px;color:var(--ink3);padding-top:1px;font-variant-numeric:tabular-nums;white-space:nowrap}
.dp-al-more{border-top:1px solid var(--rule);padding-top:var(--s2)}
.dp-al-more button{min-height:44px;font-size:15px}
.dp-al-new{position:sticky;top:68px;z-index:6;height:0;display:flex;justify-content:center;overflow:visible}
.dp-al-new button{height:40px;padding:0 var(--s4);border-radius:999px;background:var(--ink);color:var(--bg);font-size:14px;font-weight:600;box-shadow:0 2px 10px rgba(0,0,0,.18)}
.dp-al-new button:hover{opacity:.92}
@media (min-width:760px){.dp-al-new{top:72px}}
.dp-al-bar{display:flex;justify-content:flex-end;margin-bottom:calc(-1*var(--s3))}
.dp-al-bar .dp-icon{width:44px;height:44px}
.dp-gate.dp-al-set{max-width:420px}
.dp-al-set-note{font-size:14px;color:var(--ink3);margin:var(--s1) 0 var(--s3)}
.dp-al-set .dp-setting+.dp-setting{border-top:0}
/* A comment opened from Activity: scrolled to, with a short background fade. */
.dp-cs{scroll-margin-top:72px}
.dp-c{scroll-margin-top:96px}
.dp-c[data-flash]{margin:0 calc(-1*var(--s2));padding:var(--s2);border-radius:var(--r-md);animation:dp-flash 2.4s ease-out .6s both}
@keyframes dp-flash{from{background:color-mix(in srgb,var(--accent) 16%,var(--bg))}to{background:transparent}}
@media (prefers-reduced-motion:reduce){.dp-c[data-flash]{animation-timing-function:steps(1,end)}}
` + PALETTE_CSS + EFFECTS_CSS;

// ------------------------------------------------------------------ data ----
const FORMATS = [
  { key: "text", label: "Text" },
  { key: "image", label: "Photo" },
  { key: "video", label: "Video" },
  { key: "carousel", label: "Carousel" },
];
const MAX_ITEMS = 10;
const MIN = 60000;
const T0 = new Date(2026, 11, 12, 12, 0).getTime();
const ago = (m) => T0 - m * MIN;
const pic = (s) => `https://picsum.photos/seed/${s}/1200/900`;
const CLIPS = [
  "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
  "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/rabbit320.mp4",
];
// Same list as the user_profiles_username_reserved check in the database.
const RESERVED = ["admin", "administrator", "root", "system", "support", "help", "staff", "moderator", "mod",
  "strayblog", "official", "api", "www", "app", "login", "logout", "signin", "signup",
  "settings", "about", "terms", "privacy", "null", "undefined", "me", "user", "users"];
// Same rules as the user_profiles_username_format check. Returns what is wrong, or null.
function handleProblem(h) {
  if (h.length < 3) return "Use 3 to 30 letters, numbers, dots or underscores.";
  if (h.startsWith(".") || h.endsWith(".")) return "A handle can't start or end with a dot.";
  if (h.includes("..")) return "A handle can't have two dots in a row.";
  if ((h.match(/[a-z0-9]/g) || []).length < 2) return "Use at least two letters or numbers.";
  return null;
}

const SEED = [
  { id: 9, handle: "tidepool.notes", format: "image", createdAt: ago(2), title: null,
    caption: "Low tide at Labrador Park. The crabs were not impressed. #tidepools",
    items: [{ type: "image", src: pic("low-tide") }],
    likes: 9 },
  { id: 10, handle: "hanbit", format: "text", createdAt: ago(18), title: null,
    body: "Hot take: every feature flag should get an **expiry date** the day it is created.\n\nWe found 212 flags in prod last week. 180 of them were permanently on. #featureflags",
    likes: 44 },
  { id: 11, handle: "corvid.exposures", format: "video", createdAt: ago(32), title: null,
    caption: "Shutter test on the rebuilt Pentax. Listen for the second curtain. #film #pentax",
    items: [{ type: "video", src: CLIPS[1], poster: pic("pentax") }],
    likes: 28 },
  { id: 12, handle: "kopi.siudai", format: "image", createdAt: ago(70), title: null,
    caption: "Kaya toast, soft-boiled eggs, kopi-o. Tuesday solved. #kopi #breakfast #早餐",
    items: [{ type: "image", src: pic("kaya-toast") }],
    likes: 73 },
  { id: 13, handle: "paperweight", format: "carousel", createdAt: ago(150), title: "Studio shelf, reorganised",
    caption: "Sorted by colour this time. It will last a week. #studio",
    items: [{ type: "image", src: pic("shelf-1") }, { type: "image", src: pic("shelf-2") }, { type: "image", src: pic("shelf-3") }, { type: "image", src: pic("shelf-4") }],
    likes: 35 },
  { id: 14, handle: "nightwire", format: "text", createdAt: ago(8 * 60), title: "One postmortem rule",
    body: "No action item without an owner and a date. That is the whole rule.\n\nOur open items went from 63 to 29 in a month. #postmortem #sre",
    likes: 38 },
  { id: 15, handle: "lin.draws", format: "image", createdAt: ago(20 * 60), title: null,
    caption: "Ink study of the shophouses on Arab Street. Two hours, one pen. #sketching #singapore",
    items: [{ type: "image", src: pic("shophouses") }],
    likes: 112 },
  { id: 4, handle: "corvid.exposures", format: "carousel", createdAt: ago(26 * 60), title: "Contact sheet, roll 12",
    caption: "Three frames from the same negative strip. #film",
    items: [{ type: "image", src: pic("roll-1") }, { type: "image", src: pic("roll-2") }, { type: "image", src: pic("roll-3") }],
    likes: 41 },
  { id: 3, handle: "nightwire", format: "text", createdAt: ago(29 * 60), title: null,
    body: "Shipped the audit pipeline rewrite. Latency went from `340ms` to `41ms` at p99.\n\nThe fix wasn't the cache. It was removing the third write nobody remembered we needed. Notes are [here](https://example.com). #sre",
    likes: 57 },
  { id: 16, handle: "hanbit", format: "carousel", createdAt: ago(40 * 60), title: "Keyboard, finally lubed",
    caption: "Ninety switches, one evening. Worth it. #keyboards",
    items: [{ type: "image", src: pic("keyboard-1") }, { type: "image", src: pic("keyboard-2") }],
    likes: 26 },
  { id: 2, handle: "paperweight", format: "image", createdAt: ago(52 * 60), title: null,
    caption: "Rain on the studio skylight. #studio",
    items: [{ type: "image", src: pic("skylight") }],
    likes: 19 },
  { id: 17, handle: "tidepool.notes", format: "text", createdAt: ago(75 * 60), title: null,
    body: "Counted 14 species on this morning's boardwalk survey. Two of them I had to look up twice. #tidepools",
    likes: 15 },
];

// Comments. A deleted comment stays in the list with deleted: true and its text removed
// (the API blanks the text on delete), so it keeps its place and its replies stay attached.
const SEED_COMMENTS = {
  3: [
    { id: "c1", handle: "paperweight", text: "The third write nobody remembered. Every system has one.", createdAt: ago(28 * 60), likes: 14 },
    { id: "c2", handle: "corvid.exposures", parent: "c1", text: "Found ours in a migration from 2019.", createdAt: ago(27 * 60), likes: 3 },
    { id: "c11", handle: "nightwire", parent: "c1", deleted: true, text: "", createdAt: ago(26.5 * 60), likes: 0 },
    { id: "c3", handle: "paperweight", parent: "c2", text: "@corvid.exposures how long did it take to spot it?", createdAt: ago(26 * 60), likes: 1 },
    { id: "c4", handle: "nightwire", deleted: true, text: "", createdAt: ago(25.5 * 60), likes: 0 },
    { id: "c5", handle: "corvid.exposures", parent: "c4", text: "Agreed. The p99 number is the real story.", createdAt: ago(25 * 60), likes: 2 },
  ],
  10: [
    { id: "c12", handle: "nightwire", text: "Ours have an owner field. Nobody reads it.", createdAt: ago(15), likes: 6 },
    { id: "c13", handle: "hanbit", parent: "c12", text: "That is why it has to be a date. Owners leave, dates arrive.", createdAt: ago(12), likes: 9 },
    { id: "c14", handle: "paperweight", text: "212 is a lot of flags.", createdAt: ago(9), likes: 2 },
  ],
  12: [
    { id: "c15", handle: "lin.draws", text: "Which kopitiam?", createdAt: ago(60), likes: 1 },
    { id: "c16", handle: "kopi.siudai", parent: "c15", text: "The one near Tiong Bahru market. Go before 9.", createdAt: ago(55), likes: 4 },
  ],
  15: [
    { id: "c17", handle: "corvid.exposures", text: "The shutters on the second floor are perfect.", createdAt: ago(18 * 60), likes: 7 },
  ],
};

// --------------------------------------------------------------- helpers ----
const fmtTime = (ts) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ts));
// "Dec 3", or "Dec 3, 2025" outside this year.
const fmtDate = (ts) => {
  const d = new Date(ts);
  const year = d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  return new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", ...year }).format(d);
};
function dayLabel(ts) {
  const d = new Date(ts);
  const today = new Date();
  const yest = new Date();
  yest.setDate(today.getDate() - 1);
  const short = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" }).format(d);
  if (d.toDateString() === today.toDateString()) return { main: "Today", sub: short };
  if (d.toDateString() === yest.toDateString()) return { main: "Yesterday", sub: short };
  const weekAgo = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6);
  if (d < weekAgo) {
    return { main: fmtDate(ts), sub: new Intl.DateTimeFormat("en-GB", { weekday: "long" }).format(d) };
  }
  return {
    main: new Intl.DateTimeFormat("en-GB", { weekday: "long" }).format(d),
    sub: fmtDate(ts),
  };
}
function groupByDay(posts) {
  const groups = [];
  posts.forEach((p) => {
    const key = new Date(p.createdAt).toDateString();
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) { g = { key, label: dayLabel(p.createdAt), posts: [] }; groups.push(g); }
    g.posts.push(p);
  });
  return groups;
}
function fmtDur(s) {
  if (!isFinite(s)) return "";
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}
let fileCounter = 0;

// -------------------------------------------------------------- markdown ----
function relTime(ts) {
  const m = Math.max(0, Math.round((Date.now() - ts) / MIN));
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d}d ago` : fmtDate(ts);
}
const isUuid = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id));
const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
// A post's address is /u/<handle>/<id>. Only the id finds the post, so /p/<id> and links with an
// old handle still open it, and the address is corrected once the post loads.
const postPath = (handle, id) => (handle ? `/u/${handle}/${id}` : `/p/${id}`);
const postUrl = (handle, id) => `${window.location.origin}${postPath(handle, id)}`;
// Each history entry made here carries its depth in the app (idx) and, once you leave it, where you
// had scrolled to, so Back can go to the page you came from and land where you were.
const pushPath = (path, extra = {}) => {
  try {
    const st = window.history.state || {};
    window.history.replaceState({ ...st, scroll: window.scrollY }, "");
    window.history.pushState({ idx: (st.idx ?? 0) + 1, ...extra }, "", path);
  } catch { /* sandboxed preview */ }
};
const canGoBack = () => (window.history.state?.idx ?? 0) > 0;
// The spinner fades in after 120ms, so a fast answer never flashes it.
function Spinner({ label }) {
  return (
    <svg className="dp-spin" viewBox="0 0 24 24" fill="none" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".22" strokeWidth="2.5" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}
// Button content that keeps its width while busy: the label stays in place, hidden, under the spinner.
const Busy = ({ busy, children }) => <><span className="dp-lbl">{children}</span>{busy && <Spinner />}</>;
function useBusy() {
  const [busy, setBusy] = useState(false);
  const run = async (fn) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); } finally { setBusy(false); }
  };
  return [busy, run];
}

// Restart a press animation on a button: "like", "save" or "off".
function pop(el, kind) {
  if (!el) return;
  el.removeAttribute("data-pop");
  void el.offsetWidth; // so the same animation can play again on a quick second press
  el.setAttribute("data-pop", kind);
}

// /u/:handle/:id and /p/:id post, /u/:handle profile, /t/:tag tag page, /activity inbox, /settings your settings,
// /feed everyone's posts, / the main page (your own blog once signed in)
function routeFromPath() {
  const p = window.location.pathname;
  let m;
  if ((m = /^\/p\/([^/]+)\/?$/.exec(p))) return { view: "post", arg: m[1] };
  if ((m = /^\/u\/[a-z0-9._]{3,30}\/([^/]+)\/?$/.exec(p))) return { view: "post", arg: m[1] };
  if ((m = /^\/u\/([a-z0-9._]{3,30})\/?$/.exec(p))) return { view: "user", arg: m[1] };
  if ((m = /^\/t\/([^/]+)\/?$/.exec(p))) { try { return { view: "tag", arg: normTag(decodeURIComponent(m[1])) }; } catch { /* bad escape */ } }
  if (/^\/settings\/?$/.test(p)) return { view: "settings", arg: null };
  if (/^\/activity\/?$/.test(p)) return { view: "activity", arg: null };
  if (/^\/feed\/?$/.test(p)) return { view: "feed", arg: null };
  return { view: "home", arg: null };
}

// Tags: 1 to 30 characters of any script or _. No whitespace of any width, punctuation, $+<=>^`|~ or
// invisible characters (zero-width space, word joiner, BOM, soft hyphen, bidi controls, Hangul
// fillers, braille blank). Zero-width joiner and non-joiner are allowed inside, not at either end or
// twice in a row. Stored NFC and lowercase; at most 10 per post. A post's tags are the #words in its
// title, text or caption, once each, first 10 kept. Same rule as the database.
const TAG_INVISIBLE = "\\u00AD\\u034F\\u061C\\u115F\\u1160\\u17B4\\u17B5\\u180E\\u200B\\u200E\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u206F\\u2800\\u3164\\uFEFF\\uFFA0\\uFFF9-\\uFFFB\\u{1BCA0}-\\u{1BCA3}\\u{E0000}-\\u{E007F}";
const TAG_CH = `(?:_|[^\\s\\p{P}\\p{Cc}$+<=>^\`|~${TAG_INVISIBLE}])`;
const TAG_RE = new RegExp(`(?<!${TAG_CH}|[&/#])#(${TAG_CH}{1,30})(?!${TAG_CH})`, "gu");
const TAG_OK = new RegExp(`^${TAG_CH}{1,30}$`, "u");
const JOINER_BAD = /^[\u200C\u200D]|[\u200C\u200D]$|[\u200C\u200D]{2}/u;
const normTag = (t) => t.normalize("NFC").toLowerCase();
const validTag = (t) => TAG_OK.test(t) && !JOINER_BAD.test(t);
function hashtags(text) {
  const out = [];
  if (!text) return out;
  for (const m of text.normalize("NFC").matchAll(TAG_RE)) { const t = normTag(m[1]); if (validTag(t) && !out.includes(t)) out.push(t); }
  return out;
}
const postTags = (p) => [...new Set([...hashtags(p.title), ...hashtags(p.body), ...hashtags(p.caption)])].slice(0, 10);
const tagPath = (t) => `/t/${encodeURIComponent(t)}`;

// Who is who in the mock. Counts exclude you; followsYou decides whether a follow becomes a friendship.
// Demo people, posts and comments show only with the show_seed_content flag.
const person = (h) => (getFlag("show_seed_content") ? PEOPLE[h] : undefined);
const SEED_IDS = new Set();
const PEOPLE = {
  nightwire: { followers: 1840, following: 212, followsYou: true },
  hanbit: { followers: 932, following: 301, followsYou: true },
  "lin.draws": { followers: 5120, following: 88, followsYou: true },
  paperweight: { followers: 410, following: 390, followsYou: false },
  "corvid.exposures": { followers: 2210, following: 140, followsYou: false },
  "tidepool.notes": { followers: 260, following: 75, followsYou: false },
  "kopi.siudai": { followers: 3300, following: 510, followsYou: false },
};
const fmtSize = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

// A failed publish/delete/load as the user sees it: plain wording, or the raw error with code and status in dev_mode.
const INVALID_CODES = ["invalid", "bad_request", "22023", "23514", "22P02", "22003"];
function errorText(e, action) {
  const raw = e?.message || String(e);
  if (getFlag("dev_mode")) {
    const tag = [e?.code, e?.status].filter(Boolean).join(" / ");
    return `Couldn't ${action}: ${raw}${tag ? ` [${tag}]` : ""}`;
  }
  if (/daily upload limit/i.test(raw)) return "You've reached today's upload limit.";
  if (/daily post limit/i.test(raw)) return "You've reached today's post limit.";
  if (e?.status === 401 || e?.code === "no_session" || e?.code === "PGRST301") return "Your session expired. Sign in again.";
  if (action === "publish" && (INVALID_CODES.includes(String(e?.code)) || e?.status === 400)) return "Invalid post format. Please update your post and try again.";
  if (action === "load posts") return "Couldn't load posts. Refresh to try again.";
  return `Couldn't ${action}. Try again.`;
}

// Without dev_mode, optimizing reads as uploading and the size savings are hidden.
function jobLabel(job, type, dev) {
  const st = job.getState();
  const verb = dev ? "Optimizing" : "Uploading";
  if (st.status === "queued") return dev ? "Waiting to optimize" : "Waiting to upload";
  if (st.status === "processing") return type === "video" ? `${verb}… ${Math.round(st.progress * 100)}%` : `${verb}…`;
  if (st.status === "error") return (dev && st.errorDetail) || st.error;
  if (st.status === "done" && st.result && !dev) return st.result.muted ? "No sound" : "";
  if (st.status === "done" && st.result) {
    const r = st.result;
    const size = r.optimized ? `${fmtSize(r.originalSize)} → ${fmtSize(r.size)}` : "Original kept";
    return r.muted ? `${size}, no sound` : size;
  }
  return "";
}

function MediaStatus({ job, type, dev, prefix = "" }) {
  const label = jobLabel(job, type, dev);
  return label ? <span className="dp-mstat" data-state={job.getState().status} role="status">{prefix}{label}</span> : null;
}

const fmtCount = (n) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n));
const plural = (n, one, many = `${one}s`) => `${fmtCount(n)} ${n === 1 ? one : many}`;

const Nav = React.createContext({ openUser: () => {}, openTag: () => {} });

function TagLink({ tag, children }) {
  const nav = React.useContext(Nav);
  return (
    <a className="dp-tag" href={tagPath(tag)} onClick={(e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault(); e.stopPropagation(); nav.openTag(tag);
    }}>{children || `#${tag}`}</a>
  );
}
function HandleLink({ handle }) {
  const nav = React.useContext(Nav);
  return <button type="button" className="dp-handle" onClick={() => nav.openUser(handle)}>@{handle}</button>;
}
// Plain text with every #word turned into a tag link.
function linkTags(text, base = "t") {
  if (!text) return text;
  const out = [];
  let last = 0, i = 0;
  for (const m of text.matchAll(TAG_RE)) {
    if (!validTag(normTag(m[1]))) continue;
    const start = m.index;
    if (start > last) out.push(text.slice(last, start));
    out.push(<TagLink key={`${base}-${i++}`} tag={normTag(m[1])}>#{m[1]}</TagLink>);
    last = start + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// Group a flat comment list into threads. Replies of any depth sit under their top-level comment,
// one level of indentation, like YouTube. Deleted comments are still in the list.
function buildThreads(list) {
  const byId = new Map(list.map((c) => [c.id, c]));
  const rootOf = (c) => {
    let cur = c;
    while (cur.parent && byId.has(cur.parent)) cur = byId.get(cur.parent);
    return cur.id;
  };
  const threads = new Map();
  for (const c of list) {
    const r = rootOf(c);
    if (!threads.has(r)) threads.set(r, { id: r, head: byId.get(r), replies: [] });
    if (c.id !== r) threads.get(r).replies.push(c);
  }
  return [...threads.values()]
    .map((t) => ({ ...t, replies: t.replies.sort((a, b) => a.createdAt - b.createdAt) }))
    .sort((a, b) => b.head.createdAt - a.head.createdAt);
}

function MentionLink({ handle, children }) {
  const nav = React.useContext(Nav);
  return (
    <a className="dp-mention" href={`/u/${handle}`} onClick={(e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault(); e.stopPropagation(); nav.openUser(handle);
    }}>{children}</a>
  );
}
// @handles as written: not after a letter, digit, dot, @ or / (so emails and URLs stay plain text).
const MENTION_RE = /(?<![\p{L}\p{N}_.@/])@([a-z0-9._]{3,30})(?![a-z0-9_])/giu;
// Bare web addresses: http(s)://… or www.…, without trailing punctuation that ends the sentence.
// A closing bracket stays when the address opened one, as in Wikipedia links.
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;
function trimUrl(u) {
  let out = u.replace(/[.,;:!?'"*]+$/, "");
  while (/[)\]]$/.test(out) && (out.split(/[([]/).length - 1) < (out.split(/[)\]]/).length - 1)) out = out.slice(0, -1).replace(/[.,;:!?'"*]+$/, "");
  return out;
}
// Plain text with every web address, @handle and #word turned into a link.
function linkText(text, base = "x") {
  if (!text) return text;
  const out = [];
  let last = 0, i = 0;
  for (const m of text.matchAll(URL_RE)) {
    const url = trimUrl(m[0]);
    if (!url.includes(".") || /^www\.$/i.test(url) || m.index < last) continue;
    // Markdown's <https://…> form: the angle brackets aren't shown.
    const angled = text[m.index - 1] === "<" && text[m.index + url.length] === ">" && m.index - 1 >= last;
    const start = angled ? m.index - 1 : m.index;
    if (start > last) out.push(...[].concat(linkHandles(text.slice(last, start), `${base}-u${i}`)));
    const href = /^www\./i.test(url) ? `https://${url}` : url;
    out.push(<a key={`${base}-url${i++}`} className="dp-url" href={href} target="_blank" rel="noreferrer noopener">{url}</a>);
    last = m.index + url.length + (angled ? 1 : 0);
  }
  if (last < text.length) out.push(...[].concat(linkHandles(text.slice(last), `${base}-u${i}`)));
  return out;
}
// Plain text with every @handle and #word turned into a link.
function linkHandles(text, base) {
  if (!text) return text;
  const out = [];
  let last = 0, i = 0;
  for (const m of text.matchAll(MENTION_RE)) {
    const raw = m[1].replace(/\.+$/, ""); // a sentence-ending dot isn't part of the handle
    const h = raw.toLowerCase();
    if (handleProblem(h) || RESERVED.includes(h)) continue;
    if (m.index > last) out.push(...[].concat(linkTags(text.slice(last, m.index), `${base}-m${i}`)));
    out.push(<MentionLink key={`${base}-@${i++}`} handle={h}>@{raw}</MentionLink>);
    last = m.index + 1 + raw.length;
  }
  if (last < text.length) out.push(...[].concat(linkTags(text.slice(last), `${base}-m${i}`)));
  return out;
}

function inline(text, base) {
  const out = [];
  const re = /(\*\*(?:[^*]|\*[^*]+\*)+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\((?:[^()\s]|\([^()\s]*\))+\))/g;
  let last = 0, m, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(...[].concat(linkText(text.slice(last, m.index), `${base}-h${i}`)));
    const t = m[0];
    const k = `${base}-${i++}`;
    if (t.startsWith("**")) out.push(<strong key={k}>{inline(t.slice(2, -2), k)}</strong>);
    else if (t.startsWith("*")) out.push(<em key={k}>{inline(t.slice(1, -1), k)}</em>);
    else if (t.startsWith("`")) out.push(<code key={k}>{t.slice(1, -1)}</code>);
    else {
      const mm = /^\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)$/.exec(t);
      const href = /^https?:\/\//.test(mm[2]) ? mm[2] : "#";
      out.push(<a key={k} href={href} target="_blank" rel="noreferrer noopener">{mm[1]}</a>);
    }
    last = m.index + t.length;
  }
  if (last < text.length) out.push(...[].concat(linkText(text.slice(last), `${base}-h${i}`)));
  return out;
}

// Images in a text post: a paragraph that is only ![caption](media:N) shows the post's image N
// (its sequence) there, with the caption under it. Only the post's own images, never an address.
// In a caption, ] and \ are stored as \] and \\, so a ] in it doesn't end it.
const IMG_MARK = /^!\[((?:\\.|[^\]\\\n])*)\]\(media:(\d{1,2})\)$/;
const IMG_MARK_ALL = /!\[(?:\\.|[^\]\\\n])*\]\(media:\d{1,2}\)/g;
const hasImageMarks = (md) => /!\[(?:\\.|[^\]\\\n])*\]\(media:\d{1,2}\)/.test(md || "");
const markCaption = (s) => (s || "").replace(/\s+/g, " ").trim().slice(0, 200).replace(/[\]\\]/g, "\\$&");
const readCaption = (s) => s.replace(/\\([\]\\])/g, "$1");
const mediaFor = (items, n) => (items || []).find((it) => it.seq === n) || (items || [])[n - 1];
// The item a post's tile shows. For a text post that is the first image still in its text: one
// removed in an edit stays in items. None means the tile shows the text.
function tileItem(p) {
  if (p.format !== "text") return p.items[0];
  for (const para of (p.body || "").trim().split(/\n{2,}/)) {
    const m = IMG_MARK.exec(para.trim());
    const it = m && mediaFor(p.items, Number(m[2]));
    if (it?.type === "image") return it;
  }
  return null;
}

// A text post as blocks for the block editor: runs of paragraphs are one text block, each image
// marker its own block. seq is the image's number in the post.
let blockCounter = 0;
const newBlockId = () => `b${++blockCounter}`;
const textBlock = (text = "") => ({ id: newBlockId(), kind: "text", text });
function toBlocks(md) {
  const out = [];
  let text = [];
  const flush = () => { if (text.length) { out.push(textBlock(text.join("\n\n"))); text = []; } };
  for (const para of (md || "").split(/\n{2,}/)) {
    const m = IMG_MARK.exec(para.trim());
    if (m) { flush(); out.push({ id: newBlockId(), kind: "image", caption: readCaption(m[1]), seq: Number(m[2]) }); }
    else text.push(para);
  }
  flush();
  if (!out.some((b) => b.kind === "text")) out.unshift(textBlock());
  return out;
}
// Blocks back to Markdown. numOf(block) is an image block's number in the post.
const fromBlocks = (blocks, numOf) => blocks
  .map((b) => (b.kind === "text" ? b.text.trim() : `![${markCaption(b.caption)}](media:${numOf(b)})`))
  .filter(Boolean).join("\n\n");

// Markdown as plain text, for one- or two-line previews (profile tiles, draft names).
const plainText = (md) => (md || "")
  .replace(IMG_MARK_ALL, "")
  .replace(/^(?:#{1,3}|>|[-*]|\d{1,3}[.)])[ \t]+/gm, "")
  .replace(/\[([^\]]+)\]\((?:[^()\s]|\([^()\s]*\))+\)/g, "$1")
  .replace(/<((?:https?:\/\/|www\.)[^\s<>]+)>/gi, "$1")
  .replace(/`([^`]*)`/g, "$1")
  .replace(/\*\*|\*/g, "");

// media: the post's items, for a text post's image markers.
function Markdown({ source, media }) {
  const blocks = source.trim().split(/\n{2,}/);
  return (
    <div className="dp-prose">
      {blocks.map((b, i) => {
        const img = IMG_MARK.exec(b.trim());
        if (img) {
          const it = mediaFor(media, Number(img[2]));
          if (!it || it.type !== "image") return null;
          const caption = readCaption(img[1]);
          return (
            <figure key={i} className="dp-fig">
              <img src={it.src} alt={caption} loading="lazy" draggable={false} />
              {caption && <figcaption>{caption}</figcaption>}
            </figure>
          );
        }
        const lines = b.split("\n");
        if (lines.every((l) => l.startsWith("> "))) {
          return <blockquote key={i}>{inline(lines.map((l) => l.slice(2)).join(" "), i)}</blockquote>;
        }
        if (lines.every((l) => /^[-*] /.test(l))) {
          return <ul key={i}>{lines.map((l, j) => <li key={j}>{inline(l.slice(2), `${i}-${j}`)}</li>)}</ul>;
        }
        // A numbered list starts at 1 or has more than one line, so "2026. What a year." stays a sentence.
        const first = parseInt(lines[0], 10);
        if (lines.every((l) => /^\d{1,3}[.)] /.test(l)) && (first === 1 || lines.length > 1)) {
          return <ol key={i} start={first !== 1 ? first : undefined}>{lines.map((l, j) => <li key={j}>{inline(l.replace(/^\d{1,3}[.)] /, ""), `${i}-${j}`)}</li>)}</ol>;
        }
        if (/^#{1,3} /.test(b)) return <h4 key={i}>{inline(b.replace(/^#{1,3} /, ""), i)}</h4>;
        return (
          <p key={i}>
            {lines.map((l, j) => <React.Fragment key={j}>{j > 0 && <br />}{inline(l, `${i}-${j}`)}</React.Fragment>)}
          </p>
        );
      })}
    </div>
  );
}

// ----------------------------------------------------------------- media ----
// play (viewer only): { advance, onPlaying(bool), onFrac(0..1), onDone() } for the story viewer's auto-advance.
function VideoPlayer({ item, viewer = false, run = false, sound = false, onOpen, play }) {
  const ref = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [dur, setDur] = useState(null);

  useEffect(() => { if (ref.current) ref.current.muted = viewer ? !sound : false; }, [sound, viewer]);
  useEffect(() => {
    const v = ref.current;
    if (!v || !viewer) return;
    if (run) { const p = v.play(); if (p && p.catch) p.catch(() => {}); } else { v.pause(); }
  }, [run, viewer]);

  function toggle() {
    const v = ref.current;
    if (!v) return;
    if (v.paused) { const p = v.play(); if (p && p.catch) p.catch(() => {}); } else v.pause();
  }

  return (
    <div className="dp-media">
      <video
        ref={ref}
        src={item.poster ? item.src : `${item.src}#t=0.1`}
        poster={item.poster}
        preload="metadata"
        playsInline
        loop={viewer && !play?.advance}
        controls={!viewer && playing}
        onLoadedMetadata={(e) => setDur(e.currentTarget.duration)}
        onPlay={() => { setPlaying(true); play?.onPlaying?.(true); }}
        onPause={() => { setPlaying(false); play?.onPlaying?.(false); }}
        onTimeUpdate={(e) => { const v = e.currentTarget; if (v.duration) play?.onFrac?.(v.currentTime / v.duration); }}
        onEnded={() => play?.onDone?.()}
        onClick={viewer ? toggle : undefined}
      />
      {!playing && (
        <button type="button" className="dp-play" aria-label={viewer || !onOpen ? "Play video" : "Play video fullscreen"}
          onClick={viewer || !onOpen ? toggle : onOpen}>
          <span><Play size={22} fill="currentColor" /></span>
        </button>
      )}
      {!playing && dur ? <span className="dp-dur">{fmtDur(dur)}</span> : null}
    </div>
  );
}

function MediaItem(props) {
  if (props.item.type === "video") return <VideoPlayer {...props} />;
  const img = <img src={props.item.src} alt="" loading="lazy" draggable={false} />;
  return (
    <div className="dp-media">
      {props.onOpen && !props.viewer
        ? <button type="button" className="dp-zoom" aria-label="View fullscreen" onClick={props.onOpen}>{img}</button>
        : img}
    </div>
  );
}

function Carousel({ items, viewer, autoplay, sound, onOpen, at, onChange, play }) {
  const ref = useRef(null);
  const [i, setI] = useState(0);
  useEffect(() => { onChange && onChange(i); }, [i]);
  useEffect(() => { if (at != null && at !== i) go(at); }, [at]);
  const target = useRef(null); // slide a programmatic scroll is heading to; scroll events in between are ignored
  const onScroll = (e) => {
    const el = e.currentTarget;
    if (!el.clientWidth) return;
    const n = Math.round(el.scrollLeft / el.clientWidth);
    if (target.current !== null) { if (Math.abs(el.scrollLeft - target.current * el.clientWidth) < 2) target.current = null; return; }
    if (n !== i) setI(n);
  };
  const go = (n) => {
    const el = ref.current;
    if (!el) return;
    if (Math.abs(el.scrollLeft - n * el.clientWidth) >= 2) target.current = n;
    el.scrollTo({ left: n * el.clientWidth, behavior: "smooth" });
    setI(n);
  };
  return (
    <div className="dp-car">
      <div className="dp-car-box">
        <div className="dp-track" ref={ref} onScroll={onScroll} onPointerDown={() => { target.current = null; }} onTouchStart={() => { target.current = null; }}>
          {items.map((it, k) => (
            <div className="dp-slide" key={k}>
              <MediaItem item={it} viewer={viewer} run={!!(viewer && autoplay && k === i)} sound={sound}
                onOpen={onOpen ? () => onOpen(k) : undefined} play={k === i ? play : undefined} />
            </div>
          ))}
        </div>
        <span className="dp-count">{i + 1}/{items.length}</span>
        {i > 0 && <button type="button" className="dp-arrow" data-side="left" aria-label="Previous" onClick={() => go(i - 1)}><ChevronLeft size={20} /></button>}
        {i < items.length - 1 && <button type="button" className="dp-arrow" data-side="right" aria-label="Next" onClick={() => go(i + 1)}><ChevronRight size={20} /></button>}
      </div>
      <div className="dp-dots" aria-hidden="true">
        {items.map((_, k) => <i key={k} data-on={k === i} />)}
      </div>
    </div>
  );
}

// Image that zooms: pinch, wheel, or double-tap/double-click; drag to pan while zoomed.
const ZMAX = 5;
function ZoomImage({ src, onZoom, onBackdrop, resetRef }) {
  const ref = useRef(null);
  const [t, setTState] = useState({ s: 1, x: 0, y: 0 });
  const tr = useRef(t);
  const pts = useRef(new Map());
  const g = useRef(null);
  const tap = useRef({ at: 0, x: 0, y: 0, moved: false });

  const center = () => { const r = ref.current.getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: r.width, h: r.height }; };
  const set = (n) => {
    const { w, h } = center();
    const s = Math.min(ZMAX, Math.max(1, n.s));
    const mx = ((s - 1) * w) / 2, my = ((s - 1) * h) / 2;
    const next = s === 1 ? { s: 1, x: 0, y: 0 } : { s, x: Math.min(mx, Math.max(-mx, n.x)), y: Math.min(my, Math.max(-my, n.y)) };
    tr.current = next;
    setTState(next);
  };
  // New scale s, keeping the content under screen point (qx, qy) where it was (from transform `from`, anchor (ax, ay)).
  const zoomAt = (s, qx, qy, from = tr.current, ax = qx, ay = qy) => {
    const { cx, cy } = center();
    const k = Math.min(ZMAX, Math.max(1, s)) / from.s;
    set({ s, x: qx - cx - (ax - cx - from.x) * k, y: qy - cy - (ay - cy - from.y) * k });
  };

  useEffect(() => { onZoom && onZoom(t.s > 1); }, [t.s > 1]);
  useEffect(() => { if (resetRef) resetRef.current = () => { if (tr.current.s > 1) { set({ s: 1 }); return true; } return false; }; });
  useEffect(() => {
    const el = ref.current;
    const onWheel = (e) => { e.preventDefault(); zoomAt(tr.current.s * Math.exp(-e.deltaY * 0.002), e.clientX, e.clientY); };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const begin = () => {
    const p = [...pts.current.values()];
    if (p.length >= 2) {
      const [a, b] = p;
      g.current = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, t: tr.current };
    } else if (p.length === 1) g.current = { px: p[0].x, py: p[0].y, t: tr.current };
    else g.current = null;
  };
  const down = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.current.size === 1) tap.current = { ...tap.current, x: e.clientX, y: e.clientY, moved: false };
    else tap.current.moved = true;
    begin();
  };
  const move = (e) => {
    if (!pts.current.has(e.pointerId)) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (Math.hypot(e.clientX - tap.current.x, e.clientY - tap.current.y) > 8) tap.current.moved = true;
    const st = g.current;
    if (!st) return;
    const p = [...pts.current.values()];
    if (p.length >= 2 && st.d) {
      const [a, b] = p;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      zoomAt(st.t.s * (d / st.d), (a.x + b.x) / 2, (a.y + b.y) / 2, st.t, st.mx, st.my);
    } else if (p.length === 1 && st.px !== undefined && st.t.s > 1) {
      set({ s: st.t.s, x: st.t.x + p[0].x - st.px, y: st.t.y + p[0].y - st.py });
    }
  };
  const up = (e) => {
    if (!pts.current.delete(e.pointerId)) return;
    begin();
    if (pts.current.size || tap.current.moved) return;
    const now = performance.now();
    if (now - tap.current.at < 300) {
      tap.current.at = 0;
      if (tr.current.s > 1) set({ s: 1 }); else zoomAt(2.5, e.clientX, e.clientY);
    } else {
      tap.current.at = now;
      if (e.target === e.currentTarget && tr.current.s === 1 && onBackdrop) {
        const at = now;
        setTimeout(() => { if (tap.current.at === at) onBackdrop(); }, 300);
      }
    }
  };

  return (
    <div className="dp-zoomer" ref={ref} data-zoomed={t.s > 1}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <img src={src} alt="" draggable={false} style={{ transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})` }} />
    </div>
  );
}

// Fullscreen viewer for feed media. Arrow keys / swipe move between items, Esc closes.
function Lightbox({ items, start, onClose }) {
  const [i, setI] = useState(start);
  const [zoomed, setZoomed] = useState(false);
  const unzoom = useRef(null);
  const x0 = useRef(null);
  const closeRef = useRef(null);
  const it = items[i];
  const prev = () => setI((n) => Math.max(n - 1, 0));
  const next = () => setI((n) => Math.min(n + 1, items.length - 1));

  useEffect(() => {
    const opener = document.activeElement;
    closeRef.current && closeRef.current.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; opener && opener.focus && opener.focus(); };
  }, []);
  useEffect(() => {
    // Capture, and Escape stops there, so a dialog underneath (the composer) stays open.
    const onKey = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); if (!(unzoom.current && unzoom.current())) onClose(); }
      else if (e.key === "ArrowLeft") prev();
      else if (e.key === "ArrowRight") next();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  return (
    <div className="dp-lb" role="dialog" aria-modal="true" aria-label="Media viewer"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onTouchStart={(e) => { x0.current = e.touches.length === 1 && !zoomed ? e.touches[0].clientX : null; }}
      onTouchEnd={(e) => {
        if (x0.current === null || zoomed) return;
        const dx = e.changedTouches[0].clientX - x0.current;
        x0.current = null;
        if (Math.abs(dx) > 50) (dx < 0 ? next : prev)();
      }}>
      {it.type === "video"
        ? <video key={i} src={it.src} poster={it.poster} muted={it.muted} controls autoPlay playsInline />
        : <ZoomImage key={i} src={it.src} onZoom={setZoomed} onBackdrop={onClose} resetRef={unzoom} />}
      <button type="button" className="dp-lb-x" ref={closeRef} aria-label="Close" onClick={onClose}><X size={22} /></button>
      {items.length > 1 && <span className="dp-lb-n">{i + 1}/{items.length}</span>}
      {i > 0 && <button type="button" className="dp-arrow" data-side="left" aria-label="Previous" onClick={prev}><ChevronLeft size={20} /></button>}
      {i < items.length - 1 && <button type="button" className="dp-arrow" data-side="right" aria-label="Next" onClick={next}><ChevronRight size={20} /></button>}
    </div>
  );
}

function MediaView({ items, viewer = false, autoplay = false, sound = false, at, onChange, play }) {
  const [lb, setLb] = useState(null);
  const onOpen = viewer ? undefined : (k) => setLb(typeof k === "number" ? k : 0);
  return (
    <>
      {items.length === 1
        ? <MediaItem item={items[0]} viewer={viewer} run={viewer && autoplay} sound={sound} onOpen={onOpen} play={play} />
        : <Carousel items={items} viewer={viewer} autoplay={autoplay} sound={sound} onOpen={onOpen} at={at} onChange={onChange} play={play} />}
      {lb !== null && <Lightbox items={items} start={lb} onClose={() => setLb(null)} />}
    </>
  );
}

function Thumb({ item }) {
  if (item.type === "video" && !item.poster) return <video src={`${item.src}#t=0.1`} preload="metadata" muted playsInline />;
  return <img src={item.poster || item.src} alt="" loading="lazy" />;
}

// ------------------------------------------------------------------ post ----
// The Markdown toolbar for a post's text box (composer and post editor), with Write / Preview.
function MarkdownTools({ taRef, value, setValue, preview, setPreview }) {
  function wrap(before, after = before, ph = "text") {
    const el = taRef.current;
    if (!el) return;
    const s = el.selectionStart, e = el.selectionEnd;
    const sel = value.slice(s, e) || ph;
    setValue(value.slice(0, s) + before + sel + after + value.slice(e));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(s + before.length, s + before.length + sel.length); });
  }
  function quote() {
    const el = taRef.current;
    if (!el) return;
    const s = el.selectionStart;
    const ls = s === 0 ? 0 : value.lastIndexOf("\n", s - 1) + 1;
    setValue(value.slice(0, ls) + "> " + value.slice(ls));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(s + 2, s + 2); });
  }
  return (
    <div className="dp-tools">
      <button type="button" aria-label="Bold" disabled={preview} onClick={() => wrap("**")}><Bold size={17} /></button>
      <button type="button" aria-label="Italic" disabled={preview} onClick={() => wrap("*")}><Italic size={17} /></button>
      <button type="button" aria-label="Link" disabled={preview} onClick={() => wrap("[", "](https://)", "link text")}><LinkIcon size={17} /></button>
      <button type="button" aria-label="Quote" disabled={preview} onClick={quote}><Quote size={17} /></button>
      <button type="button" aria-label="Code" disabled={preview} onClick={() => wrap("`", "`", "code")}><Code size={17} /></button>
      <span className="dp-grow" />
      <div className="dp-modes">
        <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>Write</button>
        <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>Preview</button>
      </div>
    </div>
  );
}

// A text post as a list of text and image blocks. The toolbar works on the text block last
// focused. Images are added as new blocks at the end and moved with the arrows; text is moved by
// cut and paste. onAddImages is left out where images can't be added (editing a published post).
const grow = (el) => { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; };
function BlockEditor({ blocks, setBlocks, preview, setPreview, renderPreview, imageSrc, imageStatus, onAddImages, imagesLeft = 0, onRemoveImage, placeholder }) {
  const [activeId, setActiveId] = useState(null);
  const toolRef = useRef(null);
  const active = blocks.find((b) => b.id === activeId && b.kind === "text") || blocks.find((b) => b.kind === "text");
  const update = (id, patch) => setBlocks((bs) => bs.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const move = (i, d) => setBlocks((bs) => {
    const j = i + d;
    if (j < 0 || j >= bs.length) return bs;
    const c = [...bs];
    [c[i], c[j]] = [c[j], c[i]];
    return c;
  });
  const remove = (b) => {
    if (b.kind === "image" && onRemoveImage) onRemoveImage(b);
    setBlocks((bs) => { const n = bs.filter((x) => x.id !== b.id); return n.some((x) => x.kind === "text") ? n : [...n, textBlock()]; });
  };
  const last = blocks[blocks.length - 1];
  return (
    <div className="dp-blocks">
      <MarkdownTools taRef={toolRef} value={active?.text || ""} setValue={(v) => active && update(active.id, { text: v })} preview={preview} setPreview={setPreview} />
      {preview ? renderPreview() : (
        <>
          <ol className="dp-blist">
            {blocks.map((b, i) => (
              <li key={b.id} className="dp-block" data-kind={b.kind}>
                {b.kind === "text" ? (
                  <textarea className="dp-in-body dp-block-text" aria-label="Text" value={b.text}
                    placeholder={i === 0 ? placeholder : "Text"}
                    ref={(el) => { if (el) { grow(el); if (!toolRef.current || !toolRef.current.isConnected) toolRef.current = el; } }}
                    onFocus={(e) => { toolRef.current = e.currentTarget; setActiveId(b.id); }}
                    onChange={(e) => { grow(e.currentTarget); update(b.id, { text: e.target.value }); }} />
                ) : (
                  <figure className="dp-block-img">
                    <img src={imageSrc(b)} alt="" />
                    <input className="dp-block-cap" placeholder="Caption (optional)" aria-label="Image caption" maxLength={200}
                      value={b.caption} onChange={(e) => update(b.id, { caption: e.target.value })} />
                    {imageStatus && imageStatus(b)}
                  </figure>
                )}
                {blocks.length > 1 && (
                  <div className="dp-block-a">
                    <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={16} /></button>
                    <button type="button" aria-label="Move down" disabled={i === blocks.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16} /></button>
                    <button type="button" aria-label={b.kind === "image" ? "Remove image" : "Remove text"} onClick={() => remove(b)}><X size={16} /></button>
                  </div>
                )}
              </li>
            ))}
          </ol>
          {(last?.kind === "image" || (onAddImages && imagesLeft > 0)) && (
            <div className="dp-addblock">
              {last?.kind === "image" && <button type="button" onClick={() => setBlocks((bs) => [...bs, textBlock()])}><Plus size={15} />Text</button>}
              {onAddImages && imagesLeft > 0 && (
                <label><input type="file" className="dp-hide" accept="image/*" multiple onChange={(e) => { onAddImages(e.target.files); e.target.value = ""; }} /><ImagePlus size={15} />Image</label>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// posts.visibility: where a post shows. Public has no icon; the others show one to the author.
const VIS = {
  public: { label: "Show in feed", hint: "In the feed, tag pages and your profile.", Icon: null },
  friends: { label: "Friends only", hint: "Only your friends see it, in their feed and on your profile.", Icon: Users },
  profile: { label: "Hide from feed", hint: "On your profile, not in the feed or tag pages.", Icon: EyeOff },
  unlisted: { label: "Hide from feed and profile", hint: "Only people with the link can see it.", Icon: Link2 },
  private: { label: "Only me", hint: "Only you can see it.", Icon: Lock },
};
const VIS_KEYS = Object.keys(VIS);
const visOf = (p) => p.visibility || "public";
// What the feed and tag pages list (RLS has already dropped friends posts that aren't yours to see).
const listed = (p) => visOf(p) === "public" || visOf(p) === "friends";
const VIS_TOAST = { public: "Showing in the feed", friends: "Only your friends can see this post", profile: "Hidden from the feed", unlisted: "Hidden from the feed and your profile", private: "Only you can see this post" };

function VisBadge({ v, className = "dp-vis" }) {
  const x = VIS[v];
  if (!x || !x.Icon) return null;
  return <span className={className} role="img" aria-label={x.label} title={x.label}><x.Icon size={14} /></span>;
}

function VisPicker({ value, onChange, compact = false }) {
  if (compact) {
    return (
      <select className="dp-visp-c" aria-label="Visibility" title={VIS[value].hint} value={value} onChange={(e) => onChange(e.target.value)}>
        {VIS_KEYS.map((k) => <option key={k} value={k}>{VIS[k].label}</option>)}
      </select>
    );
  }
  return (
    <div className="dp-visp">
      <label>
        <span className="dp-fl">Visibility</span>
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          {VIS_KEYS.map((k) => <option key={k} value={k}>{VIS[k].label}</option>)}
        </select>
      </label>
      <p className="dp-visp-hint">{VIS[value].hint}</p>
    </div>
  );
}

// Edits a posted post's words: title and text, or title and caption. Media stays as it is.
function PostEditor({ post, onSave, onCancel }) {
  const text = post.format === "text";
  const [title, setTitle] = useState(post.title || "");
  const [typed, setWords] = useState((text ? post.body : post.caption) || "");
  const [vis, setVis] = useState(visOf(post));
  const [err, setErr] = useState(null);
  const [preview, setPreview] = useState(false);
  const [saving, run] = useBusy();
  const ta = useRef(null);
  // A text post with images is edited as blocks: words and captions change, images move or go,
  // but new images can't be added after publishing.
  const [blocks, setBlocksRaw] = useState(() => (text && hasImageMarks(post.body) ? toBlocks(post.body) : null));
  const setBlocks = (f) => { setErr(null); setBlocksRaw(f); };
  const asBlocks = blocks !== null;
  const words = asBlocks ? fromBlocks(blocks, (b) => b.seq) : typed;
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [words, preview]);
  useEffect(() => { const el = ta.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, []);
  const ok = !text || (words.trim().length > 0 && words.length <= 10000);
  const save = () => {
    if (!ok) return;
    run(async () => {
      try { await onSave({ title: title.trim() || null, ...(text ? { body: words } : { caption: words.trim() }), ...(vis !== visOf(post) ? { visibility: vis } : {}) }); }
      catch (e) { console.error("Couldn't edit post", e); setErr(errorText(e, "save your changes")); }
    });
  };
  const keys = (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save();
    else if (e.key === "Escape") onCancel();
  };
  return (
    <div className="dp-edit">
      <input className="dp-edit-title" placeholder="Title (optional)" aria-label="Title" maxLength={200} value={title}
        onChange={(e) => { setErr(null); setTitle(e.target.value); }} onKeyDown={keys} />
      {asBlocks ? (
        <BlockEditor blocks={blocks} setBlocks={setBlocks} preview={preview} setPreview={setPreview}
          renderPreview={() => <Markdown source={words} media={post.items} />}
          imageSrc={(b) => mediaFor(post.items, b.seq)?.src} placeholder="Markdown works here." />
      ) : <>
      {text && <MarkdownTools taRef={ta} value={words} setValue={(v) => { setErr(null); setWords(v.slice(0, 10000)); }} preview={preview} setPreview={setPreview} />}
      {text && preview
        ? (words.trim() ? <Markdown source={words} /> : <p className="dp-empty">Nothing to preview yet.</p>)
        : <textarea ref={ta} rows={text ? 4 : 1} className={text ? "dp-edit-body" : "dp-edit-cap"} aria-label={text ? "Post" : "Caption"}
            placeholder={text ? "Markdown works here." : "Caption (optional)"} maxLength={text ? 10000 : 2000} value={words}
            onChange={(e) => { setErr(null); setWords(e.target.value); }} onKeyDown={keys} />}
      </>}
      {asBlocks && words.length > 10000 && <p className="dp-blog-err" role="alert">This post is over 10,000 characters.</p>}
      <VisPicker value={vis} onChange={(v) => { setErr(null); setVis(v); }} />
      {err && <p className="dp-blog-err" role="alert">{err}</p>}
      <div className="dp-gate-bar">
        <button type="button" className="dp-btn-s" onClick={onCancel}>Cancel</button>
        <button type="button" className="dp-btn-s" data-primary disabled={!ok} aria-busy={saving} onClick={save}><Busy busy={saving}>Save</Busy></button>
      </div>
    </div>
  );
}

// Long text in the feed is cut short with Read more, which opens it in place.
function Clamp({ children }) {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const check = () => setOver(el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [open]);
  return (
    <>
      <div ref={ref} className="dp-clamp" data-open={open} data-over={over}>{children}</div>
      {over && !open && <button type="button" className="dp-more" onClick={() => setOpen(true)}>Read more</button>}
    </>
  );
}

function PostEntry({ post, username, canAct, onGate, commentCount, liked, likes, onLike, onOpen, onShare, saved, onSave, onDelete, onEdit, detail = false, startEditing = false, onEditingChange }) {
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(startEditing && post.mine && canAct);
  useEffect(() => { if (onEditingChange) onEditingChange(editing); }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  const [deleting, runDelete] = useBusy();
  const handle = post.mine && username ? username : post.handle;
  const gate = (what) => { if (!canAct) onGate(what); return canAct; };
  const pending = post.status === "pending_upload";
  const open = (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // let the browser open a new tab
    e.preventDefault();
    onOpen(post.id);
  };
  return (
    <article className="dp-post" data-status={post.status || "posted"} data-detail={detail} aria-busy={pending}>
      <div className="dp-meta">
        <HandleLink handle={handle} />
        {pending ? (
          <span className="dp-uploading" role="status"><Spinner />Uploading</span>
        ) : (
          <a className="dp-permalink" href={postPath(handle, post.id)} onClick={open}>
            <time className="dp-time" dateTime={new Date(post.createdAt).toISOString()}>
              {detail ? `${dayLabel(post.createdAt).main}, ` : ""}{fmtTime(post.createdAt)}
            </time>
            {post.edited && <span className="dp-time"> · edited</span>}
          </a>
        )}
        {post.mine && <VisBadge v={visOf(post)} />}
      </div>
      {editing ? (
        <>
          {post.format !== "text" && <div className="dp-mv"><MediaView items={post.items} /></div>}
          <PostEditor post={post} onCancel={() => setEditing(false)}
            onSave={async (patch) => { await onEdit(post, patch); setEditing(false); }} />
        </>
      ) : (
        <>
          {post.title && <h3 className="dp-title">{post.title}</h3>}
          {post.format === "text" ? (detail ? <Markdown source={post.body} media={post.items} /> : <Clamp><Markdown source={post.body} media={post.items} /></Clamp>) : <div className="dp-mv"><MediaView items={post.items} /></div>}
          {post.format !== "text" && post.caption && <p className="dp-caption">{linkText(post.caption, `cap${post.id}`)}</p>}
        </>
      )}
      {!pending && !editing && <div className="dp-actions">
        <button type="button" className="dp-act" aria-pressed={liked} aria-label="Like"
          onClick={(e) => { if (gate("like posts")) { pop(e.currentTarget, liked ? "off" : "like"); onLike(post); } }}>
          <span className="dp-ico"><Heart size={18} fill={liked ? "currentColor" : "none"} /></span>{likes}
        </button>
        <button type="button" className="dp-act" aria-label={`Comments, ${commentCount}`}
          onClick={() => (detail ? document.getElementById("comments")?.scrollIntoView({ behavior: "smooth" }) : onOpen(post.id, { comments: true }))}>
          <MessageCircle size={18} />{commentCount}
        </button>
        <button type="button" className="dp-act" aria-pressed={saved} aria-label={saved ? "Saved" : "Save"}
          onClick={(e) => { if (gate("save posts")) { pop(e.currentTarget, saved ? "off" : "save"); onSave(post); } }}>
          <span className="dp-ico"><Bookmark size={18} fill={saved ? "currentColor" : "none"} /></span>
        </button>
        <button type="button" className="dp-act" aria-label="Share" onClick={() => onShare(post)}><Share2 size={18} /></button>
        {post.mine && canAct && (onEdit || onDelete) && (
          <span className="dp-own">
            {onEdit && <button type="button" className="dp-act" onClick={() => { setConfirming(false); setEditing(true); }}>Edit</button>}
            {onDelete && <button type="button" className="dp-act dp-act-del" aria-expanded={confirming} onClick={() => setConfirming(true)}>Delete</button>}
          </span>
        )}
      </div>}
      {confirming && (
        <div className="dp-confirm" role="alert">
          <p>Delete this post? This can't be undone.</p>
          <div className="dp-confirm-btns">
            <button type="button" className="dp-btn-s" onClick={() => setConfirming(false)}>Cancel</button>
            <button type="button" className="dp-btn-s" data-danger-solid aria-busy={deleting}
              onClick={() => runDelete(async () => { if (await onDelete(post)) setConfirming(false); })}>
              <Busy busy={deleting}>Delete</Busy>
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

// -------------------------------------------------------------- comments ----
function CommentBox({ initial = "", placeholder, submitLabel = "Comment", persistent = false, autoFocus = false, onSubmit, onCancel }) {
  const [text, setText] = useState(initial);
  const [focused, setFocused] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  useEffect(() => {
    if (autoFocus && ref.current) { ref.current.focus(); const n = ref.current.value.length; ref.current.setSelectionRange(n, n); }
  }, [autoFocus]);
  const bar = persistent || focused || text.length > 0;
  const ok = text.trim().length > 0 && text.length <= 2000;
  const [busy, run] = useBusy();
  const submit = () => {
    if (!ok) return;
    const t = text.trim();
    run(async () => { try { await onSubmit(t); setText(""); } catch { /* onSubmit showed the error; keep the text */ } });
  };
  return (
    <div className="dp-cbox">
      <textarea ref={ref} rows={1} value={text} maxLength={2000} placeholder={placeholder} aria-label={placeholder || submitLabel}
        readOnly={busy} onChange={(e) => setText(e.target.value)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(); }} />
      {bar && (
        <div className="dp-cbox-bar">
          {text.length > 1800 && <span className="dp-cbox-count">{text.length}/2000</span>}
          {(onCancel || text.length > 0) && (
            <button type="button" className="dp-btn-s" onClick={() => { setText(initial); onCancel && onCancel(); }}>Cancel</button>
          )}
          <button type="button" className="dp-btn-s" data-primary disabled={!ok} aria-busy={busy} onClick={submit}><Busy busy={busy}>{submitLabel}</Busy></button>
        </div>
      )}
    </div>
  );
}

// api: database calls for a real post; null for seed posts, which only change in memory.
function Comments({ list, loaded, update, api, username, canAct, onGate, onSignIn, onError }) {
  const [replyingTo, setReplyingTo] = useState(null);
  // #c-<id> in the address (a link from Activity): once comments load, scroll to that comment and
  // fade its background. A deleted or missing one lands on the comments heading. Not when coming
  // Back, which returns to where you were.
  const [flash, setFlash] = useState(null);
  const jumped = useRef(null);
  useEffect(() => {
    const hash = window.location.hash;
    const m = /^#c-(.+)$/.exec(hash);
    if (!loaded || (!m && hash !== "#comments") || jumped.current === hash) return;
    jumped.current = hash;
    if (window.history.state?.scroll != null) return;
    const id = m?.[1]; // not decoded: ids are UUIDs, and a bad escape would throw
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    requestAnimationFrame(() => {
      const el = id ? document.getElementById(`c-${id}`) : null;
      (el || document.getElementById("comments"))?.scrollIntoView({ block: el ? "center" : "start", behavior: smooth ? "smooth" : "auto" });
      if (el) setFlash(id);
    });
  }, [loaded, list]);
  const [editing, setEditing] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [deleting, runDelete] = useBusy();
  const threads = buildThreads(list);
  const live = list.filter((c) => !c.deleted).length;
  const gate = (what) => { if (!canAct) onGate(what); return canAct; };
  // Runs a database call; on failure shows the error and rethrows so the caller keeps its state.
  const call = async (fn, action) => {
    try { await fn(); } catch (e) { console.error(`Couldn't ${action}`, e); onError(e, action); throw e; }
  };
  const add = async (text, parent = null) => {
    let c = { id: newId(), handle: username, mine: true, parent, text, createdAt: Date.now(), likes: 0, liked: false };
    if (api) await call(async () => { c = await api.add(text, parent); }, parent ? "reply" : "comment");
    logAction(parent ? "comment.reply" : "comment.create", { comment_id: c.id, parent });
    update((l) => [...l, c]);
  };
  const edit = async (c, text) => {
    if (api) await call(() => api.edit(c.id, text), "edit this comment");
    logAction("comment.edit", { comment_id: c.id });
    update((l) => l.map((x) => (x.id === c.id ? { ...x, text, edited: true } : x)));
    setEditing(null);
  };
  const remove = async (c) => {
    try { if (api) await call(() => api.remove(c.id), "delete this comment"); } catch { return; }
    logAction("comment.delete", { comment_id: c.id });
    update((l) => l.map((x) => (x.id === c.id ? { ...x, deleted: true, text: "" } : x)));
    setConfirming(null);
  };
  const setLiked = (id, on) => update((l) => l.map((x) => (x.id === id && Boolean(x.liked) !== on ? { ...x, liked: on, likes: x.likes + (on ? 1 : -1) } : x)));
  const like = (c) => {
    const on = !c.liked;
    logAction(on ? "comment.like" : "comment.unlike", { comment_id: c.id });
    setLiked(c.id, on);
    if (api) call(() => api.like(c.id, on), on ? "like this comment" : "unlike this comment").catch(() => setLiked(c.id, !on));
  };

  const row = (c) => {
    if (c.deleted) {
      return (
        <li className="dp-c" key={c.id} data-deleted="true">
          <p className="dp-c-gone">This comment was deleted.</p>
        </li>
      );
    }
    const handle = c.mine && username ? username : c.handle;
    const isLiked = Boolean(c.liked);
    return (
      <li className="dp-c" key={c.id} id={`c-${c.id}`} data-flash={flash === String(c.id) || undefined}>
        <div className="dp-c-meta">
          <HandleLink handle={handle} />
          <span className="dp-time">{relTime(c.createdAt)}{c.edited ? " (edited)" : ""}</span>
        </div>
        {editing === c.id ? (
          <CommentBox persistent autoFocus initial={c.text} submitLabel="Save"
            onSubmit={(t) => edit(c, t)}
            onCancel={() => setEditing(null)} />
        ) : (
          <>
            <p className="dp-c-text">{linkText(c.text, c.id)}</p>
            <div className="dp-c-acts">
              <button type="button" className="dp-c-act" aria-pressed={isLiked} aria-label="Like comment"
                onClick={(e) => { if (gate("like comments")) { pop(e.currentTarget, isLiked ? "off" : "like"); like(c); } }}>
                <span className="dp-ico"><Heart size={15} fill={isLiked ? "currentColor" : "none"} /></span>{c.likes}
              </button>
              <button type="button" className="dp-c-act" onClick={() => { if (gate("reply to comments")) setReplyingTo(replyingTo === c.id ? null : c.id); }}>Reply</button>
              {c.mine && canAct && <button type="button" className="dp-c-act" onClick={() => setEditing(c.id)}>Edit</button>}
              {c.mine && canAct && <button type="button" className="dp-c-act" onClick={() => setConfirming(c.id)}>Delete</button>}
            </div>
          </>
        )}
        {confirming === c.id && (
          <div className="dp-c-confirm" role="alert">
            Delete this comment?
            <button type="button" className="dp-btn-s" data-danger aria-busy={deleting}
              onClick={() => runDelete(() => remove(c))}>
              <Busy busy={deleting}>Delete</Busy>
            </button>
            <button type="button" className="dp-btn-s" onClick={() => setConfirming(null)}>Cancel</button>
          </div>
        )}
        {replyingTo === c.id && (
          <CommentBox persistent autoFocus initial={`@${handle} `} submitLabel="Reply"
            onSubmit={async (t) => { await add(t, c.id); setReplyingTo(null); }}
            onCancel={() => setReplyingTo(null)} />
        )}
      </li>
    );
  };

  return (
    <section className="dp-cs" id="comments" aria-labelledby="comments-h">
      <h2 className="dp-cs-h" id="comments-h">{live === 1 ? "1 comment" : `${live} comments`}</h2>
      {canAct
        ? <CommentBox placeholder="Add a comment" onSubmit={(t) => add(t)} />
        : <button type="button" className="dp-signin-c" onClick={onSignIn}>Sign in to comment</button>}
      {threads.length === 0 && <p className="dp-empty" style={{ padding: "var(--s5) 0" }}>No comments yet. Start the conversation.</p>}
      <ul className="dp-clist">
        {threads.map((t) => (
          <li key={t.id} className="dp-thread">
            <ul className="dp-one">{row(t.head)}</ul>
            {t.replies.length > 0 && <ul className="dp-replies">{t.replies.map(row)}</ul>}
          </li>
        ))}
      </ul>
    </section>
  );
}

// -------------------------------------------------------------- composer ----
const MIN_TRIM = 0.5;
const fmtTrim = (s) => `${fmtDur(s)}.${Math.min(9, Math.floor((s % 1) * 10))}`;

// Picks the part of a video to keep: drag the two handles; the preview loops over the kept part.
function TrimEditor({ src, muted, trim, onDone, onClose }) {
  const vref = useRef(null);
  const bar = useRef(null);
  const drag = useRef(null);
  const [dur, setDur] = useState(null);
  const [r, setR] = useState(trim);
  const rr = useRef(r);
  rr.current = r;
  const [cur, setCur] = useState(trim ? trim.start : 0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const seek = (t) => { const v = vref.current; if (v) { v.currentTime = t; setCur(t); } };
  const timeAt = (x) => { const b = bar.current.getBoundingClientRect(); return Math.min(1, Math.max(0, (x - b.left) / b.width)) * dur; };
  const setEdge = (side, t) => {
    const c = rr.current;
    const n = side === "start"
      ? { start: Math.max(0, Math.min(t, c.end - MIN_TRIM)), end: c.end }
      : { start: c.start, end: Math.min(dur, Math.max(t, c.start + MIN_TRIM)) };
    setR(n);
    seek(side === "start" ? n.start : n.end);
  };
  const toggle = () => {
    const v = vref.current;
    if (!v) return;
    if (v.paused) {
      if (v.currentTime < r.start || v.currentTime >= r.end - 0.05) v.currentTime = r.start;
      const p = v.play(); if (p && p.catch) p.catch(() => {});
    } else v.pause();
  };
  const handle = (side) => ({
    className: "dp-trim-hd", role: "slider", tabIndex: 0, "data-side": side,
    "aria-label": side === "start" ? "Start" : "End",
    "aria-valuemin": 0, "aria-valuemax": Math.round(dur * 10) / 10, "aria-valuenow": Math.round(r[side] * 10) / 10,
    "aria-valuetext": fmtTrim(r[side]),
    style: { left: `${(r[side] / dur) * 100}%` },
    onPointerDown: (e) => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = side; vref.current && vref.current.pause(); },
    onPointerMove: (e) => { if (drag.current === side) setEdge(side, timeAt(e.clientX)); },
    onPointerUp: () => { drag.current = null; },
    onPointerCancel: () => { drag.current = null; },
    onKeyDown: (e) => {
      const d = e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : 0;
      if (!d) return;
      e.preventDefault();
      setEdge(side, r[side] + d * (e.shiftKey ? 1 : 0.1));
    },
  });
  const done = () => {
    if (!r || !dur) return onClose();
    const whole = r.start < 0.05 && r.end > dur - 0.05;
    onDone(whole ? null : { start: Math.round(r.start * 1000) / 1000, end: Math.round(r.end * 1000) / 1000 });
  };

  return (
    <div className="dp-trim" role="dialog" aria-modal="true" aria-label="Trim video">
      <div className="dp-trim-h">
        <button type="button" className="dp-quiet" onClick={onClose}>Cancel</button>
        <strong>Trim</strong>
        <button type="button" className="dp-primary" disabled={!dur} onClick={done}>Done</button>
      </div>
      <video ref={vref} src={src} muted={muted} playsInline preload="auto"
        onClick={dur ? toggle : undefined}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (!isFinite(d) || d <= 0) return;
          setDur(d);
          const n = rr.current ? { start: Math.min(rr.current.start, d), end: Math.min(rr.current.end, d) } : { start: 0, end: d };
          setR(n);
          e.currentTarget.currentTime = n.start;
        }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget, c = rr.current;
          if (c && !v.paused && v.currentTime >= c.end) v.currentTime = c.start;
          setCur(v.currentTime);
        }}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
      <div className="dp-trim-c">
        {dur && r ? (
          <>
            <div className="dp-trim-row">
              <button type="button" className="dp-trim-play" aria-label={playing ? "Pause" : "Play"} onClick={toggle}>
                {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
              </button>
              <div className="dp-trim-bar" ref={bar} onPointerDown={(e) => seek(Math.min(r.end, Math.max(r.start, timeAt(e.clientX))))}>
                <div className="dp-trim-sel" style={{ left: `${(r.start / dur) * 100}%`, right: `${100 - (r.end / dur) * 100}%` }} />
                <div className="dp-trim-head" style={{ left: `${(cur / dur) * 100}%` }} />
                <div {...handle("start")} />
                <div {...handle("end")} />
              </div>
            </div>
            <div className="dp-trim-t">
              <span>{fmtTrim(r.start)}</span>
              <span>{fmtTrim(r.end - r.start)} kept · <button type="button" onClick={() => { setR({ start: 0, end: dur }); seek(0); }}>Reset</button></span>
              <span>{fmtTrim(r.end)}</span>
            </div>
          </>
        ) : <div className="dp-trim-t"><span>Loading…</span></div>}
      </div>
    </div>
  );
}

// draft: a saved draft to continue, or null for a new post. What is written is saved as a draft
// as you go and when the composer closes; publishing removes the draft.
function Composer({ onClose, onPublish, quota, draft, drafts = [], onSaveDraft, onDropDraft, onOpenDraft, onDeleteDraft }) {
  const [draftId] = useState(() => draft?.id || newDraftId());
  const [format, setFormat] = useState(draft?.format || "text");
  const [title, setTitle] = useState(draft?.title || "");
  const [caption, setCaption] = useState(draft?.caption || "");
  const [visibility, setVisibility] = useState(draft?.visibility || "public");
  const [files, setFiles] = useState(() => (draft?.files || []).map((f) => ({
    id: `f${++fileCounter}`, type: f.type, name: f.name, file: f.file, mute: f.mute, trim: f.trim,
    src: URL.createObjectURL(f.file), job: startMediaJob(f.file, { mute: f.mute, trim: f.trim }),
  })));
  // A text post is edited as blocks but kept as Markdown: a draft stores its body, where
  // ![caption](media:N) is the draft's Nth file. An image block points at one of files.
  const [blocks, setBlocks] = useState(() => toBlocks(draft?.body || "")
    .map((b) => (b.kind === "image" ? { ...b, fileId: files[b.seq - 1]?.id } : b))
    .filter((b) => b.kind === "text" || b.fileId));
  const imageBlocks = blocks.filter((b) => b.kind === "image");
  const fileOf = (b) => files.find((f) => f.id === b.fileId);
  const body = fromBlocks(blocks, (b) => imageBlocks.indexOf(b) + 1); // kept in every format, so switching tabs loses no text
  const [closeFailed, setCloseFailed] = useState(false);
  const [showDrafts, setShowDrafts] = useState(false);
  const [preview, setPreview] = useState(false);
  const [viewing, setViewing] = useState(null); // index of the draft item open in the lightbox
  const [trimming, setTrimming] = useState(null); // id of the draft video open in the trim editor
  const taRef = useRef(null);
  const titleRef = useRef(null);
  const filesRef = useRef(files);
  filesRef.current = files;
  const published = useRef(false);
  const [, bump] = useReducer((x) => x + 1, 0);
  const dev = useFlag("dev_mode");
  // Original or optimized file in the previews. Optimized URLs are made once per finished job.
  const [showOpt, setShowOpt] = useState(false);
  const optUrls = useRef(new Map()); // job -> object URL of its result
  const optSrc = (f) => {
    const st = f.job.getState();
    if (st.status !== "done" || !st.result || st.result.file === f.file) return null;
    let url = optUrls.current.get(f.job);
    if (!url) { url = URL.createObjectURL(st.result.file); optUrls.current.set(f.job, url); }
    return url;
  };
  const srcOf = (f) => ((!dev || showOpt) && optSrc(f)) || f.src; // without dev_mode the optimized file is swapped in once ready
  // The original plays only its trimmed part; the optimized file is already cut.
  const viewSrc = (f) => { const s = srcOf(f); return f.trim && s === f.src ? `${s}#t=${f.trim.start},${f.trim.end}` : s; };
  const lengthOf = (f) => (f.trim ? f.trim.end - f.trim.start : f.duration);
  const dropOpt = (job) => { const u = optUrls.current.get(job); if (u) { URL.revokeObjectURL(u); optUrls.current.delete(job); } };
  const anyOpt = files.some((f) => optSrc(f));
  const allDone = files.every((f) => f.job.getState().status === "done");

  useEffect(() => {
    const unsubs = files.map((f) => f.job.subscribe(bump));
    return () => unsubs.forEach((u) => u());
  }, [files]);
  useEffect(() => () => {
    if (!published.current) filesRef.current.forEach((f) => { f.job.cancel(); URL.revokeObjectURL(f.src); });
    optUrls.current.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  // The text box grows with what is typed, from about six lines.
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${ta.scrollHeight}px`;
  }, [body, preview, format]);

  // Drafts. The key says what a save would store; nothing is written while it hasn't changed.
  const hasContent = Boolean(title.trim() || body.trim() || caption.trim() || files.length);
  const filesKey = files.map((f) => `${f.id}:${f.mute}:${JSON.stringify(f.trim)}`).join("|");
  const contentKey = JSON.stringify([format, title, body, caption, visibility, filesKey, blocks.map((b) => b.kind === "text" ? b.text : `${b.fileId}:${b.caption}`)]);
  const savedKey = useRef(contentKey);
  const stored = useRef(Boolean(draft)); // a draft row exists for this post
  const saveTimer = useRef(null);
  async function persist() {
    if (published.current || contentKey === savedKey.current) return true;
    try {
      if (hasContent) {
        // A text post's files are its images, in the order they appear.
        const keep = format === "text" ? imageBlocks.map(fileOf).filter(Boolean) : files;
        await onSaveDraft({
          id: draftId, format, title, body, caption, visibility, updatedAt: Date.now(),
          files: keep.map((f) => ({ type: f.type, name: f.name, file: f.file, mute: f.mute, trim: f.trim })),
        });
        stored.current = true;
      } else if (stored.current) {
        await onDropDraft(draftId);
        stored.current = false;
      }
      savedKey.current = contentKey;
      return true;
    } catch (e) {
      console.error("Couldn't save draft", e);
      return false;
    }
  }
  useEffect(() => {
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(persist, 800);
    return () => clearTimeout(saveTimer.current);
  }, [contentKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Closing keeps what was written as a draft. If it can't be saved, ask before throwing it away.
  async function close(force = false) {
    if (publishing || published.current) return;
    clearTimeout(saveTimer.current);
    if (!force && !(await persist())) { setCloseFailed(true); return; }
    onClose(hasContent && !force ? "saved" : null);
  }
  const closeRef = useRef(close);
  closeRef.current = close;
  const otherDrafts = drafts.filter((d) => d.id !== draftId);
  useEffect(() => { if (showDrafts && !otherDrafts.length) setShowDrafts(false); }, [showDrafts, otherDrafts.length]);
  // Switching to another draft keeps this one first.
  const openDraft = async (d) => { clearTimeout(saveTimer.current); if (await persist()) onOpenDraft(d); else setCloseFailed(true); };

  // On desktop the title takes the cursor; on a phone that would cover the sheet with the keyboard.
  useEffect(() => { if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) titleRef.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") closeRef.current(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, []);

  const accept = format === "image" ? "image/*" : format === "video" ? "video/*" : "image/*,video/*";
  const failed = files.some((f) => f.job.getState().status === "error");
  const outOfPosts = quota?.remaining === 0;
  const valid = !outOfPosts && (format === "text" ? body.trim().length > 0 && body.length <= 10000 && !failed : files.length > 0 && !failed);

  function addFiles(list) {
    const ok = Array.from(list || []).filter((f) =>
      format === "image" ? f.type.startsWith("image/") : format === "video" ? f.type.startsWith("video/") : /^(image|video)\//.test(f.type));
    const room = format === "carousel" ? MAX_ITEMS - files.length : 1;
    const mapped = ok.slice(0, room).map((f) => ({
      id: `f${++fileCounter}`, type: f.type.startsWith("video/") ? "video" : "image",
      src: URL.createObjectURL(f), name: f.name, file: f, mute: false, trim: null, job: startMediaJob(f),
    }));
    if (!mapped.length) return;
    if (format !== "carousel") files.forEach(forget);
    setFiles(format === "carousel" ? [...files, ...mapped] : mapped);
  }
  function move(i, d) {
    setFiles((prev) => {
      const j = i + d;
      if (j < 0 || j >= prev.length) return prev;
      const c = [...prev];
      [c[i], c[j]] = [c[j], c[i]];
      return c;
    });
  }
  // Stop a file's job and free its preview URLs.
  function forget(f) { f.job.cancel(); dropOpt(f.job); URL.revokeObjectURL(f.src); }
  function removeFile(f) { forget(f); setFiles((prev) => prev.filter((x) => x.id !== f.id)); }
  function switchFormat(k) {
    files.forEach(forget); setFormat(k); setFiles([]); setPreview(false);
    setBlocks((bs) => { const t = bs.filter((b) => b.kind === "text"); return t.length ? t : [textBlock()]; });
  }
  // Images in a text post: each one a new block at the end.
  function addImageBlocks(list) {
    const ok = Array.from(list || []).filter((f) => f.type.startsWith("image/")).slice(0, MAX_ITEMS - imageBlocks.length);
    if (!ok.length) return;
    const mapped = ok.map((f) => ({
      id: `f${++fileCounter}`, type: "image", src: URL.createObjectURL(f), name: f.name, file: f, mute: false, trim: null, job: startMediaJob(f),
    }));
    setFiles((prev) => [...prev, ...mapped]);
    setBlocks((bs) => [...bs, ...mapped.map((f) => ({ id: newBlockId(), kind: "image", caption: "", fileId: f.id }))]);
  }
  // Muting re-runs the video's optimization without the audio track, so the upload has no sound.
  function setMute(f, mute) {
    f.job.cancel(); dropOpt(f.job);
    const job = startMediaJob(f.file, { mute, trim: f.trim });
    setFiles((prev) => prev.map((x) => (x.id === f.id ? { ...x, mute, job } : x)));
  }
  // Trimming re-runs the video's optimization on the kept part only.
  function setTrim(f, trim) {
    setTrimming(null);
    if (JSON.stringify(trim) === JSON.stringify(f.trim)) return;
    f.job.cancel(); dropOpt(f.job);
    const job = startMediaJob(f.file, { mute: f.mute, trim });
    setFiles((prev) => prev.map((x) => (x.id === f.id ? { ...x, trim, job } : x)));
  }
  const setDuration = (f, d) => { if (isFinite(d)) setFiles((prev) => prev.map((x) => (x.id === f.id ? { ...x, duration: d } : x))); };
  const MuteToggle = ({ f }) => f.type === "video" ? (
    <>
      <label className="dp-mute"><input type="checkbox" checked={f.mute} onChange={(e) => setMute(f, e.target.checked)} />Mute</label>
      <button type="button" className="dp-trim-btn" onClick={() => setTrimming(f.id)}><Scissors size={15} />{f.trim ? "Trimmed" : "Trim"}</button>
    </>
  ) : null;
  const trimFile = files.find((f) => f.id === trimming);

  const [publishing, runPublish] = useBusy();
  function publish() {
    if (!valid) return;
    runPublish(async () => {
      clearTimeout(saveTimer.current);
      // A post with files keeps its draft until the upload finishes, so a failed upload isn't lost.
      if (format !== "text" || imageBlocks.length) await persist();
      published.current = true;
      // A carousel needs 2 to 10 files (the database refuses fewer), so one file posts as a photo or video.
      const kind = format === "carousel" && files.length === 1 ? files[0].type : format;
      const ok = await onPublish({
        id: Date.now(), mine: true, createdAt: Date.now(), likes: 0,
        format: kind, title: title.trim() || null, body, caption: caption.trim(), visibility,
        items: (format === "text" ? imageBlocks.map(fileOf) : files)
          .map((f, i) => ({ seq: i + 1, type: f.type, src: f.src, job: f.job, mute: f.mute })),
      }, { draftId, draftSaved: stored.current });
      if (ok === false) published.current = false;
    });
  }

  const DropIcon = format === "image" ? ImagePlus : format === "video" ? Film : Images;
  const dropText = format === "image" ? "Choose a photo" : format === "video" ? "Choose a video" : "Add photos and videos";
  const single = files[0];

  return (
    <div className="dp-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="dp-sheet" role="dialog" aria-modal="true" aria-label={draft ? "Draft" : "New post"}>
        <div className="dp-sheet-h">
          <button type="button" className="dp-quiet" disabled={publishing} onClick={() => close()}>Close</button>
          <span className="dp-sheet-h-r">
            {!showDrafts && <VisPicker compact value={visibility} onChange={setVisibility} />}
            <button type="button" className="dp-primary" disabled={!valid || showDrafts} aria-busy={publishing} onClick={publish}><Busy busy={publishing}>Publish</Busy></button>
          </span>
        </div>
        {!showDrafts && quota && (
          <div className="dp-sheet-info">
            <span className="dp-quota" data-out={outOfPosts} role="status">{outOfPosts
              ? `No posts left today. Resets at ${new Date(quota.resets_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`
              : `${quota.remaining} of ${quota.limit} posts left today`}</span>
          </div>
        )}
        {showDrafts ? (
          <div className="dp-sheet-b">
            <div className="dp-drafts-h">
              <button type="button" className="dp-back" style={{ padding: 0 }} onClick={() => setShowDrafts(false)}><ArrowLeft size={16} />Back to {draft ? "this draft" : "your post"}</button>
            </div>
            <h2 className="dp-cs-h" style={{ margin: 0 }}>Drafts</h2>
            <Drafts drafts={otherDrafts} onOpen={openDraft} onDelete={onDeleteDraft} />
          </div>
        ) : <>
        <div className="dp-tabs" role="tablist">
          {FORMATS.map((f) => (
            <button key={f.key} type="button" role="tab" className="dp-tab" aria-selected={format === f.key} onClick={() => switchFormat(f.key)}>{f.label}</button>
          ))}
        </div>

        <div className="dp-sheet-b">
          {closeFailed && (
            <div className="dp-confirm" role="alert">
              <p>Couldn't save this as a draft. Close and lose it?</p>
              <div className="dp-confirm-btns">
                <button type="button" className="dp-btn-s" onClick={() => setCloseFailed(false)}>Keep writing</button>
                <button type="button" className="dp-btn-s" data-danger-solid onClick={() => close(true)}>Discard</button>
              </div>
            </div>
          )}
          {otherDrafts.length > 0 && (
            <p className="dp-sheet-note">
              {draft ? "Editing a draft. " : ""}You have {draft ? `${plural(otherDrafts.length, "other draft")}` : plural(otherDrafts.length, "draft")}.{" "}
              <button type="button" className="dp-textlink" onClick={() => setShowDrafts(true)}>Show drafts</button>
            </p>
          )}
          <input ref={titleRef} className="dp-in-title" placeholder="Title (optional)" aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />

          {format === "text" && (
            <BlockEditor blocks={blocks} setBlocks={setBlocks} preview={preview} setPreview={setPreview}
              placeholder="What's on your mind? Markdown works here."
              renderPreview={() => (body.trim()
                ? <Markdown source={body} media={imageBlocks.map((b, i) => ({ seq: i + 1, type: "image", src: srcOf(fileOf(b)) }))} />
                : <p className="dp-empty">Nothing to preview yet.</p>)}
              imageSrc={(b) => srcOf(fileOf(b))}
              imageStatus={(b) => <MediaStatus job={fileOf(b).job} type="image" dev={dev} />}
              onAddImages={addImageBlocks} imagesLeft={MAX_ITEMS - imageBlocks.length}
              onRemoveImage={(b) => { const f = fileOf(b); if (f) removeFile(f); }} />
          )}
          {format === "text" && body.length > 10000 && <p className="dp-blog-err" role="alert">This post is over 10,000 characters.</p>}

          {(format === "image" || format === "video") && (
            single ? (
              <div style={{ display: "grid", gap: 12 }}>
                {single.type === "video"
                  ? <video key={viewSrc(single)} className="dp-preview" src={viewSrc(single)} controls playsInline muted={single.mute} onLoadedMetadata={(e) => setDuration(single, e.currentTarget.duration)} />
                  : <img className="dp-preview" src={srcOf(single)} alt="" />}
                <div className="dp-inline">
                  <label>Replace<input type="file" className="dp-hide" accept={accept} onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} /></label>
                  <button type="button" className="dp-quiet" onClick={() => removeFile(single)}>Remove</button>
                  <MuteToggle f={single} />
                  <span className="dp-grow" />
                  {lengthOf(single) > 0 && <span className="dp-mstat">{fmtDur(lengthOf(single))}</span>}
                  <MediaStatus job={single.job} type={single.type} dev={dev} />
                </div>
              </div>
            ) : (
              <label className="dp-drop">
                <input type="file" className="dp-hide" accept={accept} onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
                <DropIcon size={22} />
                <span>{dropText}</span>
                <small>{format === "image" ? "One photo per post" : "One video per post"}</small>
              </label>
            )
          )}

          {format === "carousel" && (
            <div>
              {files.length < MAX_ITEMS && (
                <label className="dp-drop">
                  <input type="file" className="dp-hide" accept={accept} multiple onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
                  <DropIcon size={22} />
                  <span>{dropText}</span>
                  <small>Select several at once, up to {MAX_ITEMS}</small>
                </label>
              )}
              {files.length > 0 && (
                <ol className="dp-files" aria-label="Order in the post">
                  {files.map((f, i) => (
                    <li className="dp-file" key={f.id}>
                      <button type="button" className="dp-thumb dp-zoom" aria-label={`View ${f.name}`} onClick={() => setViewing(i)}>
                        {f.type === "video" ? <video key={viewSrc(f)} src={`${srcOf(f)}#t=${(f.trim && srcOf(f) === f.src ? f.trim.start : 0) + 0.1}`} preload="metadata" muted playsInline onLoadedMetadata={(e) => setDuration(f, e.currentTarget.duration)} /> : <img src={srcOf(f)} alt="" />}
                        <span className="dp-idx">{i + 1}</span>
                      </button>
                      <div className="dp-file-t"><span>{f.name}</span><em>{f.type === "video" ? `Video${lengthOf(f) > 0 ? ` ${fmtDur(lengthOf(f))}` : ""}` : "Photo"}<MediaStatus job={f.job} type={f.type} dev={dev} prefix=" · " /></em><MuteToggle f={f} /></div>
                      <div className="dp-file-a">
                        <button type="button" aria-label="Move earlier" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={16} /></button>
                        <button type="button" aria-label="Move later" disabled={i === files.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16} /></button>
                        <button type="button" aria-label="Remove" onClick={() => removeFile(f)}><X size={16} /></button>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}

          {dev && format !== "text" && files.length > 0 && (
            <div className="dp-viewbar">
              <span>Preview</span>
              <div className="dp-seg2" role="group" aria-label="Preview">
                <button type="button" aria-pressed={!showOpt} onClick={() => setShowOpt(false)}>Original</button>
                <button type="button" aria-pressed={showOpt} disabled={!anyOpt} onClick={() => setShowOpt(true)}>Optimized</button>
              </div>
              {showOpt && !allDone && <span>Files still optimizing show the original.</span>}
            </div>
          )}

          {format !== "text" && (
            <input className="dp-in-cap" placeholder="Caption (optional)" aria-label="Caption" value={caption} onChange={(e) => setCaption(e.target.value)} />
          )}


        </div>
        </>}
      </div>
      {viewing !== null && files[viewing] && (
        <Lightbox items={files.map((f) => ({ type: f.type, src: viewSrc(f), muted: f.mute }))} start={viewing} onClose={() => setViewing(null)} />
      )}
      {trimFile && (
        <TrimEditor src={trimFile.src} muted={trimFile.mute} trim={trimFile.trim}
          onDone={(t) => setTrim(trimFile, t)} onClose={() => setTrimming(null)} />
      )}
    </div>
  );
}

// Posts grouped under day labels, as on the feed.
function DayFeed({ posts, entry, empty }) {
  const groups = groupByDay(posts);
  if (!groups.length) return <div className="dp-row"><p className="dp-main dp-empty">{empty}</p></div>;
  return groups.map((g) => (
    <section className="dp-day" key={g.key}>
      <div className="dp-daylabel"><b>{g.label.main}</b><span>{g.label.sub}</span></div>
      <div className="dp-posts">{g.posts.map((p) => <PostEntry key={p.id} {...entry(p)} />)}</div>
    </section>
  ));
}

// Every post with one tag.
function TagPage({ tag, posts, subscribed, onSubscribe, entry }) {
  return (
    <>
      <div className="dp-row">
        <div className="dp-main">
          <div className="dp-prof-h">
            <div>
              <h1 className="dp-handle-lg">#{tag}</h1>
              <p className="dp-ink3">{plural(posts.length, "post")}</p>
            </div>
            <button type="button" className="dp-follow" aria-pressed={subscribed} onClick={onSubscribe}>
              {subscribed ? "Subscribed" : "Subscribe"}
            </button>
          </div>
        </div>
      </div>
      <DayFeed posts={posts} entry={entry} empty={`No posts with #${tag} yet.`} />
    </>
  );
}

// Your account and how the app works for you. How your blog looks to readers is in Customise.
function SettingsPage({ uid, username, handleField, autoplay, setAutoplay, subs, count, onUnsubscribe, onLogout, onDeleteAccount, onBack, onError }) {
  const nav = React.useContext(Nav);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const notifyRef = useRef(null);
  const closeNotify = React.useCallback(() => { setNotifyOpen(false); notifyRef.current?.focus(); }, []);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const deleteRef = useRef(null);
  const closeDelete = React.useCallback(() => { setDeleteOpen(false); deleteRef.current?.focus(); }, []);
  const topics = [...subs].map((t) => ({ t, n: count(t) })).sort((a, b) => a.t.localeCompare(b.t));
  return (
    <div className="dp-row">
      <div className="dp-main">
        <button type="button" className="dp-back" onClick={onBack}><ArrowLeft size={16} />Your blog</button>
        <div className="dp-set-top">
          <h1 className="dp-handle-lg">Settings</h1>
          <button type="button" className="dp-quiet" onClick={onLogout}>Log out</button>
        </div>
        <section className="dp-set-sec" aria-labelledby="set-account">
          <h2 className="dp-set-h" id="set-account">Account</h2>
          {handleField}
        </section>
        <section className="dp-set-sec" aria-labelledby="set-reading">
          <h2 className="dp-set-h" id="set-reading">Reading</h2>
          <label className="dp-setting">
            <span>Play videos automatically when viewing posts</span>
            <input type="checkbox" role="switch" checked={autoplay} onChange={(e) => setAutoplay(e.target.checked)} />
            <i className="dp-switch" aria-hidden="true" />
          </label>
        </section>
        <section className="dp-set-sec" aria-labelledby="set-notify">
          <h2 className="dp-set-h" id="set-notify">Notifications</h2>
          <ul className="dp-list">
            <li className="dp-li">
              <button type="button" className="dp-li-main" ref={notifyRef} onClick={() => setNotifyOpen(true)}>
                <b>Notify me about</b>
                <span>Likes, mentions and new followers</span>
              </button>
            </li>
          </ul>
        </section>
        <section className="dp-set-sec" aria-labelledby="set-topics">
          <h2 className="dp-set-h" id="set-topics">Topics</h2>
          <p className="dp-set-note">Tags you subscribe to appear as filters at the top of your feed.</p>
          {topics.length === 0 ? (
            <p className="dp-set-note">You're not subscribed to any tags. Tap a #tag on any post, then Subscribe.</p>
          ) : (
            <ul className="dp-list">
              {topics.map((r) => (
                <li className="dp-li" key={r.t}>
                  <button type="button" className="dp-li-main" onClick={() => nav.openTag(r.t)}>
                    <b>#{r.t}</b>
                    <span>{plural(r.n, "post")}</span>
                  </button>
                  <button type="button" className="dp-quiet" onClick={() => onUnsubscribe(r.t)}>Unsubscribe</button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="dp-set-sec" aria-labelledby="set-delete">
          <h2 className="dp-set-h" id="set-delete">Delete account</h2>
          <p className="dp-set-note">Hides your blog and everything you've posted, then deletes it for good after {DELETION_DAYS} days.</p>
          <button type="button" className="dp-btn-s" data-danger ref={deleteRef} aria-haspopup="dialog" onClick={() => setDeleteOpen(true)}>Delete account</button>
        </section>
      </div>
      {deleteOpen && <DeleteAccountDialog username={username} onConfirm={onDeleteAccount} onError={onError} onClose={closeDelete} />}
      {notifyOpen && <NotifyDialog uid={uid} onError={onError} onClose={closeNotify} />}
    </div>
  );
}

function DeleteAccountDialog({ username, onConfirm, onError, onClose }) {
  const [busy, run] = useBusy();
  const cancel = useRef(null);
  useEffect(() => { cancel.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);
  const confirm = () => run(async () => {
    try { await onConfirm(); }
    catch (e) { console.error("Couldn't delete the account", e); onError(e, "delete your account"); }
  });
  return (
    <div className="dp-scrim dp-scrim-c" onClick={() => { if (!busy) onClose(); }}>
      <div className="dp-gate" role="dialog" aria-modal="true" aria-labelledby="del-h" aria-describedby="del-p" onClick={(e) => e.stopPropagation()}>
        <h2 className="dp-gate-h" id="del-h">Delete @{username}?</h2>
        <div id="del-p">
          <p className="dp-gate-p">Your blog, posts and comments are hidden from everyone right away, and you're signed out on all your devices.</p>
          <p className="dp-gate-p">After {DELETION_DAYS} days everything is deleted for good. To keep your account, sign in again with the same Google account before then.</p>
        </div>
        <div className="dp-gate-bar">
          <button type="button" className="dp-btn-s" ref={cancel} disabled={busy} onClick={onClose}>Cancel</button>
          <button type="button" className="dp-btn-s" data-danger-solid aria-busy={busy} onClick={confirm}><Busy busy={busy}>Delete account</Busy></button>
        </div>
      </div>
    </div>
  );
}

// Your subscribed tags above the feed: All, or one tag's posts. The first few show, then See all;
// the chosen tag always shows.
const FEED_TOPICS_SHOWN = 5;
function FeedTopics({ subs, value, onChange }) {
  const [all, setAll] = useState(false);
  const tags = [...subs].sort((a, b) => a.localeCompare(b));
  const capped = !all && tags.length > FEED_TOPICS_SHOWN;
  const shown = capped ? tags.slice(0, FEED_TOPICS_SHOWN) : tags;
  if (capped && value && !shown.includes(value)) shown.push(value);
  return (
    <div className="dp-chips dp-feedtags">
      <div className="dp-chips" role="radiogroup" aria-label="Filter by topic">
        <button type="button" role="radio" aria-checked={!value} onClick={() => onChange(null)}>All</button>
        {shown.map((t) => (
          <button key={t} type="button" role="radio" aria-checked={value === t} onClick={() => onChange(t)}>#{t}</button>
        ))}
      </div>
      {tags.length > FEED_TOPICS_SHOWN && (
        <button type="button" className="dp-feedtags-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show less" : `See all ${tags.length}`}
        </button>
      )}
    </div>
  );
}

const postLabel = (p) => p.title || firstLine(plainText(p.body)) || firstLine(p.caption) || "Untitled";

// Under a post on its own page: who wrote it, and their newer and older posts.
function AuthorCard({ handle, blog, follow }) {
  const nav = React.useContext(Nav);
  return (
    <section className="dp-author" aria-label="About the author">
      <div className="dp-author-h">
        <div>
          <p className="dp-author-k">Written by</p>
          <button type="button" className="dp-author-name" onClick={() => nav.openUser(handle)}>{blog?.name || `@${handle}`}</button>
          {blog?.name && blog.name !== `@${handle}` && <p className="dp-ink3">@{handle}</p>}
        </div>
        {follow}
      </div>
      {blog?.description && <p className="dp-blog-desc">{blog.description}</p>}
    </section>
  );
}

function PrevNext({ newer, older, handle, onOpen }) {
  if (!newer && !older) return null;
  const link = (p, label, cls) => (
    <a className={cls} href={postPath(handle, p.id)}
      onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); onOpen(p.id); }}>
      <span>{label}</span><b>{postLabel(p)}</b>
    </a>
  );
  return (
    <nav className="dp-pn" aria-label="More from this blog">
      {older && link(older, "← Previous", "dp-pn-old")}
      {newer && link(newer, "Next →", "dp-pn-new")}
    </nav>
  );
}

// -------------------------------------------------------------- activity ----
// Today's lines show minutes or hours ago; older days, the clock time (the day heading has the date).
function activityTime(ts) {
  if (new Date(ts).toDateString() !== new Date().toDateString()) return fmtTime(ts);
  const m = Math.max(0, Math.round((Date.now() - ts) / MIN));
  return m < 1 ? "now" : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h`;
}
const firstLine = (s) => (s || "").trim().split("\n")[0].trim();

// The sentence after the handle, the post title shown in it, and the quoted text under it.
function activityText(n) {
  const others = (n.actorCount ?? 1) - 1;
  const and = others > 0 ? ` and ${plural(others, "other")}` : "";
  const title = n.post ? firstLine(n.post.title) || firstLine(plainText(n.post.text)) : "";
  const quote = firstLine(n.commentText);
  switch (n.type) {
    case "comment": return { verb: " commented on your post", quote };
    case "reply": return { verb: " replied to your comment", quote };
    case "mention": return n.commentId ? { verb: " mentioned you in a comment", quote } : { verb: " mentioned you in a post", title };
    case "post_like": return { verb: `${and} liked your post`, title };
    case "comment_like": return { verb: `${and} liked your comment`, quote };
    case "follow": return { verb: " followed you" };
    default: return { verb: "" };
  }
}

function ActivityLine({ n, onOpen }) {
  const id = `al-${n.id}`;
  const t = activityText(n);
  return (
    <li className="dp-al">
      <button type="button" className="dp-al-open" aria-labelledby={`${id} ${id}-t`} onClick={onOpen} />
      {n.unread ? <span className="dp-dot" aria-hidden="true" /> : <span />}
      <span className="dp-al-body" id={id}>
        <span className="dp-al-what">
          {n.unread && <span className="dp-sr">New. </span>}
          {n.type === "friend"
            ? <>You and <HandleLink handle={n.actor} /> are now friends</>
            : <><HandleLink handle={n.actor} />{t.verb}</>}
          {t.title && <> <i className="dp-al-title">{t.title}</i></>}
        </span>
        {t.quote && <span className="dp-al-text">"{t.quote}"</span>}
      </span>
      <time className="dp-al-time" id={`${id}-t`} dateTime={n.at}>{activityTime(n.createdAt)}</time>
    </li>
  );
}

// The last list shown, already marked read, so Back to Activity draws it at once and keeps its scroll.
let activityCache = null;
const forgetActivity = () => { activityCache = null; };
// A line's identity across reloads: a like line's id changes as likes come and go, its target doesn't.
const lineKey = (n) => (n.type === "post_like" || n.type === "comment_like" ? `${n.type}|${n.postId}|${n.commentId}` : n.id);
// The fresh newest page, plus the older lines from the list shown before (after "Show older"), so
// coming Back keeps the long list and your place in it.
function mergeFirstPage(fresh, cached) {
  if (!cached || !fresh.more || fresh.items.length === 0) return fresh;
  const seen = new Set(fresh.items.map(lineKey));
  const edge = fresh.items[fresh.items.length - 1].createdAt;
  const older = cached.items.filter((n) => !seen.has(lineKey(n)) && n.createdAt < edge);
  return older.length ? { items: [...fresh.items, ...older], more: cached.more } : fresh;
}

// Your notifications, newest first, under day headings. Opening it marks what's on screen read and
// clears the nav dot; the dots on the lines stay until you leave. If more comes in while you're on
// it (unread turns on again), a bar offers to reload; the list never changes by itself.
function Activity({ uid, db, unread, onOpenPost, onRead, onError }) {
  const nav = React.useContext(Nav);
  const cached = activityCache?.uid === uid ? activityCache : null;
  const [items, setItems] = useState(cached ? cached.items : null);
  const [more, setMore] = useState(cached ? cached.more : false);
  const [failed, setFailed] = useState(false);
  const [loadingMore, runMore] = useBusy();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const gearRef = useRef(null);
  const closeSettings = React.useCallback(() => { setSettingsOpen(false); gearRef.current?.focus(); }, []);
  const [settled, setSettled] = useState(false); // the list is loaded and marked read: unread now means new
  const [reloading, runReload] = useBusy();
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);

  // Loads the newest page on top of base (the list already shown), marks it read and clears the dot.
  const load = async (base) => {
    const fresh = await fetchNotifications();
    if (!live.current) return;
    const { items: shown, more: next } = mergeFirstPage(fresh, base);
    setItems(shown); setMore(next); setFailed(false);
    activityCache = { uid, items: shown.map((n) => ({ ...n, unread: false })), more: next };
    if (fresh.items.some((n) => n.unread)) {
      try { await markAllRead(fresh.items[0].at); } catch (e) { console.error("Couldn't mark activity read", e); return; }
    }
    if (live.current) { onRead(); setSettled(true); }
  };

  useEffect(() => {
    if (!db) { setItems([]); return; }
    load(cached).catch((e) => {
      console.error("Couldn't load activity", e);
      if (live.current) { setFailed(true); setItems((l) => l ?? []); onError(e, "load activity"); }
    });
  }, [db, uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const reload = () => runReload(async () => {
    try {
      await load({ items, more });
      const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
    } catch (e) { console.error("Couldn't load activity", e); onError(e, "load new activity"); }
  });
  const showNew = settled && unread;

  const older = () => runMore(async () => {
    try {
      const r = await fetchNotifications({ before: items[items.length - 1].at });
      setItems((l) => [...l, ...r.items]); setMore(r.more);
      if (activityCache?.uid === uid) activityCache = { uid, items: [...activityCache.items, ...r.items.map((n) => ({ ...n, unread: false }))], more: r.more };
    } catch (e) { console.error("Couldn't load older activity", e); onError(e, "load older activity"); }
  });

  const open = (n) => {
    if (!n.postId) nav.openUser(n.actor);
    else onOpenPost(n.postId, n.type === "post_like" ? null : n.commentId);
  };

  if (items === null) return <div className="dp-row"><div className="dp-main dp-loading"><Spinner label="Loading" /></div></div>;
  return (
    <>
      <h1 className="dp-sr">Activity</h1>
      <div className="dp-al-new" aria-live="polite">
        {showNew && (
          <button type="button" aria-busy={reloading} onClick={reload}><Busy busy={reloading}>Reload to view new activity</Busy></button>
        )}
      </div>
      {db && (
        <div className="dp-row">
          <div className="dp-main dp-al-bar">
            <button type="button" className="dp-icon" ref={gearRef} aria-label="Notification settings" aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>
              <Settings size={18} />
            </button>
          </div>
        </div>
      )}
      {groupByDay(items).map((g) => (
        <section className="dp-day" key={g.key}>
          <div className="dp-daylabel"><b>{g.label.main}</b><span>{g.label.sub}</span></div>
          <ol className="dp-acts">
            {g.posts.map((n) => <ActivityLine key={n.id} n={n} onOpen={() => open(n)} />)}
          </ol>
        </section>
      ))}
      {items.length === 0 && !failed && (
        <div className="dp-row"><p className="dp-main dp-empty">Nothing yet. Comments, replies, mentions, likes and new followers show up here.</p></div>
      )}
      {more && (
        <div className="dp-row">
          <div className="dp-main dp-al-more">
            <button type="button" className="dp-textlink" aria-busy={loadingMore} onClick={older}><Busy busy={loadingMore}>Show older</Busy></button>
          </div>
        </div>
      )}
      {settingsOpen && <NotifyDialog uid={uid} onError={onError} onClose={closeSettings} />}
    </>
  );
}

const NOTIFY_ROWS = [
  { key: "likes", label: "Likes on your posts and comments" },
  { key: "mentions", label: "Mentions of you" },
  { key: "follows", label: "New followers and friends" },
];

// Which notifications you get, in a dialog from the gear on Activity. Comments and replies on your
// posts always show. A change saves at once and stops future notifications only.
function NotifyDialog({ uid, onError, onClose }) {
  const [s, setS] = useState(null); // null while loading, false if it couldn't load
  const [saving, setSaving] = useState(() => new Set()); // switches whose change is being saved
  const first = useRef(null);
  useEffect(() => {
    let live = true;
    fetchNotifySettings(uid).then((v) => { if (live) setS(v); }, (e) => { console.error("Couldn't load notification settings", e); if (live) setS(false); });
    return () => { live = false; };
  }, [uid]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => { if (s) first.current?.focus(); }, [Boolean(s)]); // eslint-disable-line react-hooks/exhaustive-deps
  // Saves only the switch that changed, one save per switch at a time; a failure undoes only that switch.
  const toggle = async (key, on) => {
    const mark = (busy) => setSaving((prev) => { const n = new Set(prev); busy ? n.add(key) : n.delete(key); return n; });
    setS((cur) => ({ ...cur, [key]: on }));
    mark(true);
    try { await saveNotifySetting(uid, key, on); logAction("notifications.settings", { [key]: on }); }
    catch (e) { console.error("Couldn't save notification settings", e); setS((cur) => ({ ...cur, [key]: !on })); onError(e, "save your notification settings"); }
    finally { mark(false); }
  };
  return (
    <div className="dp-scrim dp-scrim-c" onClick={onClose}>
      <div className="dp-gate dp-al-set" role="dialog" aria-modal="true" aria-labelledby="al-set-h" aria-describedby="al-set-p" onClick={(e) => e.stopPropagation()}>
        <h2 className="dp-gate-h" id="al-set-h">Notify me about</h2>
        <p className="dp-al-set-note" id="al-set-p">Comments and replies on your posts always show.</p>
        {s === null ? <div className="dp-loading" style={{ minHeight: 150 }}><Spinner label="Loading" /></div>
          : s === false ? <p className="dp-empty" role="alert">Couldn't load your settings. Close this and try again.</p>
          : NOTIFY_ROWS.map((r, i) => (
            <label className="dp-setting" key={r.key}>
              <span>{r.label}</span>
              <input type="checkbox" role="switch" ref={i === 0 ? first : undefined} checked={s[r.key]} disabled={saving.has(r.key)}
                onChange={(e) => toggle(r.key, e.target.checked)} />
              <i className="dp-switch" aria-hidden="true" />
            </label>
          ))}
        <div className="dp-gate-bar">
          <button type="button" className="dp-btn-s" data-primary onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}

// --------------------------------------------------------------- profile ----
// One profile layout for everyone. Your own adds Settings and the Friends tab;
// someone else's adds a Follow button when you are signed in.
// The blog's settings (name, description, layout, palette, effect) come from user_blog_settings;
// your own has a Customise panel that previews changes on the page before saving.
const draftTitle = (d) => {
  const words = (d.title || "").trim() || `${plainText(d.body)}\n${d.caption || ""}`.trim().split("\n")[0];
  return words.slice(0, 80) || (d.files?.length ? `Untitled ${FORMATS.find((f) => f.key === d.format)?.label.toLowerCase()} post` : "Untitled");
};

// Your drafts in the composer, newest first. Open one to keep writing, or delete it.
function Drafts({ drafts, onOpen, onDelete }) {
  const [confirming, setConfirming] = useState(null);
  if (!drafts.length) return <p className="dp-empty">No drafts.</p>;
  return (
    <ul className="dp-list" aria-label="Drafts">
      {drafts.map((d) => (
        <li className="dp-li" key={d.id} style={{ flexWrap: "wrap" }}>
          <button type="button" className="dp-li-main" onClick={() => onOpen(d)}>
            <b>{draftTitle(d)}</b>
            <span>{FORMATS.find((f) => f.key === d.format)?.label}{d.files?.length ? ` · ${plural(d.files.length, "file")}` : ""} · edited {relTime(d.updatedAt)}</span>
          </button>
          {confirming === d.id ? (
            <span className="dp-c-confirm" style={{ marginTop: 0 }} role="alert">
              Delete this draft?
              <button type="button" className="dp-btn-s" data-danger onClick={() => { setConfirming(null); onDelete(d); }}>Delete</button>
              <button type="button" className="dp-btn-s" onClick={() => setConfirming(null)}>Cancel</button>
            </span>
          ) : <button type="button" className="dp-quiet" onClick={() => setConfirming(d.id)}>Delete</button>}
        </li>
      ))}
    </ul>
  );
}

// A blog grid tile: click opens the viewer, long press or right click opens the post menu.
function Tile({ label, onOpen, onMenu, children }) {
  const press = useLongPress(onMenu);
  return <button type="button" className="dp-tile" aria-label={label} onClick={onOpen} {...press}>{children}</button>;
}

function Profile({ username, own = true, badge, follow, posts, blog = DEFAULT_BLOG, exists = true, entry, onPreview, onSaveBlog, onOpen, onMenu, onSettings, onWrite, friends = [], postCountOf }) {
  const [tab, setTab] = useState("posts");
  const [editing, setEditing] = useState(false);
  const nav = React.useContext(Nav);
  if (!own && !exists && !badge && !follow && posts.length === 0 && !person(username)) {
    return <div className="dp-row"><p className="dp-main dp-empty">This blog isn't available.</p></div>;
  }
  const asFeed = blog.layout === "feed" && tab === "posts" && posts.length > 0;
  return (<>
    <div className="dp-row">
      <div className="dp-main">
        <div className="dp-prof-h">
          <div>
            {/* The name is already in the top bar, so the heading is for screen readers only. */}
            <h1 className="dp-sr">{blog.name || `@${username}`}</h1>
            <p className="dp-ink3 dp-prof-meta">{blog.name ? `@${username} · ` : ""}{plural(posts.length, "post")}{badge ? <span className="dp-pill">{badge}</span> : null}</p>
            {blog.description && <p className="dp-blog-desc">{blog.description}</p>}
          </div>
          {own
            ? <div className="dp-prof-a">
                {!editing && <button type="button" className="dp-quiet" onClick={() => setEditing(true)}>Customise</button>}
                <button type="button" className="dp-quiet" onClick={onSettings}>Settings</button>
              </div>
            : follow}
        </div>
        {own && editing && <BlogEditor username={username} blog={blog} onPreview={onPreview} onSave={onSaveBlog} onClose={() => setEditing(false)} />}
        {own && <div className="dp-ptabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "posts"} onClick={() => setTab("posts")}>Posts</button>
          <button type="button" role="tab" aria-selected={tab === "friends"} onClick={() => setTab("friends")}>Friends {friends.length}</button>
        </div>}
        {tab === "friends" ? (
          friends.length === 0 ? (
            <p className="dp-empty">No friends yet. When you and someone follow each other, they show up here.</p>
          ) : (
            <ul className="dp-list" aria-label="Friends">
              {friends.map((h) => (
                <li className="dp-li" key={h}>
                  <button type="button" className="dp-li-main" onClick={() => nav.openUser(h)}>
                    <b>@{h}</b>
                    <span>{plural(postCountOf(h), "post")}</span>
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : (<>
        {asFeed ? null : posts.length === 0 ? (
          own ? (
            <div className="dp-empty">
              <p>You haven't posted yet.</p>
              <button type="button" className="dp-textlink" onClick={onWrite}>Write your first post</button>
            </div>
          ) : <p className="dp-empty">@{username} hasn't posted yet.</p>
        ) : (
          <div className="dp-grid">
            {posts.map((p, i) => (
              <Tile key={p.id} label={p.title || `Open post ${i + 1}`} onOpen={() => onOpen(i)} onMenu={() => onMenu(p)}>
                {tileItem(p)
                  ? <Thumb item={tileItem(p)} />
                  : <span className="dp-tile-text">{p.title || plainText(p.body)}</span>}
                {p.format === "text" && tileItem(p) && <span className="dp-badge" aria-label="Text with images"><AlignLeft size={16} /></span>}
                {p.mine && <VisBadge v={visOf(p)} className="dp-vis dp-vis-tile" />}
                {p.format === "video" || (p.format === "carousel" && p.items.length > 1) ? (
                  <span className="dp-badge">{p.format === "video" ? <Play size={16} fill="currentColor" /> : <Images size={16} />}</span>
                ) : null}
              </Tile>
            ))}
          </div>
        )}
        </>)}
      </div>
    </div>
    {asFeed && groupByDay(posts).map((g) => (
      <section className="dp-day" key={g.key}>
        <div className="dp-daylabel"><b>{g.label.main}</b><span>{g.label.sub}</span></div>
        <div className="dp-posts">
          {g.posts.map((p) => <PostEntry key={p.id} {...entry(p)} />)}
        </div>
      </section>
    ))}
  </>);
}

const LAYOUTS = [{ id: "grid", name: "Grid" }, { id: "feed", name: "Feed" }];

// Same as the database setting weblog.username_change_days.
const HANDLE_CHANGE_DAYS = 14;

// Your handle, with Change. Saved on its own, apart from the blog settings below it.
function HandleField({ username, changedAt, isTaken, onRename }) {
  const [open, setOpen] = useState(false);
  const [handle, setHandle] = useState(username);
  const { state, setState, status } = useHandleCheck(open ? handle : username, isTaken, username);
  const [saving, run] = useBusy();
  const nextAt = changedAt ? new Date(new Date(changedAt).getTime() + HANDLE_CHANGE_DAYS * 864e5) : null;
  const locked = nextAt && nextAt > new Date();
  if (!open) {
    return (
      <div>
        <p className="dp-fl">Handle</p>
        <div className="dp-handle-row">
          <span>@{username}</span>
          {!locked && <button type="button" className="dp-textlink" onClick={() => { setHandle(username); setOpen(true); }}>Change</button>}
        </div>
        {locked && <p className="dp-status">You can change it again on {fmtDate(nextAt)}.</p>}
      </div>
    );
  }
  const save = () => run(async () => {
    const err = await onRename(handle);
    if (!err) { setOpen(false); return; }
    setState(err.code === "23505" ? "taken" : err.code === "PT429" ? "recent" : "unsaved");
  });
  return (
    <div className="dp-handle-ed">
      <p className="dp-fl">New handle</p>
      <div className="dp-handle-in" data-state={state}>
        <span>@</span>
        <input aria-label="New handle" value={handle} autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={30} autoFocus
          onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9._]/g, ""))} />
      </div>
      <p className="dp-status" data-state={state} role="status">{status}</p>
      <p className="dp-handle-note">Your posts and post links move with you. Links to @{username}'s blog and @{username} mentions stop working, and @{username} becomes free for anyone to take. You can change your handle once every {HANDLE_CHANGE_DAYS} days.</p>
      <div className="dp-confirm-btns">
        <button type="button" className="dp-btn-s" disabled={saving} onClick={() => setOpen(false)}>Cancel</button>
        <button type="button" className="dp-btn-s" data-primary disabled={state !== "ok" && state !== "unsaved"} aria-busy={saving} onClick={save}>
          <Busy busy={saving}>Change handle</Busy>
        </button>
      </div>
    </div>
  );
}

function Chips({ label, options, value, onChange, render = (o) => o.name }) {
  return (
    <div>
      <p className="dp-fl" id={`blog-${label}`}>{label}</p>
      <div className="dp-chips" role="radiogroup" aria-labelledby={`blog-${label}`}>
        {options.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={o.id === value} onClick={() => onChange(o.id)}>{render(o)}</button>
        ))}
      </div>
    </div>
  );
}

function BlogEditor({ username, blog, onPreview, onSave, onClose }) {
  const [d, setD] = useState(() => ({ name: blog.name || "", description: blog.description || "", layout: blog.layout, palette: blog.palette, effect: blog.effect }));
  const [err, setErr] = useState(null);
  const [saving, run] = useBusy();
  const set = (patch) => { setErr(null); setD((x) => ({ ...x, ...patch })); };
  useEffect(() => { onPreview({ ...d, name: d.name.trim() || null, description: d.description.trim() || null }); }, [d]);
  useEffect(() => () => onPreview(null), []);
  const save = () => run(async () => {
    try { await onSave(d); onClose(); }
    catch (e) { console.error("Couldn't save blog", e); setErr(errorText(e, "save your blog")); }
  });
  return (
    <div className="dp-blog-ed">
      <label>
        <span className="dp-fl">Blog name<span>{d.name.length}/{NAME_MAX}</span></span>
        <input value={d.name} maxLength={NAME_MAX} placeholder={`@${username}`} onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label>
        <span className="dp-fl">Description<span>{d.description.length}/{DESCRIPTION_MAX}</span></span>
        <textarea value={d.description} maxLength={DESCRIPTION_MAX} rows={3} placeholder="What's this blog about?" onChange={(e) => set({ description: e.target.value })} />
      </label>
      <Chips label="Layout" options={LAYOUTS} value={d.layout} onChange={(layout) => set({ layout })} />
      <Chips label="Colour" options={PALETTES} value={d.palette} onChange={(palette) => set({ palette })}
        render={(p) => <><span className="dp-sw" aria-hidden="true"><i style={{ background: p.bg }} /><i style={{ background: p.ink }} /><i style={{ background: p.accent }} /></span>{p.name}</>} />
      <Chips label="Effect" options={EFFECTS} value={d.effect} onChange={(effect) => set({ effect })}
        render={(fx) => <><span aria-hidden="true">{fx.icon}</span>{fx.name}</>} />
      {err && <p className="dp-blog-err" role="alert">{err}</p>}
      <div className="dp-gate-bar">
        <button type="button" className="dp-btn-s" onClick={onClose}>Cancel</button>
        <button type="button" className="dp-btn-s" data-primary aria-busy={saving} onClick={save}><Busy busy={saving}>Save</Busy></button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- viewer ----
// Autoplay timing: text by reading time, photos a fixed time, videos until they end
// (or a fixed time if they aren't playing, e.g. the browser blocked autoplay).
const READ_WPM = 230;
const TEXT_MS = { min: 3000, max: 15000 };
const IMAGE_MS = 8000;
const VIDEO_IDLE_MS = 8000;
const readMs = (post) => {
  const words = `${post.title || ""} ${post.body || ""}`.split(/\s+/).filter(Boolean).length;
  return Math.min(TEXT_MS.max, Math.max(TEXT_MS.min, (words / READ_WPM) * 60000));
};

// Long press (touch) or right click (mouse) on an element. Returns props to spread on it.
// A long press swallows the click that follows it, so the tile doesn't also open.
const LONG_PRESS_MS = 500;
function useLongPress(onLong) {
  const t = useRef(null);
  const start = useRef(null);
  const fired = useRef(false);
  const cancel = () => { clearTimeout(t.current); t.current = null; };
  return {
    onPointerDown: (e) => {
      fired.current = false;
      if (e.pointerType === "mouse") return; // mice use the right click below
      start.current = { x: e.clientX, y: e.clientY };
      cancel();
      t.current = setTimeout(() => { fired.current = true; t.current = null; onLong(); }, LONG_PRESS_MS);
    },
    onPointerMove: (e) => {
      if (t.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 10) cancel(); // scrolling
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    // Right click, and Android's own long-press event. Both open the same menu, once.
    onContextMenu: (e) => { e.preventDefault(); cancel(); if (!fired.current) { fired.current = true; onLong(); } },
    onClickCapture: (e) => { if (fired.current) { e.preventDefault(); e.stopPropagation(); fired.current = false; } },
  };
}

// Actions on one post, from the viewer's ... button or a long press on a blog tile.
function PostMenu({ post, own, onClose, onOpen, onEdit, onShare, onDelete, onVisibility }) {
  const [confirming, setConfirming] = useState(false);
  const [picking, setPicking] = useState(false); // choosing a visibility
  const [savingVis, runVis] = useBusy();
  const [deleting, runDelete] = useBusy();
  const first = useRef(null);
  // Lifting the finger after the long press that opened this menu clicks whatever is now under it. Ignore that.
  const pressed = useRef(false);
  useEffect(() => { first.current && first.current.focus(); }, [confirming, picking]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="dp-scrim dp-scrim-m" onClick={onClose} onPointerDownCapture={() => { pressed.current = true; }}
      onClickCapture={(e) => { if (!pressed.current && e.detail !== 0) { e.preventDefault(); e.stopPropagation(); } }}>
      <div className="dp-pmenu" role="dialog" aria-modal="true" aria-label="Post actions" onClick={(e) => e.stopPropagation()}>
        {confirming ? (
          <div className="dp-pmenu-c" role="alert">
            <p>Delete this post? This can't be undone.</p>
            <div className="dp-confirm-btns">
              <button ref={first} type="button" className="dp-btn-s" onClick={() => setConfirming(false)}>Cancel</button>
              <button type="button" className="dp-btn-s" data-danger-solid aria-busy={deleting}
                onClick={() => runDelete(async () => { if (await onDelete(post)) onClose(); })}>
                <Busy busy={deleting}>Delete</Busy>
              </button>
            </div>
          </div>
        ) : picking ? (
          <ul aria-label="Visibility" aria-busy={savingVis}>
            {VIS_KEYS.map((k, i) => {
              const Icon = VIS[k].Icon;
              const on = visOf(post) === k;
              return (
                <li key={k}>
                  <button ref={i === 0 ? first : null} type="button" className="dp-pmenu-vis" aria-pressed={on} disabled={savingVis}
                    onClick={() => (on ? setPicking(false) : runVis(async () => { if (await onVisibility(post, k)) onClose(); }))}>
                    <span className="dp-pmenu-vis-i">{Icon ? <Icon size={16} /> : null}</span>
                    <span><b>{VIS[k].label}</b><small>{VIS[k].hint}</small></span>
                  </button>
                </li>
              );
            })}
            <li><button type="button" onClick={() => setPicking(false)}>Back</button></li>
          </ul>
        ) : (
          <ul>
            <li><button ref={first} type="button" onClick={() => onOpen(post.id)}>Open post</button></li>
            {visOf(post) !== "private" && <li><button type="button" onClick={() => { onClose(); onShare(post); }}>Share</button></li>}
            {own && <li><button type="button" onClick={() => onEdit(post.id)}>Edit</button></li>}
            {own && <li><button type="button" onClick={() => setPicking(true)}>Visibility: {VIS[visOf(post)].label}</button></li>}
            {own && <li><button type="button" data-danger onClick={() => setConfirming(true)}>Delete</button></li>}
            <li><button type="button" onClick={onClose}>Cancel</button></li>
          </ul>
        )}
      </div>
    </div>
  );
}

// paused: the post menu is open over the viewer, so nothing advances and keys are left to the menu.
function StoryViewer({ posts, index, setIndex, onClose, onMenu, paused, username, autoplay, setAutoplay, sound, setSound }) {
  const post = posts[index];
  const carousel = post.format === "carousel" && post.items.length > 1;
  const isText = post.format === "text";
  const [slide, setSlide] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [frac, setFrac] = useState(0);
  const item = isText ? null : post.items[carousel ? slide : 0];
  const count = carousel ? post.items.length : 1;
  // A text post that doesn't fit, or that you've scrolled, stays up until you move on.
  const [held, setHeld] = useState(false);
  const [more, setMore] = useState(false); // text continues below the fold
  const bodyRef = useRef(null);
  useEffect(() => { setSlide(0); }, [index]);
  useEffect(() => { setVideoPlaying(false); setFrac(0); }, [index, slide]);
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!isText || !el) { setMore(false); setHeld(false); return; }
    el.scrollTop = 0;
    const over = el.scrollHeight > el.clientHeight + 4;
    setMore(over);
    setHeld(over);
  }, [index, isText]);
  const onBodyScroll = (e) => {
    const el = e.currentTarget;
    setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 4);
    if (el.scrollTop > 0) setHeld(true);
  };
  const newer = () => setIndex((i) => Math.max(i - 1, 0));
  // Moving past the last post closes the viewer.
  const older = () => (index >= posts.length - 1 ? onClose() : setIndex(index + 1));
  const advance = () => (carousel && slide < post.items.length - 1 ? setSlide(slide + 1) : older());
  // Back and forward step through a carousel's slides first, then between posts.
  const back = () => (carousel && slide > 0 ? setSlide(slide - 1) : newer());
  const atStart = index === 0 && (!carousel || slide === 0);

  // Taps on the outer thirds go back or forward; the middle is left to the post (a video's
  // play/pause, links). Scrolling text and swiping a carousel aren't clicks, so they still work.
  const onStageClick = (e) => {
    if (e.target.closest("a, button, input, textarea, select, summary")) return;
    if (window.getSelection && String(window.getSelection()).length) return; // selecting text
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    if (x > 0.3 && x < 0.7) return;
    e.preventDefault();
    e.stopPropagation();
    x <= 0.3 ? back() : advance();
  };

  // How long the current post or slide stays up, or null while a video plays to its end.
  const ms = !autoplay || paused ? null : isText ? (held ? null : readMs(post)) : item?.type === "video" ? (videoPlaying ? null : VIDEO_IDLE_MS) : IMAGE_MS;
  useEffect(() => {
    if (ms == null) return;
    const t = setTimeout(advance, ms);
    return () => clearTimeout(t);
  }, [ms, index, slide]);
  const play = { advance: autoplay, onPlaying: setVideoPlaying, onFrac: setFrac, onDone: () => autoplay && advance() };

  useEffect(() => {
    const onKey = (e) => {
      if (paused) return;
      if (e.key === "ArrowLeft") back();
      else if (e.key === "ArrowRight") advance();
      else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const lbl = dayLabel(post.createdAt);

  return (
    <div className="dp-story" data-kind={isText ? "text" : "media"} role="dialog" aria-modal="true" aria-label={`Posts by @${username}`}>
      <div className="dp-shead">
      <div className="dp-seg">{posts.map((_, i) => (
        <i key={i} data-on={i < index || (i === index && !autoplay)}>
          {i === index && autoplay && (ms != null
            ? <b key={`${index}-${slide}-${ms}`} data-anim="true" style={{ "--from": slide / count, "--to": (slide + 1) / count, animationDuration: `${ms}ms` }} />
            : <b style={{ "--to": (slide + Math.min(1, frac)) / count }} />)}
        </i>
      ))}</div>
      <div className="dp-story-h">
        <button type="button" className="dp-icon" aria-label="Close" onClick={onClose}><X size={20} /></button>
        <div className="dp-meta">
          <span className="dp-handle">@{username}</span>
          <span className="dp-time">{lbl.main}, {fmtTime(post.createdAt)}</span>
          {post.mine && <VisBadge v={visOf(post)} />}
        </div>
        <button type="button" className="dp-icon" aria-label={sound ? "Mute videos" : "Unmute videos"} onClick={() => setSound(!sound)}>
          {sound ? <Volume2 size={19} /> : <VolumeX size={19} />}
        </button>
        <button type="button" className="dp-quiet" onClick={() => setAutoplay(!autoplay)}>Autoplay {autoplay ? "on" : "off"}</button>
        <button type="button" className="dp-icon" aria-label="Post actions" aria-haspopup="dialog" onClick={() => onMenu(post)}><MoreHorizontal size={20} /></button>
      </div>
      </div>

      <div className="dp-stage" onClickCapture={onStageClick}>
        <div className="dp-story-body" key={post.id} ref={bodyRef} onScroll={isText ? onBodyScroll : undefined} data-more={more}>
          {isText ? (
            <div className="dp-story-text">
              {post.title && <h3 className="dp-title">{post.title}</h3>}
              <Markdown source={post.body} media={post.items} />
            </div>
          ) : (
            <div className="dp-mv"><MediaView items={post.items} viewer autoplay={autoplay} sound={sound} at={slide} onChange={setSlide} play={play} /></div>
          )}
        </div>
        {!isText && (
          <div className="dp-over">
            {post.title && <h3 className="dp-title">{post.title}</h3>}
            {post.caption && <p className="dp-caption">{post.caption}</p>}
          </div>
        )}
        {/* Shown for a moment when the viewer opens, and on hover with a mouse. */}
        {!atStart && <button type="button" className="dp-snav" data-side="left" aria-label="Previous" onClick={back}><ChevronLeft size={22} /></button>}
        <button type="button" className="dp-snav" data-side="right" aria-label={index >= posts.length - 1 && !(carousel && slide < post.items.length - 1) ? "Close" : "Next"} onClick={advance}><ChevronRight size={22} /></button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ sign in ----
// -------------------------------------------------------- sign-in prompt ----
// Shown when a guest tries something that needs an account. Stays on the page.
function GateDialog({ action, onSignIn, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current && ref.current.focus();
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="dp-scrim dp-scrim-c" onClick={onClose}>
      <div className="dp-gate" role="dialog" aria-modal="true" aria-labelledby="gate-h" onClick={(e) => e.stopPropagation()}>
        <h2 id="gate-h" className="dp-gate-h">Sign in required</h2>
        <p className="dp-gate-p">You must be signed in to {action}.</p>
        <div className="dp-gate-bar">
          <button type="button" className="dp-btn-s" onClick={onClose}>Not now</button>
          <button type="button" className="dp-btn-s" data-primary ref={ref} onClick={onSignIn}>Sign in</button>
        </div>
      </div>
    </div>
  );
}

// ----------------------------------------------------------- easter egg ----
// Type "goingastray" anywhere. A phone has no keyboard until a text field is focused, and Android
// keyboards send keydown with key "Unidentified", so in a text field the word is read from what was
// typed, once it's in. Only typing counts there, so deleting back to the word doesn't.
const EGG = "goingastray";
const isTextField = (t) => t?.isContentEditable || t?.tagName === "TEXTAREA" ||
  (t?.tagName === "INPUT" && /^(text|search|email|url|tel|password)$/.test(t.type));
function useEggWord(onFound) {
  const found = useRef(onFound);
  found.current = onFound;
  useEffect(() => {
    let buf = "";
    const onKey = (e) => {
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || isTextField(e.target)) return;
      buf = (buf + e.key.toLowerCase()).slice(-EGG.length);
      if (buf === EGG) { buf = ""; found.current(); }
    };
    // Spaces are ignored, so autocorrect's "going astray" still counts.
    const onInput = (e) => {
      const t = e.target;
      if (!isTextField(t) || typeof t.value !== "string" || !e.inputType?.startsWith("insert")) return;
      const end = t.selectionStart ?? t.value.length;
      if (t.value.slice(0, end).toLowerCase().replace(/\s+/g, "").endsWith(EGG)) found.current();
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("input", onInput, true);
    return () => { document.removeEventListener("keydown", onKey, true); document.removeEventListener("input", onInput, true); };
  }, []);
}
function confetti(from) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const st = getComputedStyle(from);
  const cols = [st.getPropertyValue("--accent"), st.getPropertyValue("--ink"), "#e2c690", "#b4875a", "#2f6f4f", "#3a5a8c"].map((c) => c.trim()).filter(Boolean);
  const c = document.createElement("canvas"), x = c.getContext("2d"), dpr = window.devicePixelRatio || 1;
  const W = window.innerWidth, H = window.innerHeight;
  c.className = "dp-confetti";
  c.width = W * dpr; c.height = H * dpr;
  x.scale(dpr, dpr);
  from.append(c);
  const P = Array.from({ length: 160 }, () => ({
    x: W / 2 + (Math.random() - 0.5) * W * 0.3, y: H * 0.35,
    vx: (Math.random() - 0.5) * 14, vy: -Math.random() * 14 - 4,
    r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3,
    w: 6 + Math.random() * 6, h: 4 + Math.random() * 4, c: cols[(Math.random() * cols.length) | 0],
  }));
  const t0 = performance.now();
  (function frame(t) {
    x.clearRect(0, 0, W, H);
    for (const p of P) {
      p.vy += 0.35; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      x.save(); x.translate(p.x, p.y); x.rotate(p.r); x.fillStyle = p.c; x.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); x.restore();
    }
    if (t - t0 < 4000) requestAnimationFrame(frame);
    else c.remove();
  })(t0);
}
function Egg() {
  const [open, setOpen] = useState(false);
  const isOpen = useRef(false);
  const host = useRef(null);
  const closeBtn = useRef(null);
  const from = useRef(null);
  useEggWord(() => {
    if (isOpen.current) return;
    isOpen.current = true;
    from.current = document.activeElement;
    // Off the phone keyboard, so the dialog isn't squeezed above it.
    if (from.current && from.current !== document.body) from.current.blur();
    setOpen(true);
    if (host.current?.parentElement) confetti(host.current.parentElement);
  });
  const close = () => {
    isOpen.current = false;
    setOpen(false);
    from.current?.focus?.({ preventScroll: true });
  };
  useEffect(() => {
    if (!open) return;
    closeBtn.current?.focus({ preventScroll: true });
    // Capture, and Escape stops here, so a dialog underneath stays open.
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span ref={host} hidden={!open}>
      {open && (
        <div className="dp-scrim dp-scrim-c" style={{ zIndex: 90 }} onClick={close}>
          <div className="dp-gate dp-egg" role="dialog" aria-modal="true" aria-labelledby="egg-h" onClick={(e) => e.stopPropagation()}>
            <h2 id="egg-h" className="dp-gate-h">Congratulations! You've found the easter egg.</h2>
            <div className="dp-egg-vid">
              <iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ" title="YouTube video" allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen />
            </div>
            <div className="dp-gate-bar">
              <p>Made by <a href="https://github.com/noradroid" target="_blank" rel="noopener noreferrer">noradroid</a></p>
              <button type="button" className="dp-btn-s" data-primary ref={closeBtn} onClick={close}>Close</button>
            </div>
          </div>
        </div>
      )}
    </span>
  );
}

function Shell({ theme, look, palette, effect = "none", children }) {
  return <div className="dp" data-theme={theme} data-palette={palette || look.palette} data-look={look.look}><style>{CSS}</style><BlogEffect id={effect} />{children}<Egg /></div>;
}
function ThemeButton({ theme, setTheme, className = "" }) {
  return (
    <button type="button" className={`dp-icon ${className}`} aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
      {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}

// lockedPalette: the colour of the blog being viewed, which replaces the visitor's own there.
function LookPicker({ look, setLook, lockedPalette }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const cur = PALETTES.find((p) => p.id === (lockedPalette || look.palette)) || PALETTES[0];
  useEffect(() => {
    if (!open) return;
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className="dp-pal" ref={ref}>
      <button type="button" className="dp-icon" aria-label="Change look" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="dp-sw" aria-hidden="true" style={{ width: 22, height: 22, borderRadius: "50%" }}><i style={{ background: cur.accent }} /></span>
      </button>
      {open && (
        <div className="dp-menu">
          <h4 className="dp-mh">Look</h4>
          <div className="dp-opts" role="radiogroup" aria-label="Look">
            {LOOKS.map((l) => (
              <button key={l.id} type="button" role="radio" aria-checked={look.look === l.id} onClick={() => setLook({ look: l.id })}>{l.name}</button>
            ))}
          </div>
          <h4 className="dp-mh">Colour</h4>
          {lockedPalette ? (
            <p className="dp-mnote">This blog uses its own colour, {cur.name}. Your choice applies everywhere else.</p>
          ) : <div role="radiogroup" aria-label="Colour">
            {PALETTES.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={p.id === look.palette} onClick={() => setLook({ palette: p.id })}>
                <span className="dp-sw" aria-hidden="true"><i style={{ background: p.bg }} /><i style={{ background: p.ink }} /><i style={{ background: p.accent }} /></span>
                {p.name}
              </button>
            ))}
          </div>}
        </div>
      )}
    </div>
  );
}
function Controls({ theme, setTheme, look, setLook, lockedPalette, className = "" }) {
  return (
    <div className={`dp-controls ${className}`}>
      <LookPicker look={look} setLook={setLook} lockedPalette={lockedPalette} />
      <ThemeButton theme={theme} setTheme={setTheme} />
    </div>
  );
}

function SignIn({ theme, setTheme, look, setLook, onLogin, onGuest, error, notice }) {
  // A real sign-in leaves the page for Google, so the spinner stays on until it does.
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // Back from Google can restore this page from cache, spinner and all.
    const onShow = (e) => { if (e.persisted) setBusy(false); };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
  const login = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { error } = await onLogin();
      if (error) setBusy(false);
    } catch {
      setBusy(false);
    }
  };
  return (
    <Shell theme={theme} look={look}>
      <Controls theme={theme} setTheme={setTheme} look={look} setLook={setLook} className="dp-corner" />
      <main className="dp-auth">
        <div style={{ display: "grid", gap: 16 }}>
          <h1>Short posts, in any format.</h1>
          <p>Write in text, share photos, post video. Reading needs no account. Posting does.</p>
        </div>
        <div className="dp-stack">
          <button type="button" className="dp-oauth" data-solid="true" aria-busy={busy} onClick={login}><Busy busy={busy}>Continue with Google</Busy></button>
          {error && <p className="dp-status" data-state="unsaved" role="alert">{error}</p>}
          {notice && !error && <p className="dp-status" role="status">{notice}</p>}
          <button type="button" className="dp-textlink" style={{ justifySelf: "start", fontSize: 16, marginTop: 12 }} onClick={onGuest}>Keep reading as a guest</button>
        </div>
      </main>
    </Shell>
  );
}

// Live checks for a handle being typed. current = the user's handle now, when renaming.
// state: idle | invalid | reserved | same | checking | ok | taken | unchecked | unsaved | recent
function useHandleCheck(handle, isTaken, current = null) {
  const [state, setState] = useState("idle");
  const timer = useRef(null);
  const problem = handleProblem(handle);
  const reserved = !problem && RESERVED.includes(handle);
  const isTakenRef = useRef(isTaken);
  isTakenRef.current = isTaken;

  // Format and reserved names are checked on every keystroke. Availability is a lookup
  // (user_profiles?username=eq.<handle>), debounced.
  useEffect(() => {
    clearTimeout(timer.current);
    if (problem) { setState(handle.length < 3 ? "idle" : "invalid"); return; }
    if (reserved) { setState("reserved"); return; }
    if (handle === current) { setState("same"); return; }
    setState("checking");
    let live = true;
    timer.current = setTimeout(async () => {
      try {
        const taken = await isTakenRef.current(handle);
        if (live) setState(taken ? "taken" : "ok");
      } catch {
        if (live) setState("unchecked");
      }
    }, 450);
    return () => { live = false; clearTimeout(timer.current); };
  }, [handle, problem, reserved, current]);

  const status = state === "taken" ? "That handle is taken. Try another."
    : state === "reserved" ? "That handle is reserved. Try another."
    : state === "same" ? "That's your handle now."
    : state === "ok" ? `@${handle} is available.`
    : state === "checking" ? <><Spinner /> Checking</>
    : state === "unchecked" ? "Couldn't check that handle. Edit it to try again."
    : state === "unsaved" ? "Couldn't save your handle. Try again."
    : state === "recent" ? `You changed your handle in the last ${HANDLE_CHANGE_DAYS} days. Try again later.`
    : problem || "Use 3 to 30 letters, numbers, dots or underscores.";
  return { state, setState, status };
}

function ChooseHandle({ theme, setTheme, look, setLook, suggestion, onConfirm, isTaken }) {
  const [handle, setHandle] = useState(suggestion);
  const { state, setState, status } = useHandleCheck(handle, isTaken);
  const [saving, run] = useBusy();

  return (
    <Shell theme={theme} look={look}>
      <Controls theme={theme} setTheme={setTheme} look={look} setLook={setLook} className="dp-corner" />
      <main className="dp-auth">
        <div style={{ display: "grid", gap: 16 }}>
          <h1>Choose your handle</h1>
          <p>It appears on every post you write, and nobody else can take it while it's yours. You can change it later, once every {HANDLE_CHANGE_DAYS} days.</p>
        </div>
        <div style={{ display: "grid", gap: 12 }}>
          <div className="dp-handle-in" data-state={state}>
            <span>@</span>
            <input aria-label="Handle" value={handle} autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={30}
              onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9._]/g, ""))} />
          </div>
          <p className="dp-status" data-state={state} role="status">{status}</p>
        </div>
        <button type="button" className="dp-primary" disabled={state !== "ok" && state !== "unsaved"} aria-busy={saving} onClick={() => run(async () => { const err = await onConfirm(handle); if (err) setState(err.code === "23505" ? "taken" : "unsaved"); })}><Busy busy={saving}>Continue</Busy></button>
      </main>
    </Shell>
  );
}

// ------------------------------------------------------------------- app ----
// A message for the main page, kept across the reload that follows deleting an account.
const NOTICE_KEY = "strayblog:notice";
function takeNotice() {
  try {
    const n = sessionStorage.getItem(NOTICE_KEY);
    sessionStorage.removeItem(NOTICE_KEY);
    return n;
  } catch { return null; /* storage blocked */ }
}

export default function App() {
  const [theme, setTheme] = useState("light");
  const [look, setLookState] = useState(DEFAULT_LOOK);
  const setLook = (patch) => setLookState((l) => ({ ...l, ...patch }));
  const { session, profile, loading, signInError, signInWithGoogle, signOut, isUsernameTaken, createProfile, changeUsername, deleteAccount, restoring, restored } = useAuth();
  const [notice] = useState(takeNotice);
  const dev = useFlag("dev_mode");
  const [auth, setAuth] = useState(() => (["feed", "post", "user", "tag"].includes(routeFromPath().view) ? "guest" : "login")); // login | handle | guest | authed
  const [username, setUsername] = useState(null);
  const [suggestion, setSuggestion] = useState("");
  const [posts, setPosts] = useState([]);
  const showSeed = useFlag("show_seed_content");
  useEffect(() => {
    if (!SEED_IDS.size) SEED.forEach((p) => SEED_IDS.add(p.id));
    setPosts((ps) => {
      const rest = ps.filter((p) => !(SEED_IDS.has(p.id) && !p.remote));
      return showSeed ? [...rest, ...SEED].sort((a, b) => b.createdAt - a.createdAt) : rest;
    });
  }, [showSeed]);
  const [view, setView] = useState(() => routeFromPath().view); // home | feed | post | user | tag | activity | settings (your profile is user with your handle)
  const [arg, setArg] = useState(() => routeFromPath().arg); // post id, handle or tag
  const postId = view === "post" ? arg : null;
  const setPostId = (id) => setArg(id);
  // Handles you follow and handles that follow you; friends are in both. Seed people follow you in PEOPLE.
  const [following, setFollowing] = useState(() => new Set());
  const [followers, setFollowers] = useState(() => new Set());
  const [followBusy, setFollowBusy] = useState(() => new Set()); // handles whose follow is being saved
  const [subs, setSubs] = useState(() => new Set());
  const [tagCounts, setTagCounts] = useState({});
  const [tagPosts, setTagPosts] = useState({}); // tag -> real posts with it, newest first
  const [userPosts, setUserPosts] = useState({}); // handle -> real posts by them, newest first
  const [onePosts, setOnePosts] = useState({}); // post id -> that post fetched on its own, or null when it isn't there
  const [feedReady, setFeedReady] = useState(false);
  const [likedPosts, setLikedPosts] = useState(() => new Set());
  const [likeCounts, setLikeCounts] = useState({}); // post id -> count after your likes this session
  const [storyPosts, setStoryPosts] = useState([]);
  const [comments, setComments] = useState(SEED_COMMENTS);
  const [gateMsg, setGateMsg] = useState(null);
  const [saved, setSaved] = useState(() => new Set());
  const [story, setStory] = useState(null);
  const [menuPost, setMenuPost] = useState(null); // the post whose action menu is open
  const [editOnOpen, setEditOnOpen] = useState(null); // post id to open straight into Edit
  const [editingDetail, setEditingDetail] = useState(false); // the post page's post is being edited: comments hide
  useEffect(() => { if (view !== "post") setEditOnOpen(null); }, [view]);
  const [autoplay, setAutoplay] = useState(true);
  const [sound, setSound] = useState(false);
  const [composing, setComposing] = useState(false); // false, or { draft } while the composer is open
  const [drafts, setDrafts] = useState([]);
  const [uploadingDrafts, setUploadingDrafts] = useState(() => new Set()); // drafts whose post is uploading
  const [toast, setToast] = useState(null);
  useEffect(() => { if (restored) setToast("Welcome back. Your account won't be deleted."); }, [restored]);
  const [quota, setQuota] = useState(null);
  // Blog settings by handle (null: no account), and your unsaved changes while customising.
  const [blogs, setBlogs] = useState({});
  const [blogDraft, setBlogDraft] = useState(null);

  const authed = auth === "authed";
  const guest = auth === "guest";
  // The blog this page shows, if any: it sets the page's palette and effect for every visitor.
  const blogHandle = view === "user" ? arg : null;
  const ownBlog = authed && blogHandle === username;
  // On a post page, whose post it is: their blog and posts load for the card and links under it.
  const authorPost = view === "post" ? onePosts[arg] || posts.find((p) => String(p.id) === arg && p.status !== "pending_upload") : null;
  const authorHandle = authorPost ? (authorPost.mine && username ? username : authorPost.handle) : null;
  const blogFor = blogHandle || authorHandle;
  const postsFor = view === "user" ? arg : authorHandle;
  const [feedTag, setFeedTag] = useState(null); // the subscribed tag the feed shows, or null for all posts
  const tagFor = view === "tag" ? arg : view === "feed" && feedTag && subs.has(feedTag) ? feedTag : null;

  useEffect(() => {
    if (!blogFor || blogFor in blogs) return;
    let live = true;
    (supabase ? fetchBlog(blogFor) : Promise.resolve(DEFAULT_BLOG)).then(
      (b) => { if (live) setBlogs((m) => ({ ...m, [blogFor]: b })); },
      (e) => { console.error("Couldn't load blog", e); if (live) setBlogs((m) => ({ ...m, [blogFor]: DEFAULT_BLOG })); });
    return () => { live = false; };
  }, [blogFor, blogs]);

  useEffect(() => {
    if (loading) return;
    if (auth === "login" || auth === "handle" || view === "home") { document.title = "strayblog | your microblogging platform"; return; }
    const name = view === "post" ? authorPost && (authorPost.title?.trim() || `Post by @${authorHandle}`)
      : view === "user" ? (!supabase || blogs[arg]) && (blogs[arg]?.name || `@${arg}`)
      : view === "tag" ? `#${arg}`
      : authed && view === "activity" ? "Activity"
      : authed && view === "settings" ? "Settings" : "Feed";
    document.title = name ? `${name} | strayblog` : "strayblog";
  }, [loading, auth, authed, view, arg, blogs, authorPost, authorHandle]);

  useEffect(() => {
    try {
      window.history.scrollRestoration = "manual";
      if (window.history.state?.idx == null) window.history.replaceState({ ...window.history.state, idx: 0 }, "");
    } catch { /* sandboxed preview */ }
    const onPop = (e) => {
      const r = routeFromPath();
      setStory(null);
      setView(r.view); setArg(r.arg);
      // Back or Forward from the sign-in page to one that reads without an account. The sign-in return
      // sends its own popstate (not trusted), and stays on the sign-in page to show an error.
      if (e.isTrusted && ["feed", "post", "user", "tag"].includes(r.view)) setAuth((a) => (a === "login" ? "guest" : a));
      // After the page you went back to has rendered, return to where you were on it.
      const y = e.state?.scroll ?? 0;
      requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y)));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    if (loading) return;
    if (session && profile) { setUsername(profile.username); setAuth("authed"); }
    else if (session) {
      const m = session.user.user_metadata || {};
      setSuggestion(String(m.name || m.full_name || session.user.email || "user").split("@")[0].toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20) || "user");
      setAuth("handle");
    } else setAuth((a) => (a === "authed" || a === "handle" ? "login" : a));
  }, [loading, session, profile]);

  // Signed in on the main page: go to your blog, in place of the main page's history entry.
  useEffect(() => {
    if (!authed || !username || view !== "home") return;
    setArg(username); setView("user");
    try { window.history.replaceState(window.history.state, "", `/u/${username}`); } catch { /* sandboxed preview */ }
  }, [authed, username, view]);

  // Real posts from Supabase, shown alongside the seed posts.
  const uid = session?.user?.id ?? null;
  // Likes, comments and subscriptions are written to the database only with a real session.
  // Pretend sign-in against a hosted project has none, so there they stay in memory, like the seed posts.
  const db = Boolean(supabase && uid && session?.access_token);
  const addLiked = (ps) => {
    if (!db) return;
    fetchLikedPosts(uid, ps.map((p) => p.id)).then(
      (ids) => setLikedPosts((prev) => new Set([...prev, ...ids])),
      (e) => console.error("Couldn't load likes", e));
  };
  // The feed loads on start and again each time you come back to it, so it doesn't go stale.
  const feedFor = useRef(undefined); // the user the feed was last fetched for
  useEffect(() => {
    if (view !== "feed" && feedFor.current === uid) return;
    if (feedFor.current !== uid) { setLikedPosts(new Set()); setLikeCounts({}); }
    feedFor.current = uid;
    let live = true;
    fetchPosts(uid).then((remote) => {
      if (!live) return;
      const ids = new Set(remote.map((p) => p.id));
      setPosts((ps) => [...remote, ...ps.filter((p) => !p.remote && !ids.has(p.id))].sort((a, b) => b.createdAt - a.createdAt));
      // Fresh counts replace the ones adjusted by your likes this session.
      setLikeCounts((m) => { const n = { ...m }; ids.forEach((id) => delete n[id]); return n; });
      addLiked(remote);
      setFeedReady(true);
    }, (e) => { console.error("Couldn't load posts", e); if (live) { setFeedReady(true); setToast(errorText(e, "load posts")); } });
    return () => { live = false; };
  }, [uid, view]); // eslint-disable-line react-hooks/exhaustive-deps

  // A post page fetches its post, so a link to one that isn't in the feed still opens.
  useEffect(() => {
    if (view !== "post" || !supabase || !isUuid(arg)) return;
    let live = true;
    fetchPost(arg, uid).then(
      (p) => { if (!live) return; setOnePosts((m) => ({ ...m, [arg]: p })); if (p) addLiked([p]); },
      (e) => { console.error("Couldn't load post", e); if (live) { setOnePosts((m) => ({ ...m, [arg]: m[arg] ?? null })); setToast(errorText(e, "load this post")); } });
    return () => { live = false; };
  }, [view, arg, uid]); // eslint-disable-line react-hooks/exhaustive-deps

  // A blog's posts, fetched each time it opens, and the author's on a post page (for Newer and Older).
  useEffect(() => {
    if (!postsFor || !supabase) return;
    let live = true;
    fetchUserPosts(postsFor, uid).then(
      (list) => { if (!live) return; setUserPosts((m) => ({ ...m, [postsFor]: list })); addLiked(list); },
      (e) => { console.error("Couldn't load posts", e); if (live) { setUserPosts((m) => ({ ...m, [postsFor]: m[postsFor] || [] })); if (view === "user") setToast(errorText(e, "load posts")); } });
    return () => { live = false; };
  }, [view, postsFor, uid]); // eslint-disable-line react-hooks/exhaustive-deps

  // Drafts belong to the signed-in account.
  const draftOwner = authed ? uid || username : null;
  const reloadDrafts = () => listDrafts(draftOwner).then(setDrafts, (e) => console.error("Couldn't load drafts", e));
  useEffect(() => { if (draftOwner) reloadDrafts(); else setDrafts([]); }, [draftOwner]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!db) { setFollowing(new Set()); setFollowers(new Set()); return; }
    let live = true;
    fetchFollows(uid).then((f) => { if (live) { setFollowing(f.following); setFollowers(f.followers); } },
      (e) => console.error("Couldn't load follows", e));
    return () => { live = false; };
  }, [db, uid]);

  useEffect(() => {
    if (!db) { setSubs(new Set()); return; }
    let live = true;
    fetchTagSubs(uid).then((s) => { if (live) setSubs(s); }, (e) => console.error("Couldn't load subscriptions", e));
    return () => { live = false; };
  }, [db, uid]);

  // A real post's comments, fetched each time its page opens.
  useEffect(() => {
    if (view !== "post" || !supabase || !isUuid(arg)) return;
    let live = true;
    fetchComments(arg, uid).then(
      (list) => { if (live) setComments((m) => ({ ...m, [arg]: list })); },
      (e) => { console.error("Couldn't load comments", e); if (live) setToast(errorText(e, "load comments")); });
    return () => { live = false; };
  }, [view, arg, uid]);

  // Real posts with a tag, fetched each time its page opens or the feed is filtered to it.
  useEffect(() => {
    if (!tagFor || !supabase) return;
    let live = true;
    fetchPostsByTag(tagFor, uid).then(
      (list) => { if (!live) return; setTagPosts((m) => ({ ...m, [tagFor]: list })); addLiked(list); },
      (e) => { console.error("Couldn't load tag", e); if (live) { setTagPosts((m) => ({ ...m, [tagFor]: m[tagFor] || [] })); setToast(errorText(e, "load this tag")); } });
    return () => { live = false; };
  }, [view, tagFor, uid]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (view !== "settings" || !db || !subs.size) return;
    let live = true;
    fetchTagCounts([...subs]).then((c) => { if (live) setTagCounts(c); }, (e) => console.error("Couldn't load tag counts", e));
    return () => { live = false; };
  }, [view, db, subs]);

  // The Activity nav dot: is anything unread? Checked on load, after each navigation, when the tab
  // shows again (always) and every 60 seconds while it is visible and in use. After 5 minutes with no
  // click, tap, key, scroll or wheel the 60-second checks pause; the next one checks at once and
  // resumes them. Opening Activity clears it (markRead); a check that was already on its way then
  // is ignored, so it can't bring the dot straight back.
  const [unread, setUnread] = useState(false);
  const unreadSeq = useRef(0);
  const lastActive = useRef(Date.now());
  const markRead = () => { unreadSeq.current += 1; setUnread(false); };
  useEffect(() => {
    if (!db) { setUnread(false); return; }
    const IDLE = 5 * MIN;
    const check = () => {
      if (document.visibilityState !== "visible") return;
      const seq = unreadSeq.current;
      hasUnread().then((u) => { if (seq === unreadSeq.current) setUnread(u); }, (e) => console.error("Couldn't check activity", e));
    };
    const tick = () => { if (Date.now() - lastActive.current < IDLE) check(); };
    const active = () => {
      const wasIdle = Date.now() - lastActive.current >= IDLE;
      lastActive.current = Date.now();
      if (wasIdle) check();
    };
    const onVisible = () => { if (document.visibilityState === "visible") { lastActive.current = Date.now(); check(); } };
    const events = ["pointerdown", "keydown", "scroll", "wheel"];
    lastActive.current = Date.now(); // a navigation is activity
    check();
    const t = setInterval(tick, 60000);
    events.forEach((ev) => window.addEventListener(ev, active, { capture: true, passive: true }));
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      events.forEach((ev) => window.removeEventListener(ev, active, { capture: true }));
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [db, view, arg]);

  // How many posts are left today, fetched each time the composer opens.
  useEffect(() => {
    if (!composing || !supabase || !uid) return;
    let live = true;
    fetchQuota().then((q) => { if (live) setQuota(q); }, (e) => { console.error("Couldn't load post limit", e); if (getFlag("dev_mode")) setToast(errorText(e, "load post limit")); });
    return () => { live = false; };
  }, [composing, uid]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  // Put the post's current handle in the address (a /p/ link, an old handle, or openPost below).
  useEffect(() => {
    if (view !== "post" || !postId) return;
    const p = onePosts[postId] || posts.find((x) => String(x.id) === postId);
    if (!p) return;
    const want = postPath(p.mine && username ? username : p.handle, p.id);
    if (window.location.pathname !== want) {
      try { window.history.replaceState(window.history.state, "", want + window.location.hash); } catch { /* sandboxed preview */ }
    }
  }, [view, postId, onePosts, posts, username]);

  if (loading) {
    return restoring ? (
      <Shell theme={theme} look={look}>
        <main className="dp-auth"><p role="status"><Spinner /> Restoring your account</p></main>
      </Shell>
    ) : null;
  }

  const goFeed = () => { setView("feed"); setPostId(null); pushPath("/feed"); window.scrollTo(0, 0); };

  if (auth === "login" || (guest && view === "home")) {
    return (
      <SignIn theme={theme} setTheme={setTheme} look={look} setLook={setLook} onGuest={() => { setAuth("guest"); if (!["feed", "post", "user", "tag"].includes(view)) goFeed(); }}
        onLogin={signInWithGoogle} error={signInError} notice={notice} />
    );
  }
  if (auth === "handle") {
    return <ChooseHandle theme={theme} setTheme={setTheme} look={look} setLook={setLook} suggestion={suggestion} isTaken={isUsernameTaken} onConfirm={createProfile} />;
  }

  if (view === "home") return null; // on the way to your blog

  // From the feed, signing in goes by the main page and on to your blog; from other pages it returns there.
  const goLogin = () => {
    setGateMsg(null); setAuth("login");
    if (view === "feed") { setView("home"); setArg(null); pushPath("/"); }
  };
  const gate = (what) => setGateMsg(typeof what === "string" ? what : "do that");
  const write = () => (authed ? setComposing({ draft: null }) : gate("write a post"));
  const saveDraft = async (d) => { await putDraft({ ...d, owner: draftOwner }); reloadDrafts(); };
  const dropDraft = async (id) => { await deleteDraft(id); reloadDrafts(); };
  const logout = () => { forgetActivity(); signOut(); setAuth("login"); setUsername(null); setView("home"); setArg(null); pushPath("/"); setStory(null); setComposing(false); };
  // Reloads, so nothing of the account stays in this tab's memory.
  const removeAccount = async () => {
    const at = await deleteAccount();
    try { sessionStorage.setItem(NOTICE_KEY, `Your account will be deleted on ${fmtDate(at)}. Sign in before then to keep it.`); } catch { /* storage blocked */ }
    window.location.replace("/");
  };
  const goProfile = () => { setStory(null); setArg(username); setView("user"); pushPath(`/u/${username}`); window.scrollTo(0, 0); };
  // comment: open the post scrolled to that comment; comments: scrolled to the comments.
  const openPost = (id, { edit = false, comment = null, comments = false } = {}) => {
    setEditOnOpen(edit ? String(id) : null); setPostId(String(id)); setView("post");
    // Where the post was opened from names the back button.
    const from = view === "feed" ? "Feed" : view === "tag" ? `#${arg}` : view === "activity" ? "Activity"
      : view === "user" ? (authed && arg === username ? "My blog" : blogs[arg]?.name || `@${arg}`) : null;
    pushPath(`/p/${id}${comment ? `#c-${comment}` : comments ? "#comments" : ""}`, from ? { from } : {}); window.scrollTo(0, 0);
  };
  const menuGo = (id, opts) => { setMenuPost(null); setStory(null); openPost(id, opts); };
  const openUser = (h) => {
    if (authed && h === username) { goProfile(); return; }
    setStory(null); setArg(h); setView("user"); pushPath(`/u/${h}`); window.scrollTo(0, 0);
  };
  const openTag = (t) => { setStory(null); setArg(t); setView("tag"); pushPath(tagPath(t)); window.scrollTo(0, 0); };
  const goSettings = () => { setStory(null); setArg(null); setView("settings"); pushPath("/settings"); window.scrollTo(0, 0); };
  const goActivity = () => { setStory(null); setArg(null); setView("activity"); pushPath("/activity"); window.scrollTo(0, 0); };
  const followsYou = (h) => followers.has(h) || Boolean(person(h)?.followsYou);
  const toggleFollow = async (h) => {
    if (!authed) { gate("follow people"); return; }
    if (followBusy.has(h)) return; // the last click is still saving
    const was = following.has(h);
    const set = (on) => setFollowing((prev) => { const n = new Set(prev); on ? n.add(h) : n.delete(h); return n; });
    const busy = (on) => setFollowBusy((prev) => { const n = new Set(prev); on ? n.add(h) : n.delete(h); return n; });
    set(!was);
    if (db && !person(h)) {
      busy(true);
      try { await setFollow(uid, h, !was); }
      catch (e) { console.error("Couldn't change follow", e); set(was); setToast(errorText(e, was ? "unfollow" : "follow")); return; }
      finally { busy(false); }
      // Friends posts appear or go with the friendship: reload their blog in place (the feed and
      // tag pages reload when opened). Unfollowing drops their friends posts from what's cached now.
      if (was) {
        const keep = (p) => !(p.handle === h && visOf(p) === "friends");
        const lists = (m) => Object.fromEntries(Object.entries(m).map(([k, l]) => [k, l.filter(keep)]));
        setPosts((l) => l.filter(keep)); setTagPosts(lists);
        setOnePosts((m) => Object.fromEntries(Object.entries(m).map(([k, p]) => [k, p && !keep(p) ? null : p])));
      }
      fetchUserPosts(h, uid).then((list) => setUserPosts((m) => ({ ...m, [h]: list })), (e) => console.error("Couldn't reload posts", e));
    }
    logAction(was ? "user.unfollow" : "user.follow", { handle: h });
    setToast(was ? `Unfollowed @${h}` : followsYou(h) ? `You and @${h} are now friends` : `Following @${h}`);
  };
  const toggleSub = async (t) => {
    if (!authed) { gate("subscribe to tags"); return; }
    const was = subs.has(t);
    const set = (on) => setSubs((prev) => { const n = new Set(prev); on ? n.add(t) : n.delete(t); return n; });
    set(!was);
    if (db) {
      try { await setTagSub(uid, t, !was); }
      catch (e) { console.error("Subscribe failed", e); set(was); setToast(errorText(e, was ? "unsubscribe" : "subscribe")); return; }
    }
    logAction(was ? "tag.unsubscribe" : "tag.subscribe", { tag: t });
    setToast(was ? `Unsubscribed from #${t}` : `Subscribed to #${t}. It's now a filter on your feed.`);
  };
  const likesOf = (p) => likeCounts[p.id] ?? p.likes;
  const toggleLike = async (post) => {
    const was = likedPosts.has(post.id);
    const set = (on) => {
      setLikedPosts((prev) => { const n = new Set(prev); on ? n.add(post.id) : n.delete(post.id); return n; });
      setLikeCounts((m) => ({ ...m, [post.id]: Math.max(0, (m[post.id] ?? post.likes) + (on ? 1 : -1)) }));
    };
    set(!was);
    if (db && isUuid(post.id)) {
      try { await likePost(uid, post.id, !was); }
      catch (e) { console.error("Like failed", e); set(was); setToast(errorText(e, was ? "unlike this post" : "like this post")); return; }
    }
    logAction(was ? "post.unlike" : "post.like", { post_id: post.id });
  };
  // Loaded comments are counted directly; otherwise real posts use post_stats.
  const countOf = (p) => (comments[p.id] ? comments[p.id].filter((c) => !c.deleted).length : p.comments ?? 0);
  const commentApi = (postId) => (db && isUuid(postId) ? {
    add: (text, parent) => addComment(uid, postId, text, parent),
    edit: (id, text) => editComment(id, text, postId),
    remove: deleteComment,
    like: (id, on) => likeComment(uid, id, on, postId),
  } : null);
  const toggleSave = (post) => {
    const was = saved.has(post.id);
    logAction(was ? "post.unsave" : "post.save", { post_id: post.id });
    setSaved((prev) => { const n = new Set(prev); was ? n.delete(post.id) : n.add(post.id); return n; });
    setToast(was ? "Removed from saved" : "Saved");
  };
  const updateComments = (id) => (fn) => setComments((m) => ({ ...m, [id]: fn(m[id] || []) }));
  const share = async (post) => {
    if (visOf(post) === "private") { setToast("Only you can see this post. Change its visibility to share it."); return; }
    const handle = post.mine && username ? username : post.handle;
    const url = postUrl(handle, post.id);
    if (navigator.share) {
      try { await navigator.share({ title: post.title || `@${handle} on strayblog`, url }); return; }
      catch (e) { if (e && e.name === "AbortError") return; }
    }
    try { await navigator.clipboard.writeText(url); setToast("Link copied"); }
    catch { setToast(url); }
  };
  // A post can be in the feed, a blog, a tag page and on its own; changes reach all of them.
  const patchPost = (id, fn) => {
    const list = (l) => l.map((p) => (p.id === id ? fn(p) : p));
    const lists = (m) => Object.fromEntries(Object.entries(m).map(([k, l]) => [k, list(l)]));
    setPosts(list); setUserPosts(lists); setTagPosts(lists);
    setOnePosts((m) => (m[id] ? { ...m, [id]: fn(m[id]) } : m));
  };
  const forgetPost = (id) => {
    const list = (l) => l.filter((p) => p.id !== id);
    const lists = (m) => Object.fromEntries(Object.entries(m).map(([k, l]) => [k, list(l)]));
    setPosts(list); setUserPosts(lists); setTagPosts(lists);
    setOnePosts((m) => (id in m ? { ...m, [id]: null } : m));
  };
  // Throws on failure, so the editor stays open with the error.
  const editPost = async (post, patch) => {
    if (supabase && isUuid(post.id)) await updatePost(post.id, patch);
    logAction("post.edit", { post_id: post.id, ...(patch.visibility ? { visibility: patch.visibility } : {}) });
    // Only the words make a post "edited" (updated_at follows title, content and caption).
    const worded = ["title", "body", "caption"].some((k) => k in patch && (patch[k] || "") !== (post[k] || ""));
    patchPost(post.id, (p) => ({ ...p, ...patch, edited: p.edited || worded }));
    setToast(worded || !patch.visibility ? "Post updated" : VIS_TOAST[patch.visibility]);
  };
  // From the post menu. Returns true when saved.
  const setVisibility = async (post, visibility) => {
    try { if (supabase && isUuid(post.id)) await updatePost(post.id, { visibility }); }
    catch (e) { console.error("Couldn't change visibility", e); setToast(errorText(e, "change who can see this post")); return false; }
    logAction("post.visibility", { post_id: post.id, visibility });
    patchPost(post.id, (p) => ({ ...p, visibility }));
    setStoryPosts((l) => l.map((p) => (p.id === post.id ? { ...p, visibility } : p)));
    setToast(VIS_TOAST[visibility]);
    return true;
  };
  // Real posts go through the API; seed and local-only posts are just removed. Returns true when deleted.
  const removePost = async (post) => {
    if (supabase && (post.remote || typeof post.id === "string")) {
      try { await deletePost(post.id); }
      catch (e) { console.error("Delete failed", e); setToast(errorText(e, "delete this post")); return false; }
    }
    logAction("post.delete", { post_id: post.id, format: post.format });
    forgetPost(post.id);
    // Back to where the post was opened from (a blog grid, say), or the feed on a fresh load.
    if (view === "post") (canGoBack() ? window.history.back() : goFeed());
    setToast("Post deleted");
    return true;
  };

  // Waits for optimization, then uploads through the media API. Logs how long each phase took.
  const uploadPost = async (p, jobs, items, { draftId, draftSaved }) => {
    const settle = (ok) => {
      setUploadingDrafts((prev) => { const n = new Set(prev); n.delete(draftId); return n; });
      if (ok) dropDraft(draftId).catch((e) => console.error("Couldn't delete draft", e));
    };
    const drop = (msg) => {
      items.forEach((it) => URL.revokeObjectURL(it.src));
      setPosts((ps) => ps.filter((x) => x.id !== p.id));
      settle(false);
      setToast(draftSaved ? `${msg} Your post is in your drafts.` : msg);
    };
    setToast(dev ? "Optimizing media" : "Uploading");
    const t0 = performance.now();
    let results;
    try { results = await Promise.all(jobs.map((j) => j.promise)); }
    catch (e) { drop(dev ? `Couldn't optimize a file: ${e.message}` : `Couldn't upload: ${e.brief || "a file couldn't be processed."}`); return; }
    const t1 = performance.now();
    let id = p.id;
    if (supabase) {
      setToast("Uploading");
      try {
        ({ post_id: id } = await publishMediaPost({
          type: toDbType(p.format), title: p.title, caption: p.caption || null, visibility: visOf(p), items: results,
          content: p.format === "text" ? p.body : null,
          onProgress: ({ done, total }) => { if (total > 1) setToast(`Uploading ${done} of ${total}`); },
        }));
      } catch (e) { console.error("Upload failed", e); logAction("post.create_failed", { format: p.format, code: e.code, error: e.message }); drop(errorText(e, "publish")); return; }
    }
    const t2 = performance.now();
    const bytes = results.reduce((n, r) => n + r.size + (r.preview?.size || 0), 0);
    console.info(`[publish] ${p.format}, ${results.length} file(s), ${(bytes / 1e6).toFixed(2)} MB: optimize wait ${Math.round(t1 - t0)} ms, upload ${Math.round(t2 - t1)} ms, total ${Math.round(t2 - t0)} ms`);
    const done = items.map((it, i) => {
      const r = results[i];
      URL.revokeObjectURL(it.src);
      return { seq: it.seq, type: it.type, src: URL.createObjectURL(r.file), ...(it.type === "video" ? { poster: URL.createObjectURL(r.preview) } : {}), media: r };
    });
    logAction("post.create", { post_id: id, format: p.format, files: results.length, bytes, ms: Math.round(t2 - t0) });
    setPosts((ps) => ps.map((x) => (x.id === p.id ? { ...x, id, items: done, status: "posted" } : x)));
    settle(true);
    setToast(dev
      ? `Published · ${(bytes / 1e6).toFixed(1)} MB · optimize ${((t1 - t0) / 1000).toFixed(1)}s, upload ${((t2 - t1) / 1000).toFixed(1)}s`
      : visOf(p) === "public" ? "Published" : `Published. ${VIS[visOf(p)].hint}`);
  };
  // On a post page the post fetched on its own wins: it is the freshest. null there means it is gone.
  const feedMatch = view === "post" ? posts.find((p) => String(p.id) === postId && p.status !== "pending_upload") || null : null;
  const current = view !== "post" ? null
    : onePosts[postId] || (onePosts[postId] === null && feedMatch?.remote ? null : feedMatch);

  // The feed and tag pages list public and friends posts, your own too; the rest are on your profile.
  const groups = groupByDay(posts.filter(listed));
  const live = posts.filter((p) => p.status !== "pending_upload");
  const handleOf = (p) => (p.mine && username ? username : p.handle);
  const entry = (p) => ({ post: p, username, canAct: authed, onGate: gate, commentCount: countOf(p),
    liked: likedPosts.has(p.id), likes: likesOf(p), onLike: toggleLike, onOpen: openPost,
    onShare: share, saved: saved.has(p.id), onSave: toggleSave, onDelete: removePost, onEdit: editPost });
  const friends = [...following].filter(followsYou).sort();
  const showActivity = authed;

  // A page's real posts come from its own query; seed and just-written posts are added when they match.
  const withLocal = (remote, match, from = live) => {
    const local = from.filter((p) => !p.remote && match(p) && !(remote || []).some((q) => q.id === p.id));
    return remote ? [...local, ...remote].sort((a, b) => b.createdAt - a.createdAt) : from.filter(match);
  };
  const tagPagePosts = view === "tag" ? withLocal(tagPosts[arg], (p) => listed(p) && postTags(p).includes(arg)) : [];
  // Your own blog also shows your posts that are still uploading.
  const theirs = view === "user" ? withLocal(userPosts[arg], (p) => handleOf(p) === arg, authed && arg === username ? posts : live) : [];
  const shownDrafts = drafts.filter((d) => !uploadingDrafts.has(d.id));
  const activeTag = authed && feedTag && subs.has(feedTag) ? feedTag : null;
  const feedTagPosts = activeTag ? withLocal(tagPosts[activeTag], (p) => listed(p) && postTags(p).includes(activeTag)) : [];
  const author = current ? handleOf(current) : null;
  const authorPosts = author ? withLocal(userPosts[author], (p) => handleOf(p) === author) : [];
  const at = current ? authorPosts.findIndex((p) => String(p.id) === String(current.id)) : -1;
  const newer = at > 0 ? authorPosts[at - 1] : null;
  const older = at >= 0 ? authorPosts[at + 1] || null : null;
  const followButton = (h) => (authed && h !== username && (person(h) || (h in blogs && blogs[h] !== null)) ? (
    <button type="button" className="dp-follow" aria-pressed={following.has(h)} aria-busy={followBusy.has(h)} disabled={followBusy.has(h)} onClick={() => toggleFollow(h)}>
      {following.has(h) ? "Following" : followsYou(h) ? "Follow back" : "Follow"}
    </button>
  ) : null);
  // Loading means waiting on the page's own query. Pages seen before show what they had while they refresh.
  const pageLoading = (authed || guest) && Boolean(supabase) && (
    view === "post" ? !current && isUuid(postId) && !(postId in onePosts)
      : view === "user" ? !(arg in blogs) || !(arg in userPosts)
      : view === "tag" ? !(arg in tagPosts)
      : (view === "settings" || view === "activity") && authed ? false
      : !feedReady);
  const nav = { openUser, openTag };
  const blog = (ownBlog && blogDraft) || (blogHandle && blogs[blogHandle]) || DEFAULT_BLOG;
  const onBlog = Boolean(blogHandle) && !pageLoading;
  // Blog and posts loaded under the old handle move to the new one; the address follows.
  const renameHandle = async (next) => {
    const prev = username;
    const err = await changeUsername(next);
    if (err) { if (!["23505", "PT429"].includes(String(err.code))) console.error("Couldn't change handle", err); return err; }
    setUsername(next);
    setBlogs((m) => ({ ...m, [next]: m[prev] }));
    setUserPosts((m) => ({ ...m, [next]: m[prev] }));
    if (view === "user" && arg === prev) {
      setArg(next);
      try { window.history.replaceState(window.history.state, "", `/u/${next}`); } catch { /* sandboxed preview */ }
    }
    setToast(`Your handle is now @${next}`);
    return null;
  };

  const saveOwnBlog = async (d) => {
    // Pretend sign-in has no real session, so the database would refuse the write: keep it in memory.
    const stored = db ? await saveBlog(uid, d) : { ...d, name: d.name.trim() || null, description: d.description.trim() || null };
    setBlogs((m) => ({ ...m, [username]: stored }));
    setToast("Blog settings saved");
  };

  return (
    <Nav.Provider value={nav}>
    <Shell theme={theme} look={look} palette={onBlog ? blog.palette : undefined} effect={onBlog ? blog.effect : "none"}>
      <header className="dp-top">
        <div className="dp-top-in">
          {/* On a blog page the wordmark is the blog's name and goes to the top of that blog; Feed is in the nav. */}
          {onBlog
            ? <button type="button" className="dp-wordmark" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>{blog.name || `@${blogHandle}`}</button>
            : <button type="button" className="dp-wordmark" onClick={goFeed}>strayblog</button>}
          <div className="dp-right">
            <nav className="dp-nav" aria-label="Main">
              <button type="button" className="dp-link" aria-current={view === "feed" ? "page" : undefined} onClick={goFeed}>Feed</button>
              <button type="button" className="dp-link" onClick={write}>Write</button>
              {showActivity && <button type="button" className="dp-link" aria-current={view === "activity" ? "page" : undefined} aria-label={unread ? "Activity, new" : undefined} onClick={goActivity}>
                Activity{unread && <span className="dp-dot dp-nav-dot" aria-hidden="true" />}
              </button>}
              {authed
                ? <button type="button" className="dp-link" aria-current={ownBlog ? "page" : undefined} onClick={goProfile}>My blog</button>
                : <button type="button" className="dp-link" onClick={goLogin}>Sign in</button>}
            </nav>
            <Controls theme={theme} setTheme={setTheme} look={look} setLook={setLook} lockedPalette={onBlog ? blog.palette : null} />
          </div>
        </div>
      </header>

      <main className="dp-wrap" aria-busy={pageLoading}>
        {pageLoading ? (
          <div className="dp-row"><div className="dp-main dp-loading"><Spinner label="Loading" /></div></div>
        ) : view === "post" ? (
          <div className="dp-row">
            <div className="dp-main">
              {current && !canGoBack() ? (
                <button type="button" className="dp-back" onClick={() => openUser(author)}>
                  <ArrowLeft size={16} />{blogs[author]?.name || `@${author}`}
                </button>
              ) : current ? (
                <button type="button" className="dp-back" onClick={() => window.history.back()}>
                  <ArrowLeft size={16} />{window.history.state?.from || "Back"}
                </button>
              ) : (
                <button type="button" className="dp-back" onClick={() => (canGoBack() ? window.history.back() : goFeed())}>
                  <ArrowLeft size={16} />{canGoBack() ? "Back" : "Feed"}
                </button>
              )}
              {current ? (
                <>
                  <PostEntry key={current.id} detail startEditing={editOnOpen === String(current.id)} post={current} username={username} canAct={authed} onGate={gate}
                    commentCount={countOf(current)} liked={likedPosts.has(current.id)} likes={likesOf(current)} onLike={toggleLike}
                    onOpen={openPost} onShare={share}
                    saved={saved.has(current.id)} onSave={toggleSave} onDelete={removePost} onEdit={editPost}
                    onEditingChange={setEditingDetail} />
                  {!editingDetail && <>
                    <AuthorCard handle={author} blog={blogs[author]} follow={followButton(author)} />
                    <PrevNext newer={newer} older={older} handle={author} onOpen={openPost} />
                    <Comments list={comments[current.id] || []} loaded={Boolean(comments[current.id])} update={updateComments(current.id)} api={commentApi(current.id)}
                      username={username} canAct={authed} onGate={gate} onSignIn={goLogin}
                      onError={(e, action) => setToast(errorText(e, action))} />
                  </>}
                </>
              ) : (
                <p className="dp-empty">This post isn't available. It may have been deleted.</p>
              )}
            </div>
          </div>
        ) : view === "user" && !(authed && arg === username) ? (
          <Profile own={false} username={arg} posts={theirs} blog={blog} exists={blogs[arg] !== null} entry={entry}
            badge={authed && following.has(arg) && followsYou(arg) ? "Friends" : authed && followsYou(arg) ? "Follows you" : null}
            follow={followButton(arg)}
            onOpen={(i) => { setStoryPosts(theirs); setStory(i); }} onMenu={setMenuPost} />
        ) : view === "tag" ? (
          <TagPage tag={arg} posts={tagPagePosts}
            subscribed={subs.has(arg)} onSubscribe={() => toggleSub(arg)} entry={entry} />
        ) : view === "settings" && authed ? (
          <SettingsPage uid={uid} username={username} onDeleteAccount={removeAccount} autoplay={autoplay} setAutoplay={setAutoplay} onLogout={logout} onBack={goProfile}
            handleField={<HandleField username={username} changedAt={profile?.username_changed_at} isTaken={isUsernameTaken} onRename={renameHandle} />}
            subs={subs} count={(t) => (tagCounts[t] ?? 0) + live.filter((p) => !p.remote && postTags(p).includes(t)).length} onUnsubscribe={toggleSub}
            onError={(e, action) => setToast(errorText(e, action))} />
        ) : view === "activity" && authed ? (
          <Activity key={uid} uid={uid} db={db} unread={unread} onRead={markRead}
            onOpenPost={(id, comment) => openPost(id, { comment })}
            onError={(e, action) => setToast(errorText(e, action))} />
        ) : view === "feed" || !authed ? (
          <>
            {guest && (
              <div className="dp-row">
                <p className="dp-main dp-note">
                  You're reading as a guest. <button type="button" className="dp-textlink" onClick={goLogin}>Sign in</button> to post or like.
                </p>
              </div>
            )}
            {authed && subs.size > 0 && (
              <div className="dp-row">
                <div className="dp-main"><FeedTopics subs={subs} value={activeTag} onChange={setFeedTag} /></div>
              </div>
            )}
            {activeTag ? (
              supabase && !(activeTag in tagPosts)
                ? <div className="dp-row"><div className="dp-main dp-loading"><Spinner label="Loading" /></div></div>
                : <DayFeed posts={feedTagPosts} entry={entry} empty={`No posts with #${activeTag} yet.`} />
            ) : (<>
              {groups.map((g) => (
                <section className="dp-day" key={g.key}>
                  <div className="dp-daylabel"><b>{g.label.main}</b><span>{g.label.sub}</span></div>
                  <div className="dp-posts">
                    {g.posts.map((p) => <PostEntry key={p.id} {...entry(p)} />)}
                  </div>
                </section>
              ))}
              {groups.length === 0 && (
                <div className="dp-row"><p className="dp-main dp-empty">No posts yet.</p></div>
              )}
            </>)}
          </>
        ) : (
          <Profile username={username} posts={theirs} blog={blog} entry={entry} onPreview={setBlogDraft} onSaveBlog={saveOwnBlog}
            onOpen={(i) => { setStoryPosts(theirs); setStory(i); }} onMenu={setMenuPost} onSettings={goSettings} onWrite={write}
            friends={friends}
            postCountOf={(h) => live.filter((p) => handleOf(p) === h).length} />
        )}
      </main>

      <nav className="dp-bottom" aria-label="Main">
        {authed
          ? <button type="button" aria-current={ownBlog ? "page" : undefined} onClick={goProfile}>My blog</button>
          : <button type="button" onClick={goLogin}>Sign in</button>}
        <button type="button" onClick={write}>Write</button>
        {showActivity && <button type="button" className="dp-nav-act" aria-current={view === "activity" ? "page" : undefined} aria-label={unread ? "Activity, new" : undefined} onClick={goActivity}>
          Activity{unread && <span className="dp-dot dp-nav-dot" aria-hidden="true" />}
        </button>}
        <button type="button" aria-current={view === "feed" ? "page" : undefined} onClick={goFeed}>Feed</button>
      </nav>

      {composing && (
        <Composer key={composing.draft?.id || "new"} quota={quota} draft={composing.draft} drafts={shownDrafts}
          onSaveDraft={saveDraft} onDropDraft={dropDraft} onOpenDraft={(d) => setComposing({ draft: d })}
          onDeleteDraft={(d) => dropDraft(d.id).then(() => setToast("Draft deleted"), (e) => { console.error("Couldn't delete draft", e); setToast("Couldn't delete the draft. Try again."); })}
          onClose={(result) => { setComposing(false); if (result === "saved") setToast("Saved to drafts"); }}
          onPublish={async (p, draftInfo) => {
            // You land on your blog, where the post is, whoever can see it.
            const close = () => {
              setComposing(false);
              if (!ownBlog) { setView("user"); setArg(username); pushPath(`/u/${username}`); }
              window.scrollTo(0, 0);
            };
            if (p.format === "text" && !p.items.length) {
              let saved = {};
              if (supabase) {
                try { saved = await createTextPost(uid, { title: p.title, body: p.body, visibility: visOf(p) }); }
                catch (e) { console.error("Publish failed", e); setToast(errorText(e, "publish")); return false; }
              }
              dropDraft(draftInfo.draftId).catch((e) => console.error("Couldn't delete draft", e));
              logAction("post.create", { post_id: saved.id ?? p.id, format: "text" });
              setPosts((ps) => [{ ...p, ...saved, items: [], status: "posted" }, ...ps]);
              setQuota((q) => (q ? { ...q, used: q.used + 1, remaining: Math.max(0, q.remaining - 1) } : q));
              close(); setToast(visOf(p) === "public" ? "Published" : `Published. ${VIS[visOf(p)].hint}`);
              return;
            }
            const jobs = p.items.map((it) => it.job);
            const items = p.items.map(({ job, ...it }) => it);
            setPosts((ps) => [{ ...p, items, status: "pending_upload" }, ...ps]);
            setQuota((q) => (q ? { ...q, used: q.used + 1, remaining: Math.max(0, q.remaining - 1) } : q));
            setUploadingDrafts((prev) => new Set(prev).add(draftInfo.draftId));
            close();
            uploadPost(p, jobs, items, draftInfo);
          }} />
      )}
      {story !== null && storyPosts[story] && (
        <StoryViewer posts={storyPosts} index={story} setIndex={setStory} onClose={() => setStory(null)}
          onMenu={setMenuPost} paused={menuPost !== null}
          username={handleOf(storyPosts[story])} autoplay={autoplay} setAutoplay={setAutoplay} sound={sound} setSound={setSound} />
      )}
      {menuPost && (
        <PostMenu post={menuPost} own={authed && menuPost.mine} onClose={() => setMenuPost(null)}
          onOpen={(id) => menuGo(id)} onEdit={(id) => menuGo(id, { edit: true })} onShare={share}
          onDelete={async (p) => { const ok = await removePost(p); if (ok) setStory(null); return ok; }}
          onVisibility={setVisibility} />
      )}
      {gateMsg && <GateDialog action={gateMsg} onSignIn={goLogin} onClose={() => setGateMsg(null)} />}
      {toast && <div className="dp-toast" role="status">{toast}</div>}
    </Shell>
    </Nav.Provider>
  );
}
