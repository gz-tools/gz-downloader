// Botón flotante en las páginas de YouTube que GZ Downloader sabe leer.
const button = document.createElement("button");
button.textContent = chrome.i18n.getMessage("button");
button.style.cssText = `position:fixed;left:20px;bottom:20px;z-index:2147483647;padding:11px 18px;border:0;border-radius:12px;
  background:#ffc83d;color:#13211d;font:700 15px "Segoe UI",sans-serif;cursor:pointer`;
button.addEventListener("click", () => {
  location.href = "gzdownloader://get?url=" + encodeURIComponent(location.href);
});

function place() {
  const useful = /^\/(watch|shorts\/|playlist|@|channel\/|c\/)/.test(location.pathname);
  if (useful && !document.fullscreenElement) document.body.append(button);
  else button.remove();
}
// YouTube cambia de página sin recargar.
document.addEventListener("yt-navigate-finish", place);
document.addEventListener("fullscreenchange", place);
place();
