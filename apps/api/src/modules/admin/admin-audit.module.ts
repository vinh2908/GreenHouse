import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AdminAuditLog, AdminAuditLogSchema } from './schemas/admin-audit-log.schema';
import { AdminSetting, AdminSettingSchema } from './schemas/admin-setting.schema';
import { AdminAuditService } from './admin-audit.service';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AdminAuditLog.name, schema: AdminAuditLogSchema },
      { name: AdminSetting.name, schema: AdminSettingSchema },
    ]),
  ],
  providers: [AdminAuditService],
  exports: [AdminAuditService],
})
export class AdminAuditModule {}
