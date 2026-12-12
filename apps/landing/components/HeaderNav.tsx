'use client';

import React, { useEffect, useState } from 'react';
import { ArrowRight, Menu, X } from 'lucide-react';

const NAV_LINKS = [
  { href: '#tinh-nang', label: 'Tính năng' },
  { href: '#cach-hoat-dong', label: 'Cách hoạt động' },
  { href: '#uoc-tinh', label: 'Ước tính giá' },
  { href: '#an-toan', label: 'An toàn' },
  { href: '#hoi-dap', label: 'Hỏi đáp' },
];

export default function HeaderNav() {
  const [overHero, setOverHero] = useState(true);
  const [hidden, setHidden] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    let lastY = window.scrollY;
    let ticking = false;

    const update = () => {
      const y = window.scrollY;
      const heroEl = document.getElementById('hero-section');
      const heroBottom = heroEl ? heroEl.offsetHeight - 90 : 720;
      setOverHero(y < heroBottom);

      if (y > 120 && y > lastY + 8 && !mobileOpen) {
        setHidden(true);
      } else if (y < lastY - 6 || y < 80) {
        setHidden(false);
      }
      lastY = y;
      ticking = false;
    };

    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(update);
      }
    };

    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [mobileOpen]);

  const useDarkPill = overHero && !mobileOpen;

  return (
    <header
      className={`fixed top-3 left-0 right-0 z-50 px-3 sm:px-5 transition-all duration-300 ${
        hidden ? '-translate-y-24 opacity-0 pointer-events-none' : 'translate-y-0 opacity-100'
      }`}
    >
      <div className="mx-auto max-w-[68rem]">
        <nav
          aria-label="Điều hướng chính"
          className={`flex items-center justify-between h-16 px-3 sm:px-4 rounded-full border backdrop-blur-xl transition-colors duration-300 ${
            useDarkPill
              ? 'bg-[#052918]/70 border-white/15 text-white shadow-[0_12px_36px_-10px_rgba(0,0,0,0.45)]'
              : 'bg-white/85 border-[#E4E4E1] text-[#171D18] shadow-[0_10px_34px_-10px_rgba(4,36,21,0.14)]'
          }`}
        >
          <a
            href="#top"
            className="flex items-center gap-2.5 pl-1 pr-2 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#22C55E]"
          >
            <img
              src="/images/logo.png"
              alt="GreenHouse logo"
              className="w-9 h-9 rounded-xl object-cover shadow-sm"
            />
            <span className="font-bold text-[17px] tracking-tight">GreenHouse</span>
          </a>

          <div className="hidden md:flex items-center gap-1">
            {NAV_LINKS.map(item => (
              <a
                key={item.href}
                href={item.href}
                className={`px-3.5 py-2 rounded-full text-sm font-medium transition-colors ${
                  useDarkPill
                    ? 'text-white/85 hover:text-white hover:bg-white/10'
                    : 'text-[#556159] hover:text-[#063B22] hover:bg-[#EAF7EE]'
                }`}
              >
                {item.label}
              </a>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <a
              href="#tai-app"
              className={`hidden md:inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full text-sm font-semibold transition-all ${
                useDarkPill
                  ? 'bg-white text-[#063B22] hover:bg-[#EAF7EE] shadow-[0_6px_20px_rgba(74,222,128,0.3)]'
                  : 'bg-[#15803D] text-white hover:bg-[#063B22] shadow-sm'
              }`}
            >
              <span>Đặt ngay</span>
              <ArrowRight className="w-4 h-4" />
            </a>

            <button
              type="button"
              aria-label={mobileOpen ? 'Đóng menu' : 'Mở menu'}
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen(prev => !prev)}
              className={`md:hidden inline-flex items-center justify-center w-11 h-11 rounded-full transition-colors ${
                useDarkPill ? 'hover:bg-white/10 text-white' : 'hover:bg-[#F2F1ED] text-[#171D18]'
              }`}
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </nav>

        {mobileOpen && (
          <div className="md:hidden mt-2 p-3 rounded-3xl bg-white/95 backdrop-blur-xl border border-[#E4E4E1] shadow-[0_24px_60px_-15px_rgba(4,36,21,0.22)]">
            <div className="flex flex-col gap-1">
              {NAV_LINKS.map(item => (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className="px-4 py-3 rounded-2xl text-[15px] font-medium text-[#171D18] hover:bg-[#EAF7EE] hover:text-[#15803D] transition-colors"
                >
                  {item.label}
                </a>
              ))}
              <a
                href="#tai-app"
                onClick={() => setMobileOpen(false)}
                className="mt-2 inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl bg-[#15803D] text-white text-[15px] font-semibold hover:bg-[#063B22] transition-colors"
              >
                <span>Mở Web & Tải App</span>
                <ArrowRight className="w-4 h-4" />
              </a>
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
