import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OtpService } from './otp.service';

describe('OtpService — cryptographically secure OTP generation (crypto.randomInt)', () => {
  const originalEnv = process.env;

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = originalEnv;
  });

  it('uses crypto.randomInt instead of Math.random and preserves 6-digit numeric format', async () => {
    process.env = { ...originalEnv, NODE_ENV: 'development', OTP_BYPASS: 'true' };
    const mathRandomSpy = jest.spyOn(Math, 'random');

    const createdDocs: any[] = [];
    const otpModel: any = {
      countDocuments: jest.fn(() => ({ exec: async () => 0 })),
      deleteMany: jest.fn(() => ({ exec: async () => ({}) })),
      create: jest.fn(async (doc: any) => {
        createdDocs.push(doc);
        return doc;
      }),
    };
    const configService: any = { get: jest.fn(() => undefined) };
    const mailService: any = { sendOtpEmail: jest.fn(async () => true) };

    const service = new OtpService(otpModel, configService, mailService);
    const code = await service.sendOtp('user@example.com', 'verify');

    expect(code).toMatch(/^\d{6}$/);
    expect(createdDocs[0]?.code).toBe(code);
    expect(mathRandomSpy).not.toHaveBeenCalled();

    const source = readFileSync(join(__dirname, 'otp.service.ts'), 'utf8');
    expect(source).toContain('randomInt');
    expect(source).not.toContain('Math.random');
  });
});
