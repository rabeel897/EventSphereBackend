import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const profileSchema = new mongoose.Schema({
  companyName: String,          // participant
  organizationName: String,     // organizer
  category: String,
  website: String,
  description: String,
  logo: String,
  banner: String,
  products: [String],
  contactPerson: String,
  socialLinks: { facebook: String, linkedin: String, instagram: String, twitter: String },
  documents: [String],
}, { _id: false });

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: String,
  password: { type: String, required: true, select: false },
  role: { type: String, enum: ['attendee', 'participant', 'organizer', 'admin'], default: 'attendee', index: true },
  status: { type: String, enum: ['active', 'pending', 'blocked', 'rejected'], default: 'active', index: true },
  emailVerified: { type: Boolean, default: false },
  avatar: String,
  city: String,
  country: String,
  profile: { type: profileSchema, default: () => ({}) },
  consentAcceptedAt: Date,
  rejectReason: String,
  passwordChangedAt: Date,                       // tokens issued before this moment stop working
  loginAttempts: { type: Number, default: 0, select: false },
  lockUntil: { type: Date, select: false },
  verifyToken: { type: String, select: false },
  verifyExpires: { type: Date, select: false },
  resetToken: { type: String, select: false },
  resetExpires: { type: Date, select: false },
}, { timestamps: true });

userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 12);
  if (!this.isNew) this.passwordChangedAt = new Date(Date.now() - 1000);   // log out other sessions
  next();
});

userSchema.methods.matchPassword = function (plain) { return bcrypt.compare(plain, this.password); };

userSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.password; delete ret.verifyToken; delete ret.verifyExpires;
    delete ret.resetToken; delete ret.resetExpires; delete ret.loginAttempts; delete ret.lockUntil; delete ret.__v;
    return ret;
  },
});

export default mongoose.model('User', userSchema);
