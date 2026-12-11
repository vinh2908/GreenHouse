import { Module, forwardRef } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { NotificationsModule } from '../notifications/notifications.module';
import { JobsModule } from '../jobs/jobs.module';
import { PaymentsModule } from '../payments/payments.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminExportService } from './admin-export.service';
import { AdminCsvExportService } from './admin-csv-export.service';
import { AdminSheetsSyncService } from './admin-sheets-sync.service';
import { AdminAuditModule } from './admin-audit.module';
import { AdminSyncState, AdminSyncStateSchema } from './schemas/admin-sync-state.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { HelperProfile, HelperProfileSchema } from '../helpers/schemas/helper-profile.schema';
import { Job, JobSchema, Contract, ContractSchema } from '../jobs/schemas/job.schema';
import { Notification, NotificationSchema } from '../notifications/schemas/notification.schema';
import {
  Wallet,
  WalletSchema,
  Transaction,
  TransactionSchema,
  Withdrawal,
  WithdrawalSchema,
} from '../payments/schemas/payment.schema';
import { Review, ReviewSchema } from '../reviews/schemas/review.schema';
import {
  CustomerProfile,
  CustomerProfileSchema,
} from '../customers/schemas/customer-profile.schema';
import { SosBackupRequest, SosBackupRequestSchema } from '../sos-backup/schemas/sos-backup.schema';
import {
  HelperPenaltyEvent,
  HelperPenaltyEventSchema,
} from '../helpers/schemas/helper-penalty-event.schema';
import { Quote, QuoteSchema } from '../jobs/schemas/job.schema';
import { Service, ServiceSchema } from '../services/schemas/service.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: HelperProfile.name, schema: HelperProfileSchema },
      { name: Job.name, schema: JobSchema },
      { name: Contract.name, schema: ContractSchema },
      { name: Quote.name, schema: QuoteSchema },
      { name: Service.name, schema: ServiceSchema },
      { name: Notification.name, schema: NotificationSchema },
      { name: Wallet.name, schema: WalletSchema },
      { name: Transaction.name, schema: TransactionSchema },
      { name: Withdrawal.name, schema: WithdrawalSchema },
      { name: Review.name, schema: ReviewSchema },
      { name: CustomerProfile.name, schema: CustomerProfileSchema },
      { name: SosBackupRequest.name, schema: SosBackupRequestSchema },
      { name: HelperPenaltyEvent.name, schema: HelperPenaltyEventSchema },
      { name: AdminSyncState.name, schema: AdminSyncStateSchema },
    ]),
    NotificationsModule,
    PaymentsModule,
    AdminAuditModule,
    forwardRef(() => JobsModule),
  ],
  controllers: [AdminController],
  providers: [AdminService, AdminExportService, AdminCsvExportService, AdminSheetsSyncService],
  exports: [AdminService],
})
export class AdminModule {}
