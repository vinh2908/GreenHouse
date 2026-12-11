import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type AdminSettingDocument = AdminSetting & Document;

@Schema({
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  versionKey: false,
  collection: 'admin_settings',
})
export class AdminSetting {
  @Prop({ type: String, default: 'default' })
  _id: string;

  @Prop({ default: 5000 })
  max_csv_export_rows: number;

  @Prop({ default: '' })
  support_phone_note: string;

  @Prop({ default: '' })
  support_email_note: string;

  @Prop({ default: '' })
  maintenance_banner: string;

  @Prop({ type: Types.ObjectId, ref: 'User' })
  updated_by?: Types.ObjectId;

  created_at: Date;
  updated_at: Date;
}

export const AdminSettingSchema = SchemaFactory.createForClass(AdminSetting);
