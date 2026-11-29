import mongoose, { Schema } from "mongoose";

const meetingSchema = new Schema(
  {
    meetingCode: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      match: /^[a-z0-9-]{3,32}$/,
      index: true,
    },
    hostUser: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    participants: [{ type: Schema.Types.ObjectId, ref: "User", index: true }],
    startTime: { type: Date, default: Date.now },
    // Set when the meeting ends (wired up with the signaling server in a later phase).
    endTime: { type: Date, default: null },
  },
  { timestamps: true }
);

const Meeting = mongoose.model("Meeting", meetingSchema);

export default Meeting;
