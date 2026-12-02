import Joi from 'joi';
import { ApiError } from '../utils/ApiError.js';

export const validate = (schema) => (req, res, next) => {
  const { error, value } = schema.validate(req.body, { abortEarly: false, stripUnknown: true, allowUnknown: false });
  if (error) return next(new ApiError(400, error.details.map((d) => d.message.replace(/"/g, '')).join(', ')));
  req.body = value;
  next();
};

const strongPassword = Joi.string().min(8).max(64).pattern(/^(?=.*[A-Za-z])(?=.*\d).+$/)
  .messages({ 'string.pattern.base': 'password must include at least one letter and one number', 'string.min': 'password must be at least 8 characters' });

export const registerSchema = Joi.object({
  name: Joi.string().trim().min(2).max(80).required(),
  email: Joi.string().email().lowercase().required(),
  phone: Joi.string().allow('').max(25),
  password: strongPassword.required(),
  role: Joi.string().valid('attendee', 'participant', 'organizer').required(),
  city: Joi.string().allow('').max(60),
  country: Joi.string().allow('').max(60),
  companyName: Joi.string().allow('').max(120),
  organizationName: Joi.string().allow('').max(120),
  category: Joi.string().allow('').max(80),
  website: Joi.string().uri({ scheme: ['http', 'https'] }).allow('').max(200).messages({ 'string.uri': 'website must start with http:// or https://', 'string.uriCustomScheme': 'website must start with http:// or https://' }),
  documents: Joi.array().items(Joi.string().max(300)).max(5),
  confirmRole: Joi.boolean().valid(true).required().messages({ 'any.only': 'Please confirm your role' }),
  consent: Joi.boolean().valid(true).required().messages({ 'any.only': 'You must accept the Terms and Privacy Policy' }),
});

export const loginSchema = Joi.object({
  email: Joi.string().email().lowercase().required(),
  password: Joi.string().required(),
});

export const resetSchema = Joi.object({ password: strongPassword.required() });
export const changePasswordSchema = Joi.object({
  currentPassword: Joi.string().required(), newPassword: strongPassword.required(),
});
