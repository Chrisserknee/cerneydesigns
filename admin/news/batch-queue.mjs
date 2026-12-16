export const maxVideoSeconds = 179;
export const batchFields = { title: 180, description: 10000, location: 120, topic: 50 };

export function videoType(file) {
  if (!file.size || file.size > 2 * 1024 ** 3) return "";
  if (["video/mp4", "video/webm"].includes(file.type)) return file.type;
  if (file.type && file.type !== "application/octet-stream") return "";
  const extension = file.name.match(/\.(mp4|webm)$/i)?.[1];
  return extension ? "video/" + extension.toLowerCase() : "";
}

function reportDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value
    ? new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(date)
    : "";
}

export function newReport(file, type) {
  const stem = file.name.replace(/\.(mp4|webm)$/i, "");
  const prefix = stem.match(/^(\d{4}-\d{2}-\d{2})(?:[\s_-]+|$)/);
  const date = reportDate(prefix?.[1] || "") ? prefix[1] : "";
  const title = (date ? stem.slice(prefix[0].length) : stem).replaceAll("_", " ").trim();
  return {
    file, type, id: crypto.randomUUID(), revision: 0, duration: null,
    title: title.slice(0, batchFields.title), description: "", location: "", topic: "", date,
    phase: "checking", progress: 0,
  };
}

export function reportDetails(row) {
  const date = reportDate(row.date);
  const description = row.description.trim();
  const caption = date ? description + "\n\nOriginally reported " + date + "." : description;
  const details = {
    title: row.title.trim(), caption, location: row.location.trim(), topic: row.topic.trim(),
  };
  if (!Number.isFinite(row.duration) || row.duration <= 0) return { error: "Video runtime could not be read." };
  if (row.duration > maxVideoSeconds) return { error: "Video is longer than 2:59." };
  if (row.date && !date) return { error: "Enter a valid original report date." };
  if (!details.title || !description) return { error: "Add a headline and description." };
  if (caption.length > batchFields.description) return { error: "Shorten the description to make room for the original date." };
  return { details };
}

function matchingPost(post, expected) {
  const fields = ["status", "title", "caption", "location", "topic"];
  return fields.every((key) => (post[key] ?? "") === expected[key])
    && post.media?.length === 1 && post.media[0].id === expected.media[0].id;
}

export async function saveReport(row, target, { api, uploadFile, update }) {
  const { details, error } = reportDetails(row);
  if (error) throw new Error(error);
  if (!row.mediaId) {
    row.phase = "uploading";
    update(row);
    row.session ??= await api({ op: "admin-upload", name: row.file.name, type: row.type, size: row.file.size });
    try {
      row.mediaId = await uploadFile(row.file, row.session, (value) => {
        row.progress = value;
        update(row);
      });
    } catch (uploadError) {
      if (uploadError.message.includes("This upload session cannot continue")) {
        row.session = null;
        row.progress = 0;
      }
      throw uploadError;
    }
  }

  const payload = {
    op: "admin-save", id: row.id, revision: row.revision, ...details, status: target,
    notify: false, media: [{ id: row.mediaId, alt: details.title }],
  };
  row.phase = "saving";
  update(row);
  if (row.pendingSave) {
    const { posts } = await api({ op: "admin-list" });
    const post = posts.find(({ id }) => id === row.id);
    if (post && matchingPost(post, row.pendingSave)) {
      row.revision = post.revision;
      payload.revision = post.revision;
      if (matchingPost(post, payload)) {
        row.pendingSave = null;
        return post;
      }
      if (post.status === "published") {
        throw new Error("Already published. Open the post to make changes.");
      }
    } else if (post && post.revision !== row.revision) {
      throw new Error("This report changed in another editor. Open the post to review it.");
    }
  }
  row.pendingSave = payload;
  const { post } = await api(payload);
  row.revision = post.revision;
  row.pendingSave = null;
  return post;
}
