export const DEFAULT_PHOTO_CAPACITY = 10;
export const MAX_PROPERTY_PHOTOS = 200;
export const MAX_PHOTO_UPLOAD_BYTES = 15 * 1024 * 1024;

/** Capacity is owned by a listing and is never consumed by replacing a photo. */
export function normalizePhotoCapacity(value, current = DEFAULT_PHOTO_CAPACITY) {
  const previous = Number(current);
  if (!Number.isInteger(previous) || previous < 10 || previous > MAX_PROPERTY_PHOTOS)
    throw new Error('Érvénytelen meglévő képférőhely-keret.');
  const requested = value == null || value === '' ? previous : Number(value);
  if (!Number.isInteger(requested) || requested < 10 || requested > MAX_PROPERTY_PHOTOS)
    throw new Error(`A képférőhelyek száma 10 és ${MAX_PROPERTY_PHOTOS} közötti egész szám legyen.`);
  const target = requested > 10 && requested < 20 ? 20 : requested;
  return Math.max(previous, target);
}

export function photoCapacityCost(current, desired) {
  const previous = Number(current ?? DEFAULT_PHOTO_CAPACITY);
  const target = normalizePhotoCapacity(desired, previous);
  if (target <= previous) return 0;
  return previous < 20 ? 10 + Math.max(0, target - 20) : target - previous;
}
