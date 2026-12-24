"use client";

import { useEffect, useRef, useState } from "react";
import type { TenantGalleryItem } from "@/lib/domain/tenant";

export function GalleryLightbox({ items }: { items: TenantGalleryItem[] }) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (activeIndex !== null && !dlg.open) {
      dlg.showModal();
    } else if (activeIndex === null && dlg.open) {
      dlg.close();
    }
  }, [activeIndex]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (activeIndex === null) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        setActiveIndex((prev) =>
          prev === null ? null : (prev + 1) % items.length
        );
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setActiveIndex((prev) =>
          prev === null ? null : (prev - 1 + items.length) % items.length
        );
      } else if (e.key === "Escape") {
        e.preventDefault();
        setActiveIndex(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, items.length]);

  const groups: { name: string; note: string; items: { item: TenantGalleryItem; idx: number }[] }[] = [];
  items.forEach((item, idx) => {
    let g = groups.find((x) => x.name === item.group);
    if (!g) {
      g = { name: item.group, note: item.groupNote, items: [] };
      groups.push(g);
    }
    g.items.push({ item, idx });
  });

  const active = activeIndex !== null ? items[activeIndex] : null;

  return (
    <>
      {groups.map((group, gi) => (
        <div key={group.name} style={gi > 0 ? { marginTop: 44 } : undefined}>
          <div className="gallery-meta">
            <div className="mono-tag">{group.name}</div>
            <div className="note">{group.note}</div>
          </div>
          <div className="gallery-grid">
            {group.items.map(({ item, idx }) => (
              <figure key={item.srcFull} className="shot">
                <button
                  type="button"
                  className="shot-link"
                  onClick={() => setActiveIndex(idx)}
                  aria-label={`Expand ${item.captionTitle}`}
                >
                  <picture>
                    <source type="image/webp" srcSet={`${item.src800} 800w, ${item.srcFull} ${item.width}w`} />
                    <img
                      src={item.srcJpg}
                      alt={item.alt}
                      width={item.width}
                      height={item.height}
                      style={item.objectPosition ? { objectPosition: item.objectPosition } : undefined}
                      loading="lazy"
                    />
                  </picture>
                </button>
                <figcaption>
                  <b>{item.captionTitle}</b>
                  {item.captionBody}
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      ))}

      <dialog
        ref={dialogRef}
        className="lightbox"
        aria-label="Event photo viewer"
        onClick={(e) => {
          if (e.target === dialogRef.current) setActiveIndex(null);
        }}
        onClose={() => setActiveIndex(null)}
      >
        {active && (
          <>
            <div className="lb-bar">
              <span className="lb-count">
                {(activeIndex ?? 0) + 1} / {items.length}
              </span>
              <button
                type="button"
                className="lb-btn lb-close"
                onClick={() => setActiveIndex(null)}
              >
                Close
              </button>
            </div>
            <div className="lb-stage">
              <button
                type="button"
                className="lb-btn lb-nav lb-prev"
                aria-label="Previous photo"
                onClick={() =>
                  setActiveIndex((prev) =>
                    prev === null ? null : (prev - 1 + items.length) % items.length
                  )
                }
              >
                &#8592;
              </button>
              <img src={active.srcFull} alt={active.alt} />
              <button
                type="button"
                className="lb-btn lb-nav lb-next"
                aria-label="Next photo"
                onClick={() =>
                  setActiveIndex((prev) =>
                    prev === null ? null : (prev + 1) % items.length
                  )
                }
              >
                &#8594;
              </button>
            </div>
            <p className="lb-caption">
              <b>{active.captionTitle}</b>
              {active.captionBody}
            </p>
          </>
        )}
      </dialog>
    </>
  );
}
