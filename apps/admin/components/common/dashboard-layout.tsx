'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  Users,
  UserCheck,
  Briefcase,
  CreditCard,
  BarChart3,
  Star,
  LogOut,
  ShieldCheck,
  Wrench,
  Megaphone,
  TicketPercent,
  Headset,
  Siren,
  CalendarClock,
  Coins,
  GitMerge,
  MessageSquare,
  Scale,
  History,
  Settings,
  Menu,
  X,
} from 'lucide-react';
import { useAuthStore } from '@/stores/auth.store';

const navItems = [
  { href: '/', label: 'Tổng quan Dashboard', icon: LayoutDashboard },
  { href: '/users', label: 'Quản lý Người dùng', icon: Users },
  { href: '/helpers', label: 'Đối tác Thợ & Giúp việc', icon: UserCheck },
  { href: '/helpers/kyc', label: 'Duyệt e-KYC Thợ', icon: ShieldCheck },
  { href: '/jobs', label: 'Quản lý Đơn hàng', icon: Briefcase },
  { href: '/disputes', label: 'Tranh chấp khiếu nại', icon: Scale },
  { href: '/monthly-contracts', label: 'Hợp đồng tháng', icon: CalendarClock },
  { href: '/services', label: 'Dịch vụ & Phí', icon: Wrench },
  { href: '/vouchers', label: 'Mã giảm giá', icon: TicketPercent },
  { href: '/claims', label: 'Bồi thường bảo hiểm', icon: ShieldCheck },
  { href: '/sos', label: 'SOS & Điểm phạt', icon: Siren },
  { href: '/support', label: 'Hỗ trợ trực tuyến', icon: Headset },
  { href: '/payments', label: 'Thanh toán & Rút tiền', icon: CreditCard },
  { href: '/reviews', label: 'Đánh giá & Phản hồi', icon: Star },
  { href: '/loyalty', label: 'Điểm thưởng Loyalty', icon: Coins },
  { href: '/matching', label: 'Ghép thợ Hungarian', icon: GitMerge },
  { href: '/feedback', label: 'Góp ý', icon: MessageSquare },
  { href: '/analytics', label: 'Thống kê & Báo cáo', icon: BarChart3 },
  { href: '/notifications', label: 'Gửi thông báo', icon: Megaphone },
  { href: '/audit-logs', label: 'Nhật ký hệ thống', icon: History },
  { href: '/settings', label: 'Cài đặt hệ thống', icon: Settings },
];

export function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuthStore();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  // Longest matching href wins, so /helpers/kyc does not also highlight /helpers.
  const activeHref = navItems
    .map(n => n.href)
    .filter(h => (h === '/' ? pathname === '/' : pathname === h || pathname.startsWith(h + '/')))
    .sort((a, b) => b.length - a.length)[0];

  const handleLogout = () => {
    logout();
    router.replace('/login');
  };

  return (
    <div className="flex h-screen bg-background overflow-hidden relative">
      {/* Mobile backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 md:hidden backdrop-blur-sm"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 border-r bg-card flex flex-col transition-transform duration-200 ease-in-out md:static md:translate-x-0 ${
          sidebarOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
        }`}
      >
        {/* Logo & Mobile Close */}
        <div className="p-5 border-b flex items-center justify-between">
          <div className="flex items-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.svg" alt="Green House Admin Portal" className="h-10 w-auto" />
          </div>
          <button
            onClick={() => setSidebarOpen(false)}
            className="md:hidden p-1.5 rounded-md hover:bg-muted text-muted-foreground"
            title="Đóng menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map(({ href, label, icon: Icon }) => {
            const isActive = href === activeHref;
            return (
              <Link
                key={href}
                href={href}
                onClick={() => setSidebarOpen(false)}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors ${
                  isActive
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {label}
              </Link>
            );
          })}
        </nav>

        {/* User profile & Logout footer */}
        <div className="p-4 border-t space-y-3">
          <div className="flex items-center justify-between">
            <div className="min-w-0">
              <p className="text-sm font-bold truncate">{user?.full_name || 'Admin System'}</p>
              {user?.admin_access_level === 'read_only' && (
                <span className="inline-block mt-0.5 px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-100 text-amber-800">
                  Chỉ xem (Read-only)
                </span>
              )}
              {user?.phone ? (
                <p className="text-xs text-muted-foreground truncate">{user.phone}</p>
              ) : user?.email ? (
                <p className="text-xs text-muted-foreground truncate">{user.email}</p>
              ) : null}
            </div>
            <button
              onClick={handleLogout}
              title="Đăng xuất"
              className="p-1.5 rounded-md hover:bg-destructive/10 text-destructive transition-colors"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
          {process.env.NEXT_PUBLIC_APP_VERSION && (
            <p className="text-[11px] text-muted-foreground/60 text-center">
              Green House v{process.env.NEXT_PUBLIC_APP_VERSION}
            </p>
          )}
        </div>
      </aside>

      {/* Main content wrapper with Mobile Header */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        {/* Mobile top bar */}
        <header className="flex items-center justify-between px-4 py-3 border-b bg-card md:hidden shrink-0">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="p-2 rounded-lg border bg-background hover:bg-muted text-foreground transition-colors"
              title="Mở menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.svg" alt="Green House Admin" className="h-7 w-auto" />
          </div>
          <button
            onClick={handleLogout}
            title="Đăng xuất"
            className="p-2 rounded-lg border bg-background hover:bg-destructive/10 text-destructive transition-colors"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </header>

        {/* Content area */}
        <main className="flex-1 overflow-y-auto overflow-x-hidden bg-muted/20">
          <div className="p-3 sm:p-6 md:p-8 max-w-7xl mx-auto w-full min-w-0">{children}</div>
        </main>
      </div>
    </div>
  );
}
