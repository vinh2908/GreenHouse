import { Types } from 'mongoose';
import { PaymentsService } from './payments.service';

describe('R39 — Real money flow (balance-only for all new transactions)', () => {
  const userId = new Types.ObjectId().toHexString();
  const helperId = new Types.ObjectId().toHexString();
  const jobId = new Types.ObjectId().toHexString();

  function makeStatefulService(opts?: {
    initialBalance?: number;
    initialSimulated?: number;
    initialDebt?: number;
    hasOldSimulatedPaymentTx?: boolean;
  }) {
    const state = {
      _id: new Types.ObjectId(),
      user_id: new Types.ObjectId(userId),
      balance: opts?.initialBalance ?? 0,
      simulated_balance: opts?.initialSimulated ?? 0,
      commission_debt: opts?.initialDebt ?? 0,
      total_earned: 0,
      total_withdrawn: 0,
    };

    const createdTxs: any[] = [];
    const notifications: any[] = [];

    const walletModel: any = {
      findOneAndUpdate: jest.fn((filter: any, update: any) => {
        if (update?.$setOnInsert) {
          return { exec: jest.fn().mockResolvedValue({ ...state }) };
        }
        // Handle atomic $gte guard on balance or commission_debt
        if (filter?.balance?.$gte !== undefined && state.balance < filter.balance.$gte) {
          return { exec: jest.fn().mockResolvedValue(null) };
        }
        if (
          filter?.commission_debt?.$gte !== undefined &&
          state.commission_debt < filter.commission_debt.$gte
        ) {
          return { exec: jest.fn().mockResolvedValue(null) };
        }
        if (update?.$inc) {
          state.balance += update.$inc.balance ?? 0;
          state.simulated_balance += update.$inc.simulated_balance ?? 0;
          state.commission_debt += update.$inc.commission_debt ?? 0;
          state.total_earned += update.$inc.total_earned ?? 0;
        }
        return { exec: jest.fn().mockResolvedValue({ ...state }) };
      }),
      findByIdAndUpdate: jest.fn((_id: any, update: any) => {
        if (update?.$inc) {
          state.balance += update.$inc.balance ?? 0;
          state.simulated_balance += update.$inc.simulated_balance ?? 0;
          state.commission_debt += update.$inc.commission_debt ?? 0;
          state.total_earned += update.$inc.total_earned ?? 0;
        }
        return { exec: jest.fn().mockResolvedValue({ ...state }) };
      }),
    };

    const transactionModel: any = {
      create: jest.fn((docs: any) => {
        const arr = Array.isArray(docs) ? docs : [docs];
        const saved = arr.map(d => ({ _id: new Types.ObjectId(), ...d }));
        createdTxs.push(...saved);
        return Array.isArray(docs) ? saved : saved[0];
      }),
      findOne: jest.fn((query: any) => {
        let matched: any = null;
        if (
          query?.type === 'payment' &&
          query?.['metadata.simulated'] === true &&
          opts?.hasOldSimulatedPaymentTx
        ) {
          matched = { _id: new Types.ObjectId(), metadata: { simulated: true } };
        }
        const chain: any = {
          select: jest.fn().mockReturnThis(),
          session: jest.fn().mockReturnThis(),
          lean: jest.fn().mockReturnThis(),
          exec: jest.fn().mockResolvedValue(matched),
        };
        return chain;
      }),
    };

    const withdrawalModel: any = { findOne: jest.fn(), create: jest.fn() };
    const helperModel: any = {
      findOneAndUpdate: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }),
    };
    const notificationsService: any = {
      create: jest.fn((payload: any) => {
        notifications.push(payload);
        return Promise.resolve({ _id: new Types.ObjectId() });
      }),
    };
    const vouchersService: any = {
      previewDiscount: jest.fn(),
      redeemVoucher: jest.fn(),
    };
    const loyaltyService: any = {
      calculateRedemptionDiscount: jest.fn(),
      redeemPoints: jest.fn(),
    };

    const service = new PaymentsService(
      walletModel,
      transactionModel,
      withdrawalModel,
      helperModel,
      notificationsService,
      vouchersService,
      loyaltyService,
    );

    return {
      service,
      state,
      createdTxs,
      notifications,
      walletModel,
    };
  }

  it('topupWallet cộng tiền thẳng vào balance, không ghi simulated_balance, metadata.simulated === false', async () => {
    const { service, state, createdTxs, notifications } = makeStatefulService({
      initialBalance: 100_000,
      initialSimulated: 0,
    });

    const result = await service.topupWallet(userId, 200_000, 'vietqr');

    expect(state.balance).toBe(300_000);
    expect(state.simulated_balance).toBe(0);
    expect(result.wallet.balance).toBe(300_000);
    expect(createdTxs[0].balance_before).toBe(100_000);
    expect(createdTxs[0].balance_after).toBe(300_000);
    expect(createdTxs[0].metadata.simulated).toBe(false);
    expect(createdTxs[0].reference).not.toMatch(/^SIM-/);
    expect(notifications[0].body).toContain('300.000₫');
    expect(notifications[0].payload.balance).toBe(300_000);
  });

  it('mockPayJob qua VietQR/MoMo/ZaloPay ghi metadata.simulated === false cho giao dịch mới', async () => {
    const { service, createdTxs } = makeStatefulService({ initialBalance: 0 });

    await service.mockPayJob(userId, jobId, 170_000, 'vietqr');

    expect(createdTxs[0].type).toBe('payment');
    expect(createdTxs[0].metadata.payment_method).toBe('vietqr');
    expect(createdTxs[0].metadata.simulated).toBe(false);
    expect(await service.hasSimulatedOnlinePayment(jobId)).toBe(false);
  });

  it('xóa creditHelperSimulated + mọi thu nhập thợ mới cộng thẳng vào balance', async () => {
    const { service, state, createdTxs } = makeStatefulService({
      initialBalance: 50_000,
      initialSimulated: 0,
    });

    expect((service as any).creditHelperSimulated).toBeUndefined();

    const tx = await service.creditHelper(helperId, jobId, 425_000);
    expect(state.balance).toBe(475_000);
    expect(state.simulated_balance).toBe(0);
    expect(state.total_earned).toBe(425_000);
    expect(tx.balance_before).toBe(50_000);
    expect(tx.balance_after).toBe(475_000);
    expect(createdTxs[0].metadata?.simulated).toBe(false);
  });

  it('refundCustomer cho giao dịch mới hoàn về balance với metadata.simulated === false; giao dịch cũ giữ tương thích', async () => {
    const newFlow = makeStatefulService({
      initialBalance: 100_000,
      initialSimulated: 0,
      hasOldSimulatedPaymentTx: false,
    });
    const txNew = await newFlow.service.refundCustomer(
      userId,
      jobId,
      150_000,
      'Khách hủy đơn hợp lệ',
    );
    expect(newFlow.state.balance).toBe(250_000);
    expect(newFlow.state.simulated_balance).toBe(0);
    expect(txNew.balance_before).toBe(100_000);
    expect(txNew.balance_after).toBe(250_000);
    expect(txNew.metadata?.simulated).toBe(false);

    // Giao dịch cũ (pre-R39) có metadata.simulated=true vẫn giữ cơ chế hoàn theo nguồn
    const legacyFlow = makeStatefulService({
      initialBalance: 100_000,
      initialSimulated: 0,
      hasOldSimulatedPaymentTx: true,
    });
    const txLegacy = await legacyFlow.service.refundCustomer(userId, jobId, 150_000, 'Hoàn đơn cũ');
    expect(legacyFlow.state.balance).toBe(100_000);
    expect(legacyFlow.state.simulated_balance).toBe(150_000);
    expect(txLegacy.metadata?.simulated).toBe(true);
  });

  it('deductCommissionForCashJob trừ phí sàn từ balance thật, thiếu thì ghi nợ commission_debt', async () => {
    const full = makeStatefulService({ initialBalance: 100_000, initialSimulated: 0 });
    const txFull = await full.service.deductCommissionForCashJob(helperId, jobId, 30_000, 170_000);
    expect(full.state.balance).toBe(70_000);
    expect(full.state.simulated_balance).toBe(0);
    expect(full.state.commission_debt).toBe(0);
    expect(txFull.type).toBe('commission');
    expect(txFull.amount).toBe(30_000);
    expect(txFull.balance_before).toBe(100_000);
    expect(txFull.balance_after).toBe(70_000);

    // Ví không đủ phí: trừ tối đa số dư còn lại, phần thiếu ghi nợ
    const short = makeStatefulService({ initialBalance: 10_000, initialSimulated: 0 });
    const txShort = await short.service.deductCommissionForCashJob(
      helperId,
      jobId,
      30_000,
      170_000,
    );
    expect(short.state.balance).toBe(0);
    expect(short.state.simulated_balance).toBe(0);
    expect(short.state.commission_debt).toBe(20_000);
    expect(txShort.amount).toBe(10_000);
    expect(txShort.balance_after).toBe(0);
  });
});
