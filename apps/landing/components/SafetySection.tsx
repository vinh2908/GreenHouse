import React from 'react';
import { LifeBuoy, Lock, PhoneCall, ShieldAlert, UserCheck } from 'lucide-react';
import { LANDING_LINKS, SAFETY_PILLARS } from '@/lib/landing-content';

function PillarIcon({ kind }: { kind: 'userCheck' | 'lock' | 'lifeBuoy' }) {
  const cls = 'w-6 h-6 text-[#15803D]';
  if (kind === 'userCheck') return <UserCheck className={cls} />;
  if (kind === 'lock') return <Lock className={cls} />;
  return <LifeBuoy className={cls} />;
}

export default function SafetySection() {
  return (
    <section id="an-toan" className="py-16 lg:py-24 bg-white">
      <div className="mx-auto max-w-[72rem] px-5 sm:px-8">
        <div className="text-center max-w-[42rem] mx-auto">
          <span className="gh-kicker gh-kicker--center">An toàn &amp; minh bạch</span>
          <h2 className="mt-3 text-[32px] sm:text-[42px] font-bold tracking-[-0.025em] leading-[1.15]">
            An tâm đặt người vào nhà
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-12">
          {SAFETY_PILLARS.map(pillar => (
            <div
              key={pillar.title}
              className="rounded-3xl bg-[var(--color-canvas)] border border-[var(--color-border)] p-7 shadow-[var(--shadow-soft)] hover:-translate-y-0.5 transition-transform"
            >
              <div className="gh-ring-tile">
                <PillarIcon kind={pillar.icon} />
              </div>
              <h3 className="mt-5 text-[19px] font-bold text-[#171D18]">{pillar.title}</h3>
              <p className="mt-2.5 text-[15px] leading-relaxed text-[#556159]">
                {pillar.description}
              </p>
            </div>
          ))}
        </div>

        {/* Highlighted Transparency & SOS Callout Banner */}
        <div className="mt-10 rounded-3xl bg-[#F0FDF4] border border-[#BBF7D0] p-6 sm:p-7 flex flex-col md:flex-row items-start md:items-center justify-between gap-5">
          <div className="flex items-start gap-4">
            <span className="inline-flex items-center justify-center w-11 h-11 rounded-2xl bg-[#15803D] text-white shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </span>
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-[#15803D]">
                Cam kết minh bạch &amp; hỗ trợ trực tiếp
              </div>
              <p className="mt-1.5 text-[15px] leading-relaxed text-[#14532D] max-w-[46rem]">
                Trong phiên bản đồ án bảo vệ, luồng thanh toán và ví nội bộ vận hành hoàn toàn giống
                quy trình thực tế (cổng thanh toán ngân hàng thật nằm ngoài phạm vi tích hợp). Mọi
                khiếu nại và yêu cầu bồi thường bảo hiểm được xử lý công khai trên Admin Portal.
              </p>
            </div>
          </div>

          <a
            href={LANDING_LINKS.hotlineTel}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-full bg-[#15803D] hover:bg-[#063B22] text-white font-semibold text-sm shrink-0 transition-colors shadow-sm"
          >
            <PhoneCall className="w-4 h-4" />
            <span>Hỗ trợ {LANDING_LINKS.hotlineDisplay}</span>
          </a>
        </div>
      </div>
    </section>
  );
}
