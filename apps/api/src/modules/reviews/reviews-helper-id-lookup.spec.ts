import { Types } from 'mongoose';
import { ReviewsService } from './reviews.service';

describe('ReviewsService — helper review lookup accepts both User._id and HelperProfile._id', () => {
  const vinhUserId = new Types.ObjectId();
  const vinhProfileId = new Types.ObjectId();
  const minhUserId = new Types.ObjectId();
  const minhProfileId = new Types.ObjectId();
  const zeroUserId = new Types.ObjectId();
  const zeroProfileId = new Types.ObjectId();

  const storedReviews = [
    {
      _id: new Types.ObjectId(),
      helper_id: vinhUserId,
      rating: 5,
      comment: 'Vinh làm rất kỹ',
      is_hidden: false,
      created_at: new Date('2026-12-10T10:00:00Z'),
    },
    {
      _id: new Types.ObjectId(),
      helper_id: vinhUserId,
      rating: 4,
      comment: 'Vinh đúng giờ',
      is_hidden: false,
      created_at: new Date('2026-12-09T10:00:00Z'),
    },
    {
      _id: new Types.ObjectId(),
      helper_id: minhUserId,
      rating: 5,
      comment: 'Minh nhiệt tình',
      is_hidden: false,
      created_at: new Date('2026-12-08T10:00:00Z'),
    },
  ];

  const profiles = [
    { _id: vinhProfileId, user_id: vinhUserId },
    { _id: minhProfileId, user_id: minhUserId },
    { _id: zeroProfileId, user_id: zeroUserId },
  ];

  function createService() {
    const reviewModel: any = {
      find: jest.fn((query: any) => {
        const targetUid = String(query.helper_id);
        const matched = storedReviews
          .filter(r => String(r.helper_id) === targetUid && !r.is_hidden)
          .sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
        const chain: any = {
          populate: jest.fn(() => chain),
          sort: jest.fn(() => chain),
          skip: jest.fn((n: number) => {
            chain._skip = n;
            return chain;
          }),
          limit: jest.fn((n: number) => {
            chain._limit = n;
            return chain;
          }),
          exec: jest.fn(async () =>
            matched.slice(chain._skip ?? 0, (chain._skip ?? 0) + (chain._limit ?? 10)),
          ),
        };
        return chain;
      }),
      countDocuments: jest.fn((query: any) => ({
        exec: async () =>
          storedReviews.filter(r => String(r.helper_id) === String(query.helper_id) && !r.is_hidden)
            .length,
      })),
    };

    const helperModel: any = {
      findById: jest.fn((id: any) => ({
        select: jest.fn(() => ({
          lean: jest.fn(() => ({
            exec: async () => profiles.find(p => String(p._id) === String(id)) ?? null,
          })),
        })),
      })),
    };

    const jobModel: any = {};
    const notificationsService: any = {};
    return new ReviewsService(reviewModel, jobModel, helperModel, notificationsService);
  }

  it('returns Vinh reviews when called with HelperProfile._id (as customer home nearby cards do) and matches count', async () => {
    const service = createService();
    const res = await service.getHelperReviews(vinhProfileId.toString(), 1, 10);

    expect(res.total).toBe(2);
    expect(res.reviews).toHaveLength(2);
    expect(res.reviews[0]?.comment).toBe('Vinh làm rất kỹ');
    expect(res.reviews.every((r: any) => String(r.helper_id) === vinhUserId.toString())).toBe(true);
  });

  it('returns Minh reviews when called with either User._id or HelperProfile._id without leaking Vinh reviews', async () => {
    const service = createService();
    const byProfile = await service.getHelperReviews(minhProfileId.toString(), 1, 10);
    const byUser = await service.getHelperReviews(minhUserId.toString(), 1, 10);

    expect(byProfile.total).toBe(1);
    expect(byUser.total).toBe(1);
    expect(byProfile.reviews[0]?.comment).toBe('Minh nhiệt tình');
    expect(byProfile.reviews.some((r: any) => String(r.helper_id) === vinhUserId.toString())).toBe(
      false,
    );
  });

  it('returns empty list and total 0 for helper with 0 reviews', async () => {
    const service = createService();
    const res = await service.getHelperReviews(zeroProfileId.toString(), 1, 10);
    expect(res.total).toBe(0);
    expect(res.reviews).toEqual([]);
  });
});
