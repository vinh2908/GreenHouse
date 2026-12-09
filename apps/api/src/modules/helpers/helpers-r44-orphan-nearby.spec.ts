import { Types } from 'mongoose';
import { HelpersService } from './helpers.service';

describe('R44 — Hide orphan helper profiles (user_id null/missing) from nearby helpers (h)', () => {
  it('excludes orphan profile 6ae947c08e254e50cbc54a93 with user_id null from findNearby results', async () => {
    const orphanId = new Types.ObjectId('6ae947c08e254e50cbc54a93');
    const validUserId = new Types.ObjectId();

    const dbProfiles = [
      {
        _id: orphanId,
        user_id: null,
        rating: 5,
        completed_jobs: 1,
        performance_score: 100,
        location: { type: 'Point', coordinates: [108.15, 16.06] },
      },
      {
        _id: new Types.ObjectId(),
        user_id: {
          _id: validUserId,
          full_name: 'Thợ Thật',
          avatar: null,
          status: 'active',
          is_deleted: false,
        },
        rating: 5,
        completed_jobs: 27,
        performance_score: 48,
        location: { type: 'Point', coordinates: [108.18, 16.05] },
      },
    ];

    let capturedQuery: any = null;
    const helperModel: any = {
      find: jest.fn((query: any) => {
        capturedQuery = query;
        const filtered = dbProfiles.filter(p => {
          if (query?.user_id?.$ne === null && p.user_id == null) return false;
          return true;
        });
        const q: any = {
          select: jest.fn(() => q),
          populate: jest.fn(() => q),
          limit: jest.fn(() => q),
          exec: async () => filtered,
        };
        return q;
      }),
    };

    const helpersService = new HelpersService(
      helperModel,
      {} as any,
      {} as any,
      undefined,
    );

    const res = await helpersService.findNearby([108.18, 16.05], 15);
    expect(capturedQuery?.user_id).toEqual({ $ne: null });
    expect(res).toHaveLength(1);
    expect(res.some((r: any) => String(r._id) === String(orphanId))).toBe(false);
    expect(res[0].user_id?.full_name).toBe('Thợ Thật');
  });
});
