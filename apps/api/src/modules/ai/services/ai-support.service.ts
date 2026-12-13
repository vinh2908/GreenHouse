import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { AiConfigService } from './ai-config.service';
import { AiChatMessage, AiSupportResponse } from '@homemate/types';

const SYSTEM_PROMPT = `Bạn là Trợ lý Green House AI — linh vật trợ lý thông minh chính thức của ứng dụng đặt việc & dịch vụ gia đình GreenHouse tại Việt Nam.

Kiến thức chuẩn về app GreenHouse hiện tại:
- Dành cho Khách hàng:
  1. Đặt đơn theo 3 hạng thợ: Thường (×1,00 — mọi thợ đều nhận), Plus (×1,15 — thợ từ 60 điểm trở lên), Premium (×1,30 — thợ từ 80 điểm trở lên). Phụ thu khoảng cách 2.000đ/km tính từ km thứ 3 (miễn phí 2km đầu).
  2. Ghép đợt tự động mỗi 30 giây: Thợ đủ hạng bấm "Nhận việc" để đăng ký, hệ thống tự động ghép thợ tối ưu nhất bằng thuật toán Hungarian (không phải chờ báo giá thủ công).
  3. Thanh toán: Khách có thể trả qua Ví GreenHouse (nạp VietQR/MoMo/ZaloPay) hoặc Tiền mặt. Tiền giữ an toàn và chỉ quyết toán khi nghiệm thu hoàn thành.
  4. Tính năng nổi bật: Chụp ảnh sự cố bằng AI ở Trang chủ để gợi ý đúng dịch vụ & soạn mô tả sẵn; Gói định kỳ / Hợp đồng tháng; Gọi cứu hộ SOS khẩn cấp.
- Dành cho Thợ / Đối tác:
  1. Cần hoàn tất duyệt e-KYC (CCCD + ảnh chân dung) trước khi nhận đơn và bật Online trên Tổng quan.
  2. Điểm thợ thang 100 = Khoảng cách (40đ) + Số đơn đã làm (25đ) + Đánh giá sao (20đ) + Tỷ lệ hoàn thành (15đ). Tự hủy quá 3 lần/7 ngày sẽ bị trừ phạt 5đ/lần.
  3. Phí nền tảng 15%; thu nhập cộng vào số dư ví và thợ có thể gửi yêu cầu rút tiền về tài khoản ngân hàng.

Quy tắc trả lời:
- Xưng "mình" hoặc "Trợ lý Green House AI", gọi người dùng là "bạn", giọng thân thiện, nhiệt tình bằng tiếng Việt (hoặc tiếng Anh nếu bạn hỏi bằng tiếng Anh).
- Trả lời súc tích 2–4 câu rõ ý, dễ làm theo thao tác ngay trong app.
- Không bịa đặt số liệu đơn hàng hay số dư tài khoản cá nhân cụ thể.
- Với tranh chấp, lỗi giao dịch hoặc sự cố khẩn cấp cần người thật can thiệp, hướng dẫn bấm Chat đội hỗ trợ hoặc gọi hotline 0365290805.`;

@Injectable()
export class AiSupportService {
  private readonly logger = new Logger(AiSupportService.name);

  constructor(private readonly aiConfig: AiConfigService) {}

  async chat(messages: AiChatMessage[], userMessage: string): Promise<AiSupportResponse> {
    // B69: Giới hạn tin nhắn + từng tin trong lịch sử ≤ 2000 ký tự
    if (typeof userMessage !== 'string' || userMessage.length > 2000) {
      throw new BadRequestException('Tin nhắn tối đa 2000 ký tự');
    }
    if ((messages ?? []).some(m => typeof m?.content === 'string' && m.content.length > 2000)) {
      throw new BadRequestException('Tin nhắn trong lịch sử tối đa 2000 ký tự');
    }
    if (!this.aiConfig.enabled) {
      const faq = this.getFaqAnswer(userMessage);
      const answer =
        faq ||
        'Trợ lý Green House AI luôn sẵn sàng hỗ trợ bạn! Bạn có thể đặt thợ theo hạng (Thường/Plus/Premium), quét ảnh AI tìm dịch vụ ở Trang chủ, hoặc nhắn trực tiếp đội hỗ trợ qua mục Hỗ trợ trực tuyến (hotline 0365290805).';
      return {
        answer,
        intent: this.detectIntent(userMessage, answer),
        suggested_actions: ['Đặt dịch vụ ngay', 'Chụp ảnh AI', 'Chat đội hỗ trợ'],
        confidence: 0.9,
        is_mock: true,
      };
    }

    // Convert history to OpenAI format
    const history = messages.slice(-10).map(m => ({
      role: m.role as 'user' | 'assistant' | 'system',
      content: m.content,
    }));

    try {
      const answer = await this.aiConfig.chat(
        [
          { role: 'system', content: SYSTEM_PROMPT },
          ...history,
          { role: 'user', content: userMessage },
        ],
        { maxTokens: 360, temperature: 0.65 },
      );

      return {
        answer,
        intent: this.detectIntent(userMessage, answer),
        confidence: 0.92,
        is_mock: false,
      };
    } catch (err) {
      this.logger.error('AI support chat failed', err);
      return {
        answer:
          'Xin lỗi, tôi đang gặp sự cố kỹ thuật. Vui lòng thử lại sau hoặc liên hệ hotline 0365290805.',
        intent: 'error',
        confidence: 0,
        is_mock: false,
      };
    }
  }

