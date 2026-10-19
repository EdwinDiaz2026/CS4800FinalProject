const PROFILE_KEY = 'commonroom-profile-v1';
export const profileColors = {
  default: 'Default',
  teal: 'Teal',
  blue: 'Blue',
  purple: 'Purple',
  rose: 'Rose',
  amber: 'Amber',
  slate: 'Slate',
};

export function normalizeProfile(value = {}) {
  const text = (key, max) =>
    typeof value?.[key] === 'string' ? value[key].trim().slice(0, max) : '';
  const photo = text('photo', 250000);
  return {
    displayName: text('displayName', 60) || 'Alex Morgan',
    title: text('title', 80),
    bio: text('bio', 300),
    color: Object.hasOwn(profileColors, value?.color) ? value.color : 'default',
    photo: /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(photo)
      ? photo
      : '',
  };
}

export function loadProfile(storage) {
  const server = globalThis.window?.commonroomServer;
  if (server) {
    return server.data.profiles[server.data.actor];
  }
  try {
    return normalizeProfile(JSON.parse(storage.getItem(PROFILE_KEY)));
  } catch {
    return normalizeProfile();
  }
}

export function saveProfile(storage, value) {
  if (!value.displayName?.trim()) {
    throw new Error('Enter a display name.');
  }
  const profile = normalizeProfile(value);
  storage.setItem(PROFILE_KEY, JSON.stringify(profile));
  return profile;
}

/** Store a small raster thumbnail rather than the original photo. */
export async function readProfilePhoto(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Choose a JPG, PNG, or WebP image.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Choose an image smaller than 5 MB.');
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 192;
    canvas.height = 192;
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    canvas
      .getContext('2d')
      .drawImage(
        image,
        (image.naturalWidth - side) / 2,
        (image.naturalHeight - side) / 2,
        side,
        side,
        0,
        0,
        192,
        192,
      );
    return canvas.toDataURL('image/webp', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}
