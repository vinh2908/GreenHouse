'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Award, Check, Radar, ShieldCheck } from 'lucide-react';
import {
  ESTIMATOR_SERVICES,
  ESTIMATOR_TIERS,
  HOW_STEPS,
  LANDING_LINKS,
} from '@/lib/landing-content';

function StepIcon({ kind }: { kind: 'award' | 'radar' | 'shieldCheck' }) {
  const cls = 'w-5 h-5 text-[#15803D]';
  if (kind === 'award') return <Award className={cls} />;
  if (kind === 'radar') return <Radar className={cls} />;
  return <ShieldCheck className={cls} />;
}

export default function HowItWorksSection() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const [drawProgress, setDrawProgress] = useState(0.35);

  const [serviceId, setServiceId] = useState(ESTIMATOR_SERVICES[0].id);
  const [qty, setQty] = useState(ESTIMATOR_SERVICES[0].defaultQty);
  const [tierKey, setTierKey] = useState<'standard' | 'plus' | 'premium'>('plus');

  const selectedService = ESTIMATOR_SERVICES.find(s => s.id === serviceId) ?? ESTIMATOR_SERVICES[0];
  const selectedTier = ESTIMATOR_TIERS.find(t => t.key === tierKey) ?? ESTIMATOR_TIERS[0];
  const rawTotal = Math.round(selectedService.basePrice * qty * selectedTier.multiplier);

  useEffect(() => {
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const el = sectionRef.current;
        if (el) {
          const rect = el.getBoundingClientRect();
          const vh = window.innerHeight;
          const p = Math.min(1, Math.max(0.1, (vh - rect.top) / (vh + 340)));
          setDrawProgress(p);
        }
        ticking = false;
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handleSelectService = (id: string) => {
    setServiceId(id);
    const nextSvc = ESTIMATOR_SERVICES.find(s => s.id === id);
    if (nextSvc) setQty(nextSvc.defaultQty);
  };

  return (
    <section
      id="cach-hoat-dong"
      ref={sectionRef}
      className="py-16 lg:py-24 bg-[var(--color-surface-2)] border-y border-[var(--color-border)]/70"
    >
      <div className="mx-auto max-w-[72rem] px-5 sm:px-8">
        <div className="text-center max-w-[40rem] mx-auto">
          <span className="gh-kicker gh-kicker--center">Cách hoạt động</span>
          <h2 className="mt-3 text-[32px] sm:text-[42px] font-bold tracking-[-0.025em] leading-[1.15]">
            Đặt việc nhanh trong 3 bước
          </h2>
          <p className="mt-3 text-[17px] text-[var(--color-ink-muted)]">
            Không cần chờ báo giá thủ công — chọn xong là hệ thống tự động ghép thợ phù hợp.
          </p>
        </div>

        {/* Desktop 3 steps + animated SVG curved connector */}
        <div className="hidden md:block relative mt-14">
          <div className="relative h-24">
            <svg
              viewBox="0 0 1000 100"
              fill="none"
              preserveAspectRatio="none"
              className="absolute inset-x-12 top-3 w-[calc(100%-6rem)] h-20 pointer-events-none"
              aria-hidden="true"
            >
              <path
                d="M 40 52 Q 250 10, 500 52 T 960 52"
                stroke="#CFE6D4"
                strokeWidth="3"
                strokeDasharray="8 8"
              />
              <path
                d="M 40 52 Q 250 10, 500 52 T 960 52"
                stroke="#15803D"
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray="1000"
                strokeDashoffset={Math.round(1000 * (1 - drawProgress))}
              />
            </svg>

            <div className="grid grid-cols-3 gap-7 relative z-10">
              {HOW_STEPS.map(item => (
                <div key={item.step} className="flex justify-center">
                  <span
                    className="text-[84px] font-extrabold leading-none select-none bg-[#F2F1ED] px-4"
                    style={{
                      color: 'transparent',
                      WebkitTextStroke: '2px #78B98E',
                    }}
                  >
                    {item.step}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-7 mt-4">
            {HOW_STEPS.map(item => (
              <div
                key={item.step}
                className="rounded-3xl bg-white border border-[var(--color-border)] p-7 text-center shadow-[var(--shadow-soft)] hover:-translate-y-1 transition-transform"
              >
                <div className="mx-auto w-12 h-12 rounded-2xl bg-[#EAF7EE] flex items-center justify-center">
                  <StepIcon kind={item.icon} />
                </div>
                <h3 className="mt-5 text-[19px] font-bold text-[#171D18]">{item.title}</h3>
                <p className="mt-2.5 text-[15px] leading-relaxed text-[#556159]">
                  {item.description}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Mobile vertical timeline */}
        <div className="md:hidden mt-10 relative pl-10 space-y-6">
          <div aria-hidden="true" className="absolute left-4 top-4 bottom-4 w-0.5 bg-[#8FD1A6]" />
          {HOW_STEPS.map(item => (
            <div key={item.step} className="relative">
              <span className="absolute -left-10 top-5 w-8 h-8 rounded-full bg-[#15803D] text-white font-bold text-sm flex items-center justify-center shadow">
                {item.step}
              </span>
              <div className="rounded-3xl bg-white border border-[var(--color-border)] p-5 shadow-sm">
                <h3 className="text-[17px] font-bold text-[#171D18]">{item.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#556159]">{item.description}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Interactive R44 Live Estimator ("Xịn hơn" bonus card) */}
        <div
          id="uoc-tinh"
          className="mt-14 rounded-[30px] bg-white border border-[var(--color-border)] p-6 sm:p-8 lg:p-10 shadow-[var(--shadow-soft)]"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-5">
              <div>
                <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#EAF7EE] text-[#15803D] text-xs font-bold uppercase tracking-wider">
                  Công thức giá chuẩn R44
                </span>
                <h3 className="mt-2.5 text-2xl sm:text-[28px] font-bold tracking-tight text-[#171D18]">
                  Ước tính chi phí nhanh theo hạng thợ
                </h3>
              </div>

              {/* Service pills */}
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-[#556159] mb-2">
                  1. Chọn dịch vụ
                </div>
                <div className="flex flex-wrap gap-2">
                  {ESTIMATOR_SERVICES.map(svc => (
                    <button
                      key={svc.id}
                      type="button"
                      onClick={() => handleSelectService(svc.id)}
                      className={`px-3.5 py-2 rounded-xl text-sm font-medium transition-all ${
                        svc.id === selectedService.id
                          ? 'bg-[#063B22] text-white shadow-sm'
                          : 'bg-[#F2F1ED] text-[#171D18] hover:bg-[#EAF7EE] hover:text-[#15803D]'
                      }`}
                    >
                      {svc.name}
                    </button>
                  ))}
                </div>
              </div>

              {/* Duration / Qty slider */}
              <div>
                <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[#556159] mb-2">
                  <span>2. Thời lượng / Khối lượng</span>
                  <span className="text-sm font-bold text-[#15803D] normal-case">
                    {qty} {selectedService.unitLabel}
                  </span>
                </div>
                <input
                  type="range"
                  min={selectedService.minQty}
                  max={selectedService.maxQty}
                  value={qty}
                  onChange={e => setQty(Number(e.target.value))}
                  aria-label="Chọn số giờ hoặc khối lượng"
                  className="w-full accent-[#15803D] cursor-pointer"
                />
              </div>

              {/* Tier selector */}
              <div className="rounded-2xl bg-[#F0FDF4] border border-[#8FD1A6] p-4">
                <div className="text-xs font-bold uppercase tracking-wider text-[#063B22] mb-2.5">
                  3. Chọn hạng thợ (chốt giá ngay)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {ESTIMATOR_TIERS.map(tier => {
                    const active = tier.key === tierKey;
                    return (
                      <button
                        key={tier.key}
                        type="button"
                        onClick={() => setTierKey(tier.key)}
                        className={`relative rounded-xl p-3 text-left transition-all ${
                          active
                            ? 'bg-[#DCFCE7] border-2 border-[#15803D] shadow-sm'
                            : 'bg-white border border-[#E4E4E1] hover:border-[#8FD1A6]'
                        }`}
                      >
                        {active && (
                          <span className="absolute top-2 right-2 w-5 h-5 rounded-full bg-[#15803D] text-white flex items-center justify-center">
                            <Check className="w-3 h-3" />
                          </span>
                        )}
                        <div className="text-[15px] font-bold text-[#063B22]">{tier.name}</div>
                        <div className="text-[14px] font-bold text-[#15803D]">{tier.multLabel}</div>
                        <div className="mt-1 text-[11px] leading-snug text-[#556159]">
                          {tier.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Result summary card */}
            <div className="lg:col-span-5 rounded-3xl bg-[#06311D] text-white p-6 sm:p-8 flex flex-col justify-between shadow-[0_24px_60px_-16px_rgba(4,36,21,0.35)]">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-[#8FD1A6]">
                  Tạm tính dự kiến
                </div>
                <div className="mt-2 text-[36px] sm:text-[42px] font-bold tracking-tight text-[#4ADE80]">
                  Từ {rawTotal.toLocaleString('vi-VN')}đ
                </div>
                <p className="mt-2 text-sm text-[#CFE7D8] leading-relaxed">
                  {selectedService.name} ({qty} {selectedService.unitLabel} ×{' '}
                  {selectedService.basePrice.toLocaleString('vi-VN')}đ) × hạng{' '}
                  <strong className="text-white">{selectedTier.name}</strong> (
                  {selectedTier.multLabel}).
                </p>
                <div className="mt-4 pt-4 border-t border-white/15 text-xs text-[#CFE7D8] space-y-1.5">
                  <div>• Miễn phí 2 km đầu tiên; từ km thứ 3 tính +2.000đ/km theo vị trí thợ</div>
                  <div>• Thanh toán giữ hộ trong hệ thống — chỉ giải ngân sau khi nghiệm thu</div>
                </div>
              </div>

              <a
                href={LANDING_LINKS.customerBooking}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-6 inline-flex items-center justify-center gap-2 px-6 py-4 rounded-2xl bg-[#22C55E] hover:bg-[#16A34A] text-white font-bold text-[15px] transition-colors shadow-lg"
              >
                <span>Đặt lịch ngay trên Web Khách</span>
                <ArrowRight className="w-4 h-4" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
