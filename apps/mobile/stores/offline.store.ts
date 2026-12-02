// stores/offline.store.ts — Trạng thái chế độ offline của thợ (Feature 16)
// Chỉ giữ state UI (online?, số thao tác chờ đồng bộ, đang xem dữ liệu cache?);
// dữ liệu thật (cache + hàng đợi) nằm ở AsyncStorage qua offline.service.ts.
import { create } from 'zustand';

interface OfflineState {
  isOnline: boolean;
  pendingCount: number;
  pendingOnTheWayJobIds: string[];
  fromCache: boolean;
  rateLimited: boolean;
  setOnline: (v: boolean) => void;
  setPendingCount: (n: number) => void;
  setPendingOnTheWayJobIds: (ids: string[]) => void;
  setFromCache: (v: boolean) => void;
  setRateLimited: (v: boolean) => void;
}

export const useOfflineStore = create<OfflineState>(set => ({
  isOnline: true,
  pendingCount: 0,
  pendingOnTheWayJobIds: [],
  fromCache: false,
  rateLimited: false,
  setOnline: v => set({ isOnline: v }),
  setPendingCount: n => set({ pendingCount: n }),
  setPendingOnTheWayJobIds: ids => set({ pendingOnTheWayJobIds: ids }),
  setFromCache: v => set({ fromCache: v }),
  setRateLimited: v => set({ rateLimited: v }),
}));
