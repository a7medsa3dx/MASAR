export const CV_FIELDS = Object.freeze({
  title:120, bio:1200, experience:3600, education:2400, skills:1600, achievements:2400,
});
export const CV_IMAGE_LIMIT = Object.freeze({maxBytes:256 * 1024, maxSide:720, mimeType:"image/jpeg"});

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_BASE64 = 4 * Math.ceil(CV_IMAGE_LIMIT.maxBytes / 3);
const DICTIONARY = Object.keys(CV_FIELDS);

function normalizeFields(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid CV fields");
  const fields = {};
  for (const [key, text] of Object.entries(value)) {
    if (!Object.hasOwn(CV_FIELDS,key) || typeof text !== "string" ||
      [...text].length > CV_FIELDS[key] || text.includes("\u0000")) throw new Error("Invalid CV field");
    fields[key] = text;
  }
  return fields;
}

function normalizeVisibility(value, fields) {
  if (!Array.isArray(value) || new Set(value).size !== value.length ||
    value.some(key => !Object.hasOwn(CV_FIELDS,key) || !fields[key]?.trim())) {
    throw new Error("Invalid CV visibility");
  }
  return DICTIONARY.filter(key => value.includes(key));
}

async function encodeImage(blob) {
  if (!(blob instanceof Blob) || blob.type !== CV_IMAGE_LIMIT.mimeType ||
    blob.size < 1 || blob.size > CV_IMAGE_LIMIT.maxBytes) throw new Error("Invalid CV photo");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 4096) {
    binary += String.fromCharCode(...bytes.subarray(offset,offset + 4096));
  }
  return btoa(binary);
}

function decodeImage(encoded) {
  if (typeof encoded !== "string" || !encoded || encoded.length > MAX_BASE64) throw new Error("Invalid CV photo");
  const bytes = Uint8Array.from(atob(encoded), byte => byte.charCodeAt(0));
  if (bytes.length < 4 || bytes.byteLength > CV_IMAGE_LIMIT.maxBytes || bytes[0] !== 255 ||
    bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) throw new Error("Invalid CV photo");
  return new Blob([bytes], {type:CV_IMAGE_LIMIT.mimeType});
}

function ownerProfile(value) {
  const fields = normalizeFields(value?.fields);
  const publicFields = normalizeVisibility(value.public_fields, fields);
  if (typeof value.has_image !== "boolean" || typeof value.image_public !== "boolean" ||
    (!value.has_image && value.image_public)) throw new Error("Invalid CV photo state");
  return Object.freeze({fields,publicFields,hasImage:value.has_image,imagePublic:value.image_public});
}

export function createPersonalCvClient({supabase, userId, isCurrent}) {
  if (!UUID.test(userId) || typeof isCurrent !== "function") throw new Error("CV requires a verified identity");
  async function session() {
    if (!isCurrent()) throw new Error("CV session changed");
    const {data,error} = await supabase.auth.getSession();
    const active = data?.session;
    if (!isCurrent() || error || active?.user?.id !== userId || active.user.is_anonymous === true ||
      typeof active.access_token !== "string" || !active.access_token) throw new Error("CV session changed");
    return active.access_token;
  }

  async function invoke(body) {
    const bearer = await session();
    if (!isCurrent()) throw new Error("CV session changed");
    const {data,error} = await supabase.functions.invoke("personal-cv",{
      body, headers:{Authorization:"Bearer " + bearer},
    });
    if (await session() !== bearer || !isCurrent()) throw new Error("CV session changed");
    if (error || data?.success !== true) throw new Error("CV request could not be confirmed");
    return data;
  }

  return Object.freeze({
    async load() { return ownerProfile((await invoke({action:"get"})).profile); },
    async save({fields:values,publicFields:visible,image,imagePublic}) {
      const fields = normalizeFields(values);
      const publicFields = normalizeVisibility(visible,fields);
      const request = {action:"save",fields,public_fields:publicFields,image_public:imagePublic};
      if (image !== undefined) request.image = image === null ? null : await encodeImage(image);
      return ownerProfile((await invoke(request)).profile);
    },
    async loadImage() {
      const {image_base64} = await invoke({action:"image"});
      return image_base64 === null ? null : decodeImage(image_base64);
    },
    async loadPublic(profileId) {
      if (!UUID.test(profileId)) throw new Error("Invalid CV profile");
      const {profile} = await invoke({action:"public",profile_id:profileId});
      if (profile === null) return null;
      const data = ownerProfile(profile);
      return {
        fields:Object.fromEntries(data.publicFields.map(field => [field,data.fields[field]])),
        hasImage:data.hasImage && data.imagePublic,
      };
    },
    async loadPublicImage(profileId) {
      if (!UUID.test(profileId)) throw new Error("Invalid CV profile");
      const {image_base64} = await invoke({action:"public_image",profile_id:profileId});
      return image_base64 === null ? null : decodeImage(image_base64);
    },
  });
}
