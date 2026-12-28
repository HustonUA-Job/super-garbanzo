// Runs in the page before its own scripts. WebView can't save blob: links and has no Web Share,
// so both go to the app through ccNative (see Outbox.kt).
(() => {
  if (window !== window.top) return;

  const CHUNK = 768 * 1024; // a multiple of 3, so every chunk is valid base64 on its own
  const waiting = new Map();
  let lastId = 0;

  const base64 = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

  async function send(action, blob, name) {
    const native = window.ccNative, id = ++lastId;
    native.onmessage ??= (event) => {
      const reply = JSON.parse(event.data), done = waiting.get(reply.id);
      waiting.delete(reply.id);
      if (reply.ok) done?.resolve(); else done?.reject(new Error("The app could not handle the file"));
    };
    const result = new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
    native.postMessage(JSON.stringify({ id, type: "begin", action, name, mime: blob.type }));
    for (let at = 0; at < blob.size; at += CHUNK)
      native.postMessage(JSON.stringify({ id, type: "chunk", data: await base64(blob.slice(at, at + CHUNK)) }));
    native.postMessage(JSON.stringify({ id, type: "end" }));
    return result;
  }

  // ---- downloads ----
  const isDownload = (a) => a?.hasAttribute("download") && /^(blob|data):/.test(a.href);
  // fetch() takes hold of the blob at once, so the page may revoke the URL right after the click.
  const save = (a) => fetch(a.href).then((r) => r.blob()).then((blob) => send("save", blob, a.download)).catch(console.error);

  window.addEventListener("click", (event) => {
    const a = event.target.closest?.("a");
    if (event.defaultPrevented || !isDownload(a)) return;
    event.preventDefault();
    save(a);
  });
  // A link that was never added to the page: its click doesn't reach window.
  const click = HTMLElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.isConnected && isDownload(this)) save(this); else click.call(this);
  };

  // ---- sharing ----
  navigator.canShare = (data) => data?.files?.length === 1;
  navigator.share = (data) => navigator.canShare(data)
    ? send("share", data.files[0], data.files[0].name)
    : Promise.reject(new TypeError("Only a single file can be shared"));

  // ---- status bar follows the page's theme ----
  document.addEventListener("DOMContentLoaded", () => {
    const meta = document.querySelector("meta[name=theme-color]");
    if (!meta) return;
    const tell = () => window.ccNative.postMessage(JSON.stringify({ type: "theme", color: meta.content }));
    new MutationObserver(tell).observe(meta, { attributes: true, attributeFilter: ["content"] });
    tell();
  });
})();
