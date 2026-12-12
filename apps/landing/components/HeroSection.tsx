'use client';

import React, { useState } from 'react';
import {
  Award,
  CalendarClock,
  Globe,
  MapPin,
  MessageCircle,
  Radar,
  ScanLine,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { LANDING_LINKS, ORBIT_PILLS, OrbitPillItem } from '@/lib/landing-content';

function OrbitIcon({ name }: { name: OrbitPillItem['icon'] }) {
  const cls = 'w-5 h-5 shrink-0';
  switch (name) {
    case 'award':
      return <Award className={cls} />;
    case 'radar':
      return <Radar className={cls} />;
    case 'scan':
      return <ScanLine className={cls} />;
    case 'map':
      return <MapPin className={cls} />;
    case 'shield':
      return <ShieldCheck className={cls} />;
    case 'calendar':
      return <CalendarClock className={cls} />;
    case 'message':
      return <MessageCircle className={cls} />;
  }
}

export default function HeroSection() {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [pointer, setPointer] = useState({ x: 50, y: 40, tiltX: 2, tiltY: -8 });

  const handleMouseMove = (e: React.MouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    setPointer({
      x: Math.round(nx * 100),
      y: Math.round(ny * 100),
      tiltX: (0.5 - ny) * 10,
      tiltY: (nx - 0.5) * 14 - 4,
    });
  };

  return (
    <section
      id="hero-section"
      onMouseMove={handleMouseMove}
      className="gh-dark-stage pt-28 pb-16 lg:pt-32 lg:pb-24 min-h-[820px] lg:min-h-[880px] flex items-center"
    >
      {/* Aurora background + perspective floor grid + mouse spotlight */}
      <div className="gh-aurora" aria-hidden="true">
        <div className="gh-aurora-blob gh-aurora-blob--1" />
        <div className="gh-aurora-blob gh-aurora-blob--2" />
        <div className="gh-aurora-blob gh-aurora-blob--3" />
      </div>
      <div
        className="absolute inset-0 pointer-events-none transition-opacity duration-300"
        style={{
          background: `radial-gradient(620px circle at ${pointer.x}% ${pointer.y}%, rgba(74, 222, 128, 0.14), transparent 62%)`,
        }}
        aria-hidden="true"
      />
      <div className="gh-perspective-grid" aria-hidden="true" />

      <div className="relative z-10 mx-auto max-w-[74rem] w-full px-5 sm:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-6 items-center">
          {/* Left hero copy */}
          <div className="lg:col-span-6 text-center lg:text-left">
            <div className="inline-flex items-center gap-2.5 px-4 py-2 rounded-full bg-white/10 border border-white/15 backdrop-blur-md text-[13px] font-medium text-[#E7F7EC]">
              <span className="w-2 h-2 rounded-full bg-[#4ADE80] shadow-[0_0_12px_#4ADE80] animate-pulse" />
              <span>Miễn phí trên Web &amp; Android APK</span>
            </div>

            <h1 className="mt-6 text-[42px] sm:text-[56px] lg:text-[66px] font-bold leading-[1.04] tracking-[-0.04em] text-white">
              Đặt việc tận tâm.
              <br />
              <span className="text-[#4ADE80]">Cả nhà thảnh thơi.</span>
            </h1>

            <p className="mt-6 text-[17px] sm:text-[19px] leading-[1.58] text-[#CFE7D8] max-w-[33rem] mx-auto lg:mx-0">
              Chọn sẵn hạng thợ Thường, Plus hay Premium, hệ thống ghép đợt mỗi 30 giây bằng
              Hungarian, theo dõi bản đồ trực tiếp và giữ tiền đến khi nghiệm thu.
            </p>

            <div className="mt-8 flex flex-wrap items-center justify-center lg:justify-start gap-3.5">
              <a
                href={LANDING_LINKS.customerWeb}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-3 px-6 py-3.5 rounded-2xl bg-white text-[#063B22] hover:bg-[#EAF7EE] transition-all shadow-[0_20px_50px_-14px_rgba(74,222,128,0.5)] hover:-translate-y-0.5"
              >
                <Globe className="w-5 h-5 text-[#15803D]" />
                <span className="text-left leading-tight">
                  <span className="block text-[11px] font-medium text-[#556159]">
                    Trải nghiệm trực tiếp
                  </span>
                  <span className="block text-[15px] font-bold">Mở Web Khách hàng</span>
                </span>
              </a>

              <a
                href="#tai-app"
                className="inline-flex items-center gap-3 px-6 py-3.5 rounded-2xl bg-white/10 border border-white/20 text-white backdrop-blur-md hover:bg-white/15 transition-all hover:-translate-y-0.5"
              >
                <Smartphone className="w-5 h-5 text-[#4ADE80]" />
                <span className="text-left leading-tight">
                  <span className="block text-[11px] font-medium text-white/75">
                    Cài trên điện thoại &amp; Portal
                  </span>
                  <span className="block text-[15px] font-bold">Xem APK &amp; Cổng Admin</span>
                </span>
              </a>
            </div>
          </div>

          {/* Right interactive orbit stage + tilting 3D phone */}
          <div className="lg:col-span-6 relative flex flex-col items-center justify-center">
            <div className="relative w-[330px] h-[440px] sm:w-[440px] sm:h-[500px] lg:w-[500px] lg:h-[560px] flex items-center justify-center">
              {/* Concentric orbital rings */}
              <div
                aria-hidden="true"
                className="gh-orbit-ring-outer pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[310px] h-[310px] sm:w-[420px] sm:h-[420px] lg:w-[468px] lg:h-[468px] rounded-full border border-dashed border-[#8FD1A6]/25"
              >
                <span className="absolute -top-1.5 left-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-[#4ADE80] shadow-[0_0_14px_#4ADE80]" />
              </div>

              <div
                aria-hidden="true"
                className="gh-orbit-ring-inner pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[235px] h-[235px] sm:w-[310px] sm:h-[310px] lg:w-[348px] lg:h-[348px] rounded-full border border-white/15"
              >
                <span className="absolute -bottom-1.5 left-1/3 w-2.5 h-2.5 rounded-full bg-[#ED871F] shadow-[0_0_12px_#ED871F]" />
              </div>

              {/* 3D Interactive iPhone Mockup */}
              <div
                className="relative z-10 w-[224px] sm:w-[248px] aspect-[9/19] rounded-[38px] p-[9px] bg-gradient-to-b from-[#2A3B31] via-[#121D17] to-[#08100C] shadow-[0_32px_70px_-14px_rgba(0,0,0,0.75),0_0_0_1px_rgba(255,255,255,0.16)] transition-transform duration-200 ease-out"
                style={{
                  transform: `perspective(1200px) rotateX(${pointer.tiltX}deg) rotateY(${pointer.tiltY}deg)`,
                }}
              >
                <div className="relative w-full h-full rounded-[30px] overflow-hidden bg-[#DCFCE7] flex flex-col">
                  {/* Dynamic Island */}
                  <div className="absolute top-2.5 left-1/2 -translate-x-1/2 z-20 w-[74px] h-[21px] rounded-full bg-[#090D0A] flex items-center justify-end pr-2">
                    <span className="w-2 h-2 rounded-full bg-[#15803D]/70" />
                  </div>

                  {/* Real generated splash artwork + crisp overlay brand lockup */}
                  <img
                    src="/images/hero-screen-mascot.jpg"
                    alt="GreenHouse App Mascot"
                    className="absolute inset-0 w-full h-full object-cover object-bottom"
                  />

                  <div className="relative z-10 pt-10 px-4 text-center">
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/80 backdrop-blur-sm shadow-sm">
                      <img src="/images/logo.png" alt="" className="w-4 h-4 rounded object-cover" />
                      <span className="text-[12px] font-bold text-[#063B22] tracking-tight">
                        GreenHouse
                      </span>
                    </div>
                    <p className="mt-1.5 text-[11px] font-semibold text-[#15803D]/90">
                      Trợ lý việc nhà tận tâm
                    </p>
                  </div>

                  <div className="mt-auto relative z-10 p-3">
                    <div className="rounded-2xl bg-white/90 backdrop-blur-md p-2.5 shadow-[0_10px_24px_rgba(6,59,34,0.16)] border border-white">
                      <div className="flex items-center justify-between text-[10px] font-semibold text-[#556159]">
                        <span>Ghép đợt Hungarian</span>
                        <span className="text-[#15803D]">30s</span>
                      </div>
                      <div className="mt-1 flex items-center gap-1 text-[10px] font-bold text-[#063B22]">
                        <span className="px-1.5 py-0.5 rounded bg-[#EAF7EE] text-[#15803D]">
                          Thường ×1,00
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[#EAF7EE] text-[#15803D]">
                          Plus ×1,15
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Desktop clickable expanding orbit pills */}
              <div className="hidden lg:block">
                {ORBIT_PILLS.map((pill, idx) => {
                  const isExpanded = expandedId === pill.id;
                  const isAmber = pill.tone === 'amber';
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      aria-label={pill.label}
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedId(prev => (prev === pill.id ? null : pill.id))}
                      style={{ animationDelay: `${idx * 0.45}s` }}
                      className={`${pill.posClass} gh-bob ${isExpanded ? 'gh-bob-paused z-30' : ''} group flex items-center gap-3 rounded-full backdrop-blur-xl transition-all duration-300 text-left ${
                        isExpanded
                          ? 'bg-white text-[#171D18] pl-2.5 pr-4 py-2 max-w-[310px] shadow-[0_20px_50px_-10px_rgba(0,0,0,0.45)]'
                          : isAmber
                            ? 'bg-[#ED871F]/25 border border-[#ED871F]/50 text-[#FDE68A] hover:bg-[#ED871F]/35 w-[52px] h-[52px] justify-center shadow-lg'
                            : 'bg-white/15 border border-white/25 text-white hover:bg-white/25 w-[52px] h-[52px] justify-center shadow-lg'
                      }`}
                    >
                      <span
                        className={`inline-flex items-center justify-center w-9 h-9 rounded-full shrink-0 transition-colors ${
                          isExpanded
                            ? isAmber
                              ? 'bg-[#FDF0E1] text-[#C25E0C]'
                              : 'bg-[#EAF7EE] text-[#15803D]'
                            : ''
                        }`}
                      >
                        <OrbitIcon name={pill.icon} />
                      </span>
                      {isExpanded && (
                        <span className="pr-1 overflow-hidden">
                          <span className="block text-[13px] font-bold leading-tight text-[#171D18] whitespace-nowrap">
                            {pill.label}
                          </span>
                          <span className="block text-[11px] leading-snug text-[#556159] mt-0.5">
                            {pill.sub}
                          </span>
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Mobile/tablet clickable orbit pills */}
            <div className="lg:hidden mt-6 flex flex-wrap items-center justify-center gap-2 max-w-[360px]">
              {ORBIT_PILLS.map(pill => {
                const active = expandedId === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    aria-expanded={active}
                    onClick={() => setExpandedId(prev => (prev === pill.id ? null : pill.id))}
                    className={`inline-flex items-center gap-2 px-3 py-2 rounded-full text-xs font-medium transition-all ${
                      active
                        ? 'bg-white text-[#063B22] shadow-md'
                        : 'bg-white/10 text-white/90 border border-white/15'
                    }`}
                  >
                    <OrbitIcon name={pill.icon} />
                    <span>{pill.label}</span>
                  </button>
                );
              })}
              {expandedId && (
                <div className="w-full mt-2 px-4 py-2.5 rounded-2xl bg-white/12 border border-white/15 text-center text-xs text-[#E7F7EC]">
                  {ORBIT_PILLS.find(p => p.id === expandedId)?.sub}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
