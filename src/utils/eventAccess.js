import Event from '../models/Event.js';
import { ApiError } from './ApiError.js';
import { assertId } from './helpers.js';

// Loads an event and makes sure the user may manage it (owner organizer or admin).
export async function loadManagedEvent(eventId, user) {
  assertId(eventId, 'event id');
  const event = await Event.findById(eventId);
  if (!event) throw new ApiError(404, 'Event not found');
  if (user.role !== 'admin' && event.organizer.toString() !== user._id.toString())
    throw new ApiError(403, 'This is not your event', 'NOT_OWNER');
  return event;
}
