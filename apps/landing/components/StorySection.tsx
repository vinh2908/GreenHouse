'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Check,
  MapPin,
  Navigation,
  Radar,
  ScanLine,
  Sparkles,
  Star,
} from 'lucide-react';
import { STORY_CHAPTERS } from '@/lib/landing-content';

function StoryPhoneScreen({ activeIdx }: { activeIdx: number }) {
  if (activeIdx === 0) {
    return (
      <div className="h-full bg-[#F8FCF9] pt-11 px-3.5 pb-4 flex flex-col justify-between text-[#171D18]">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#15803D]">
            Bước 5 / 5 · Xác nhận
          </div>
          <div className="text-[14px] font-bold mt-0.5">Chọn hạng thợ</div>

          <div className="mt-3 rounded-2xl bg-[#EAF7EE] border border-[#8FD1A6] p-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#063B22]">
              <Award className="w-3.5 h-3.5 text-[#15803D]" />
              <span>Hạng càng cao, thợ càng giỏi</span>
            </div>
            <div className="grid grid-cols-3 gap-1 mt-2">
              <div className="rounded-xl bg-white px-0.5 py-1.5 text-center border border-[#E4E4E1]">
                <div className="text-[8.5px] font-bold tracking-tight">Thường</div>
                <div className="text-[10px] font-bold text-[#556159]">×1,00</div>
                <div className="text-[7px] text-[#556159] mt-0.5">Mọi thợ</div>
              </div>
              <div className="relative rounded-xl bg-[#DCFCE7] px-0.5 py-1.5 text-center border-2 border-[#15803D] shadow-sm">
                <span className="absolute -top-1.5 -right-1 w-3.5 h-3.5 rounded-full bg-[#15803D] text-white flex items-center justify-center">
                  <Check className="w-2 h-2" />
                </span>
                <div className="text-[8.5px] font-bold text-[#063B22] tracking-tight">Plus</div>
                <div className="text-[10px] font-bold text-[#15803D]">×1,15</div>
                <div className="text-[7px] text-[#15803D] mt-0.5">&ge;60đ</div>
              </div>
              <div className="rounded-xl bg-white px-0.5 py-1.5 text-center border border-[#E4E4E1]">
                <div className="text-[8.5px] font-bold tracking-tight">Premium</div>
                <div className="text-[10px] font-bold text-[#556159]">×1,30</div>
                <div className="text-[7px] text-[#556159] mt-0.5">&ge;80đ</div>
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-[#E4E4E1] p-3 shadow-sm">
          <div className="flex justify-between text-[11px] text-[#556159]">
            <span>Giúp việc theo giờ (1h)</span>
            <span>75.000đ</span>
          </div>
          <div className="flex justify-between text-[12px] font-bold text-[#063B22] mt-1">
            <span>Tạm tính</span>
            <span className="text-[#15803D]">Từ 86.250đ</span>
          </div>
          <div className="mt-2.5 py-2 rounded-xl bg-[#22C55E] text-white text-center text-[11px] font-bold">
            Đăng yêu cầu ngay
          </div>
        </div>
      </div>
    );
  }

  if (activeIdx === 1) {
    return (
      <div className="h-full bg-[#052918] pt-11 px-3.5 pb-4 flex flex-col justify-between text-white">
        <div className="text-center">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 text-[10px] font-semibold text-[#4ADE80]">
            <Radar className="w-3 h-3 animate-spin" />
            Đợt ghép Hungarian · Còn 18s
          </span>
          <div className="relative mx-auto mt-4 w-28 h-28 flex items-center justify-center">
            <span className="gh-pulse-ring absolute inset-0 rounded-full border border-[#4ADE80]/50" />
            <span className="absolute inset-3 rounded-full border border-[#4ADE80]/35" />
            <div className="w-12 h-12 rounded-2xl bg-[#22C55E] flex items-center justify-center shadow-[0_0_24px_rgba(74,222,128,0.55)]">
              <Radar className="w-6 h-6 text-white" />
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="rounded-2xl bg-white/10 border border-[#4ADE80]/40 p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-white">Nguyễn Văn Vinh</span>
              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#FBBF24]">
                <Star className="w-3 h-3 fill-[#FBBF24]" /> 5.0
              </span>
            </div>
            <div className="text-[10px] text-[#CFE7D8] mt-0.5">
              Cách 1,4 km · Tỷ lệ hoàn thành 99%
            </div>
            <div className="mt-1.5 inline-block px-2 py-0.5 rounded bg-[#22C55E] text-[9px] font-bold text-white">
              ✓ Đã ghép tối ưu
            </div>
          </div>
          <div className="rounded-xl bg-white/5 px-2.5 py-2 flex justify-between text-[10px] text-white/60">
            <span>Lê Hồng Minh · 4.9★</span>
            <span>Hạng Plus</span>
          </div>
        </div>
      </div>
    );
  }

  if (activeIdx === 2) {
    return (
      <div className="h-full bg-[#092B24] pt-11 px-3.5 pb-4 flex flex-col justify-between text-white">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
            AI Quét Ảnh Sự Cố
          </div>
          <div className="mt-2 relative h-44 rounded-2xl border-2 border-dashed border-[#4ADE80]/45 bg-[#0F3F34] overflow-hidden flex flex-col items-center justify-center p-3">
            <div className="gh-scan-beam absolute left-2 right-2 h-0.5 bg-gradient-to-r from-transparent via-[#ED871F] to-transparent shadow-[0_0_12px_#ED871F]" />
            <div className="w-12 h-12 rounded-2xl bg-white/10 flex items-center justify-center mb-2">
              <ScanLine className="w-6 h-6 text-[#4ADE80]" />
            </div>
            <div className="text-[11px] font-semibold text-center text-[#CFE7D8]">
              Đang phân tích hình ảnh sự cố tại nhà...
            </div>
          </div>
        </div>

        <div className="rounded-2xl bg-white text-[#171D18] p-3 shadow-lg">
          <div className="inline-flex items-center gap-1 text-[10px] font-bold text-[#15803D]">
            <Sparkles className="w-3 h-3" />
            Gợi ý dịch vụ phù hợp nhất
          </div>
          <div className="text-[13px] font-bold mt-1">Sửa ống nước &amp; Van khóa</div>
          <div className="text-[11px] text-[#556159] mt-0.5">Ước tính từ 140.000đ</div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full bg-[#F2F1ED] pt-11 px-3.5 pb-4 flex flex-col justify-between text-[#171D18]">
      <div>
        <div className="relative h-44 rounded-2xl bg-[#E7F3EC] border border-[#8FD1A6] overflow-hidden p-3">
          {/* Stylized street grid + live route */}
          <svg viewBox="0 0 200 140" className="absolute inset-0 w-full h-full" aria-hidden="true">
            <path
              d="M0 38 H200 M0 95 H200 M55 0 V140 M142 0 V140"
              stroke="#CBE6D4"
              strokeWidth="4"
              fill="none"
            />
            <path
              d="M42 108 Q 95 75 154 34"
              stroke="#15803D"
              strokeWidth="4"
              strokeDasharray="6 5"
              fill="none"
            />
          </svg>
          <div className="relative z-10 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white shadow-sm text-[10px] font-bold text-[#15803D]">
            <Navigation className="w-3 h-3" />
            <span>Thợ đang đến · 4 phút</span>
          </div>
          <div className="absolute bottom-3 right-3 z-10 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#15803D] text-white text-[9px] font-semibold">
            <MapPin className="w-2.5 h-2.5" />
            Google Maps
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <div className="rounded-2xl bg-white border border-[#E4E4E1] p-2.5 shadow-sm">
          <div className="text-[11px] font-bold text-[#063B22]">Tiền giữ hộ an toàn</div>
          <div className="text-[10px] text-[#556159]">Chỉ giải ngân sau khi bạn nghiệm thu</div>
        </div>
        <div className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] p-2.5 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0" />
          <div className="text-[10px] font-semibold text-[#991B1B]">
            SOS 1 chạm · Đổi thợ dự phòng tức thì
          </div>
        </div>
      </div>
    </div>
  );
}

export default function StorySection() {
  const desktopContainerRef = useRef<HTMLDivElement | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const el = desktopContainerRef.current;
        if (el && window.innerWidth >= 1024) {
          const rect = el.getBoundingClientRect();
          const scrollable = Math.max(1, el.offsetHeight - window.innerHeight);
          const progress = Math.min(1, Math.max(0, -rect.top / scrollable));
          const idx = Math.min(
            STORY_CHAPTERS.length - 1,
            Math.floor(progress * STORY_CHAPTERS.length),
          );
          setActiveIdx(idx);
        }
        ticking = false;
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const jumpToChapter = (idx: number) => {
    setActiveIdx(idx);
    const el = desktopContainerRef.current;
    if (!el) return;
    const scrollable = Math.max(1, el.offsetHeight - window.innerHeight);
    const targetTop =
      el.getBoundingClientRect().top + window.scrollY + (idx + 0.15) * (scrollable / 4);
    window.scrollTo({ top: targetTop, behavior: 'smooth' });
  };

  return (
    <section
      id="tinh-nang"
      className="gh-ambient-dots relative bg-[var(--color-canvas)] py-16 lg:py-24"
    >
      <div className="mx-auto max-w-[72rem] px-5 sm:px-8">
        <div className="max-w-[42rem]">
          <span className="gh-kicker">Tính năng cốt lõi</span>
          <h2 className="mt-3 text-[32px] sm:text-[42px] font-bold tracking-[-0.025em] leading-[1.15]">
            Mọi thứ gia đình cần, trong một ứng dụng
          </h2>
        </div>

        {/* Desktop Pinned 2-col Scrollytelling */}
        <div ref={desktopContainerRef} className="hidden lg:block relative mt-10 min-h-[250vh]">
          <div className="sticky top-24 min-h-[580px] flex items-center">
            <div className="grid grid-cols-12 gap-10 items-center w-full">
              {/* Left iPhone Frame */}
              <div className="col-span-5 flex justify-center">
                <div className="relative w-[286px] aspect-[9/19] rounded-[46px] p-[11px] bg-gradient-to-b from-[#2A3B31] via-[#121D17] to-[#08100C] shadow-[0_36px_80px_-20px_rgba(4,36,21,0.35),0_0_0_1px_rgba(255,255,255,0.12)]">
                  <div className="relative w-full h-full rounded-[36px] overflow-hidden bg-white">
                    <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 w-[86px] h-[24px] rounded-full bg-[#090D0A]" />
                    <StoryPhoneScreen activeIdx={activeIdx} />
                  </div>
                </div>
              </div>

              {/* Right Progress Rail + Active Chapter */}
              <div className="col-span-7 flex items-start gap-8 pl-4">
                <div className="flex flex-col items-center pt-2 gap-3 shrink-0">
                  {STORY_CHAPTERS.map((ch, idx) => (
                    <button
                      key={ch.index}
                      type="button"
                      aria-label={`Xem mục ${ch.index}`}
                      onClick={() => jumpToChapter(idx)}
                      className={`w-3.5 rounded-full transition-all duration-300 ${
                        idx === activeIdx
                          ? 'h-10 bg-[#15803D] shadow-[0_0_12px_rgba(34,197,94,0.45)]'
                          : 'h-3.5 bg-[#D4DCD6] hover:bg-[#8FD1A6]'
                      }`}
                    />
                  ))}
                </div>

                <div className="min-h-[300px] flex flex-col justify-center">
                  <div className="text-sm font-bold tracking-wider text-[#15803D]">
                    {STORY_CHAPTERS[activeIdx].index}
                  </div>
                  <h3 className="mt-3 text-[40px] xl:text-[46px] font-bold leading-[1.12] tracking-[-0.025em] text-[#171D18]">
                    {STORY_CHAPTERS[activeIdx].title}
                  </h3>
                  <p className="mt-5 text-[18px] leading-[1.6] text-[#556159] max-w-[34rem]">
                    {STORY_CHAPTERS[activeIdx].description}
                  </p>

                  <div className="mt-6 flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#EAF7EE] text-[#15803D] text-sm font-semibold">
                      <Award className="w-4 h-4" />
                      {STORY_CHAPTERS[activeIdx].tag}
                    </span>
                  </div>

                  {/* Quick chapter switch pills */}
                  <div className="mt-8 flex flex-wrap gap-2">
                    {STORY_CHAPTERS.map((ch, idx) => (
                      <button
                        key={ch.index}
                        type="button"
                        onClick={() => jumpToChapter(idx)}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all ${
                          idx === activeIdx
                            ? 'bg-[#063B22] text-white'
                            : 'bg-[#F2F1ED] text-[#556159] hover:bg-[#EAF7EE] hover:text-[#15803D]'
                        }`}
                      >
                        {ch.index}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Mobile Stacked Cards */}
        <div className="lg:hidden mt-8 space-y-6">
          {STORY_CHAPTERS.map((ch, idx) => (
            <div
              key={ch.index}
              className="rounded-3xl bg-white border border-[var(--color-border)] p-6 shadow-[var(--shadow-soft)]"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#15803D] tracking-wider">{ch.index}</span>
                <span className="px-3 py-1 rounded-full bg-[#EAF7EE] text-[#15803D] text-xs font-semibold">
                  {ch.tag}
                </span>
              </div>
              <h3 className="mt-3 text-2xl font-bold tracking-tight text-[#171D18]">{ch.title}</h3>
              <p className="mt-2.5 text-[15px] leading-relaxed text-[#556159]">{ch.description}</p>

              <div className="mt-5 flex justify-center">
                <div className="w-[244px] aspect-[9/17] rounded-[34px] p-[8px] bg-[#121D17] shadow-lg overflow-hidden">
                  <div className="relative w-full h-full rounded-[27px] overflow-hidden bg-white">
                    <div className="absolute top-2 left-1/2 -translate-x-1/2 z-20 w-[64px] h-[18px] rounded-full bg-[#090D0A]" />
                    <StoryPhoneScreen activeIdx={idx} />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
