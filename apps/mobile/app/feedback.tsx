import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Input, Card, NoticeBanner, ScreenHeader, PALETTE } from '@/components/ui';
import apiClient from '@/services/api-client';
import { useAuthStore } from '@/stores/auth.store';
import { useTranslation } from '@/hooks/use-i18n';

export default function FeedbackScreen() {
  const router = useRouter();
  const user = useAuthStore(s => s.user);
  const { t, fs, lang } = useTranslation();
  const qc = useQueryClient();
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState(false);
  const history = useQuery({
    queryKey: ['feedback', 'my'],
    enabled: !!user,
    queryFn: async () => (await apiClient.get('/feedback/my')).data.data,
  });
  const submit = useMutation({
    mutationFn: () => apiClient.post('/feedback', { message: message.trim() }),
    onSuccess: () => {
      setMessage('');
      setSent(true);
      qc.invalidateQueries({ queryKey: ['feedback'] });
    },
  });
  return (
    <View style={{ flex: 1, backgroundColor: PALETTE.canvas }}>
      <ScreenHeader
        title={lang === 'en' ? 'App Feedback' : 'Góp ý ứng dụng'}
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/(customer)/profile'))}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
        <Text style={{ fontSize: fs(13.5), color: PALETTE.inkSecondary, lineHeight: 20 }}>
          {lang === 'en'
            ? 'Report a bug or suggest improvements. Your message is delivered to administrators.'
            : 'Gửi lỗi bạn gặp hoặc đề xuất cải thiện. Nội dung được gửi đến quản trị viên.'}
        </Text>
        {!user ? (
          <Button
            title={lang === 'en' ? 'Log in to send feedback' : 'Đăng nhập để gửi góp ý'}
            onPress={() => router.push('/(auth)/login')}
          />
        ) : (
          <>
            <Card padding="lg" style={{ gap: 14 }}>
              <Input
                label={lang === 'en' ? 'Feedback content' : 'Nội dung góp ý'}
                multiline
                value={message}
                onChangeText={v => {
                  setMessage(v);
                  setSent(false);
                }}
                maxLength={2000}
                placeholder={
                  lang === 'en' ? 'Describe in at least 10 characters' : 'Mô tả ít nhất 10 ký tự'
                }
                style={{ minHeight: 96, textAlignVertical: 'top' }}
              />
              <Button
                title={lang === 'en' ? 'Send feedback' : 'Gửi góp ý'}
                loading={submit.isPending}
                disabled={message.trim().length < 10}
                onPress={() => submit.mutate()}
              />
              {sent && (
                <NoticeBanner
                  tone="success"
                  title={lang === 'en' ? 'Feedback sent. Thank you!' : 'Đã gửi góp ý. Cảm ơn bạn!'}
                />
              )}
              {submit.isError && (
                <NoticeBanner
                  tone="error"
                  title={
                    lang === 'en'
                      ? 'Failed to send feedback. Your text is kept so you can try again.'
                      : 'Chưa gửi được góp ý. Nội dung vẫn được giữ để bạn thử lại.'
                  }
                />
              )}
            </Card>
            <Text
              style={{ fontWeight: '800', fontSize: fs(15.5), color: PALETTE.ink, marginTop: 4 }}
            >
              {lang === 'en' ? 'Submitted feedback' : 'Góp ý đã gửi'}
            </Text>
            {history.isError && (
              <Button
                title={lang === 'en' ? 'Reload feedback' : 'Tải lại góp ý'}
                variant="outline"
                size="sm"
                onPress={() => history.refetch()}
              />
            )}
            {history.data?.map((item: any) => (
              <Card key={item._id} style={{ gap: 8 }}>
                <Text style={{ fontSize: fs(14), color: PALETTE.ink, lineHeight: 20 }}>
                  {item.message}
                </Text>
                <Badge
                  size="sm"
                  tone={item.status === 'resolved' ? 'success' : 'warning'}
                  label={
                    item.status === 'resolved'
                      ? lang === 'en'
                        ? 'Resolved'
                        : 'Đã xử lý'
                      : lang === 'en'
                        ? 'Pending'
                        : 'Đang chờ xử lý'
                  }
                />
              </Card>
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}
