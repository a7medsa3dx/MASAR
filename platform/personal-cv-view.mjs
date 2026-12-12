import {compressPersonalCvImage} from "./personal-cv-image.mjs";
import {createPersonalCvClient, CV_FIELDS, CV_IMAGE_LIMIT} from "./personal-cv-client.mjs";

const FIELD_LABELS = {
  title:["المسمى المهني", "Professional title"],
  bio:["النبذة", "Bio"],
  experience:["الخبرات", "Experience"],
  education:["التعليم", "Education"],
  skills:["المهارات", "Skills"],
  achievements:["الإنجازات", "Achievements"],
};

function createView(documentRef, locale) {
  const tr = (ar, en) => locale === "en" ? en : ar;
  function node(tag, value) {
    const element = documentRef.createElement(tag);
    if (value !== undefined) element.textContent = value;
    return element;
  }
  function button(ar, en, type = "button") {
    const element = node("button", tr(ar, en));
    element.type = type;
    return element;
  }
  function label(text, input) {
    const element = node("label", text + " ");
    element.append(input);
    return element;
  }
  function renderPreview(root, {fields, imageUrl}) {
    root.replaceChildren();
    if (imageUrl) {
      const image = node("img");
      image.src = imageUrl;
      image.alt = tr("الصورة المهنية", "Professional photo");
      image.style.maxWidth = "100%";
      image.style.maxHeight = "14rem";
      root.append(image);
    }
    for (const field of Object.keys(CV_FIELDS)) {
      const value = fields[field];
      if (typeof value !== "string" || !value.trim()) continue;
      const section = node("section");
      const body = node("p", value);
      body.setAttribute("dir", "auto");
      body.style.whiteSpace = "pre-wrap";
      section.append(node("h4", tr(...FIELD_LABELS[field])), body);
      root.append(section);
    }
    if (!root.childElementCount) root.append(node("p", tr("مفيش بيانات معروضة.", "Nothing to show.")));
  }
  return {tr, node, button, label, renderPreview};
}

