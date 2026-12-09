import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import { Model, Types } from 'mongoose';
import {
  Conversation,
  ConversationDocument,
  Message,
  MessageDocument,
} from './schemas/chat.schema';
import { Job, JobDocument } from '../jobs/schemas/job.schema';
import { AppGateway } from './app.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { SOCKET_EVENTS } from '@homemate/constants';

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    @InjectModel(Conversation.name) private conversationModel: Model<ConversationDocument>,
    @InjectModel(Message.name) private messageModel: Model<MessageDocument>,
    @InjectModel(Job.name) private jobModel: Model<JobDocument>,
    @Inject(forwardRef(() => AppGateway))
    private gateway: AppGateway,
    @Inject(forwardRef(() => NotificationsService))
    private notificationsService: NotificationsService,
  ) {}

  async getOrCreateConversation(
    jobId: string,
    participantIds: string[],
  ): Promise<ConversationDocument> {
    const existing = await this.conversationModel
      .findOne({ job_id: new Types.ObjectId(jobId) })
      .populate('participants', 'full_name avatar phone')
      .exec();
    if (existing) return existing;

    try {
      const newConv = await this.conversationModel.create({
        job_id: new Types.ObjectId(jobId),
        participants: participantIds.map(id => new Types.ObjectId(id)),
      });

      return (await this.conversationModel
        .findById(newConv._id)
        .populate('participants', 'full_name avatar phone')
        .exec()) as ConversationDocument;
    } catch (err: any) {
      // P2-18: Bắt lỗi trùng E11000 khi 2 bên tạo cùng lúc
      if (err?.code === 11000) {
        const found = await this.conversationModel
          .findOne({ job_id: new Types.ObjectId(jobId) })
          .populate('participants', 'full_name avatar phone')
          .exec();
        if (found) return found;
      }
      throw err;
    }
  }

  /** Thêm thành viên vào cuộc trò chuyện của job (dùng cho đơn nhóm — Feature 5) */
  async addParticipantByJob(jobId: string, userId: string): Promise<void> {
    await this.conversationModel
      .findOneAndUpdate(
        { job_id: new Types.ObjectId(jobId) },
        { $addToSet: { participants: new Types.ObjectId(userId) } },
      )
      .exec();
  }

  async getConversationByJob(jobId: string, userId: string): Promise<ConversationDocument> {
    let conv: any = await this.conversationModel
      .findOne({ job_id: new Types.ObjectId(jobId) })
      .populate('participants', 'full_name avatar phone')
      .exec();

    // Nếu chưa có conversation -> kiểm tra Job xem có customer & helper không để tự tạo
    if (!conv) {
      const job = await this.jobModel.findById(jobId).exec();
      if (!job) throw new NotFoundException('Không tìm thấy đơn hàng');

      const customerId = String(job.customer_id);
      const helperId = job.helper_id ? String(job.helper_id) : null;

      if (!helperId) {
        throw new NotFoundException('Đơn hàng chưa có thợ nhận việc, chưa thể mở cuộc trò chuyện');
      }

      // Kiểm tra quyền
      if (userId !== customerId && userId !== helperId) {
        throw new ForbiddenException('Bạn không có quyền truy cập cuộc trò chuyện này');
      }

      conv = await this.getOrCreateConversation(jobId, [customerId, helperId]);
    }

    if (!conv) throw new NotFoundException('Không thể mở cuộc trò chuyện');

    const isParticipant = conv.participants.some(
      (p: any) => p._id?.toString() === userId || p.toString() === userId,
    );
    if (!isParticipant) throw new ForbiddenException();
    return conv;
  }

  async isParticipant(conversationId: string, userId: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(conversationId) || !Types.ObjectId.isValid(userId)) return false;
    const found = await this.conversationModel
      .exists({ _id: new Types.ObjectId(conversationId), participants: new Types.ObjectId(userId) })
      .exec();
    return !!found;
  }

  // B115: đánh dấu phòng chat mở/đóng theo số người đang ở trong room.
  // Không xóa tin nhắn khi đóng — chỉ đổi cờ hiện diện.
  async markConversationClosed(conversationId: string) {
    await this.conversationModel
      .updateOne(
        { _id: new Types.ObjectId(conversationId) },
        { is_closed: true, closed_at: new Date() },
      )
      .exec();
  }

  async markConversationOpen(conversationId: string) {
    await this.conversationModel
      .updateOne(
        { _id: new Types.ObjectId(conversationId) },
        { is_closed: false, $unset: { closed_at: 1 } },
      )
      .exec();
  }

  async getMessages(conversationId: string, userId: string, page = 1, limit = 50) {
    const conv = await this.conversationModel.findById(conversationId).exec();
    if (!conv) throw new NotFoundException('Không tìm thấy cuộc trò chuyện');
    const isParticipant = conv.participants.some(p => p.toString() === userId);
    if (!isParticipant) throw new ForbiddenException();

    const skip = (page - 1) * limit;
    const messages = await this.messageModel
      .find({ conversation_id: new Types.ObjectId(conversationId) })
      .populate('sender_id', 'full_name avatar')
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(limit)
      .exec();

    return messages.reverse(); // Oldest first
  }

  async sendMessage(
    conversationId: string,
    senderId: string,
    content: string,
    type = 'text',
  ): Promise<MessageDocument> {
    // B70 & P3-4: Tin nhắn không được rỗng, tối đa 2000 ký tự, type chỉ nhận text / image / location
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new BadRequestException('Nội dung tin nhắn không được để trống');
    }
    if (content.length > 2000) {
      throw new BadRequestException('Tin nhắn tối đa 2000 ký tự');
    }
    if (!['text', 'image', 'location'].includes(type)) {
      throw new BadRequestException('Loại tin nhắn không hợp lệ (text, image, location)');
    }
    const conv = await this.conversationModel.findById(conversationId).exec();
    if (!conv) throw new NotFoundException('Không tìm thấy cuộc trò chuyện');
    const isParticipant = conv.participants.some(p => p.toString() === senderId);
    if (!isParticipant) throw new ForbiddenException();

    const message = await this.messageModel.create({
      conversation_id: new Types.ObjectId(conversationId),
      sender_id: new Types.ObjectId(senderId),
      content,
      type,
      read_by: [new Types.ObjectId(senderId)],
    });

    // Update conversation last message
    await this.conversationModel
      .findByIdAndUpdate(conversationId, {
        last_message: content,
        last_message_type: type,
        last_message_at: new Date(),
      })
      .exec();

    const populatedMsg = await this.messageModel
      .findById(message._id)
      .populate('sender_id', 'full_name avatar')
      .exec();

    // ── Realtime: A82: Chỉ emit 1 lần tới phòng hội thoại để tránh nhân đôi tin nhắn
    try {
      this.gateway.emitToConversation(conversationId, SOCKET_EVENTS.CHAT_NEW_MESSAGE, {
        conversation_id: conversationId,
        message: populatedMsg,
      });
    } catch {
      // Ignore socket error if offline
    }

    // Notify recipients who are not currently looking at this conversation.
    const senderName =
      (populatedMsg?.sender_id as unknown as { full_name?: string })?.full_name ?? 'Tin nhắn';
    for (const pId of conv.participants) {
      const recipientId = String(pId);
      if (recipientId === senderId) continue;
      const watching = await this.gateway
        .isUserInRoom(recipientId, `chat:${conversationId}`)
        .catch(() => false);
      if (!watching) {
        await this.notificationsService
          .notifyChatMessage(
            recipientId,
            senderName,
            type === 'text' ? content : '[Hình ảnh]',
            conversationId,
            conv.job_id ? String(conv.job_id) : undefined,
          )
          .catch(() => undefined);
      }
    }

    return populatedMsg as MessageDocument;
  }

  async markRead(conversationId: string, userId: string) {
    // A68: Chỉ người trong cuộc trò chuyện mới được đánh dấu đã đọc
    const conv = await this.conversationModel.findById(conversationId).exec();
    if (!conv) {
      throw new NotFoundException('Cuộc trò chuyện không tồn tại');
    }
    const isParticipant = conv.participants.some(p => String(p) === userId);
    if (!isParticipant) {
      throw new ForbiddenException('Bạn không phải là người tham gia cuộc trò chuyện này');
    }

    await this.messageModel
      .updateMany(
        {
          conversation_id: new Types.ObjectId(conversationId),
          read_by: { $nin: [new Types.ObjectId(userId)] },
        },
        { $addToSet: { read_by: new Types.ObjectId(userId) } },
      )
      .exec();
    await this.notificationsService.markConversationRead(userId, conversationId);
  }

  async getUserConversations(userId: string): Promise<any[]> {
    const convs = await this.conversationModel
      .find({ participants: new Types.ObjectId(userId) })
      .populate('participants', 'full_name avatar phone')
      .populate('job_id', 'title status')
      .sort({ last_message_at: -1 })
      .lean()
      .exec();

    if (!convs.length) return [];

    const userObjId = new Types.ObjectId(userId);
    const convIds = convs.map(c => c._id);

    const unreadCounts = await this.messageModel.aggregate([
      {
        $match: {
          conversation_id: { $in: convIds },
          read_by: { $ne: userObjId },
        },
      },
      {
        $group: {
          _id: '$conversation_id',
          count: { $sum: 1 },
        },
      },
    ]);

    const countMap = new Map<string, number>();
    for (const item of unreadCounts) {
      countMap.set(String(item._id), item.count);
    }

    return convs.map(c => ({
      ...c,
      unread_count: countMap.get(String(c._id)) || 0,
    }));
  }

  /** R44: Tự động xóa toàn bộ tin nhắn của cuộc trò chuyện im lặng quá 72 giờ (03:00 hàng ngày). */
  @Cron('0 3 * * *', { timeZone: 'Asia/Ho_Chi_Minh' })
  async purgeStaleConversationMessages(
    now = new Date(),
  ): Promise<{ deletedMessages: number; affectedConversations: number }> {
    const cutoff = new Date(now.getTime() - 72 * 60 * 60 * 1000);
    const staleConvs = await this.conversationModel
      .find({ last_message_at: { $lt: cutoff } })
      .select('_id')
      .lean()
      .exec();

    if (!staleConvs || staleConvs.length === 0) {
      this.logger.log('[ChatCleanup] 0 stale conversations (>72h inactive)');
      return { deletedMessages: 0, affectedConversations: 0 };
    }

    const convIds = staleConvs.map((c: any) => c._id);
    const deleteRes = await this.messageModel
      .deleteMany({ conversation_id: { $in: convIds } })
      .exec();
    const deletedMessages = Number((deleteRes as any)?.deletedCount ?? 0);

    // Clear preview text while keeping Conversation + participants + job_id intact so new messages still work.
    await this.conversationModel
      .updateMany({ _id: { $in: convIds } }, { $unset: { last_message: 1 } })
      .exec()
      .catch(() => undefined);

    this.logger.log(
      `[ChatCleanup] Deleted ${deletedMessages} messages from ${convIds.length} conversations inactive > 72h`,
    );
    return {
      deletedMessages,
      affectedConversations: convIds.length,
    };
  }
}
