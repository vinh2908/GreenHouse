'use client';

import React, { useState } from 'react';
import { ArrowRight, Plus } from 'lucide-react';
import { FAQ_ITEMS, LANDING_LINKS } from '@/lib/landing-content';

export default function FaqSection() {
  const [openIdx, setOpenIdx] = useState<number | null>(0);

  return (
    <section id="hoi-dap" className="py-16 lg:py-24 bg-[var(--color-canvas)]">
      <div className="mx-auto max-w-[72rem] px-5 sm:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
          {/* Sticky left column with mascot + contact card */}
          <div className="lg:col-span-4 lg:sticky lg:top-24">
            <span className="gh-kicker">Hỏi đáp</span>
            <h2 className="mt-3 text-[32px] sm:text-[38px] font-bold tracking-[-0.025em] leading-[1.15]">
              Câu hỏi thường gặp
            </h2>

            <div className="mt-6 flex justify-center lg:justify-start">
              <img
                src="/images/mascot-thinking.jpg"
                alt="GreenHouse mascot suy nghĩ câu hỏi"
                className="w-56 h-56 object-contain mix-blend-multiply gh-bob"
                style={{
                  WebkitMaskImage:
                    'radial-gradient(ellipse 68% 72% at 50% 50%, rgba(0,0,0,1) 52%, rgba(0,0,0,0) 76%)',
                  maskImage:
                    'radial-gradient(ellipse 68% 72% at 50% 50%, rgba(0,0,0,1) 52%, rgba(0,0,0,0) 76%)',
                }}
              />
            </div>

            <div className="mt-4 rounded-3xl bg-white border border-[var(--color-border)] p-6 shadow-[var(--shadow-soft)]">
              <div className="text-[16px] font-bold text-[#171D18]">Vẫn còn thắc mắc?</div>
              <p className="mt-1 text-sm text-[#556159]">
                Đội ngũ GreenHouse sẵn sàng hỗ trợ qua điện thoại và email.
              </p>
              <a
                href={LANDING_LINKS.emailHref}
                className="mt-4 inline-flex items-center gap-2 text-sm font-bold text-[#15803D] hover:text-[#063B22] transition-colors"
              >
                <span>Liên hệ với chúng tôi</span>
                <ArrowRight className="w-4 h-4" />
              </a>
            </div>
          </div>

          {/* Right single-open smooth accordion */}
          <div className="lg:col-span-8 space-y-3.5">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openIdx === idx;
              return (
                <div
                  key={item.q}
                  className={`rounded-3xl bg-white border transition-all duration-300 ${
                    isOpen
                      ? 'border-[#15803D] shadow-[0_14px_34px_-12px_rgba(21,128,61,0.18)]'
                      : 'border-[var(--color-border)] hover:border-[#8FD1A6]'
                  }`}
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenIdx(prev => (prev === idx ? null : idx))}
                    className="w-full flex items-center justify-between gap-4 p-6 text-left"
                  >
                    <span className="text-[17px] sm:text-[18px] font-semibold text-[#171D18] leading-snug">
                      {item.q}
                    </span>
                    <span
                      className={`inline-flex items-center justify-center w-9 h-9 rounded-full shrink-0 transition-all duration-300 ${
                        isOpen
                          ? 'bg-[#15803D] text-white rotate-[135deg]'
                          : 'bg-[#F2F1ED] text-[#171D18] rotate-0'
                      }`}
                    >
                      <Plus className="w-5 h-5" />
                    </span>
                  </button>

                  <div
                    className={`grid transition-[grid-template-rows] duration-300 ease-out ${
                      isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
                    }`}
                  >
                    <div className="overflow-hidden">
                      <p className="px-6 pb-6 text-[15px] sm:text-[16px] leading-relaxed text-[#556159]">
                        {item.a}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
