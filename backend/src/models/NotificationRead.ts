import mongoose, { Document, Schema } from "mongoose";

/**
 * Per-customer "read" marker for a shared (broadcast) notification. Broadcast
 * notifications are one record for everybody, so read state cannot live on the
 * notification itself. One row per (customer, notification); old rows expire.
 */
export interface INotificationRead extends Document {
  recipientId: mongoose.Types.ObjectId;
  notification: mongoose.Types.ObjectId;
  readAt: Date;
}

const NotificationReadSchema = new Schema<INotificationRead>({
  recipientId: { type: Schema.Types.ObjectId, required: true },
  notification: { type: Schema.Types.ObjectId, ref: "Notification", required: true },
  readAt: { type: Date, default: Date.now },
});

NotificationReadSchema.index({ recipientId: 1, notification: 1 }, { unique: true });
// Broadcasts older than 30 days are no longer shown, so their read markers can go too.
NotificationReadSchema.index({ readAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

const NotificationRead =
  (mongoose.models.NotificationRead as mongoose.Model<INotificationRead>) ||
  mongoose.model<INotificationRead>("NotificationRead", NotificationReadSchema);

export default NotificationRead;
