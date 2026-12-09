import { Types } from 'mongoose';
import { ChatService } from './chat.service';

describe('R44 — Chat 72h inactivity message cleanup cron (d)', () => {
  it('deletes all messages for conversations silent > 3 days (4 days), keeps 2-day conversations, and allows new messages afterward', async () => {
    const now = new Date('2026-12-10T03:00:00+07:00');
    const fourDaysAgo = new Date(now.getTime() - 4 * 24 * 60 * 60 * 1000);
    const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

    const staleConvId = new Types.ObjectId();
    const activeConvId = new Types.ObjectId();
    const userA = new Types.ObjectId();
    const userB = new Types.ObjectId();

    const conversations: any[] = [
      {
        _id: staleConvId,
        job_id: new Types.ObjectId(),
        participants: [userA, userB],
        last_message: 'Cũ 4 ngày',
        last_message_at: fourDaysAgo,
      },
      {
        _id: activeConvId,
        job_id: new Types.ObjectId(),
        participants: [userA, userB],
        last_message: 'Mới 2 ngày',
        last_message_at: twoDaysAgo,
      },
    ];

    const messages: any[] = [
      {
        _id: new Types.ObjectId(),
        conversation_id: staleConvId,
        sender_id: userA,
        content: 'Tin nhắn cũ 1',
        created_at: fourDaysAgo,
      },
      {
        _id: new Types.ObjectId(),
        conversation_id: staleConvId,
        sender_id: userB,
        content: 'Tin nhắn cũ 2',
        created_at: fourDaysAgo,
      },
      {
        _id: new Types.ObjectId(),
        conversation_id: activeConvId,
        sender_id: userA,
        content: 'Tin nhắn còn hạn 2 ngày',
        created_at: twoDaysAgo,
      },
    ];

    const conversationModel: any = {
      find: jest.fn((filter: any) => {
        const lt = filter?.last_message_at?.$lt ? new Date(filter.last_message_at.$lt).getTime() : 0;
        const matched = conversations.filter(
          c => c.last_message_at && new Date(c.last_message_at).getTime() < lt,
        );
        const q: any = {
          select: jest.fn(() => q),
          lean: jest.fn(() => q),
          exec: async () => matched,
        };
        return q;
      }),
      findById: jest.fn((id: any) => ({
        exec: async () => conversations.find(c => String(c._id) === String(id)) ?? null,
      })),
      findByIdAndUpdate: jest.fn((id: any, update: any) => ({
        exec: async () => {
          const c = conversations.find(item => String(item._id) === String(id));
          if (c) Object.assign(c, update);
          return c;
        },
      })),
      updateMany: jest.fn((filter: any, update: any) => ({
        exec: async () => {
          const ids = (filter?._id?.$in ?? []).map(String);
          for (const c of conversations) {
            if (ids.includes(String(c._id))) {
              if (update.$unset?.last_message) delete c.last_message;
            }
          }
          return { modifiedCount: ids.length };
        },
      })),
    };

    const messageModel: any = {
      deleteMany: jest.fn((filter: any) => ({
        exec: async () => {
          const ids = (filter?.conversation_id?.$in ?? []).map(String);
          const before = messages.length;
          for (let i = messages.length - 1; i >= 0; i--) {
            if (ids.includes(String(messages[i].conversation_id))) {
              messages.splice(i, 1);
            }
          }
          return { deletedCount: before - messages.length };
        },
      })),
      create: jest.fn(async (doc: any) => {
        const created = { _id: new Types.ObjectId(), ...doc, created_at: new Date() };
        messages.push(created);
        return created;
      }),
      findById: jest.fn((id: any) => {
        const msg = messages.find(m => String(m._id) === String(id)) ?? null;
        const q: any = {
          populate: jest.fn(() => q),
          exec: async () => msg,
        };
        return q;
      }),
    };

    const chatService: any = new ChatService(
      conversationModel,
      messageModel,
      {} as any,
      { emitToConversation: jest.fn(), emitToUser: jest.fn(), isUserInRoom: jest.fn().mockResolvedValue(false) } as any,
      { create: jest.fn(async () => undefined), notifyChatMessage: jest.fn(async () => undefined) } as any,
    );

    const result = await chatService.purgeStaleConversationMessages(now);
    expect(result.deletedMessages).toBe(2);
    expect(result.affectedConversations).toBe(1);
    expect(conversations.length).toBe(2); // Conversations NOT deleted
    expect(messages.map(m => String(m.conversation_id))).toEqual([String(activeConvId)]);

    // Conversation can still receive new messages cleanly
    const sent = await chatService.sendMessage(String(staleConvId), String(userA), 'Tin mới sau khi dọn');
    expect(sent.content).toBe('Tin mới sau khi dọn');
    expect(messages.some(m => String(m.conversation_id) === String(staleConvId))).toBe(true);
  });
});
