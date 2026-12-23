// Abre gzdownloader://, y el sistema (Windows o Linux) se lo entrega a la app. No se envía nada a ningún servidor.
const send = (tab, link) => {
  if (/^https?:/.test(link ?? "")) chrome.tabs.update(tab.id, { url: "gzdownloader://get?url=" + encodeURIComponent(link) });
};

chrome.action.onClicked.addListener((tab) => send(tab, tab.url));

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: "gzdownloader", title: chrome.i18n.getMessage("download"), contexts: ["link", "page", "video"] });
});
chrome.contextMenus.onClicked.addListener((info, tab) => send(tab, info.linkUrl ?? info.pageUrl));
