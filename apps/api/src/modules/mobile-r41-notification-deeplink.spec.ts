import {
  consumePendingColdStartNotificationRoute,
  extractNotificationPayload,
  markSplashComplete,
  queueColdStartNotificationResponse,
  resetColdStartNotificationStateForTests,
  resolveNotificationRoute,
} from '@/utils/notification-route';

describe('R41 Part C: Notification Deep-link (không mở nhầm Dashboard khi cold start)', () => {
  beforeEach(() => {
    resetColdStartNotificationStateForTests();
  });

  it('resolveNotificationRoute đưa khách -> /job-detail/[id] và thợ -> /helper-job-detail/[id] cho cả job_id và jobId', () => {
    const customerRoute = resolveNotificationRoute(
      { type: 'job_confirmed', data: { job_id: 'job_123' } },
      'customer',
      ['customer'],
    );
    expect(customerRoute).toEqual({
      pathname: '/job-detail/[id]',
      params: { id: 'job_123' },
    });

    const helperRoute = resolveNotificationRoute(
      { type: 'new_job_nearby', data: { jobId: 'job_456' } },
      'helper',
      ['helper'],
    );
    expect(helperRoute).toEqual({
      pathname: '/helper-job-detail/[id]',
      params: { id: 'job_456' },
    });

    const helperQuoteAccepted = resolveNotificationRoute(
      { type: 'quote_accepted', data: { job_id: 'job_789' } },
      'helper',
      ['helper'],
    );
    expect(helperQuoteAccepted).toEqual({
      pathname: '/helper-job-detail/[id]',
      params: { id: 'job_789' },
    });
  });

  it('cold start (app vừa vuốt tắt khỏi đa nhiệm): đợi splash xong rồi lấy đúng route chi tiết đơn, không mất vào Dashboard', () => {
    const response: any = {
      notification: {
        request: {
          identifier: 'notif-cold-1',
          content: {
            data: {
              type: 'job_status_changed',
              job_id: '69c123456789abcdef012345',
            },
          },
        },
      },
    };

    const payload = extractNotificationPayload(response);
    expect(payload).toEqual({
      type: 'job_status_changed',
      data: { type: 'job_status_changed', job_id: '69c123456789abcdef012345' },
    });

    // Splash chưa xong -> phải giữ pending trong hàng đợi cold-start, chưa consume sớm
    queueColdStartNotificationResponse(response);

    markSplashComplete();

    const helperRoute = consumePendingColdStartNotificationRoute('helper', ['helper']);
    expect(helperRoute).toEqual({
      pathname: '/helper-job-detail/[id]',
      params: { id: '69c123456789abcdef012345' },
    });

    // Không điều hướng lặp lần thứ 2
    expect(consumePendingColdStartNotificationRoute('helper', ['helper'])).toBeNull();
  });

  it('các loại thông báo khác giữ nguyên (payment_success thợ -> earnings, withdrawal_processed -> earnings, kyc -> kyc)', () => {
    expect(
      resolveNotificationRoute({ type: 'payment_success', data: { job_id: 'j1' } }, 'helper', [
        'helper',
      ]),
    ).toEqual({ pathname: '/(helper)/earnings' });

    expect(
      resolveNotificationRoute({ type: 'withdrawal_processed', data: {} }, 'helper', ['helper']),
    ).toEqual({ pathname: '/(helper)/earnings' });

    expect(resolveNotificationRoute({ type: 'kyc_approved', data: {} }, 'helper', ['helper'])).toEqual(
      { pathname: '/kyc' },
    );
  });
});
