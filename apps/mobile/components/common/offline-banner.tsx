// components/common/offline-banner.tsx — Banner chế độ offline (Feature 16)
// Hiện khi mất mạng (đang xem dữ liệu đã lưu) hoặc còn thao tác chờ đồng bộ.
import { View, Text } from 'react-native';
import { WifiOff, Clock, RefreshCw } from 'lucide-react-native';
import { useOfflineStore } from '@/stores/offline.store';
import { useTranslation } from '@/hooks/use-i18n';

export function OfflineBanner() {
  const isOnline = useOfflineStore(s => s.isOnline);
  const pendingCount = useOfflineStore(s => s.pendingCount);
  const fromCache = useOfflineStore(s => s.fromCache);
  const rateLimited = useOfflineStore(s => s.rateLimited);
  const { lang, fs } = useTranslation();

  const showUpdating = isOnline && (rateLimited || fromCache);
  if (isOnline && pendingCount === 0 && !showUpdating) return null;

  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 9999,
        elevation: 9999,
        backgroundColor: showUpdating && isOnline && pendingCount === 0 ? '#EFF6FF' : '#FEF3C7',
        borderBottomWidth: 1,
        borderBottomColor: showUpdating && isOnline && pendingCount === 0 ? '#BFDBFE' : '#FDE68A',
        paddingHorizontal: 16,
        paddingVertical: 7,
        gap: 2,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.1,
        shadowRadius: 3,
      }}
    >
      {!isOnline && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <WifiOff size={14} color="#92400E" />
          <Text style={{ fontSize: fs(12.5), fontWeight: '700', color: '#92400E' }}>
            {lang === 'en'
              ? 'Offline mode — viewing saved data'
              : 'Chế độ offline — đang xem dữ liệu đã lưu'}
          </Text>
        </View>
      )}
      {showUpdating && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <RefreshCw size={14} color="#1D4ED8" />
          <Text style={{ fontSize: fs(12.5), fontWeight: '700', color: '#1D4ED8' }}>
            {lang === 'en'
              ? 'Updating latest data...'
              : 'Đang cập nhật dữ liệu...'}
          </Text>
        </View>
      )}
      {pendingCount > 0 && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Clock size={14} color="#92400E" />
          <Text style={{ fontSize: fs(12.5), fontWeight: '600', color: '#92400E' }}>
            {lang === 'en'
              ? `${pendingCount} operation(s) pending sync`
              : `${pendingCount} thao tác đang chờ đồng bộ`}
          </Text>
        </View>
      )}
    </View>
  );
}
