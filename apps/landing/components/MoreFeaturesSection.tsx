'use client';

import React, { useState } from 'react';
import { Calculator, MessageCircle, Repeat, ShieldCheck, Sparkles } from 'lucide-react';
import { GradientUtilityCard, MORE_UTILITY_CARDS } from '@/lib/landing-content';

function CardIcon({ name, className }: { name: GradientUtilityCard['icon']; className?: string }) {
  const cls = className ?? 'w-6 h-6';
  switch (name) {
    case 'sparkles':
      return <Sparkles className={cls} />;
    case 'calculator':
      return <Calculator className={cls} />;
    case 'shieldCheck':
      return <ShieldCheck className={cls} />;
    case 'repeat':
      return <Repeat className={cls} />;
    case 'messageCircle':
      return <MessageCircle className={cls} />;
  }
}

export default function MoreFeaturesSection() {
  const [activeIdx, setActiveIdx] = useState(0);

  return (
    <section className="py-16 lg:py-24 bg-[var(--color-canvas)]">
      <div className="mx-auto max-w-[72rem] px-5 sm:px-8">
        <div className="text-center max-w-[38rem] mx-auto">
          <span className="gh-kicker gh-kicker--center">Còn nhiều hơn thế</span>
          <h2 className="mt-3 text-[32px] sm:text-[42px] font-bold tracking-[-0.025em] leading-[1.15]">
            Thêm tiện ích cho cả nhà
          </h2>
        </div>

        {/* Desktop horizontal expanding flex-accordion */}
        <div className="hidden lg:flex gap-3.5 mt-12 h-[360px]">
          {MORE_UTILITY_CARDS.map((card, idx) => {
            const isOpen = activeIdx === idx;
            return (
              <button
                key={card.id}
                type="button"
                aria-expanded={isOpen}
                onClick={() => setActiveIdx(idx)}
                onMouseEnter={() => setActiveIdx(idx)}
                className={`${card.gradientClass} relative overflow-hidden rounded-[26px] p-7 text-left text-white transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] flex flex-col justify-between shadow-[0_20px_50px_-16px_rgba(4,36,21,0.28)] ${
                  isOpen ? 'flex-[3.4]' : 'flex-[1] hover:flex-[1.15]'
                }`}
              >
                {/* Oversized background watermark icon */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-8 -right-8 text-white/10"
                >
                  <CardIcon name={card.icon} className="w-44 h-44" />
                </div>

                {/* Top icon tile */}
                <div className="relative z-10 flex items-start justify-between gap-3">
                  <span
                    className={`inline-flex items-center justify-center w-12 h-12 rounded-2xl transition-all duration-300 ${
                      isOpen
                        ? 'bg-white text-[#063B22] -rotate-6 shadow-lg'
                        : 'bg-white/15 text-white border border-white/20'
                    }`}
                  >
                    <CardIcon name={card.icon} className="w-6 h-6" />
                  </span>
                  {isOpen && card.badge && (
                    <span className="px-3 py-1 rounded-full bg-white/15 border border-white/20 text-xs font-semibold text-white">
                      {card.badge}
                    </span>
                  )}
                </div>

                {/* Title + expanded body */}
                <div className="relative z-10 mt-auto">
                  <h3
                    className={`font-bold tracking-tight transition-all duration-300 ${
                      isOpen ? 'text-[24px] leading-snug' : 'text-[17px] leading-snug'
                    }`}
                  >
                    {card.title}
                  </h3>
                  <div
                    className={`overflow-hidden transition-all duration-300 ${
                      isOpen ? 'max-h-36 opacity-100 mt-3' : 'max-h-0 opacity-0 mt-0'
                    }`}
                  >
                    <p className="text-[15px] leading-relaxed text-white/88 max-w-[30rem]">
                      {card.description}
                    </p>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Mobile stacked gradient cards (all expanded) */}
        <div className="lg:hidden mt-8 space-y-4">
          {MORE_UTILITY_CARDS.map(card => (
            <div
              key={card.id}
              className={`${card.gradientClass} relative overflow-hidden rounded-3xl p-6 text-white shadow-lg`}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-6 -right-6 text-white/10"
              >
                <CardIcon name={card.icon} className="w-32 h-32" />
              </div>
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="inline-flex items-center justify-center w-11 h-11 rounded-2xl bg-white text-[#063B22]">
                  <CardIcon name={card.icon} className="w-5 h-5" />
                </span>
                {card.badge && (
                  <span className="px-2.5 py-1 rounded-full bg-white/15 text-[11px] font-semibold">
                    {card.badge}
                  </span>
                )}
              </div>
              <h3 className="relative z-10 mt-4 text-xl font-bold">{card.title}</h3>
              <p className="relative z-10 mt-2 text-sm leading-relaxed text-white/90">
                {card.description}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