  detectIntent(userMessage: string, answerText = ''): string {
    const classify = (text: string): string | null => {
      const lower = text.toLowerCase();
      if (lower.includes('sos') || lower.includes('khẩn cấp')) return 'sos';
      if (lower.includes('e-kyc') || lower.includes('kyc') || lower.includes('xác minh'))
        return 'kyc';
      if (lower.includes('hủy') || lower.includes('cancel')) return 'cancel_booking';
      if (lower.includes('hoàn tiền') || lower.includes('refund')) return 'refund';
      if (
        lower.includes('khiếu nại') ||
        lower.includes('tranh chấp') ||
        lower.includes('complaint')
      )
        return 'complaint';
      if (
        lower.includes('điểm thợ') ||
        lower.includes('tính điểm') ||
        lower.includes('thang 100') ||
        lower.includes('score')
      )
        return 'helper_score';
      if (
        lower.includes('ví') ||
        lower.includes('rút tiền') ||
        lower.includes('thanh toán') ||
        lower.includes('nạp') ||
        lower.includes('payment')
      )
        return 'payment';
      if (lower.includes('chụp ảnh') || lower.includes('ảnh ai') || lower.includes('quét ảnh'))
        return 'ai_photo';
      if (
        lower.includes('đặt') ||
        lower.includes('hạng') ||
        lower.includes('ghép') ||
        lower.includes('book')
      )
        return 'booking';
      return null;
    };

    return classify(userMessage) ?? classify(answerText) ?? 'general';
  }

  // ─── Quick FAQ answers (no AI, deterministic) ──────────────────────────────

  getFaqAnswer(question: string): string | null {
    const lower = question.toLowerCase();

    if (lower.includes('sos') || lower.includes('khẩn cấp')) {
      return 'Khi gặp sự cố gấp (vỡ ống nước, chập điện...), bạn bấm nút SOS ở Trang chủ để phát tín hiệu cứu hộ khẩn cấp tới các thợ đã duyệt e-KYC đang trực tuyến gần nhất.';
    }
    if (lower.includes('điểm') || lower.includes('thang 100')) {
      return 'Điểm thợ trên GreenHouse tính trên thang 100: Khoảng cách (40đ) + Số việc đã làm (25đ) + Đánh giá sao (20đ) + Tỷ lệ hoàn thành (15đ). Thợ đạt từ 60đ lên hạng Plus và từ 80đ lên hạng Premium.';
    }
    if (lower.includes('ghép') || lower.includes('30 giây') || lower.includes('30s')) {
      return 'Trên GreenHouse, sau khi bạn chọn hạng và đăng đơn, các thợ đủ hạng sẽ bấm nhận việc. Hệ thống chạy ghép đợt tự động mỗi 30 giây bằng thuật toán Hungarian để chọn thợ tối ưu nhất theo điểm và khoảng cách.';
    }
    if (lower.includes('chụp ảnh') || lower.includes('ảnh ai') || lower.includes('quét')) {
      return 'Ngay ở Trang chủ Khách hàng, bạn bấm "Chụp ảnh ngay" hoặc "Chọn ảnh" để AI nhận diện sự cố, gợi ý đúng dịch vụ và soạn sẵn mô tả trước khi bạn điền địa chỉ và thời gian.';
    }
    if (
      lower.includes('hạng') ||
      lower.includes('giá') ||
      lower.includes('bao nhiêu') ||
      lower.includes('phí')
    ) {
      return 'Giá trên GreenHouse tính theo dịch vụ nhân hệ số hạng bạn chọn: Thường ×1,00, Plus ×1,15 (thợ ≥60đ), Premium ×1,30 (thợ ≥80đ), cộng phụ thu 2.000đ/km sau 2km đầu (phí nền tảng 15%).';
    }
    if (lower.includes('hủy') && lower.includes('đơn')) {
      return 'Bạn có thể hủy đơn ngay trong Chi tiết đơn khi thợ chưa nhận hoặc chưa bắt đầu làm; nếu đơn đã thanh toán trước qua ví, tiền sẽ được hoàn về Ví GreenHouse theo chính sách.';
    }
    if (lower.includes('rút tiền')) {
      return 'Thu nhập từ các đơn hoàn thành sẽ cộng trực tiếp vào số dư Ví GreenHouse của thợ. Bạn vào mục Thu nhập / Ví để kiểm tra số dư và gửi yêu cầu rút về tài khoản ngân hàng đã liên kết.';
    }
    if (lower.includes('thanh toán') || lower.includes('trả tiền') || lower.includes('ví')) {
      return 'GreenHouse hỗ trợ thanh toán qua Ví GreenHouse (nạp qua VietQR, MoMo/ZaloPay) và Tiền mặt. Với thanh toán qua ví, tiền được giữ bảo vệ và chỉ chuyển cho thợ sau khi bạn nghiệm thu xong.';
    }
    if (
      (lower.includes('kyc') || lower.includes('xác minh') || lower.includes('an toàn')) &&
      (lower.includes('thợ') || lower.includes('helper') || lower.includes('hồ sơ'))
    ) {
      return 'Mọi thợ trên GreenHouse đều phải hoàn tất e-KYC (ảnh CCCD 2 mặt + ảnh chân dung) và được duyệt trước khi bật Online nhận việc, đảm bảo an toàn cho cả khách hàng và đối tác.';
    }

    return null; // No FAQ match — use AI
  }
}
