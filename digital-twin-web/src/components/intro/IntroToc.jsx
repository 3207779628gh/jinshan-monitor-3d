import * as React from "react";
import { INTRO_SECTIONS } from "../../data/introContent";

/** Intro page table of contents with scroll-spy. */
export function IntroToc() {
  const [activeId, setActiveId] = React.useState(INTRO_SECTIONS[0].id);

  React.useEffect(() => {
    const sections = INTRO_SECTIONS.map((section) => document.getElementById(section.id)).filter(
      (element) => element !== null,
    );
    if (sections.length === 0) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const topEntry = entries
          .filter((entry) => entry.isIntersecting)
          .sort(
            (entryA, entryB) => entryA.boundingClientRect.top - entryB.boundingClientRect.top,
          )[0];

        if (topEntry) {
          setActiveId(topEntry.target.id);
        }
      },
      {
        rootMargin: "-84px 0px -55% 0px",
        threshold: 0,
      },
    );

    sections.forEach((element) => observer.observe(element));

    return () => observer.disconnect();
  }, []);

  return (
    <nav aria-label="章节导航" className="sticky top-[84px] hidden lg:block">
      <p className="mb-3 text-[10px] tracking-[0.16em] text-[var(--kd-color-text-secondary)]">
        CONTENTS
      </p>
      <ol className="space-y-0.5">
        {INTRO_SECTIONS.map((section) => {
          const isActive = activeId === section.id;
          return (
            <li key={section.id}>
              {
                <button
                  type="button"
                  onClick={() =>
                    document.getElementById(section.id)?.scrollIntoView({
                      behavior: "smooth",
                      block: "start",
                    })
                  }
                  aria-current={isActive ? "true" : undefined}
                  className={`flex w-full cursor-pointer items-center gap-2 rounded-[var(--kd-border-radius-small)] px-2 py-1.5 text-left text-[12px] transition-colors duration-150 ${
                    isActive
                      ? "bg-[var(--dt-accent-dim)] text-[var(--kd-color-text-brand)]"
                      : "text-[var(--kd-color-text-secondary)] hover:bg-[var(--kd-color-state-hover)] hover:text-[var(--kd-color-text-primary)]"
                  }`}
                >
                  <span className="text-[11px] tabular-nums opacity-70">{section.no}</span>
                  <span>{section.zh}</span>
                </button>
              }
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
