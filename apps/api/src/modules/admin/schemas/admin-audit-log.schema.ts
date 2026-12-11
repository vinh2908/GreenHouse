import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type AdminAuditLogDocument = AdminAuditLog & Document;

@Schema({
  timestamps: { createdAt: 'created_at', updatedAt: false },
  versionKey: false,
  collection: 'admin_audit_logs',
})
export class AdminAuditLog {
  @Prop({ type: Types.ObjectId, ref: 'User', index: true })
  admin_id?: Types.ObjectId;

  @Prop({ default: 'Quản trị viên' })
  admin_name: string;

  @Prop({ default: '' })
  admin_phone: string;

  @Prop({ required: true, index: true })
  action: string;

  @Prop({ required: true, index: true })
  target_type: string;

  @Prop({ default: '', index: true })
  target_id: string;

  @Prop({ default: '' })
  target_label: string;

  @Prop({ type: Object, default: null })
  before_summary?: Record<string, unknown> | null;

  @Prop({ type: Object, default: null })
  after_summary?: Record<string, unknown> | null;

  @Prop()
  note?: string;

  created_at: Date;
}

export const AdminAuditLogSchema = SchemaFactory.createForClass(AdminAuditLog);
AdminAuditLogSchema.index({ created_at: -1 });
AdminAuditLogSchema.index({ action: 1, created_at: -1 });
AdminAuditLogSchema.index({ target_type: 1, created_at: -1 });
