use super::*;

fn opts(format: &str) -> Options {
    Options { format: format.into(), metadata: true, ..Default::default() }
}

#[test]
fn urls() {
    assert!(check_url("https://youtu.be/x").is_ok());
    assert!(check_url("--exec=calc").is_err());
    assert!(check_url("file:///c:/x").is_err());
    assert_eq!(query("https://y.com/watch?v=a&list=PL1#t", "list"), Some("PL1"));
}

#[test]
fn carpetas_y_validacion() {
    assert_eq!(safe_folder("a/b: c?. ", "Lista"), "a_b_ c_");
    assert_eq!(safe_folder("..", "Lista"), "Lista");
    let mut o = opts("mp4");
    o.clip = Some(Clip { start: 10.0, end: Some(5.0), exact: false });
    assert!(o.validate().is_err());
    assert!(opts("exe").validate().is_err());
}

#[test]
fn nombres_en_su_idioma() {
    let name = |lang: &str| {
        let clip = Some(Clip { start: 5.0, end: None, exact: true });
        let o = Options { lang: lang.into(), normalize: true, clip, ..opts("mp3") };
        let args = Tools::new(PathBuf::new()).args(&o, Path::new("tmp"));
        args.iter().map(|a| a.to_string_lossy().into_owned()).find(|a| a.starts_with("%(title)")).unwrap()
    };
    assert_eq!(name("en"), "%(title).150B volume levelled 0.05-end exact [%(id)s].%(ext)s");
    // Las descargas guardadas por versiones anteriores no llevan idioma.
    assert_eq!(name(""), "%(title).150B volumen igualado 0.05-fin exacto [%(id)s].%(ext)s");
}

#[test]
fn progreso_combinado() {
    let frac = |s, v| match parse_progress(s, v) {
        Event::Progress { fraction, .. } => fraction,
        _ => None,
    };
    assert_eq!(frac("avc1|none|50|100|NA", true), Some(0.45));
    assert_eq!(frac("none|mp4a|100|100|NA", true), Some(1.0));
    assert_eq!(frac("none|opus|50|NA|100", false), Some(0.5));
    assert_eq!(frac("avc1|mp4a|50|NA|NA", true), None);
}

#[test]
fn entregar_no_pisa_archivos() {
    let base = std::env::temp_dir().join(format!("gzdl-entrega-{}", std::process::id()));
    let (tmp, dir) = (base.join("tmp"), base.join("destino"));
    std::fs::create_dir_all(&tmp).unwrap();
    for (n, want) in [(1, "v1.5 [x].mp4"), (2, "v1.5 [x] (2).mp4")] {
        let f = tmp.join("v1.5 [x].mp4");
        std::fs::write(&f, n.to_string()).unwrap();
        let out = deliver(&f, &dir).unwrap();
        assert_eq!(out, dir.join(want));
        assert_eq!(std::fs::read_to_string(out).unwrap(), n.to_string());
        assert!(!f.exists());
    }
    std::fs::remove_dir_all(base).unwrap();
}

/// Descargas reales: TEST_URL=https://... cargo test -- --ignored --nocapture
#[test]
#[ignore]
fn descargas_reales() {
    let t = Tools::new(Path::new(env!("CARGO_MANIFEST_DIR")).join("bin"));
    let url = std::env::var("TEST_URL").expect("TEST_URL");
    let base = std::env::temp_dir().join("gzdl-test");
    let _ = std::fs::remove_dir_all(&base);
    let mut cases: Vec<(&str, Options)> =
        ["mp4", "mkv", "mp3", "m4a", "opus", "ogg"].iter().map(|f| (*f, opts(f))).collect();
    cases[0].1.height = Some(720);
    cases[0].1.subs = vec!["es".into(), "en".into()];
    cases[1].1.height = Some(480);
    cases[2].1.bitrate = Some(192);
    for exact in [false, true] {
        let mut o = opts("mp4");
        o.height = Some(360);
        o.clip = Some(Clip { start: 13.0, end: Some(23.0), exact });
        cases.push(("recorte", o));
    }
    let mut failed = 0;
    for (i, (name, o)) in cases.iter().enumerate() {
        let t0 = std::time::Instant::now();
        let mut keep = None;
        let mut last = 0.0;
        let r = t.download(
            &url,
            o,
            &base.join("salida ñ"),
            &base.join(format!("tmp{i}")),
            |k| keep = Some(k),
            |e| {
                if let Event::Progress { fraction: Some(f), .. } = e {
                    last = f
                }
            },
        );
        failed += r.is_err() as u32;
        println!("{name}: {:.1}s progreso={last:.2} {r:?}", t0.elapsed().as_secs_f32());
    }
    assert_eq!(failed, 0);
    assert_eq!(std::fs::read_dir(base.join("salida ñ")).unwrap().count(), cases.len());
}

/// Capítulos, volumen y patrocinios: CHAPTERS_URL debe tener capítulos.
#[test]
#[ignore]
fn extras_reales() {
    let t = Tools::new(Path::new(env!("CARGO_MANIFEST_DIR")).join("bin"));
    let url = std::env::var("CHAPTERS_URL").expect("CHAPTERS_URL");
    let p = t.probe(&url).unwrap();
    println!("capítulos={} láminas={:?}", p.chapters, p.storyboard.map(|s| (s.sheets.len(), s.width, s.fps)));
    let base = std::env::temp_dir().join("gzdl-extras");
    let _ = std::fs::remove_dir_all(&base);
    let mut failed = 0;
    for (i, f) in ["mp3", "opus", "m4a", "ogg", "mp4"].iter().enumerate() {
        let o = Options { chapters: true, normalize: true, sponsor: true, height: Some(360), ..opts(f) };
        let r = t.download(&url, &o, &base.join(f), &base.join(format!("tmp{i}")), std::mem::forget, |_| {});
        failed += r.is_err() as u32;
        println!("{f}: {r:?}");
    }
    assert_eq!(failed, 0);
}
