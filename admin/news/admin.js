import { uploadFile } from "/news/upload.js";
import { videoCover } from "/admin/news/video-cover.js?v=20261108-fast";
import { createBatchUpload } from "/admin/news/batch-upload.js?v=20261128-batch";
const $ = (id) => document.getElementById(id);
let posts = [],
  currentId = crypto.randomUUID(),
  revision = 0,
  media = [],
  filter = "all",
  busy = false,
  dirty = false,
  publishAtOriginal = null,
  format = 'video';
const el = (tag, className, value) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
};
async function request(path, body, method = "POST") {
  const response = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Please try again.");
  return result;
}
const api = (body) => request("/api/news", body);
const batch = createBatchUpload({ api, uploadFile, refreshPosts: load });
$("show-batch").addEventListener("click", () => batch.show(!batch.isOpen()));
$("back-to-editor").addEventListener("click", () => {
  batch.show(false);
  $("show-batch").focus();
});
const status = (post) =>
  post.status === "draft"
    ? "draft"
    : Date.parse(post.publishAt) > Date.now()
      ? "scheduled"
      : "live";
function message(id, value, error = false) {
  $(id).textContent = value;
  $(id).classList.toggle("error", error);
}
function setFormat(value) {
  if (value === 'article' && media.some(item => item.type.startsWith('video/'))) {
    message('upload-status', 'Remove the video before changing this post to an article.', true);
    return;
  }
  format = value;
  const written = format === 'article';
  $('files').closest('label').hidden = written;
  for (const [field, slot] of [['title', 'headline-slot'], ['photos', 'photo-slot']]) {
    const label = $(field).closest('label');
    if (written) $('media-list').before(label);
    else $(slot).append(label);
  }
  $('description-label').textContent = written ? 'Article text' : 'Description';
  $('caption').placeholder = written ? 'Write your article. Separate paragraphs with a blank line.' : 'What’s the story? Add your reporting and context.';
  document.querySelectorAll('[data-format]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.format === format)));
  publicationInfo();
}
function lock(value, allowWriting = false) {
  busy = value;
  $("editor")
    .querySelectorAll("button,input,textarea")
    .forEach((node) => {
      const writing = ["caption", "title", "location", "topic"].includes(
        node.id,
      );
      node.disabled = value && !(allowWriting && writing);
    });
  $("new-post").disabled = value;
}
function releaseMedia() {
  media.forEach((m) => {
    if (m.localUrl) URL.revokeObjectURL(m.localUrl);
  });
}
function renderLibrary() {
  const list = $("post-list");
  list.replaceChildren();
  const shown = posts.filter((p) => filter === "all" || status(p) === filter);
  if (!shown.length)
    list.append(
      el(
        "p",
        "library-empty",
        "No " +
          (filter === "all" ? "posts" : filter) +
          " yet. Start a draft to add your first story.",
      ),
    );
  for (const post of shown) {
    const button = el(
      "button",
      "post-entry" + (post.id === currentId ? " active" : ""),
    );
    button.type = "button";
    button.append(
      el("span", "status-badge", status(post).toUpperCase()),
      el("strong", "", post.title),
      el("small", "", new Date(post.updatedAt).toLocaleString()),
    );
    button.addEventListener("click", () => {
      if (busy) return;
      if (dirty && !confirm("Discard unsaved changes and open this post?"))
        return;
      batch.show(false);
      open(post);
    });
    list.append(button);
  }
}
function renderMedia() {
  const list = $("media-list");
  list.replaceChildren();
  for (const item of media) {
    const row = el("div", "media-row");
    let preview;
    if (item.type.startsWith("video/")) {
      preview = el("video");
      preview.muted = true;
      preview.playsInline = true;
      preview.preload = "metadata";
    } else {
      preview = el("img");
      preview.alt = "Media preview";
    }
    if (item.localUrl || item.previewUrl)
      preview.src = item.localUrl || item.previewUrl;
    const detail = el("div");
    detail.append(el("p", "", item.name || "Uploaded media"));
    const alt = el("input");
    alt.placeholder = "Describe this media for accessibility";
    alt.maxLength = 500;
    alt.value = item.alt || "";
    alt.setAttribute("aria-label", "Media description");
    alt.addEventListener("input", () => {
      item.alt = alt.value;
      dirty = true;
    });
    const options = el("details", "media-details");
    options.append(el("summary", "", "Accessibility description"), alt);
    detail.append(options);
    const progress = el("progress");
    progress.max = 1;
    progress.value = item.progress || 0;
    progress.setAttribute("aria-label", "Upload progress");
    if (!item.ready) detail.append(progress);
    const caption = el(
      "small",
      "",
      item.ready
        ? "Uploaded · original file"
        : item.error
          ? "Upload paused"
          : "Uploading…",
    );
    detail.append(caption);
    const remove = el("button", "", item.error ? "Retry" : "Remove");
    remove.type = "button";
    remove.disabled = busy;
    remove.addEventListener("click", async () => {
      if (item.error) {
        await transfer(item);
        return;
      }
      if (item.localUrl) URL.revokeObjectURL(item.localUrl);
      media = media.filter((m) => m !== item);
      dirty = true;
      renderMedia();
    });
    const controls = el('div', 'media-controls');
    if (!media.some(file => file.type.startsWith('video/')) && media.indexOf(item) > 0) {
      const lead = el('button', '', 'Make lead image');
      lead.type = 'button';
      lead.disabled = busy || !item.ready;
      lead.setAttribute('aria-label', 'Set ' + item.name + ' as lead image');
      lead.addEventListener('click', () => {
        media = [item, ...media.filter(file => file !== item)];
        dirty = true;
        renderMedia();
        message('upload-status', 'Lead image updated. Publish to save the change.');
      });
      controls.append(lead);
    }
    controls.append(remove);
    row.append(preview, detail, controls);
    list.append(row);
    item.progressElement = progress;
    item.statusElement = caption;
  }
}
async function open(post) {
  releaseMedia();
  currentId = post?.id || crypto.randomUUID();
  revision = post?.revision || 0;
  publishAtOriginal = post?.status === "published" ? post.publishAt : null;
  media = (post?.media || []).map((m) => ({ ...m, ready: true }));
  setFormat(post && !media.some(item => item.type.startsWith('video/')) ? 'article' : 'video');
  $("title").value = post?.title || "";
  $("caption").value = post?.caption || "";
  $("location").value = post?.location || "";
  $("topic").value = post?.topic || "";
  $("notify").checked = post?.notify === true;
  $("publish-at").value =
    post && status(post) === "scheduled" ? localDate(post.publishAt) : "";
  $("editor-title").textContent = post ? "Edit post" : "New post";
  $("post-state").textContent = post ? status(post).toUpperCase() : "DRAFT";
  message("editor-message", "");
  message("upload-status", "");
  $("live-link").replaceChildren();
  publicationInfo();
  dirty = false;
  renderLibrary();
  renderMedia();
  publishLabel();
  for (const item of media) {
    try {
      const result = await api({ op: "admin-preview", id: item.id });
      item.previewUrl = result.url;
    } catch {}
  }
  renderMedia();
}
function descriptionTitle() {
  const text = $("caption").value.trim().replace(/\s+/g, " ");
  const sentence = text.match(/^.+?[.!?](?:\s|$)/)?.[0]?.trim() || text;
  return sentence.length <= 180
    ? sentence
    : sentence.slice(0, 177).trimEnd() + "…";
}
function publicationInfo() {
  const date = publishAtOriginal;
  $("publication-info").textContent = date
    ? "Posted " +
      new Date(date).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : format === 'article' ? 'The publication date and time will appear automatically on your article.' : "The posting date and time will appear automatically below your video.";
}
function localDate(iso) {
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
function publishLabel() {
  $("publish").textContent =
    $("publish-at").value && Date.parse($("publish-at").value) > Date.now()
      ? "Schedule post ↗"
      : "Publish ↗";
}
$("timezone").textContent =
  "Scheduling time zone: " + Intl.DateTimeFormat().resolvedOptions().timeZone;
$("publish-at").addEventListener("change", publishLabel);
$("editor").addEventListener("input", () => (dirty = true));
async function load() {
  const data = await api({ op: "admin-list" });
  posts = data.posts;
  renderLibrary();
}
async function transfer(item) {
  lock(true, true);
  item.error = false;
  renderMedia();
  try {
    if (!item.session)
      item.session = await api({
        op: "admin-upload",
        name: item.file.name,
        type: item.type,
        size: item.file.size,
      });
    item.id = await uploadFile(item.file, item.session, (value) => {
      item.progress = value;
      item.progressElement.value = value;
      item.statusElement.textContent = Math.round(value * 100) + "% uploaded";
    });
    item.ready = true;
    message(
      "upload-status",
      "Upload complete. Save the draft or publish to attach it to your post.",
    );
  } catch (error) {
    item.error = true;
    message("upload-status", error.message, true);
  } finally {
    lock(false);
    renderMedia();
  }
}
async function addFiles(event) {
  const files = Array.from(event.target.files || []);
  event.target.value = "";
  if (busy) return;
  if (media.length + files.length > 10) {
    message("upload-status", "Choose no more than 10 files for a post.", true);
    return;
  }
  for (const file of files) {
    if (
      ![
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/avif",
        "video/mp4",
        "video/webm",
      ].includes(file.type) ||
      file.size < 1 ||
      file.size >
        (file.type.startsWith("image/") ? 30 * 1024 ** 2 : 2 * 1024 ** 3)
    ) {
      message(
        "upload-status",
        "Unsupported file or file too large: " + file.name,
        true,
      );
      continue;
    }
    const item = {
      file,
      type: file.type,
      name: file.name,
      localUrl: URL.createObjectURL(file),
      alt: "",
      ready: false,
    };
    media.push(item);
    dirty = true;
    await transfer(item);
    if (
      item.ready &&
      file.type.startsWith("video/") &&
      media.length < 10 &&
      !media.some((m) => m.type.startsWith("image/"))
    ) {
      lock(true, true);
      message("upload-status", "Preparing your video cover…");
      try {
        const cover = await videoCover(file);
        const coverItem = {
          file: cover,
          type: cover.type,
          name: cover.name,
          localUrl: URL.createObjectURL(cover),
          alt:
            "Video cover: " +
            ($("title").value || descriptionTitle() || file.name),
          ready: false,
        };
        media.push(coverItem);
        dirty = true;
        await transfer(coverItem);
        if (!coverItem.ready) {
          media = media.filter((entry) => entry !== coverItem);
          URL.revokeObjectURL(coverItem.localUrl);
          message(
            "upload-status",
            "Video uploaded. You can publish now, or add a cover in More options.",
          );
        }
      } catch {
        message(
          "upload-status",
          "Video uploaded. You can publish now, or add a cover in More options.",
        );
      } finally {
        lock(false);
        renderMedia();
      }
    }
  }
}
$("files").addEventListener("change", addFiles);
$("photos").addEventListener("change", addFiles);
document.querySelectorAll('[data-format]').forEach(button => button.addEventListener('click', () => setFormat(button.dataset.format)));
async function save(target) {
  if (busy) return;
  if (!$("editor").reportValidity()) return;
  const title = $("title").value.trim() || descriptionTitle();
  if (!title) {
    message("editor-message", "Add a description before publishing.", true);
    return;
  }
  if (media.some((m) => !m.ready)) {
    message(
      "editor-message",
      "Finish or remove incomplete uploads before saving.",
      true,
    );
    return;
  }
  lock(true);
  message("editor-message", "Saving…");
  try {
    const scheduled = $("publish-at").value;
    const result = await api({
      op: "admin-save",
      id: currentId,
      revision,
      title,
      caption: $("caption").value,
      location: $("location").value,
      topic: $("topic").value,
      status: target,
      notify: $("notify").checked,
      publishAt: scheduled
        ? new Date(scheduled).toISOString()
        : publishAtOriginal || undefined,
      media: media.map((m) => ({
        id: m.id,
        alt: m.alt || $("caption").value.trim().slice(0, 500) || title,
      })),
    });
    revision = result.post.revision;
    publishAtOriginal =
      result.post.status === "published" ? result.post.publishAt : null;
    publicationInfo();
    dirty = false;
    $("post-state").textContent = status(result.post).toUpperCase();
    $("editor-title").textContent = "Edit post";
    message(
      "editor-message",
      target === "draft"
        ? "Draft saved. Only you can see it."
        : status(result.post) === "scheduled"
          ? "Post scheduled for " +
            new Date(result.post.publishAt).toLocaleString() +
            "."
          : "Published. Your story is on the news feed.",
    );
    if (target === "published") {
      const link = el("a", "", "Open story ↗");
      link.href = "/news/?post=" + currentId;
      link.target = "_blank";
      link.rel = "noopener";
      $("live-link").replaceChildren(link);
    } else $("live-link").replaceChildren();
    await load();
  } catch (error) {
    message("editor-message", error.message, true);
  } finally {
    lock(false);
  }
}
$("editor").addEventListener("submit", (event) => {
  event.preventDefault();
  void save("published");
});
$("save-draft").addEventListener("click", () => save("draft"));
$("new-post").addEventListener("click", () => {
  if (dirty && !confirm("Discard unsaved changes and start a new post?"))
    return;
  batch.show(false);
  void open();
  $("title").focus();
});
$("refresh").addEventListener("click", () =>
  load().catch((error) => message("library-message", error.message, true)),
);
document.querySelectorAll("[data-filter]").forEach((button) =>
  button.addEventListener("click", () => {
    filter = button.dataset.filter;
    document
      .querySelectorAll("[data-filter]")
      .forEach((b) => b.classList.toggle("selected", b === button));
    renderLibrary();
  }),
);
$("preview").addEventListener("click", () => {
  $("preview-title").textContent =
    $("title").value || descriptionTitle() || "Untitled draft";
  $("preview-caption").textContent = $("caption").value;
  $("preview-media").replaceChildren();
  for (const item of media) {
    const node = el(item.type.startsWith("video/") ? "video" : "img");
    node.src = item.localUrl || item.previewUrl || "";
    if (node.tagName === "VIDEO") {
      node.controls = true;
      node.playsInline = true;
    } else node.alt = item.alt || $("title").value;
    $("preview-media").append(node);
  }
  $("preview-dialog").showModal();
});
$("preview-dialog")
  .querySelector("[data-close]")
  .addEventListener("click", () => $("preview-dialog").close());
$("preview-dialog").addEventListener("close", () =>
  $("preview-media")
    .querySelectorAll("video")
    .forEach((v) => v.pause()),
);
$("export").addEventListener("click", async () => {
  try {
    const data = await api({ op: "admin-export" });
    const url = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            { exportedAt: new Date().toISOString(), ...data },
            null,
            2,
          ),
        ],
        { type: "application/json" },
      ),
    );
    const link = el("a");
    link.href = url;
    link.download =
      "chris-cerney-news-export-" +
      new Date().toISOString().slice(0, 10) +
      ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    message(
      "library-message",
      "Export downloaded. It contains private member information—store it securely.",
    );
  } catch (error) {
    message("library-message", error.message, true);
  }
});
async function showDesk() {
  $("login").hidden = true;
  $("desk").hidden = false;
  try {
    await load();
    await open();
  } catch (error) {
    message("library-message", error.message, true);
  }
}
$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  event.submitter.disabled = true;
  try {
    await request("/api/admin-auth", { password: $("password").value });
    $("password").value = "";
    await showDesk();
  } catch (error) {
    message("login-message", error.message, true);
  } finally {
    event.submitter.disabled = false;
  }
});
$("logout").addEventListener("click", async () => {
  if (busy || batch.isRunning()) return;
  if ((dirty || batch.hasUnsaved()) && !confirm("Sign out and discard unsaved changes?")) return;
  try {
    await request("/api/admin-auth", null, "DELETE");
    location.reload();
  } catch (error) {
    message("library-message", error.message, true);
  }
});
window.addEventListener("beforeunload", (event) => {
  if (dirty || busy || batch.isRunning() || batch.hasUnsaved()) {
    event.preventDefault();
    event.returnValue = "You have unsaved work.";
  }
});
try {
  const auth = await request("/api/admin-auth", null, "GET");
  if (auth.authenticated) await showDesk();
} catch (error) {
  message("login-message", error.message, true);
}
