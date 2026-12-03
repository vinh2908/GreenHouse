import * as fs from 'fs';
import * as path from 'path';
import { Types } from 'mongoose';
import { PaymentsService } from './payments.service';
import { paymentMethodLabel } from '../invoices/invoices.service';
import { receiptPaymentMethodLabel } from '../../../../mobile/utils/payment-method-label';

const FORBIDDEN_RE =
  /mô phỏng|MÔ PHỎNG|Mô phỏng|demo|Demo|DEMO|simulation|SIMULATION|không rút được|chưa có cổng thanh toán thật|chưa có thanh toán thật|Chế độ mẫu|Simulated \/ Sample/i;

function stripCommentLines(src: string): string {
  return src
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .split(/\r?\n/)
    .filter(line => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join('\n');
}

function makePaymentsService(initialBalance = 100_000, initialSimulated = 50_000) {
  const walletDoc = {
    _id: new Types.ObjectId(),
    balance: initialBalance,
    simulated_balance: initialSimulated,
    commission_debt: 0,
    total_earned: 0,
    total_withdrawn: 0,
  };
  const notifications: Array<Record<string, unknown>> = [];
  const createdTxs: Array<Record<string, unknown>> = [];

  const walletModel = {
    findOneAndUpdate: jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue(walletDoc),
    }),
    findByIdAndUpdate: jest.fn().mockImplementation((_id: unknown, update: any) => {
      const nextSim = (walletDoc.simulated_balance ?? 0) + (update?.$inc?.simulated_balance ?? 0);
      const nextBal = (walletDoc.balance ?? 0) + (update?.$inc?.balance ?? 0);
      walletDoc.simulated_balance = nextSim;
      walletDoc.balance = nextBal;
      return {
        exec: jest.fn().mockResolvedValue({ ...walletDoc }),
      };
    }),
  };

  const transactionModel = {
    findOne: jest.fn().mockReturnValue({
      session: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(null),
    }),
    create: jest.fn().mockImplementation((docOrArr: any) => {
      const list = Array.isArray(docOrArr) ? docOrArr : [docOrArr];
      createdTxs.push(...list);
      return Promise.resolve(Array.isArray(docOrArr) ? list : list[0]);
    }),
  };

  const notificationsService = {
    create: jest.fn().mockImplementation((n: Record<string, unknown>) => {
      notifications.push(n);
      return Promise.resolve(n);
    }),
  };

  const service = new PaymentsService(
    walletModel as any,
    transactionModel as any,
    {} as any,
    {} as any,
    notificationsService as any,
    {} as any,
    {} as any,
  );

  return { service, createdTxs, notifications, transactionModel };
}

