'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Globe, ShieldCheck, Smartphone } from 'lucide-react';
import { LANDING_LINKS } from '@/lib/landing-content';

export default function CtaFooterSection() {
  const footerRef = useRef<HTMLElement | null>(null);
  const [fillPct, setFillPct] = useState(18);
  const [apkTipOpen, setApkTipOpen] = useState(false);

  useEffect(() => {
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const el = footerRef.current;
        if (el) {
          const rect = el.getBoundingClientRect();
          const vh = window.innerHeight;
          const p = Math.min(1, Math.max(0.15, (vh - rect.top) / Math.max(220, rect.height)));
          setFillPct(Math.round(p * 100));
        }
        ticking = false;
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <>
      {/* Dark Emerald Rounded CTA Panel */}
      <section id="tai-app" className="py-10 lg:py-16 px-4 sm:px-8 bg-[var(--color-canvas)]">
        <div className="mx-auto max-w-[72rem]">
          <div className="gh-dark-stage rounded-[36px] px-6 py-14 sm:px-12 sm:py-16 lg:py-20 shadow-[0_32px_90px_-24px_rgba(4,36,21,0.45)]">
            <div className="gh-aurora" aria-hidden="true">
              <div className="gh-aurora-blob gh-aurora-blob--1" />
              <div className="gh-aurora-blob gh-aurora-blob--2" />
            </div>
            <div className="gh-perspective-grid" aria-hidden="true" />

            <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-8 text-center lg:text-left">
                <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/10 border border-white/15 text-xs font-semibold text-[#4ADE80]">
                  Sẵn sàng trải nghiệm ngay
                </span>
                <h2 className="mt-4 text-[34px] sm:text-[46px] font-bold tracking-[-0.03em] leading-[1.1] text-white">
                  Đặt việc gọn gàng cho cả gia đình hôm nay
                </h2>
                <p className="mt-4 text-[17px] text-[#CFE7D8] max-w-[36rem] mx-auto lg:mx-0">
                  Mở trực tiếp phiên bản Web cho Khách hàng &amp; Thợ, truy cập Cổng Quản trị Admin
                  hoặc cài ứng dụng Android trên máy thật.
                </p>

                <div className="mt-8 flex flex-wrap items-center justify-center lg:justify-start gap-3.5">
                  <a
                    href={LANDING_LINKS.customerWeb}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-3 px-6 py-3.5 rounded-2xl bg-white text-[#063B22] hover:bg-[#EAF7EE] transition-all font-bold text-[15px] shadow-[0_18px_40px_-10px_rgba(74,222,128,0.45)]"
                  >
                    <Globe className="w-5 h-5 text-[#15803D]" />
                    <span>Mở Web Khách hàng</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => setApkTipOpen(v => !v)}
                    className="inline-flex items-center gap-3 px-6 py-3.5 rounded-2xl bg-white/12 border border-white/20 text-white hover:bg-white/20 transition-all font-semibold text-[15px] backdrop-blur-md"
                  >
                    <Smartphone className="w-5 h-5 text-[#4ADE80]" />
                    <span>Cài App Android (PWA / APK)</span>
                  </button>

                  <a
                    href={LANDING_LINKS.adminPortal}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2.5 px-5 py-3.5 rounded-2xl bg-[#042415]/80 border border-white/15 text-[#E7F7EC] hover:bg-white/10 transition-all font-medium text-[14px]"
                  >
                    <ShieldCheck className="w-4 h-4 text-[#4ADE80]" />
                    <span>Admin Portal</span>
                  </a>
                </div>

                {apkTipOpen && (
                  <div className="mt-5 rounded-2xl bg-white/10 border border-white/20 backdrop-blur-md p-4 text-left text-sm text-[#E7F7EC] max-w-[36rem] mx-auto lg:mx-0">
                    <div className="font-bold text-white">Cài nhanh trên điện thoại Android:</div>
                    <p className="mt-1 text-xs leading-relaxed text-[#CFE7D8]">
                      Mở{' '}
                      <a
                        href={LANDING_LINKS.customerWeb}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline text-[#4ADE80]"
                      >
                        greenhouse-customer.vercel.app
                      </a>{' '}
                      bằng Chrome trên Android rồi chọn <strong>Thêm vào màn hình chính</strong>,
                      hoặc sử dụng bản APK EAS Production cài qua ADB khi trình diễn bảo vệ đồ án.
                    </p>
                  </div>
                )}
              </div>

              {/* Right floating joyful mascot seamlessly blended on dark emerald */}
              <div className="lg:col-span-4 flex justify-center">
                <div className="relative w-56 h-56 sm:w-64 sm:h-64 gh-bob">
                  <img
                    src="/images/mascot-happy.jpg"
                    alt="GreenHouse mascot chào mừng"
                    className="w-full h-full object-contain rounded-full"
                    style={{
                      WebkitMaskImage:
                        'radial-gradient(circle, rgba(0,0,0,1) 56%, rgba(0,0,0,0) 76%)',
                      maskImage: 'radial-gradient(circle, rgba(0,0,0,1) 56%, rgba(0,0,0,0) 76%)',
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Warm Stone Footer with Giant Scroll-Filling Wordmark */}
      <footer
        ref={footerRef}
        className="mt-10 bg-[var(--color-surface-2)] border-t border-[var(--color-border)] pt-14 pb-10"
      >
        <div className="mx-auto max-w-[72rem] px-5 sm:px-8">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div>
              <div className="text-[20px] font-bold text-[#171D18]">
                Đặt việc tận tâm, cả nhà thảnh thơi.
              </div>
              <p className="mt-1 text-sm text-[#556159]">
                Nền tảng giúp việc và sửa chữa gia đình thông minh tại Đà Nẵng.
              </p>
            </div>

            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-[#556159] font-medium">
              <a
                href={LANDING_LINKS.customerWeb}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[#15803D] transition-colors"
              >
                Web Khách hàng
              </a>
              <a
                href={LANDING_LINKS.adminPortal}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[#15803D] transition-colors"
              >
                Cổng Admin
              </a>
              <a
                href={LANDING_LINKS.apiHealth}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[#15803D] transition-colors"
              >
                Trạng thái API
              </a>
              <a href={LANDING_LINKS.hotlineTel} className="hover:text-[#15803D] transition-colors">
                Hotline {LANDING_LINKS.hotlineDisplay}
              </a>
              <a href={LANDING_LINKS.emailHref} className="hover:text-[#15803D] transition-colors">
                Liên hệ
              </a>
            </div>
          </div>

          {/* Giant Display Wordmark filling horizontally on scroll (sized cleanly to never clip at 390px or 1440px) */}
          <div className="my-10 sm:my-14 text-center">
            <div
              className="inline-block font-extrabold tracking-[-0.045em] leading-[0.98] select-none bg-clip-text text-transparent transition-[background-size] duration-150 whitespace-nowrap"
              style={{
                fontSize: 'clamp(2.35rem, 0.5rem + 10.5vw, 10.2rem)',
                backgroundImage: `linear-gradient(90deg, #063B22 0%, #16A34A ${fillPct}%, #DCDED9 ${fillPct}%, #DCDED9 100%)`,
              }}
            >
              GreenHouse
            </div>
          </div>

          <div className="pt-6 border-t border-[var(--color-border)] flex flex-col sm:flex-row items-center justify-between gap-3 text-sm text-[#556159]">
            <div className="flex items-center gap-2.5">
              <img src="/images/logo.png" alt="GreenHouse" className="w-6 h-6 rounded-md" />
              <span>&copy; 2026 GreenHouse Vietnam. Đồ án nền tảng dịch vụ gia đình.</span>
            </div>
            <div className="text-xs text-[#929C95]">
              Chuẩn quy trình R44 · Ghép đợt 30s Hungarian
            </div>
          </div>
        </div>
      </footer>
    </>
  );
}
