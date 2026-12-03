import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';
import { PaymentsService } from './payments.service';

/**
 * Spec B41–B44: kiểm chứng validation tiền/thanh toán/rút tiền của PaymentsService.
 * Service được khởi tạo trực tiếp với model giả tối thiểu.
 */
describe('PaymentsService - B41/B42/B43/B44 validation', () => {
  const customerId = new Types.ObjectId().toHexString();
  const helperId = new Types.ObjectId().toHexString();
  const jobId = new Types.ObjectId().toHexString();

  function makeService(balance = 1_000_000, pendingWithdrawal: any = null, initialDebt = 0) {
    // H5: mock ví áp dụng $inc lên số dư trong bộ nhớ (như
    // payments-credit-atomic-g2.spec.ts) để các test B43 kiểm chứng số dư
    // THẬT sau trừ phí, thay vì mock cũ trả lại đúng số dư ban đầu bất kể
    // $inc. Guard $gte: không đủ số dư thì trả null (không trừ).
    let currentBalance = balance;
    let currentDebt = initialDebt;
    const walletId = new Types.ObjectId();
    const applyWalletUpdate = (filter: any, update: any) => ({
      exec: jest.fn(async () => {
        // getOrCreateWallet: upsert, chỉ đọc số dư hiện tại.
        if (update?.$setOnInsert) {
          return { _id: walletId, balance: currentBalance, commission_debt: currentDebt };
        }
        // Guard $gte (deductCommissionForCashJob / requestWithdrawal).
        if (filter?.balance?.$gte !== undefined && currentBalance < filter.balance.$gte) {
          return null;
        }
        // R13-N1: guard nợ + áp dụng $inc.commission_debt.
        if (
          filter?.commission_debt?.$gte !== undefined &&
          currentDebt < filter.commission_debt.$gte
        ) {
          return null;
        }
        if (update?.$inc?.balance !== undefined) {
          currentBalance += update.$inc.balance;
        }
        if (update?.$inc?.commission_debt !== undefined) {
          currentDebt += update.$inc.commission_debt;
        }
        return { _id: walletId, balance: currentBalance, commission_debt: currentDebt };
      }),
    });
    const walletModel: any = {
      findOneAndUpdate: jest.fn(applyWalletUpdate),
      findByIdAndUpdate: jest.fn((_id: any, update: any, _options: any) =>
        applyWalletUpdate({}, update),
      ),
    };
    const createdTx: any[] = [];
    const transactionModel: any = {
      // Mongoose: create(obj) -> 1 doc, create([obj]) -> [doc] (refundCustomer dùng dạng mảng + { session })
      create: jest.fn(async (doc: any) => {
        if (Array.isArray(doc)) {
          const txs = doc.map((d: any) => ({ _id: new Types.ObjectId(), ...d }));
          createdTx.push(...txs);
          return txs;
        }
        const tx = { _id: new Types.ObjectId(), ...doc };
        createdTx.push(tx);
        return tx;
      }),
    };
    const withdrawalModel: any = {
      findOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(pendingWithdrawal) }),
      create: jest.fn(async (doc: any) => ({ _id: new Types.ObjectId(), ...doc })),
    };
    const helperModel: any = {
      findOne: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          bank_account: {
            bank_name: 'VCB',
            account_number: '123456',
            account_name: 'NGUYEN VAN A',
          },
        }),
      }),
    };
    const service = new PaymentsService(
      walletModel,
      transactionModel,
      withdrawalModel,
      helperModel,
      { create: jest.fn().mockResolvedValue(undefined) } as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
    );
    return { service, walletModel, transactionModel, withdrawalModel, createdTx };
  }

  describe('B41: mockPayJob chỉ chấp nhận payment_method hợp lệ', () => {
    it('payment_method "bitcoin" → 400', async () => {
      const { service } = makeService();
      await expect(
        service.mockPayJob(customerId, jobId, 500_000, 'bitcoin'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('payment_method rỗng → 400', async () => {
      const { service } = makeService();
      await expect(service.mockPayJob(customerId, jobId, 500_000, '')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('payment_method "wallet" → thành công, ví bị trừ thật số tiền thanh toán', async () => {
      const { service, createdTx } = makeService();
      const result = await service.mockPayJob(customerId, jobId, 500_000, 'wallet');
      expect(result.success).toBe(true);
      expect(createdTx[0].metadata.payment_method).toBe('wallet');
      expect(createdTx[0].balance_before).toBe(1_000_000);
      expect(createdTx[0].balance_after).toBe(500_000);
    });

    it('payment_method "wallet" với số dư không đủ → 400, không ghi giao dịch thanh toán', async () => {
      const { service, createdTx } = makeService(100_000);
      await expect(service.mockPayJob(customerId, jobId, 500_000, 'wallet')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(createdTx).toHaveLength(0);
    });

    // Owner decision 2026-11-07 ("giữ mô phỏng thanh toán đi"):
    // VietQR/MoMo/ZaloPay work as honestly labelled SIMULATION — the job is
    // marked PAID (demo) with metadata.simulated=true, no wallet debit, no
    // real money collected.
    it('payment_method "vietqr" (mô phỏng) → thành công, giao dịch ghi simulated, ví không bị trừ', async () => {
      const { service, createdTx } = makeService();
      const result = await service.mockPayJob(customerId, jobId, 500_000, 'vietqr');
      expect(result.success).toBe(true);
      expect((createdTx[0] as any).metadata.simulated).toBe(true);
      expect((createdTx[0] as any).metadata.payment_method).toBe('vietqr');
      expect((createdTx[0] as any).description).toContain('qua VietQR');
      expect((createdTx[0] as any).description).not.toMatch(/MÔ PHỎNG|demo/i);
      expect((createdTx[0] as any).balance_before).toBe(1_000_000);
      expect((createdTx[0] as any).balance_after).toBe(1_000_000);
    });

    it('payment_method "momo" (mô phỏng) → thành công, giao dịch ghi simulated', async () => {
      const { service, createdTx } = makeService();
      const result = await service.mockPayJob(customerId, jobId, 500_000, 'momo');
      expect(result.success).toBe(true);
      expect((createdTx[0] as any).metadata.simulated).toBe(true);
      expect((createdTx[0] as any).metadata.payment_method).toBe('momo');
      expect((createdTx[0] as any).balance_after).toBe(1_000_000);
    });
  });

  describe('P0-1: topupWallet mô phỏng — không tạo số dư rút được', () => {
    it('nạp 200.000₫ → giao dịch ghi simulated, số dư rút được không đổi', async () => {
      const { service, createdTx } = makeService();
      const { wallet, transaction } = await service.topupWallet(customerId, 200_000, 'vietqr');
      expect((transaction as any).metadata.simulated).toBe(true);
      expect((transaction as any).metadata.simulated_balance_after).toBe(200_000);
      expect((transaction as any).balance_before).toBe(1_000_000);
      expect((transaction as any).balance_after).toBe(1_000_000);
      expect((transaction as any).reference).toMatch(/^SIM-TOPUP-/);
      expect(createdTx[0].balance_after).toBe(1_000_000);
      expect(wallet.balance).toBe(1_000_000);
    });

    it('nạp 100.000,5₫ → 400 (P2-15: số tiền nạp phải là số nguyên)', async () => {
      const { service } = makeService();
      await expect(service.topupWallet(customerId, 100_000.5)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  describe('P0-2 (simulation): creditHelperSimulated / refundCustomer mô phỏng', () => {
    it('cộng 297.500₫ mô phỏng cho thợ → giao dịch ghi simulated, số dư rút được không đổi', async () => {
      const { service } = makeService();
      const tx = await service.creditHelperSimulated(helperId, jobId, 297_500);
      expect((tx as any).metadata.simulated).toBe(true);
      expect((tx as any).metadata.simulated_balance_after).toBe(297_500);
      expect((tx as any).balance_before).toBe(1_000_000);
      expect((tx as any).balance_after).toBe(1_000_000);
      expect((tx as any).reference).toMatch(/^SIM-PAYOUT-/);
    });

    it('đơn đã trả bằng vietqr mô phỏng → hoàn 350.000₫ vào simulated_balance, số dư rút được không đổi', async () => {
      const { service, transactionModel } = makeService();
      // Giả lập: đơn này có giao dịch payment simulated thành công.
      (transactionModel as any).findOne = jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockReturnValue({
            exec: jest.fn().mockResolvedValue({ _id: new Types.ObjectId() }),
          }),
        }),
      });
      const tx = await service.refundCustomer(customerId, jobId, 350_000, 'Hủy đơn mô phỏng');
      expect((tx as any).metadata.simulated).toBe(true);
      expect((tx as any).metadata.simulated_balance_after).toBe(350_000);
      expect((tx as any).balance_before).toBe(1_000_000);
      expect((tx as any).balance_after).toBe(1_000_000);
    });
  });

  describe('B42: refundCustomer / creditHelper chỉ nhận số tiền dương', () => {
    it('hoàn tiền -100.000₫ → 400', async () => {
      const { service } = makeService();
      await expect(
        service.refundCustomer(customerId, jobId, -100_000, 'test'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('hoàn tiền 0₫ → 400', async () => {
      const { service } = makeService();
      await expect(service.refundCustomer(customerId, jobId, 0, 'test')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('hoàn tiền 350.000₫ → thành công, ví tăng đúng 350.000₫', async () => {
      const { service, walletModel, createdTx } = makeService();
      const tx = await service.refundCustomer(customerId, jobId, 350_000, 'Hoàn do hủy đơn');
      expect(tx.amount).toBe(350_000);
      expect(walletModel.findByIdAndUpdate).toHaveBeenCalledWith(
        expect.anything(),
        { $inc: { balance: 350_000 } },
        // B91: refundCustomer chạy trong transaction nên truyền thêm { session } làm đối số thứ 3
        expect.anything(),
      );
      expect(createdTx[0].balance_after).toBe(1_350_000);
    });

    it('cộng tiền thợ -50.000₫ / 0₫ → 400', async () => {
      const { service } = makeService();
      await expect(service.creditHelper(helperId, jobId, -50_000)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(service.creditHelper(helperId, jobId, 0)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('cộng tiền thợ 200.000₫ → thành công', async () => {
      const { service } = makeService();
      const tx = await service.creditHelper(helperId, jobId, 200_000);
      expect(tx.amount).toBe(200_000);
      expect(tx.type).toBe('earning');
    });
  });

  describe('B43: giao dịch hoa hồng tiền mặt ghi đúng tiền hoa hồng', () => {
    it('đơn 500.000₫, phí sàn 10% (50.000₫) → giao dịch commission ghi 50.000₫, không phải 500.000₫', async () => {
      const { service, createdTx } = makeService();
      const tx = await service.deductCommissionForCashJob(helperId, jobId, 50_000, 450_000);
      expect(tx.type).toBe('commission');
      expect(tx.amount).toBe(50_000);
      expect(tx.balance_before).toBe(1_000_000);
      expect(tx.balance_after).toBe(950_000);
      expect(createdTx[0].metadata.helper_net_earned).toBe(450_000);
    });

    it('ví không đủ phí: chỉ trừ tối đa số dư, phần thiếu ghi unpaid_fee; giao dịch ghi đúng số tiền ĐÃ TRỪ (P2-14)', async () => {
      const { service } = makeService(30_000);
      const tx: any = await service.deductCommissionForCashJob(helperId, jobId, 50_000, 450_000);
      expect(tx.amount).toBe(30_000);
      expect(tx.balance_after).toBe(0);
      expect(tx.metadata.platform_fee).toBe(50_000);
      expect(tx.metadata.unpaid_fee).toBe(20_000);
      // R13-N1: phần thiếu 20.000₫ ghi NỢ (không mất lặng nữa).
      expect(tx.metadata.commission_debt_after).toBe(20_000);
    });

    it('ví 0đ: không trừ gì, toàn bộ phí 50.000₫ ghi nợ', async () => {
      const { service } = makeService(0);
      const tx: any = await service.deductCommissionForCashJob(helperId, jobId, 50_000, 450_000);
      expect(tx.amount).toBe(0);
      expect(tx.balance_after).toBe(0);
      expect(tx.metadata.unpaid_fee).toBe(50_000);
      expect(tx.metadata.commission_debt_after).toBe(50_000);
    });
  });

  describe('B44: requestWithdrawal — 1 yêu cầu pending duy nhất + số nguyên', () => {
    it('rút 500.000,5₫ → 400', async () => {
      const { service } = makeService();
      await expect(service.requestWithdrawal(helperId, 500_000.5)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('đã có yêu cầu pending → tạo thêm yêu cầu → 409', async () => {
      const { service } = makeService(1_000_000, {
        _id: new Types.ObjectId(),
        status: 'pending',
        amount: 500_000,
      });
      await expect(service.requestWithdrawal(helperId, 300_000)).rejects.toThrow('đang chờ xử lý');
    });

    it('không có yêu cầu pending, số nguyên → tạo thành công', async () => {
      const { service, withdrawalModel } = makeService();
      const w = await service.requestWithdrawal(helperId, 500_000);
      expect(w.status).toBe('pending');
      expect(w.amount).toBe(500_000);
      expect(withdrawalModel.create).toHaveBeenCalled();
    });
  });
});
