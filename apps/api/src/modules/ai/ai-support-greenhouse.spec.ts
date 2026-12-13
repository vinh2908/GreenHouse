import { AiSupportService } from './services/ai-support.service';

describe('AiSupportService — GreenHouse Mascot Brain', () => {
  const aiConfigDisabled = {
    isFeatureEnabled: jest.fn(() => false),
    enabled: false,
  } as never;

  it('FAQ fallback references GreenHouse R44 rules and never HomeMate', async () => {
    const svc = new AiSupportService(aiConfigDisabled);
    const tierReply = await svc.chat([], 'Giá các hạng thợ tính bao nhiêu?');
    expect(tierReply.answer).toContain('GreenHouse');
    expect(tierReply.answer).toContain('Plus');
    expect(tierReply.answer).not.toContain('HomeMate');
    expect(tierReply.intent).toBe('booking');

    const batchReply = await svc.chat([], 'Ghép đợt 30s là sao?');
    expect(batchReply.answer).toContain('Hungarian');
    expect(batchReply.intent).toBe('booking');

    const scoreReply = await svc.chat([], 'Điểm thợ thang 100 tính thế nào?');
    expect(scoreReply.answer).toContain('40đ');
    expect(scoreReply.intent).toBe('helper_score');

    const payReply = await svc.chat([], 'Thanh toán qua ví như nào?');
    expect(payReply.answer).toContain('GreenHouse');
    expect(payReply.answer).not.toContain('HomeMate');
    expect(payReply.intent).toBe('payment');
  });

  it('Live AI mode uses GreenHouse prompt and classifies intents accurately', async () => {
    const chatSpy = jest.fn(async () => 'Bạn có thể mở mục e-KYC để kiểm tra trạng thái hồ sơ.');
    const aiConfigEnabled = {
      enabled: true,
      isFeatureEnabled: jest.fn(() => true),
      chat: chatSpy,
    } as never;

    const svc = new AiSupportService(aiConfigEnabled);
    const res = await svc.chat([], 'Làm sao duyệt e-KYC thợ?');
    expect(chatSpy).toHaveBeenCalledTimes(1);
    const systemPrompt = (chatSpy.mock.calls[0] as any)[0][0].content;
    expect(systemPrompt).toContain('Trợ lý Green House AI');
    expect(systemPrompt).toContain('GreenHouse');
    expect(systemPrompt).not.toContain('HomeMate');
    expect(res.is_mock).toBe(false);
    expect(res.intent).toBe('kyc');
  });
});
