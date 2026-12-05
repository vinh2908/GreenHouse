// components/common/sos-backup-helper-card.tsx — Khu vực SOS Backup trong màn
// chi tiết đơn của THỢ:
//  - Chưa có SOS: nút SOS nổi bật → bottom sheet chọn lý do → gửi yêu cầu.
//  - Đã gửi: trạng thái chờ ("Đang chờ khách xác nhận…" / "Đang tìm người thay
//    thế…") kèm nút thu hồi.
//  - Cảnh báo điểm uy tín khi số lần hủy/SOS trong 7 ngày gần/vượt ngưỡng 3
//    (quá 3 lần/7 ngày bị trừ điểm tiêu chí Độ tin cậy — thang 100).
import { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, Modal, TextInput, Image, Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import Toast from 'react-native-toast-message';
import { Alert } from '@/components/common/app-alert';
import { Button, Card, COLORS, useThemeColors } from '@/components/ui';
import { uploadFiles } from '@/services/upload.service';
import {
  useCancelSosBackup,
  useCreateSosBackup,
  useHelperProfile,
  useSosBackupByJob,
} from '@/hooks/use-api';
import { useAuthStore } from '@/stores/auth.store';
import { SOS_BACKUP_REASON_LABELS } from '@/stores/sos-backup.store';
import { useNowTick, formatCountdown } from '@/hooks/use-countdown';
import { useTranslation } from '@/hooks/use-i18n';
import { SOS_BACKUP_REASONS_I18N } from '@/services/i18n';

const ACTIVE_STATUSES = ['confirmed', 'helper_on_the_way', 'helper_arrived', 'in_progress'];
const REASON_CODES = Object.keys(SOS_BACKUP_REASON_LABELS);

function helperIdOf(job: any): string | null {
  if (!job?.helper_id) return null;
  return typeof job.helper_id === 'string' ? job.helper_id : (job.helper_id._id ?? null);
}

export function SosBackupHelperCard({
  job,
  openSignal = 0,
}: {
  job: any;
  openSignal?: number;
}) {
  const { t, lang, fs } = useTranslation();
  const tc = useThemeColors();
  const getReasonLabel = (code: string) => {
    if (SOS_BACKUP_REASONS_I18N[code]) {
      return SOS_BACKUP_REASONS_I18N[code][lang === 'en' ? 'en' : 'vi'];
    }
    return SOS_BACKUP_REASON_LABELS[code] ?? code;
  };
  const myId = useAuthStore(s => s.user?._id);
  const { data: profile } = useHelperProfile();
  const createSos = useCreateSosBackup();
  const cancelSos = useCancelSosBackup();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  // Ảnh minh chứng sự cố (URI local) — upload trước khi gửi SOS, tối đa 4
  const [photos, setPhotos] = useState<string[]>([]);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);

  const isMine = !!myId && helperIdOf(job) === myId;
  const isActive = ACTIVE_STATUSES.includes(job?.status);
  const { data: sosResp } = useSosBackupByJob(isMine && isActive ? job?._id : undefined);
  const sos = sosResp?.sos;
  // R13-B1: chỉ SOS đang hoạt động mới là "outgoing" — API đã trả sos: null
  // khi không còn SOS hoạt động, nhưng card vẫn tự gate để không render
  // banner cho bản ghi terminal nếu API hồi quy.
  const outgoing =
    sos && sos.original_helper_id === myId && ['awaiting_customer', 'pending'].includes(sos.status)
      ? sos
      : null;
  const now = useNowTick(!!outgoing && outgoing.status === 'awaiting_customer');

  // R22 Mục 1: cho phép nút "Hủy nhận đơn" trên chi tiết đơn thợ kích hoạt
  // mở đúng sheet chọn lý do SOS Backup này (không hủy trực tiếp đơn đã chốt).
  useEffect(() => {
    if (!openSignal || !isMine || !isActive) return;
    if (outgoing) {
      Toast.show({
        type: 'info',
        text1:
          outgoing.status === 'awaiting_customer'
            ? t('sos_helper.awaiting_customer')
            : t('sos_helper.finding_replacement'),
      });
      return;
    }
    setSheetOpen(true);
  }, [openSignal, isMine, isActive, outgoing, t]);

  if (!job) return null;

  // Thợ mới vào đơn này nhờ nhận thay qua SOS Backup
  const replacement = (job as any).sos_backup_replacement;
  if (replacement && replacement.new_helper_id === myId) {
    return (
      <Card
        style={{ backgroundColor: '#EFF6FF', borderColor: '#BFDBFE', borderWidth: 1.5, gap: 6 }}
      >
        <Text style={{ fontWeight: '800', fontSize: fs(15), color: '#1E40AF' }}>
          {t('sos_helper.replacement_title')}
        </Text>
        <Text style={{ fontSize: fs(13), color: tc.textSecondary, lineHeight: 19 }}>
          {t('sos_helper.replacement_desc')}
        </Text>
      </Card>
    );
  }

  if (!isMine || !isActive) return null;

  const cancels7d = profile?.cancellations_last_7_days ?? 0;
  const performanceScore = profile?.performance_score;

  const handleWithdraw = () => {
    if (!outgoing) return;
    Alert.alert(t('sos_helper.withdraw_title'), t('sos_helper.withdraw_desc'), [
      { text: t('common_cancel'), style: 'cancel' },
      {
        text: t('sos_helper.withdraw_confirm'),
        onPress: () => cancelSos.mutate({ sosId: outgoing._id ?? outgoing.sos_id, jobId: job._id }),
      },
    ]);
  };

  // ── Đã có SOS đang chờ xử lý ──────────────────────────────────────────────
  if (outgoing) {
    const isAwaiting = outgoing.status === 'awaiting_customer';
    const deadlineMs = outgoing.decision_deadline
      ? new Date(outgoing.decision_deadline).getTime()
      : null;
    return (
      <Card
        style={{
          gap: 10,
          backgroundColor: isAwaiting ? '#FFFBEB' : '#EFF6FF',
          borderColor: isAwaiting ? '#FDE68A' : '#BFDBFE',
          borderWidth: 1.5,
        }}
      >
        <Text
          style={{ fontWeight: '800', fontSize: fs(15), color: isAwaiting ? '#92400E' : '#1E40AF' }}
        >
          {isAwaiting ? t('sos_helper.awaiting_customer') : t('sos_helper.finding_replacement')}
        </Text>
        <Text style={{ fontSize: fs(13), color: tc.textSecondary, lineHeight: 19 }}>
          {isAwaiting
            ? t('sos_helper.awaiting_desc', {
                reason: getReasonLabel(outgoing.reason),
                deadline: deadlineMs
                  ? t('sos_helper.deadline_text', { countdown: formatCountdown(deadlineMs - now) })
                  : '',
              })
            : t('sos_helper.searching_desc')}
        </Text>
        <Button
          title={t('sos_helper.withdraw_btn')}
          variant="outline"
          loading={cancelSos.isPending}
          onPress={handleWithdraw}
        />
      </Card>
    );
  }

  // ── Chưa có SOS: nút gửi + cảnh báo điểm ───────────────────────────────────
  const pickPhotos = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Toast.show({ type: 'error', text1: t('sos_helper.perm_gallery') });
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: 4,
      quality: 0.8,
    });
    if (!result.canceled) {
      setPhotos(prev => [...prev, ...result.assets.map(a => a.uri)].slice(0, 4));
    }
  };

  const handleSubmit = async () => {
    if (!reason) return;
    let photoUrls: string[] | undefined;
    if (photos.length > 0) {
      setUploadingPhotos(true);
      try {
        photoUrls = await uploadFiles(photos);
      } catch {
        setUploadingPhotos(false);
        // Không chặn SOS vì lỗi tải ảnh — cho thợ chọn thử lại hoặc gửi không kèm ảnh
        Toast.show({
          type: 'error',
          text1: t('sos_helper.upload_fail_title'),
          text2: t('sos_helper.upload_fail_sub'),
        });
        Alert.alert(
          t('sos_helper.upload_fail_alert_title'),
          t('sos_helper.upload_fail_alert_msg'),
          [
            { text: t('sos_helper.retry'), style: 'cancel' },
            { text: t('sos_helper.submit_without_photo'), onPress: () => void doSubmit(undefined) },
          ],
        );
        return;
      }
      setUploadingPhotos(false);
    }
    await doSubmit(photoUrls);
  };

  const doSubmit = async (photoUrls?: string[]) => {
    if (!reason) return;
    try {
      const res = await createSos.mutateAsync({
        jobId: job._id,
        reason,
        note: note.trim() ? note.trim() : undefined,
        photo_urls: photoUrls,
      });
      setSheetOpen(false);
      setReason(null);
      setNote('');
      setPhotos([]);
      const score = (res as any)?.data?.data?.cancellation_score;
      if (score?.warningLevel === 'penalized') {
        Toast.show({
          type: 'error',
          text1: t('sos_helper.penalty_exceeded_title'),
          text2: t('sos_helper.penalty_exceeded_msg', {
            pts: score.points_deducted_now ?? 5,
            total: score.total,
          }),
        });
      } else if (score?.warningLevel === 'approaching') {
        Toast.show({
          type: 'info',
          text1: t('sos_helper.reputation_notice_title'),
          text2: t('sos_helper.reputation_notice_msg', { count: score.cancellationsInWindow }),
        });
      }
    } catch {
      // Toast lỗi đã được hook xử lý
    }
  };

  return (
    <>
      <Card
        style={{ gap: 10, backgroundColor: '#FEF2F2', borderColor: '#FECACA', borderWidth: 1.5 }}
      >
        <Text style={{ fontWeight: '800', fontSize: fs(15), color: '#991B1B' }}>
          {t('sos_helper.trigger_title')}
        </Text>
        <Text style={{ fontSize: fs(13), color: tc.textSecondary, lineHeight: 19 }}>
          {t('sos_helper.trigger_desc')}
        </Text>
        {cancels7d >= 2 && (
          <>
            <Text style={{ fontSize: fs(12.5), color: '#B45309', lineHeight: 18 }}>
              {t('sos_helper.trigger_reputation_warning', {
                cancels: cancels7d,
                score:
                  performanceScore != null
                    ? t('sos_helper.score_suffix', { score: performanceScore })
                    : '',
              })}
            </Text>
            {/* R41: thợ phải đối chiếu được tổng điểm — hiện chi tiết
                4 tiêu chí mới (Khoảng cách 40 / Số đơn 25 / Đánh giá 20 / Hoàn thành 15) + điểm trừ phạt. */}
            {profile?.score_breakdown && (
              <Text style={{ fontSize: fs(12.5), color: tc.textSecondary, lineHeight: 18 }}>
                {t('sos_helper.score_breakdown', {
                  distance: profile.score_breakdown.distance ?? 0,
                  jobs: profile.score_breakdown.jobs ?? 0,
                  rating: profile.score_breakdown.rating ?? 0,
                  completion: profile.score_breakdown.completion ?? 0,
                  penalty:
                    (profile?.penalty_points ?? 0) > 0
                      ? t('sos_helper.score_penalty_suffix', { points: profile.penalty_points })
                      : '',
                })}
              </Text>
            )}
          </>
        )}
        <Button
          title={t('sos_helper.open_modal_btn')}
          variant="danger"
          onPress={() => setSheetOpen(true)}
        />
      </Card>

      {/* Bottom sheet chọn lý do */}
      <Modal
        transparent
        animationType="slide"
        visible={sheetOpen}
        onRequestClose={() => setSheetOpen(false)}
      >
        <View
          style={[
            { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.55)' },
            Platform.OS === 'web' ? ({ zIndex: 9995 } as any) : undefined,
          ]}
        >
          <View
            style={{
              backgroundColor: tc.surface,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              padding: 20,
              gap: 10,
            }}
          >
            <Text style={{ fontWeight: '800', fontSize: fs(16), color: tc.text }}>
              {t('sos_helper.modal_title')}
            </Text>
            <Text style={{ fontSize: fs(13), color: tc.textMuted, lineHeight: 18 }}>
              {t('sos_helper.modal_subtitle')}
            </Text>
            {REASON_CODES.map(code => {
              const selected = reason === code;
              return (
                <TouchableOpacity
                  key={code}
                  onPress={() => setReason(code)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    paddingVertical: 12,
                    paddingHorizontal: 14,
                    borderRadius: 14,
                    borderWidth: 1.5,
                    borderColor: selected ? COLORS.error : COLORS.gray[200],
                    backgroundColor: selected ? '#FEF2F2' : '#fff',
                  }}
                >
                  <View
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: 8,
                      borderWidth: 2,
                      borderColor: selected ? COLORS.error : COLORS.gray[300],
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {selected && (
                      <View
                        style={{
                          width: 9,
                          height: 9,
                          borderRadius: 8,
                          backgroundColor: COLORS.error,
                        }}
                      />
                    )}
                  </View>
                  <Text style={{ fontSize: fs(14.5), fontWeight: '600', color: tc.text }}>
                    {getReasonLabel(code)}
                  </Text>
                </TouchableOpacity>
              );
            })}
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder={t('sos_helper.notes_placeholder')}
              maxLength={300}
              style={{
                borderWidth: 1,
                borderColor: tc.border,
                borderRadius: 14,
                paddingHorizontal: 14,
                paddingVertical: 11,
                fontSize: fs(14),
              }}
            />
            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: fs(13.5), fontWeight: '700', color: tc.text }}>
                {t('sos_helper.photos_label')}
              </Text>
              <Text style={{ fontSize: fs(12.5), color: tc.textMuted, lineHeight: 17 }}>
                {t('sos_helper.photos_hint')}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {photos.map(uri => (
                  <View key={uri}>
                    <Image
                      source={{ uri }}
                      style={{ width: 64, height: 64, borderRadius: 8 }}
                      resizeMode="cover"
                    />
                    <TouchableOpacity
                      onPress={() => setPhotos(prev => prev.filter(p => p !== uri))}
                      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                      style={{
                        position: 'absolute',
                        top: -7,
                        right: -7,
                        width: 22,
                        height: 22,
                        borderRadius: 14,
                        backgroundColor: COLORS.gray[700],
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Text style={{ color: '#fff', fontSize: fs(12), fontWeight: '800' }}>✕</Text>
                    </TouchableOpacity>
                  </View>
                ))}
                {photos.length < 4 && (
                  <TouchableOpacity
                    onPress={() => void pickPhotos()}
                    style={{
                      width: 64,
                      height: 64,
                      borderRadius: 8,
                      borderWidth: 1.5,
                      borderStyle: 'dashed',
                      borderColor: COLORS.gray[300],
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: tc.background,
                    }}
                  >
                    <Text style={{ fontSize: fs(20), color: tc.textMuted }}>＋</Text>
                    <Text style={{ fontSize: fs(10), color: tc.textMuted, fontWeight: '600' }}>
                      {t('sos_helper.add_photo')}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
            <Button
              title={uploadingPhotos ? t('sos_helper.uploading') : t('sos_helper.submit_btn')}
              variant="danger"
              loading={createSos.isPending || uploadingPhotos}
              disabled={!reason}
              onPress={handleSubmit}
            />
            <TouchableOpacity
              onPress={() => setSheetOpen(false)}
              style={{ paddingVertical: 8, alignItems: 'center' }}
            >
              <Text style={{ color: tc.textMuted, fontWeight: '700' }}>{t('common_close')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </>
  );
}
