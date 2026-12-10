import React, { useEffect, useState } from "react";
import { CSS, VideoTab } from "./VideoTest.jsx";
import { ImageTab } from "./ImageTest.jsx";

const TABS = [
  { id: "video", label: "Video", Tab: VideoTab },
  { id: "images", label: "Images", Tab: ImageTab },
];
const fromHash = () => (TABS.some((t) => `#${t.id}` === window.location.hash) ? window.location.hash.slice(1) : "video");

export default function TestPage() {
  const [tab, setTab] = useState(fromHash);

  useEffect(() => {
    const onHash = () => setTab(fromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => { document.title = "Media compression test · strayblog"; }, []);

  const select = (id) => { history.replaceState(null, "", `#${id}`); setTab(id); };

  return (
    <div className="ct">
      <style>{CSS}</style>
      <div className="ct-wrap">
        <a className="ct-back" href="/">← strayblog</a>
        <h1 style={{ marginTop: 12 }}>Media compression test</h1>
        <p className="ct-note">Dev only: this page is only served by the dev server, never in builds. Methods marked Integrated are what the composer uses; the rest were tested and not integrated.</p>
        <div className="ct-tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => select(t.id)}>{t.label}</button>
          ))}
        </div>
        {TABS.map(({ id, Tab }) => (
          <div key={id} role="tabpanel" hidden={tab !== id}><Tab /></div>
        ))}
      </div>
    </div>
  );
}