export function mountPersonalCv({
  root, supabase, userId, isCurrent,
  locale = root?.ownerDocument?.documentElement?.lang === "en" ? "en" : "ar",
  enabled = false,
} = {}) {
  if (enabled !== true || !root?.ownerDocument || typeof isCurrent !== "function" || !isCurrent()) return null;
  const documentRef = root.ownerDocument;
  const browser = documentRef.defaultView;
  const {tr, node, button, label, renderPreview} = createView(documentRef, locale);
  let destroyed = false;
  const alive = () => !destroyed && isCurrent();
  const client = createPersonalCvClient({supabase, userId, isCurrent:alive});

  const section = node("section");
  section.style.overflowWrap = "anywhere";
  const heading = node("h2", tr("السيرة المهنية", "Professional CV"));
  const status = node("p");
  status.setAttribute("role", "status");
  const retry = button("إعادة تحميل السيرة", "Reload CV");
  const form = node("form");
  const fields = node("fieldset");
  form.append(fields);
  const inputs = new Map();
  for (const [field, limit] of Object.entries(CV_FIELDS)) {
    const fieldLabel = tr(...FIELD_LABELS[field]);
    const input = node(field === "title" ? "input" : "textarea");
    if (field === "title") input.type = "text";
    else input.rows = 3;
    input.maxLength = limit;
    input.setAttribute("dir", "auto");
    const visibility = node("input");
    visibility.type = "checkbox";
    const group = node("div");
    group.append(label(fieldLabel, input), label(
      tr("نشر " + fieldLabel, "Publish " + fieldLabel.toLowerCase()), visibility,
    ));
    fields.append(group);
    inputs.set(field, {input, visibility});
  }
  const imageGroup = node("fieldset");
  const imagePicker = node("input");
  imagePicker.type = "file";
  imagePicker.accept = "image/jpeg,image/png,image/webp";
  const imageVisibility = node("input");
  imageVisibility.type = "checkbox";
  const imageStatus = node("p");
  imageStatus.setAttribute("role", "status");
  const imagePreview = node("div");
  const cancelImage = button("إلغاء تغيير الصورة", "Undo photo change");
  const removeImage = button("إزالة الصورة", "Remove photo");
  imageGroup.append(node("legend", tr("صورة مهنية واحدة", "One professional photo")),
    label(tr("اختيار صورة", "Choose photo"), imagePicker),
    label(tr("نشر الصورة", "Publish photo"), imageVisibility), imagePreview, cancelImage, removeImage, imageStatus);
  const save = button("حفظ السيرة والخصوصية", "Save CV and visibility", "submit");
  fields.append(imageGroup, save);

  const preview = node("details");
  const publicCard = node("div");
  preview.append(node("summary", tr("معاينة اللي هيظهر", "Preview visible to others")),
    node("p", tr("المعاينة تعرض اختياراتك هنا قبل الحفظ.", "This preview shows your choices before saving.")), publicCard);
  section.append(heading, status, retry, form, preview);
  root.replaceChildren(section);

  let state = null;
  let selected = null;
  let photoUrl = null;
  let savedPhotoUrl = null;
  let shouldRemove = false;
  let busy = false;
  let compressing = false;

  const clearUrl = value => { if (value) browser.URL.revokeObjectURL(value); };
  function previewImage() {
    return photoUrl ?? (shouldRemove ? null : savedPhotoUrl);
  }
  function reflect() {
    fields.disabled = busy || !state;
    save.disabled = busy || compressing || !state;
    retry.hidden = busy || Boolean(state);
    preview.hidden = !state;
    cancelImage.hidden = !selected && !compressing && !shouldRemove;
    removeImage.hidden = !state?.hasImage || shouldRemove || Boolean(selected);
    imageVisibility.disabled = shouldRemove || (!state?.hasImage && !selected);
    imagePreview.replaceChildren();
    const url = previewImage();
    if (url) {
      const image = node("img");
      image.src = url;
      image.alt = tr("معاينة الصورة المختارة", "Selected photo preview");
      image.style.maxWidth = "100%";
      image.style.maxHeight = "14rem";
      imagePreview.append(image);
    }
    const projected = {};
    for (const [field, {input, visibility}] of inputs) {
      if (visibility.checked) projected[field] = input.value;
    }
    renderPreview(publicCard, {fields:projected, imageUrl:imageVisibility.checked ? url : null});
  }

  function apply(next) {
    state = next;
    for (const [field, {input, visibility}] of inputs) {
      input.value = next.fields[field] ?? "";
      visibility.checked = next.publicFields.includes(field);
    }
    imageVisibility.checked = next.imagePublic;
  }

  async function loadPhoto(next) {
    clearUrl(savedPhotoUrl);
    savedPhotoUrl = null;
    if (!next.hasImage) return;
    try {
      const image = await client.loadImage();
      if (alive() && state === next && image) savedPhotoUrl = browser.URL.createObjectURL(image);
    } catch {
      if (alive() && state === next) imageStatus.textContent = tr("تعذّر عرض الصورة المحفوظة.", "Could not show the saved photo.");
    }
  }

  async function load() {
    if (!alive() || busy) return;
    busy = true;
    status.textContent = tr("جارٍ تحميل السيرة…", "Loading your CV…");
    reflect();
    try {
      const next = await client.load();
      if (!alive()) return;
      apply(next);
      await loadPhoto(next);
      if (alive()) status.textContent = "";
    } catch {
      if (alive()) status.textContent = tr("تعذّر تحميل السيرة.", "Could not load your CV.");
    } finally {
      busy = false;
      if (alive()) reflect();
    }
  }

  function clearSelection() {
    ++selectionRevision;
    clearUrl(photoUrl);
    photoUrl = null;
    selected = null;
    compressing = false;
    imagePicker.value = "";
  }
  let selectionRevision = 0;
  imagePicker.addEventListener("change", async () => {
    const file = imagePicker.files?.[0];
    if (!file || !alive() || busy) return;
    clearSelection();
    const ticket = selectionRevision;
    compressing = true;
    imageStatus.textContent = tr("جارٍ تجهيز الصورة…", "Preparing photo…");
    reflect();
    try {
      const compressed = await compressPersonalCvImage(file, {
        documentRef, decode:file => browser.createImageBitmap(file), ...CV_IMAGE_LIMIT,
      });
      if (!alive() || ticket !== selectionRevision) return;
      photoUrl = browser.URL.createObjectURL(compressed);
      selected = compressed;
      shouldRemove = false;
      imageVisibility.checked = false;
      imageStatus.textContent = "";
    } catch {
      if (alive() && ticket === selectionRevision) {
        imageStatus.textContent = tr("اختار صورة JPEG أو PNG أو WebP بحجم مناسب.", "Choose a supported JPEG, PNG or WebP image.");
      }
    } finally {
      if (alive() && ticket === selectionRevision) { compressing = false; reflect(); }
    }
  });
  cancelImage.addEventListener("click", () => {
    clearSelection();
    shouldRemove = false;
    imageVisibility.checked = Boolean(state?.imagePublic);
    imageStatus.textContent = "";
    reflect();
  });
  removeImage.addEventListener("click", () => {
    clearSelection();
    shouldRemove = true;
    imageVisibility.checked = false;
    imageStatus.textContent = tr("هتتشال الصورة لما تحفظ.", "The photo will be removed when you save.");
    reflect();
  });
  form.addEventListener("input", reflect);
  retry.addEventListener("click", load);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!alive() || busy || compressing || !state) return;
    busy = true;
    status.textContent = tr("جارٍ الحفظ…", "Saving…");
    reflect();
    try {
      const values = Object.fromEntries([...inputs].map(([field, {input}]) => [field, input.value.trim()]));
      const publicFields = [...inputs].filter(([field, {visibility}]) => visibility.checked && values[field]).map(([field]) => field);
      const next = await client.save({fields:values, publicFields, image: selected ?? (shouldRemove ? null : undefined),
        imagePublic:imageVisibility.checked});
      if (!alive()) return;
      clearSelection();
      shouldRemove = false;
      apply(next);
      imageStatus.textContent = "";
      await loadPhoto(next);
      if (alive()) status.textContent = tr("تم حفظ السيرة والخصوصية.", "CV and visibility saved.");
    } catch {
      if (alive()) status.textContent = tr("تعذّر تأكيد الحفظ. راجع اختياراتك وحاول تاني.", "Could not confirm the save. Review your choices and try again.");
    } finally {
      busy = false;
      if (alive()) reflect();
    }
  });
  reflect();
  const ready = load();
  return Object.freeze({ready, destroy() {
    if (destroyed) return;
    destroyed = true;
    clearSelection();
    clearUrl(savedPhotoUrl);
    savedPhotoUrl = null;
    root.replaceChildren();
  }});
}

