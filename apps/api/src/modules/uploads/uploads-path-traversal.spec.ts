import { BadRequestException } from '@nestjs/common';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { UPLOAD_ROOT, UploadsController } from './uploads.controller';

describe('UploadsController — path traversal guard on serveFile & deleteFile', () => {
  const configMock = { get: jest.fn() } as any;
  const controller = new UploadsController(configMock, {} as any);

  it('rejects traversal and non-upload directory paths on serveFile', async () => {
    const res: any = {
      sendFile: jest.fn(),
      setHeader: jest.fn(),
    };
    const maliciousCases: [string, string][] = [
      ['..', 'package.json'],
      ['../src', 'main.ts'],
      ['..\\..', 'secrets.txt'],
      ['%2e%2e', 'package.json'],
      ['2026-11', '../secret.jpg'],
      ['2026-11', '..\\secret.jpg'],
      ['2026-11', 'sub/nested.jpg'],
      ['etc', 'passwd'],
      ['/etc', 'passwd'],
      ['2026-11', '/etc/passwd'],
    ];

    for (const [folder, filename] of maliciousCases) {
      await expect(controller.serveFile(folder, filename, res)).rejects.toThrow(
        BadRequestException,
      );
    }
    expect(res.sendFile).not.toHaveBeenCalled();
  });

  it('rejects traversal and non-upload directory paths on deleteFile', async () => {
    const user = { sub: 'user-1', roles: ['customer'] };
    await expect(controller.deleteFile('..', 'package.json', user)).rejects.toThrow(
      BadRequestException,
    );
    await expect(controller.deleteFile('2026-11', '../../app.env', user)).rejects.toThrow(
      BadRequestException,
    );
    await expect(controller.deleteFile('arbitrary', 'photo.jpg', user)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('allows valid upload folder YYYY-MM and pure basename for serveFile and deleteFile', async () => {
    const folder = '2026-12';
    const filename = `test-valid-${Date.now()}.jpg`;
    const folderPath = join(UPLOAD_ROOT, folder);
    mkdirSync(folderPath, { recursive: true });
    const fullPath = join(folderPath, filename);
    writeFileSync(fullPath, 'ok');

    try {
      const res: any = {
        sendFile: jest.fn(p => p),
        setHeader: jest.fn(),
      };
      const served = await controller.serveFile(folder, filename, res);
      expect(res.sendFile).toHaveBeenCalledTimes(1);
      expect(served).toBe(fullPath);

      const deleted = await controller.deleteFile(folder, filename, {
        sub: 'admin-1',
        roles: ['admin'],
      });
      expect(deleted).toEqual({ deleted: true, path: `/uploads/${folder}/${filename}` });
    } finally {
      try {
        rmSync(fullPath, { force: true });
      } catch {
        // ignore
      }
    }
  });
});
