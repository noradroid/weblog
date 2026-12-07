import React from "react";

// Animations a blog can play behind its posts. Pure CSS: each particle is one element that moves
// with transform only. Hidden for visitors who ask their system for reduced motion.
// n: how many, size: px, secs: time to cross the screen (both as [min, max]).
export const EFFECTS = [
  { id: "none",   name: "None",          icon: "🚫" },
  { id: "snow",   name: "Snow",          icon: "❄️", n: 45, size: [10, 24], secs: [9, 18], glyphs: ["❅", "❆", "•"] },
  { id: "rain",   name: "Rain",          icon: "🌧️", n: 70, size: [14, 30], secs: [0.7, 1.3] },
  { id: "fire",   name: "Fire",          icon: "🔥", n: 50, size: [5, 14], secs: [3, 7] },
  { id: "sunny",  name: "Sunny",         icon: "☀️" },
  { id: "leaves", name: "Autumn leaves", icon: "🍂", n: 22, size: [18, 32], secs: [10, 18], glyphs: ["🍁", "🍂"] },
  { id: "food",   name: "Food",          icon: "🍜", n: 20, size: [22, 34], secs: [12, 22], glyphs: ["🍜", "🍕", "🍣", "🍔", "🌮", "🥟", "🍙", "🍓"] },
  { id: "cakes",  name: "Cakes",         icon: "🍰", n: 20, size: [22, 34], secs: [12, 22], glyphs: ["🍰", "🎂", "🧁", "🍩", "🍪"] },
];

export const EFFECTS_CSS = `
/* Negative z-index inside an isolated parent: above its background, below everything in it. */
.dp,.dp-sheet{isolation:isolate}
.dp-fx{position:fixed;inset:0;z-index:-1;overflow:hidden;pointer-events:none;user-select:none}
.dp-fx i{position:absolute;top:0;left:var(--x);font-style:normal;font-size:var(--size);line-height:1;will-change:transform;animation:dp-fall var(--secs) linear var(--delay) infinite}
@keyframes dp-fall{from{transform:translate3d(0,-10vh,0) rotate(0)}50%{transform:translate3d(var(--drift),50vh,0) rotate(calc(var(--turn)/2))}to{transform:translate3d(0,110vh,0) rotate(var(--turn))}}
.dp-fx[data-fx="snow"] i{color:#7fa9cc;opacity:.7}
.dp[data-theme="dark"] .dp-fx[data-fx="snow"] i{color:#fff;opacity:.5}
.dp-fx:is([data-fx="leaves"],[data-fx="food"],[data-fx="cakes"]) i{opacity:.6}
.dp-fx[data-fx="rain"] i{width:1.5px;height:var(--size);border-radius:1px;background:linear-gradient(transparent,#5b8db8);opacity:.6;animation-name:dp-rain}
@keyframes dp-rain{from{transform:translate3d(4vh,-10vh,0) rotate(4deg)}to{transform:translate3d(-4vh,110vh,0) rotate(4deg)}}
.dp-fx[data-fx="fire"]::before{content:"";position:absolute;inset:55% -10% -10%;background:radial-gradient(ellipse at 50% 100%,rgba(255,90,20,.5),rgba(255,160,40,.22) 45%,transparent 72%);transform-origin:50% 100%;animation:dp-flicker 2.6s ease-in-out infinite alternate}
.dp-fx[data-fx="fire"] i{width:var(--size);height:calc(var(--size)*1.4);border-radius:50% 50% 50% 50%/65% 65% 35% 35%;background:radial-gradient(circle at 50% 75%,#ffd34d,#ff7a1a 55%,#e8401c);animation-name:dp-rise}
@keyframes dp-rise{from{transform:translate3d(0,104vh,0) scale(1);opacity:.85}to{transform:translate3d(var(--drift),30vh,0) scale(.15);opacity:0}}
@keyframes dp-flicker{0%{transform:scaleY(.9);opacity:.75}40%{transform:scaleY(1.04);opacity:1}70%{transform:scaleY(.95);opacity:.85}100%{transform:scaleY(1.1);opacity:1}}
.dp-fx[data-fx="sunny"]::before{content:"";position:absolute;top:-90vmax;right:-90vmax;width:180vmax;height:180vmax;border-radius:50%;background:repeating-conic-gradient(rgba(255,190,40,.26) 0 7deg,transparent 12deg 19deg,rgba(255,190,40,.26) 24deg);-webkit-mask:radial-gradient(closest-side,#000 10%,transparent 85%);mask:radial-gradient(closest-side,#000 10%,transparent 85%);animation:dp-rays 90s linear infinite}
.dp-fx[data-fx="sunny"]::after{content:"";position:absolute;top:-45vmin;right:-45vmin;width:120vmin;height:120vmin;border-radius:50%;background:radial-gradient(closest-side,rgba(255,205,70,.65),rgba(255,205,70,.2) 55%,transparent);animation:dp-glow 6s ease-in-out infinite alternate}
@keyframes dp-rays{to{transform:rotate(360deg)}}
@keyframes dp-glow{from{transform:scale(.94)}to{transform:scale(1.06)}}
/* Day labels are sticky on a solid strip, which would cut across the effect. */
.dp:has(>.dp-fx) .dp-daylabel{position:static;background:none}
@media (prefers-reduced-motion:reduce){.dp-fx{display:none}}
`;

// Scattered but fixed, so a re-render never moves a particle.
const rand = (i, k) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };
const between = ([a, b], r) => a + (b - a) * r;

export const BlogEffect = React.memo(function BlogEffect({ id }) {
  const fx = EFFECTS.find((e) => e.id === id);
  if (!fx || fx.id === "none") return null;
  return (
    <div className="dp-fx" data-fx={fx.id} aria-hidden="true">
      {Array.from({ length: fx.n || 0 }, (_, i) => {
        const secs = between(fx.secs, rand(i, 1));
        return (
          <i key={i} style={{
            "--x": `${rand(i, 2) * 100}%`,
            "--size": `${between(fx.size, rand(i, 3))}px`,
            "--secs": `${secs}s`,
            "--delay": `${-rand(i, 4) * secs}s`, // negative, so the screen starts full
            "--drift": `${between([-60, 60], rand(i, 5))}px`,
            "--turn": `${between([-360, 360], rand(i, 6))}deg`,
          }}>{fx.glyphs && fx.glyphs[i % fx.glyphs.length]}</i>
        );
      })}
    </div>
  );
});
