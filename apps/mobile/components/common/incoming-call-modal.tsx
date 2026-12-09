// components/common/incoming-call-modal.tsx — Modal nhận/từ chối cuộc gọi đến (Phase 1, F6)
import { useEffect } from 'react';
import { Modal, View, Text, TouchableOpacity, Platform } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { Phone, PhoneOff, PhoneCall } from 'lucide-react-native';
import { useCallStore } from '@/stores/call.store';
import { useEndCall } from '@/hooks/use-api';
import apiClient from '@/services/api-client';
import { stringeeService } from '@/services/stringee.service';
import { useTranslation } from '@/hooks/use-i18n';
import { ringtoneService } from '@/services/ringtone.service';
import { socketService, SOCKET_EVENTS } from '@/services/socket.service';
import { callkeepService } from '@/services/callkeep.service';

export function IncomingCallModal() {
  const incoming = useCallStore(s => s.incoming);
  const clearIncoming = useCallStore(s => s.clearIncoming);
  const router = useRouter();
  const pathname = usePathname();
  const endCall = useEndCall();
  const { t, fs } = useTranslation();

  // Chủ động kết nối Stringee client ngay khi modal chuông hiện lên
  useEffect(() => {
    if (!incoming?.session_id) return;
    let cancelled = false;
    apiClient
      .post<{
        data?: { token?: string; my_user_id?: string };
        token?: string;
        my_user_id?: string;
      }>(`/calls/sessions/${incoming.session_id}/join-token`)
      .then(res => {
        const payload = res.data?.data ?? res.data;
        if (cancelled || !payload?.token || !payload?.my_user_id) return;
        stringeeService.ensureConnected(payload.token, payload.my_user_id);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [incoming?.session_id]);

  // Phát chuông lặp lại khi có cuộc gọi đến và dừng khi nhận/từ chối/huỷ
  useEffect(() => {
    if (!incoming) {
      ringtoneService.stop();
      return;
    }
    ringtoneService.start();
    return () => {
      ringtoneService.stop();
    };
  }, [incoming]);

  if (!incoming) return null;

  // Đã ở màn hình cuộc gọi cho đúng session này thì không hiện modal nữa.
  const onCallScreen = pathname?.startsWith('/call/') && pathname.includes(incoming.job_id);
  if (onCallScreen) return null;

  const shortJob = incoming.job_id ? `#${incoming.job_id.slice(-6)}` : '';

  const handleAccept = () => {
    ringtoneService.stop();
    const { job_id, session_id } = incoming;
    clearIncoming();
    if (Platform.OS === 'android') {
      // Clear pending Telecom ringing connection when answering via in-app UI so CallKeep
      // doesn't hold AUDIOFOCUS / force EARPIECE mode over StringeeAudioManager.
      callkeepService.reportSessionEnded(session_id);
    }
    router.push({
      pathname: '/call/[jobId]',
      params: { jobId: job_id, sessionId: session_id, mode: 'answer' },
    });
  };

  const handleDecline = () => {
    ringtoneService.stop();
    const session_id = incoming?.session_id;
    const job_id = incoming?.job_id;
    clearIncoming();
    if (session_id) {
      try {
        stringeeService.rejectPending();
      } catch {}
      try {
        socketService.emit(SOCKET_EVENTS.CALL_DECLINED, { session_id, job_id });
      } catch {}
      try {
        endCall.mutate({ sessionId: session_id, reason: 'declined' });
      } catch {}
    }
    if (Platform.OS !== 'web') {
      try {
        callkeepService.endAllCalls();
      } catch {}
    }
  };

  return (
    <Modal transparent animationType="fade" visible onRequestClose={handleDecline}>
      <View
        style={{
          flex: 1,
          justifyContent: 'center',
          alignItems: 'center',
          padding: 20,
          backgroundColor: 'rgba(15, 23, 42, 0.65)',
        }}
      >
        <View
          style={{
            backgroundColor: '#0B3D24',
            borderRadius: 14,
            padding: 24,
            width: '100%',
            maxWidth: 420,
            alignItems: 'center',
          }}
        >
          <View style={{ marginBottom: 12 }}>
            <PhoneCall size={42} color="#A7F3C7" />
          </View>
          <Text
            style={{
              fontSize: fs(18),
              fontWeight: '800',
              color: '#fff',
              textAlign: 'center',
              marginBottom: 8,
            }}
          >
            {t('call_incoming_title')}
          </Text>
          <Text
            style={{ fontSize: fs(14), color: '#A7F3C7', textAlign: 'center', marginBottom: 24 }}
          >
            {shortJob ? t('call_incoming_sub_job', { job: shortJob }) : t('call_incoming_sub')}
          </Text>
          <View style={{ flexDirection: 'row', gap: 16 }}>
            <TouchableOpacity
              onPress={handleDecline}
              style={{
                width: 64,
                height: 64,
                borderRadius: 999,
                backgroundColor: '#EF4444',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <PhoneOff size={26} color="#fff" />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={handleAccept}
              style={{
                width: 64,
                height: 64,
                borderRadius: 999,
                backgroundColor: '#22C55E',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Phone size={26} color="#fff" />
            </TouchableOpacity>
          </View>
          <View style={{ flexDirection: 'row', gap: 16, marginTop: 10 }}>
            <Text
              style={{
                color: 'rgba(255,255,255,0.7)',
                fontSize: fs(12),
                width: 64,
                textAlign: 'center',
              }}
            >
              {t('call_decline')}
            </Text>
            <Text
              style={{
                color: 'rgba(255,255,255,0.7)',
                fontSize: fs(12),
                width: 64,
                textAlign: 'center',
              }}
            >
              {t('call_answer')}
            </Text>
          </View>
        </View>
      </View>
    </Modal>
  );
}
