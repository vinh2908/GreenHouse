import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type AdminSyncStateDocument = HydratedDocument<AdminSyncState>;

@Schema({
  collection: 'admin_sync_states',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
})
export class AdminSyncState {
  @Prop({ required: true, unique: true, default: 'sheets' })
  key: string;

  @Prop({ required: false })
  spreadsheet_url?: string;

  @Prop({ required: false })
  last_synced_at?: Date;

  @Prop({ required: false, enum: ['success', 'failed'] })
  last_status?: 'success' | 'failed';

  @Prop({ required: false })
  last_error?: string;

  @Prop({ required: false, default: 0 })
  sheets_synced?: number;

  @Prop({ required: false, default: 0 })
  total_rows?: number;
}

export const AdminSyncStateSchema = SchemaFactory.createForClass(AdminSyncState);