/** Explicit opt-in mount for one already selected profile and pinned viewer. */
export function mountPublicPersonalCv({
  root, supabase, userId, profileId, isCurrent,
  locale = root?.ownerDocument?.documentElement?.lang === "en" ? "en" : "ar",
  enabled = false,
} = {}) {
  if (enabled !== true || !root?.ownerDocument || typeof isCurrent !== "function" || !isCurrent()) return null;
  const documentRef = root.ownerDocument;
  const browser = documentRef.defaultView;
  const {tr,node,renderPreview} = createView(documentRef,locale);
  let imageUrl = null;
  let destroyed = false;
  const alive = () => !destroyed && isCurrent();
  const client = createPersonalCvClient({supabase,userId,isCurrent:alive});
  const section = node("section");
  section.style.overflowWrap = "anywhere";
  const status = node("p",tr("جارٍ تحميل السيرة…","Loading CV…"));
  status.setAttribute("role","status");
  const card = node("div");
  section.append(status,card);
  root.replaceChildren(section);
  const ready = (async () => {
    try {
      const profile = await client.loadPublic(profileId);
      if (!alive()) return;
      if (!profile) {
        status.textContent = tr("مفيش سيرة مهنية متاحة للعرض.","No CV is available.");
        return;
      }
      if (profile.hasImage) {
        try {
          const blob = await client.loadPublicImage(profileId);
          if (alive() && blob) imageUrl = browser.URL.createObjectURL(blob);
        } catch {
          // The image can become unavailable while its independently authorized request is in flight.
        }
      }
      if (!alive()) return;
      status.textContent = "";
      renderPreview(card,{fields:profile.fields,imageUrl});
    } catch {
      if (alive()) status.textContent = tr("تعذّر تحميل السيرة.","Could not load this CV.");
    }
  })();
  return Object.freeze({ready,destroy() {
    if (destroyed) return;
    destroyed = true;
    if (imageUrl) browser.URL.revokeObjectURL(imageUrl);
    imageUrl = null;
    root.replaceChildren();
  }});
}
