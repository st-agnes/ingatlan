export const DEFAULT_PHOTO_CAPACITY = 10;
export const MAX_PAID_PROPERTY_PHOTOS = 100;
export const MAX_PROPERTY_PHOTOS = DEFAULT_PHOTO_CAPACITY + MAX_PAID_PROPERTY_PHOTOS;
export const MAX_PHOTO_UPLOAD_BYTES = 15 * 1024 * 1024;

/** Active purchased places may be reused until their individual six-month expiry. */
export function normalizePhotoCapacity(value, current = DEFAULT_PHOTO_CAPACITY) {
  const previous = Number(current);
  if (!Number.isInteger(previous) || previous < 10 || previous > MAX_PROPERTY_PHOTOS)
    throw new Error('Érvénytelen meglévő képférőhely-keret.');
  const requested = value == null || value === '' ? previous : Number(value);
  if (!Number.isInteger(requested) || requested < 10 || requested > MAX_PROPERTY_PHOTOS)
    throw new Error(`A képférőhelyek száma 10 és ${MAX_PROPERTY_PHOTOS} közötti egész szám legyen.`);
  return Math.max(previous, requested);
}

export function photoCapacityCost(current, desired) {
  const previous = Number(current ?? DEFAULT_PHOTO_CAPACITY);
  const target = normalizePhotoCapacity(desired, previous);
  if (target <= previous) return 0;
  return target - previous;
}
