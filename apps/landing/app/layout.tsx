import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';

const inter = Inter({
  subsets: ['latin', 'vietnamese'],
  variable: '--font-inter',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'GreenHouse — Đặt việc tận tâm, cả nhà thảnh thơi',
  description:
    'Nền tảng đặt dịch vụ giúp việc và sửa chữa gia đình thông minh: chọn hạng thợ trước khi đặt, ghép đợt 30 giây bằng thuật toán Hungarian, theo dõi trực tiếp và giữ tiền an toàn đến khi nghiệm thu.',
  icons: {
    icon: '/favicon.png',
    apple: '/images/logo.png',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" className={inter.variable}>
      <body className="font-sans antialiased bg-[var(--color-canvas)] text-[var(--color-ink)] selection:bg-[#22C55E]/20 selection:text-[#052E16]">
        {children}
      </body>
    </html>
  );
}
