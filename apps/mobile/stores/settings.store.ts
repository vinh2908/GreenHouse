// stores/settings.store.ts — Cài đặt hiển thị (Feature 20: Tiếng Anh + cỡ chữ lớn)
// Persist bằng zustand/middleware persist + AsyncStorage (key 'gh_settings_v1').
// Trạng thái mặc định vi/normal nên app render đúng ngay cả trước khi hydrate xong;
// persist tự ghi lại lựa chọn của user sau mỗi lần đổi.
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { syncDayjsLocale } from '@/services/i18n';
import apiClient from '@/services/api-client';

export type AppLanguage = 'vi' | 'en';
export type TextSize = 'normal' | 'large';
/** R24: app chỉ còn giao diện sáng. */
export type AppTheme = 'light';

interface SettingsState {
  language: AppLanguage;
  textSize: TextSize;
  setLanguage: (language: AppLanguage) => void;
  setTextSize: (textSize: TextSize) => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    set => ({
      language: 'vi',
      textSize: 'normal',
      setLanguage: language => {
        syncDayjsLocale(language);
        set({ language });
        apiClient.patch('/users/me', { language }).catch(() => {});
      },
      setTextSize: textSize => set({ textSize }),
    }),
    {
      name: 'gh_settings_v1',
      storage: createJSONStorage(() => AsyncStorage),
      // R24: bỏ dark mode — không đọc/ghi theme đã lưu từ bản cũ.
      partialize: state => ({ language: state.language, textSize: state.textSize }),
      merge: (persisted, current) => {
        const { theme: _legacyTheme, ...rest } = (persisted ?? {}) as Partial<SettingsState> & {
          theme?: unknown;
        };
        return { ...current, ...rest };
      },
      onRehydrateStorage: () => state => {
        if (state?.language) {
          syncDayjsLocale(state.language);
        }
      },
    },
  ),
);

/** Hệ số phóng cỡ chữ: 'large' = 1.25×, 'normal' = 1×. */
export const textScaleFor = (textSize: TextSize): number => (textSize === 'large' ? 1.25 : 1);
