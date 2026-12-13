// hooks/use-refresh-on-focus.ts
// Automatically refreshes stale/backgrounded tab & stack screens when focused or when the
// app returns to the foreground on Android/iOS, with cooldown throttling to avoid 429 spikes.

import { useCallback, useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';

export interface RefreshOnFocusOptions {
  /** Minimum cooldown between automatic focus refreshes (default 4000ms). */
  minIntervalMs?: number;
  /** Skip refresh when false (e.g. unauthenticated screens). Defaults to true. */
  enabled?: boolean;
}

export function useRefreshOnFocus(
  refetchFns: Array<(() => unknown) | undefined>,
  options: RefreshOnFocusOptions = {},
): void {
  const { minIntervalMs = 4000, enabled = true } = options;
  const fnsRef = useRef(refetchFns);
  fnsRef.current = refetchFns;

  const isFocusedRef = useRef(false);
  const hasMountedFocusRef = useRef(false);
  const lastRefreshAtRef = useRef(0);

  const runRefresh = useCallback(() => {
    if (!enabled) return;
    const now = Date.now();
    if (now - lastRefreshAtRef.current < minIntervalMs) return;
    lastRefreshAtRef.current = now;
    for (const fn of fnsRef.current) {
      if (typeof fn === 'function') {
        try {
          void fn();
        } catch {
          // ignore
        }
      }
    }
  }, [enabled, minIntervalMs]);

  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      if (!hasMountedFocusRef.current) {
        hasMountedFocusRef.current = true;
        lastRefreshAtRef.current = Date.now();
      } else {
        runRefresh();
      }
      return () => {
        isFocusedRef.current = false;
      };
    }, [runRefresh]),
  );

  useEffect(() => {
    if (Platform.OS === 'web' || !enabled) return;
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active' && isFocusedRef.current) {
        runRefresh();
      }
    });
    return () => sub.remove();
  }, [enabled, runRefresh]);
}
