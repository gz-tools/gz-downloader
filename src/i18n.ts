/** Idioma de la interfaz: el elegido en Ajustes o, si no, el del ordenador (español o, para el resto, inglés). */
const chosen = JSON.parse(localStorage.getItem("prefs") ?? "{}").lang;
export const lang: "es" | "en" =
  chosen === "es" || chosen === "en" ? chosen : /^es\b/i.test(navigator.language) ? "es" : "en";

/** Textos del código: los dos idiomas juntos, donde se usan. */
export const t = (es: string, en: string) => (lang === "es" ? es : en);

export const percent = (fraction: number) => `${Math.floor(fraction * 100)}${t(" %", "%")}`;

/** Textos de index.html y mensajes del motor (Rust), que siempre llegan en español. */
const EN = new Map(Object.entries({
  // index.html
  "¿Qué nos llevamos hoy?": "What are we grabbing today?",
  "Enlace del vídeo, lista o canal": "Video, playlist or channel link",
  "Pega aquí el enlace": "Paste the link here",
  "Buscar": "Search",
  "Has copiado": "You copied",
  "Buscarlo": "Look it up",
  "No": "No",
  "Un vídeo, una lista o un canal entero.": "A video, a playlist or a whole channel.",
  "También vale pulsar Ctrl+V en cualquier momento.": "You can also press Ctrl+V at any time.",
  "Opciones de descarga": "Download options",
  "Vídeo": "Video",
  "Solo audio": "Audio only",
  "Calidad": "Quality",
  "Subtítulos": "Subtitles",
  "Sin subtítulos": "No subtitles",
  "Español": "Spanish",
  "Inglés": "English",
  "Español e inglés": "Spanish and English",
  "Guardar carátula, título y autor": "Save cover, title and author",
  "Llevarme solo un trozo": "Grab just a clip",
  "Consulta a SponsorBlock, una base de datos de la comunidad": "Uses SponsorBlock, a community database",
  "Quitar los patrocinios": "Remove sponsor segments",
  "Igualar el volumen": "Even out the volume",
  "Inicio del trozo": "Clip start",
  "Fin del trozo": "Clip end",
  "Desde": "From",
  "Hasta": "To",
  "final": "end",
  "Corte exacto, algo más lento": "Exact cut, a bit slower",
  "Descargar": "Download",
  "Ahora no": "Not now",
  "Filtrar por título": "Filter by title",
  "De camino": "On the way",
  "Siguiendo": "Following",
  "Mirar ahora": "Check now",
  "En el nido": "In the nest",
  "Los archivos no se borran": "Your files are not deleted",
  "Vaciar la vista": "Clear the view",
  "Buscar en el nido": "Search the nest",
  "Tipo de archivo": "File type",
  "Todo": "All",
  "Audio": "Audio",
  "No hay nada así en el nido.": "Nothing like that in the nest.",
  "Reproductor": "Player",
  "Cerrar": "Close",
  "Actualizar": "Update",
  "Cambiar carpeta de destino": "Change destination folder",
  "Ajustes": "Settings",
  "Idioma": "Language",
  "En automático, el de tu dispositivo.": "Automatic uses your device's language.",
  "Automático": "Automatic",
  "Descargas a la vez": "Simultaneous downloads",
  "Las demás esperan su turno.": "The rest wait their turn.",
  "Avisarme al terminar": "Tell me when it's done",
  "Con una notificación del sistema, si estás en otra cosa.": "With a system notification, if you're doing something else.",
  "Ofrecer los enlaces que copie": "Offer links I copy",
  "Al volver a la app, mira si lo último copiado es un enlace. No sale de tu dispositivo.":
    "When you return to the app, it checks if the last thing you copied is a link. It never leaves your device.",
  "Botón para el navegador": "Browser button",
  "Manda a GZ Downloader lo que estés viendo. Abre la carpeta y sigue el archivo LEEME.":
    "Sends what you're watching to GZ Downloader. Open the folder and follow the README file.",
  "Abrir carpeta": "Open folder",
  "Motor de descargas": "Download engine",
  "Actualízalo si YouTube deja de funcionar.": "Update it if YouTube stops working.",
  "Actualizar motor": "Update engine",
  "Mira ahora si hay una versión nueva de la app.": "Check now for a new version of the app.",
  "Buscar actualizaciones": "Check for updates",

  "Dónde guardar": "Where to save",
  "Descargas": "Downloads",
  "Elegir otra carpeta": "Choose another folder",
  "Dar permiso": "Give permission",

  // Etiquetas de cada descarga (queue.rs)
  "máxima": "best",
  "fragmento": "clip",
  "capítulos": "chapters",

  // Avisos y errores (engine.rs, lib.rs)
  "Sin título": "Untitled",
  "sin subtítulos en español: el sitio no los ha dado": "no Spanish subtitles: the site didn't provide them",
  "sin subtítulos en inglés: el sitio no los ha dado": "no English subtitles: the site didn't provide them",
  "sin subtítulos en español ni inglés: el sitio no los ha dado": "no Spanish or English subtitles: the site didn't provide them",
  "no tenía capítulos: va entero": "it had no chapters: saved whole",
  "Formato no admitido.": "Unsupported format.",
  "Idioma de subtítulos no admitido.": "Unsupported subtitle language.",
  "El fin del fragmento debe ser posterior al inicio.": "The clip must end after it starts.",
  "Eso no parece un enlace. Debe empezar por https://": "That doesn't look like a link. It should start with https://",
  "Respuesta inesperada de yt-dlp.": "Unexpected response from yt-dlp.",
  "La lista está vacía o es privada.": "The playlist is empty or private.",
  "Es un directo o un estreno. Podrás descargarlo cuando termine.": "It's a live stream or a premiere. You can download it once it ends.",
  "No se pudo iniciar yt-dlp": "Couldn't start yt-dlp",
  "No se pudo controlar el proceso": "Couldn't control the process",
  "No se pudo guardar en la carpeta de destino": "Couldn't save to the destination folder",
  "El sitio ha rechazado la descarga (403). Actualiza el motor y reintenta.": "The site rejected the download (403). Update the engine and try again.",
  "El vídeo es privado.": "The video is private.",
  "YouTube está limitando tu conexión. Espera un rato y vuelve a intentarlo.": "YouTube is limiting your connection. Wait a while and try again.",
  "El vídeo tiene restricción de edad y exige iniciar sesión.": "The video is age-restricted and requires signing in.",
  "El vídeo es solo para miembros del canal.": "The video is for channel members only.",
  "El vídeo está protegido con DRM y no se puede descargar.": "The video is DRM-protected and can't be downloaded.",
  "No hay conexión con el sitio. Revisa tu internet y reintenta.": "Can't reach the site. Check your internet connection and try again.",
  "No queda espacio en el disco.": "The disk is full.",
  "No se puede escribir en la carpeta de destino.": "Can't write to the destination folder.",
  "Ese sitio o enlace no está soportado.": "That site or link isn't supported.",
  "El vídeo no está disponible.": "The video is unavailable.",
  "La descarga ha fallado sin dar detalles.": "The download failed without giving details.",
  "Elige una carpeta de destino.": "Choose a destination folder.",
  "El archivo ya no está ahí.": "The file is no longer there.",
  "Esa carpeta no está en el móvil. Elige otra.": "That folder isn't on your phone. Choose another one.",
  "No hay ninguna app para ver carpetas.": "There's no app to view folders.",
  "No hay ninguna app para abrir este archivo.": "There's no app to open this file.",
  "Espera a que terminen las descargas en curso.": "Wait for the current downloads to finish.",
  "Espera a que terminen las descargas en curso, o páusalas.": "Wait for the current downloads to finish, or pause them.",
  "No se pudo descargar la versión nueva": "Couldn't download the new version",
  "No se pudo instalar la versión nueva": "Couldn't install the new version",
}));

/** Traduce un texto fijo. En "mensaje: detalle" traduce el mensaje; lo desconocido se queda igual. */
export function tr(text: string): string {
  if (lang === "es") return text;
  const whole = EN.get(text);
  if (whole) return whole;
  const cut = text.indexOf(": ");
  const head = cut > 0 && EN.get(text.slice(0, cut));
  return head ? head + text.slice(cut) : text;
}

/** "MP4 · máxima · fragmento", trozo a trozo. */
export const trLabel = (label: string) => label.split(" · ").map(tr).join(" · ");

function translatePage() {
  document.documentElement.lang = lang;
  if (lang === "es") return;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.nodeValue!.trim();
    if (text) n.nodeValue = n.nodeValue!.replace(text, () => tr(text));
  }
  for (const attr of ["aria-label", "title", "placeholder"]) {
    for (const e of document.body.querySelectorAll(`[${attr}]`)) e.setAttribute(attr, tr(e.getAttribute(attr)!));
  }
}
translatePage();
