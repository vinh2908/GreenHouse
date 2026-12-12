'use client';

import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { HERO_STATS, PROOF_ITEMS } from '@/lib/landing-content';

export default function ProofStatsSection() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const [counts, setCounts] = useState<number[]>(HERO_STATS.map(() => 0));
  const [hasAnimated, setHasAnimated] = useState(false);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el || hasAnimated) return;

    const obs = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          setHasAnimated(true);
          const start = performance.now();
          const duration = 1100;
          const step = (now: number) => {
            const t = Math.min(1, (now - start) / duration);
            const eased = 1 - Math.pow(1 - t, 3);
            setCounts(HERO_STATS.map(stat => Math.round(stat.target * eased)));
            if (t < 1) {
              requestAnimationFrame(step);
            }
          };
          requestAnimationFrame(step);
          obs.disconnect();
        }
      },
      { threshold: 0.25 },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasAnimated]);

  return (
    <section
      ref={sectionRef}
      className="py-14 lg:py-20 bg-[var(--color-canvas)] border-b border-[var(--color-border)]/60"
    >
      {/* Marquee */}
      <div className="gh-marquee-wrap overflow-hidden py-2">
        <div className="gh-marquee-track gap-4">
          {[...PROOF_ITEMS, ...PROOF_ITEMS].map((item, idx) => (
            <div
              key={`${item}-${idx}`}
              className="inline-flex items-center gap-2.5 px-5 py-2.5 rounded-full bg-white border border-[var(--color-border)] shadow-sm text-sm font-medium text-[#171D18] shrink-0"
            >
              <CheckCircle2 className="w-4 h-4 text-[#15803D]" />
              <span>{item}</span>
            </div>
          ))}
        </div>
      </div>

      {/* 3 Stats */}
      <div className="mx-auto max-w-[68rem] px-5 sm:px-8 mt-12">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 lg:gap-10">
          {HERO_STATS.map((stat, idx) => (
            <div
              key={stat.label}
              className="rounded-3xl bg-white border border-[var(--color-border)] p-7 text-center shadow-[var(--shadow-soft)] hover:-translate-y-0.5 transition-transform"
            >
              <div className="text-[42px] sm:text-[48px] font-bold tracking-tight leading-none bg-gradient-to-r from-[#063B22] to-[#16A34A] bg-clip-text text-transparent">
                {hasAnimated ? `${counts[idx]}${stat.suffix}` : stat.value}
              </div>
              <p className="mt-3 text-[15px] text-[var(--color-ink-muted)] leading-snug">
                {stat.label}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
