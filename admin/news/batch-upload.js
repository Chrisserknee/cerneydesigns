import { batchFields, maxVideoSeconds, newReport, reportDetails, saveReport, videoType } from "./batch-queue.mjs?v=20261128-batch";

function videoDuration(file) {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    const finish = (duration) => {
      clearTimeout(timeout);
      video.onloadedmetadata = video.onerror = null;
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      resolve(duration);
    };
    const timeout = setTimeout(() => finish(NaN), 12000);
    video.preload = "metadata";
    video.onloadedmetadata = () => finish(video.duration);
    video.onerror = () => finish(NaN);
    video.src = url;
  });
}

function runtime(value) {
  const seconds = Math.ceil(value);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

export function createBatchUpload({ api, uploadFile, refreshPosts }) {
  const $ = (id) => document.getElementById(id);
  const panel = $("batch-upload");
  const picker = $("batch-files");
  const list = $("batch-reports");
  const template = $("batch-report-template");
  const message = $("batch-message");
  const actions = [$("batch-drafts"), $("batch-publish")];
  const rows = [];
  let running = false;

  function ready(row) {
    return row.phase === "ready" || row.phase === "draft" || row.phase === "failed";
  }

  function refreshActions() {
    picker.disabled = running;
    for (const button of actions) {
      button.disabled = running || !rows.some((row) => {
        if (!ready(row) || reportDetails(row).error) return false;
        return button === actions[1] || row.phase !== "draft" || row.edited;
      });
    }
  }

  function render(row) {
    const { status, progress, retry, link, remove, fields } = row.ui;
    const published = row.phase === "published";
    const statusText = {
      checking: "Checking runtime",
      queued: "Waiting to upload",
      uploading: "Uploading " + Math.round(row.progress * 100) + "%",
      saving: "Saving report",
      draft: row.edited ? "Draft has unsaved edits" : "Draft saved",
      published: "Published",
    };
    status.textContent = row.failure || row.validation || statusText[row.phase] || "Ready";
    status.classList.toggle("error", Boolean(row.failure || row.validation));
    progress.hidden = row.phase !== "uploading";
    progress.value = row.progress;
    retry.hidden = row.phase !== "failed";
    retry.disabled = running || Boolean(reportDetails(row).error);
    remove.disabled = running;
    fields.forEach((field) => { field.disabled = running || published; });
    link.hidden = !published;
    if (published) link.href = "/news/?post=" + encodeURIComponent(row.id);
  }

  function add(file, type) {
    const row = newReport(file, type);
    const card = template.content.firstElementChild.cloneNode(true);
    const select = (name) => card.querySelector("[data-" + name + "]");
    const fields = Array.from(card.querySelectorAll("[data-field]"));
    row.ui = {
      status: select("status"), progress: select("progress"), retry: select("retry"),
      link: select("link"), remove: select("remove"), fields,
    };
    select("filename").textContent = file.name;
    row.ui.progress.setAttribute("aria-label", "Upload progress for " + file.name);
    row.ui.remove.setAttribute("aria-label", "Remove " + file.name + " from batch");
    row.ui.retry.setAttribute("aria-label", "Retry " + file.name);
    for (const field of fields) {
      const key = field.dataset.field;
      field.value = row[key];
      if (batchFields[key]) field.maxLength = batchFields[key];
      field.addEventListener("input", () => {
        row[key] = field.value;
        row.edited = true;
        if (row.phase !== "invalid") row.validation = "";
        render(row);
        refreshActions();
      });
    }
    row.ui.retry.addEventListener("click", () => void run([row], row.target));
    row.ui.remove.addEventListener("click", () => {
      rows.splice(rows.indexOf(row), 1);
      card.remove();
      refreshActions();
      picker.focus();
    });
    rows.push(row);
    list.append(card);
    render(row);
    void videoDuration(file).then((duration) => {
      row.duration = duration;
      row.phase = "ready";
      if (Number.isFinite(duration)) select("duration").textContent = runtime(duration);
      if (!Number.isFinite(duration) || duration <= 0 || duration > maxVideoSeconds) {
        row.validation = reportDetails(row).error;
        row.phase = "invalid";
      }
      render(row);
      refreshActions();
    });
  }

  picker.addEventListener("change", () => {
    const unsupported = [];
    const selected = Array.from(picker.files);
    picker.value = "";
    for (const file of selected) {
      const type = videoType(file);
      if (!type) {
        unsupported.push(file.name);
        continue;
      }
      if (rows.some((row) => row.file.name === file.name
        && row.file.size === file.size && row.file.lastModified === file.lastModified)) continue;
      add(file.type === type ? file : new File([file], file.name, { type, lastModified: file.lastModified }), type);
    }
    message.textContent = unsupported.length ? "Unsupported or oversized videos: " + unsupported.join(", ") : "";
    refreshActions();
  });

  async function run(selected, target) {
    if (running) return;
    const queue = selected.filter((row) => {
      if (!ready(row) || (target === "draft" && row.phase === "draft" && !row.edited)) return false;
      row.validation = reportDetails(row).error || "";
      if (row.validation) render(row);
      return !row.validation;
    });
    if (!queue.length) return;
    running = true;
    const total = queue.length;
    const verb = target === "draft" ? "Saved " : "Published ";
    let succeeded = 0;
    let failed = 0;
    for (const row of queue) {
      row.phase = "queued";
      row.failure = "";
      row.target = target;
    }
    message.textContent = "Processing " + total + " " + (total === 1 ? "report" : "reports") + "…";
    rows.forEach(render);
    refreshActions();
    async function worker() {
      while (queue.length) {
        const row = queue.shift();
        try {
          const post = await saveReport(row, target, { api, uploadFile, update: render });
          row.phase = post.status;
          row.edited = false;
          succeeded += 1;
        } catch (error) {
          row.phase = "failed";
          row.failure = error.message;
          failed += 1;
        }
        render(row);
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, total) }, worker));
    running = false;
    rows.forEach(render);
    refreshActions();
    message.textContent = verb + succeeded + " of " + total + (total === 1 ? " report." : " reports.")
      + (failed ? " " + failed + " failed. Use Retry to try again." : "")
      + (selected.some((row) => row.validation) ? " Review the remaining highlighted reports." : "");
    if (succeeded) {
      try {
        await refreshPosts();
      } catch {
        message.textContent += " Use Refresh to update your post list.";
      }
    }
  }

  actions[0].addEventListener("click", () => void run(rows, "draft"));
  actions[1].addEventListener("click", () => void run(rows, "published"));
  refreshActions();
  return {
    show(value) {
      panel.hidden = !value;
      $("editor").hidden = value;
      $("show-batch").setAttribute("aria-expanded", String(value));
      if (value) picker.focus();
    },
    isOpen: () => !panel.hidden,
    isRunning: () => running,
    hasUnsaved: () => rows.some((row) =>
      row.phase !== "invalid" && row.phase !== "published" && (row.phase !== "draft" || row.edited)),
  };
}