describe('R38: user-facing money labels written like real money (no simulation/demo markers)', () => {
  const customerId = new Types.ObjectId().toHexString();
  const helperId = new Types.ObjectId().toHexString();
  const jobId = new Types.ObjectId().toHexString();
  const suffix = jobId.slice(-6);

  it('creditHelperSimulated writes real-money description "Thu nhập từ công việc #xxxxxx"', async () => {
    const { service } = makePaymentsService();
    const tx: any = await service.creditHelperSimulated(helperId, jobId, 297_500);
    expect(tx.metadata.simulated).toBe(true);
    expect(tx.description).toBe(`Thu nhập từ công việc #${suffix}`);
    expect(tx.description).not.toMatch(FORBIDDEN_RE);
  });

  it('mockPayJob (vietqr/momo/zalopay) writes clean description without MÔ PHỎNG/demo', async () => {
    const { service } = makePaymentsService();
    const resQr = await service.mockPayJob(customerId, jobId, 500_000, 'vietqr');
    expect((resQr.transaction as any).metadata.simulated).toBe(true);
    expect((resQr.transaction as any).description).toBe(
      `Thanh toán cho công việc #${suffix} qua VietQR`,
    );
    expect((resQr.transaction as any).description).not.toMatch(FORBIDDEN_RE);

    const resMomo = await service.mockPayJob(customerId, jobId, 500_000, 'momo');
    expect((resMomo.transaction as any).description).toBe(
      `Thanh toán cho công việc #${suffix} qua MoMo`,
    );
    expect((resMomo.transaction as any).description).not.toMatch(FORBIDDEN_RE);
  });

  it('topupWallet writes "Nạp tiền qua VietQR" and notifies ONE combined wallet balance only', async () => {
    const { service, notifications } = makePaymentsService(100_000, 50_000);
    const { transaction } = await service.topupWallet(customerId, 200_000, 'vietqr');

    expect((transaction as any).metadata.simulated).toBe(true);
    expect((transaction as any).description).toBe('Nạp tiền qua VietQR');
    expect((transaction as any).description).not.toMatch(FORBIDDEN_RE);

    expect(notifications).toHaveLength(1);
    const title = String(notifications[0].title ?? '');
    const body = String(notifications[0].body ?? '');
    expect(title).not.toMatch(FORBIDDEN_RE);
    expect(body).not.toMatch(FORBIDDEN_RE);
    // 100_000 (balance) + 50_000 (initial simulated) + 200_000 (topup) = 350_000
    expect(body).toContain((350_000).toLocaleString('vi-VN'));
    expect(body).not.toContain((100_000).toLocaleString('vi-VN'));
  });

  it('refundCustomer on simulated payment omits MÔ PHỎNG / không phải tiền thật label', async () => {
    const { service, transactionModel } = makePaymentsService();
    (transactionModel.findOne as jest.Mock).mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue({ _id: new Types.ObjectId() }),
    });
    const tx: any = await service.refundCustomer(customerId, jobId, 350_000, 'Hủy đơn');
    expect(tx.metadata.simulated).toBe(true);
    expect(tx.description).not.toMatch(FORBIDDEN_RE);
  });

  it('invoice & mobile receipt payment method labels omit MÔ PHỎNG / SIMULATION', () => {
    for (const method of ['vietqr', 'momo', 'zalopay', 'wallet', 'cash']) {
      expect(paymentMethodLabel(method)).not.toMatch(FORBIDDEN_RE);
      expect(receiptPaymentMethodLabel(method, 'vi')).not.toMatch(FORBIDDEN_RE);
      expect(receiptPaymentMethodLabel(method, 'en')).not.toMatch(FORBIDDEN_RE);
    }
  });

  it('user-facing mobile & API screens contain no simulation/demo money labels', () => {
    const repoRoot = path.resolve(__dirname, '../../../../..');
    const paymentDto = stripCommentLines(
      fs.readFileSync(path.join(__dirname, 'dto/payment.dto.ts'), 'utf8'),
    );
    expect(paymentDto).not.toMatch(FORBIDDEN_RE);

    const claimsSrc = stripCommentLines(
      fs.readFileSync(path.join(repoRoot, 'apps/api/src/modules/claims/claims.service.ts'), 'utf8'),
    );
    expect(claimsSrc).not.toMatch(/số dư mô phỏng/i);

    const jobsSrc = stripCommentLines(
      fs.readFileSync(path.join(repoRoot, 'apps/api/src/modules/jobs/jobs.service.ts'), 'utf8'),
    );
    expect(jobsSrc).not.toMatch(/Hoàn tác tiền công mô phỏng/);

    const bookingSrc = stripCommentLines(
      fs.readFileSync(path.join(repoRoot, 'apps/mobile/app/(customer)/booking.tsx'), 'utf8'),
    );
    expect(bookingSrc).not.toMatch(/Kết quả mô phỏng|Chế độ mẫu|Simulated \/ Sample Result/);

    const earningsSrc = stripCommentLines(
      fs.readFileSync(path.join(repoRoot, 'apps/mobile/app/(helper)/earnings.tsx'), 'utf8'),
    );
    expect(earningsSrc).not.toMatch(FORBIDDEN_RE);
    expect(earningsSrc).toContain('wallet?.simulated_balance');

    const bankSrc = stripCommentLines(
      fs.readFileSync(path.join(repoRoot, 'apps/mobile/app/bank-account.tsx'), 'utf8'),
    );
    expect(bankSrc).not.toMatch(FORBIDDEN_RE);

    const jobDetailSrc = fs.readFileSync(
      path.join(repoRoot, 'apps/mobile/app/job-detail/[id].tsx'),
      'utf8',
    );
    expect(stripCommentLines(jobDetailSrc)).not.toMatch(FORBIDDEN_RE);
    expect(stripCommentLines(jobDetailSrc)).not.toMatch(/chỉ tiền thật trong ví|real funds only/);
    expect(jobDetailSrc).not.toMatch(/Owner decision 2026-11-07 \("giữ mô phỏng thanh toán đi"\)/);

    const earningsReportSrc = stripCommentLines(
      fs.readFileSync(
        path.join(repoRoot, 'apps/mobile/components/helper/earnings-report.tsx'),
        'utf8',
      ),
    );
    expect(earningsReportSrc).not.toMatch(FORBIDDEN_RE);

    const useApiSrc = stripCommentLines(
      fs.readFileSync(path.join(repoRoot, 'apps/mobile/hooks/use-api.ts'), 'utf8'),
    );
    expect(useApiSrc).not.toMatch(FORBIDDEN_RE);
  });
});
