import { v2 as cloudinary } from 'cloudinary';

export const CLOUDINARY_FOLDER = 'ECampusMart';

let configured = false;

const getCloudinary = () => {
  if (!configured) {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET,
    });
    configured = true;
  }

  return cloudinary;
};

export type CloudinaryResourceType = 'image' | 'video';

// Deletes uploads by public id, each with its resource type: Cloudinary only
// finds a video when asked for resource_type 'video', and otherwise silently
// deletes nothing. Failures are logged so they never block the request
export const deleteCloudinaryMedia = async (
  items: { key?: string | null; type?: CloudinaryResourceType | null }[],
) => {
  const byType: Record<CloudinaryResourceType, Set<string>> = {
    image: new Set(),
    video: new Set(),
  };

  for (const { key, type } of items) {
    if (key) byType[type === 'video' ? 'video' : 'image'].add(key);
  }

  for (const resourceType of ['image', 'video'] as const) {
    const ids = [...byType[resourceType]];

    // The Admin API accepts at most 100 public ids per call
    for (let i = 0; i < ids.length; i += 100) {
      try {
        await getCloudinary().api.delete_resources(ids.slice(i, i + 100), {
          resource_type: resourceType,
        });
      } catch (error) {
        console.error('Cloudinary delete failed', resourceType, error);
      }
    }
  }
};

// Photos only (store logos, generated images)
export const deleteCloudinaryImages = (publicIds: string[]) =>
  deleteCloudinaryMedia(publicIds.map((key) => ({ key, type: 'image' })));

// Uploads a data URI (e.g. a generated image) and returns its secure URL
export const uploadToCloudinary = async (
  dataUri: string,
  folder: string,
  publicId: string,
) => {
  const result = await getCloudinary().uploader.upload(dataUri, {
    folder: `${CLOUDINARY_FOLDER}/${folder}`,
    public_id: publicId,
    overwrite: true,
  });

  return result.secure_url;
};

// Listing photos stay in the top folder, where existing ones already are
const UPLOAD_FOLDERS = {
  listing: CLOUDINARY_FOLDER,
  chat: `${CLOUDINARY_FOLDER}/chat`,
} as const;

export const signCloudinaryUpload = (
  purpose: keyof typeof UPLOAD_FOLDERS = 'listing',
) => {
  const timestamp = Math.round(Date.now() / 1000);
  const paramsToSign = { timestamp, folder: UPLOAD_FOLDERS[purpose] };

  return {
    ...paramsToSign,
    signature: getCloudinary().utils.api_sign_request(
      paramsToSign,
      process.env.CLOUDINARY_API_SECRET as string,
    ),
    apiKey: process.env.CLOUDINARY_API_KEY,
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
  };
};
