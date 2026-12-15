//! Listas y canales que se siguen: se revisan cada hora y avisan de lo nuevo.

use crate::engine::{Item, Options, Tools};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Follow {
    pub id: u64,
    pub url: String,
    pub title: String,
    pub thumbnail: Option<String>,
    pub options: Options,
    pub dir: PathBuf,
    /// Descargar lo nuevo sin preguntar.
    pub auto: bool,
    /// Vídeos nuevos que aún no se han traído.
    pub fresh: Vec<Item>,
    pub error: Option<String>,
    seen: HashSet<String>,
}

/// Lo que ve la interfaz.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FollowView {
    id: u64,
    url: String,
    title: String,
    thumbnail: Option<String>,
    auto: bool,
    fresh: usize,
    error: Option<String>,
}

type Download = Box<dyn Fn(Vec<Item>, Options, PathBuf) + Send + Sync>;

pub struct Follows {
    list: Mutex<Vec<Follow>>,
    file: PathBuf,
    tools: Tools,
    download: Download,
    emit: Box<dyn Fn(Vec<FollowView>) + Send + Sync>,
}

/// Escribe a un temporal y renombra: un corte de luz no deja el archivo a medias.
pub fn write_json(path: &Path, value: &impl Serialize) {
    let tmp = path.with_extension("tmp");
    if let Ok(b) = serde_json::to_vec(value)
        && std::fs::write(&tmp, b).is_ok()
    {
        let _ = std::fs::rename(&tmp, path);
    }
}

impl Follow {
    /// Aparta lo que no se había visto y lo da por visto.
    fn absorb(&mut self, items: Vec<Item>) {
        for i in items {
            if self.seen.insert(i.url.clone()) {
                self.fresh.push(i);
            }
        }
    }
}

impl Follows {
    pub fn new(
        file: PathBuf,
        tools: Tools,
        download: Download,
        emit: impl Fn(Vec<FollowView>) + Send + Sync + 'static,
    ) -> Arc<Self> {
        let list = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Arc::new(Self { list: Mutex::new(list), file, tools, download, emit: Box::new(emit) })
    }

    pub fn views(&self) -> Vec<FollowView> {
        let list = self.list.lock().unwrap();
        list.iter()
            .map(|f| FollowView {
                id: f.id,
                url: f.url.clone(),
                title: f.title.clone(),
                thumbnail: f.thumbnail.clone(),
                auto: f.auto,
                fresh: f.fresh.len(),
                error: f.error.clone(),
            })
            .collect()
    }

    fn changed(&self) {
        write_json(&self.file, &*self.list.lock().unwrap());
        (self.emit)(self.views());
    }

    pub fn add(&self, url: String, title: String, options: Options, dir: PathBuf, items: Vec<Item>) {
        {
            let mut list = self.list.lock().unwrap();
            list.retain(|f| f.url != url);
            let id = list.iter().map(|f| f.id).max().unwrap_or(0) + 1;
            let thumbnail = items.first().and_then(|i| i.thumbnail.clone());
            let seen = items.into_iter().map(|i| i.url).collect();
            list.push(Follow { id, url, title, thumbnail, options, dir, auto: false, fresh: vec![], error: None, seen });
        }
        self.changed();
    }

    pub fn remove(&self, id: u64) {
        self.list.lock().unwrap().retain(|f| f.id != id);
        self.changed();
    }

    pub fn set_auto(&self, id: u64, auto: bool) {
        if let Some(f) = self.list.lock().unwrap().iter_mut().find(|f| f.id == id) {
            f.auto = auto;
        }
        if auto {
            self.fetch(id);
        } else {
            self.changed();
        }
    }

    /// Manda a la cola lo nuevo de una lista.
    pub fn fetch(&self, id: u64) {
        let job = {
            let mut list = self.list.lock().unwrap();
            let Some(f) = list.iter_mut().find(|f| f.id == id) else { return };
            (std::mem::take(&mut f.fresh), f.options.clone(), f.dir.clone())
        };
        if !job.0.is_empty() {
            (self.download)(job.0, job.1, job.2);
        }
        self.changed();
    }

    /// Revisa todas. Consulta la red sin bloquear la lista.
    pub fn check(&self) {
        let targets: Vec<(u64, String)> = self.list.lock().unwrap().iter().map(|f| (f.id, f.url.clone())).collect();
        for (id, url) in targets {
            let result = self.tools.probe(&url);
            let auto = {
                let mut list = self.list.lock().unwrap();
                let Some(f) = list.iter_mut().find(|f| f.id == id) else { continue };
                match result {
                    Ok(p) => {
                        f.error = None;
                        f.absorb(p.items);
                    }
                    Err(e) => f.error = Some(e),
                }
                f.auto
            };
            if auto { self.fetch(id) } else { self.changed() }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(url: &str) -> Item {
        Item { url: url.into(), title: url.into(), channel: None, duration: None, thumbnail: None }
    }

    #[test]
    fn solo_lo_nuevo_y_una_vez() {
        let file = std::env::temp_dir().join(format!("urraca-sigue-{}.json", std::process::id()));
        let sent = Arc::new(Mutex::new(vec![]));
        let log = sent.clone();
        let tools = Tools { bin: PathBuf::new() };
        let download: Download = Box::new(move |i, _, _| log.lock().unwrap().extend(i.into_iter().map(|i| i.url)));
        let f = Follows::new(file.clone(), tools.clone(), download, |_| {});
        f.add("lista".into(), "L".into(), Options::default(), PathBuf::new(), vec![item("a")]);
        f.list.lock().unwrap()[0].absorb(vec![item("b"), item("a")]);
        f.fetch(1);
        f.list.lock().unwrap()[0].absorb(vec![item("b"), item("a")]);
        f.fetch(1);
        assert_eq!(*sent.lock().unwrap(), ["b"]);
        // Sobrevive a un reinicio.
        let again = Follows::new(file.clone(), tools, Box::new(|_, _, _| {}), |_| {});
        assert_eq!(again.views().len(), 1);
        std::fs::remove_file(file).unwrap();
    }
}
