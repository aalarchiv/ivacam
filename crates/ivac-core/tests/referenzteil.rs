//! Referenzteil — Regressionsschutz für die ganze Kette (O-317).
//!
//! Ein festes Testteil (Aussenkontur, Innenkontur, zwei Bohrungen als
//! Kreise) läuft durch Import → Verkettung → Tasche/Kontur → G-Code. Der
//! erzeugte G-Code wird mit `tests/fixtures/referenzteil.ngc` verglichen.
//!
//! Der Vergleich ist bewusst **zeichengenau**: Ändert eine Änderung das
//! Fräsergebnis (Reihenfolge, Zustellungen, Vorschübe, Koordinaten), schlägt
//! der Test fehl und man sieht es vor der Auslieferung statt an der Fräse.
//! Ist die Änderung gewollt, wird die Sollfassung bewusst neu erzeugt:
//!
//! ```text
//! UPDATE_GOLDEN=1 cargo test -p ivac-core --test referenzteil
//! ```
//!
//! Danach die neue `referenzteil.ngc` im Commit mitprüfen (Diff lesen!).

use std::path::{Path, PathBuf};

use ivac_core::pipeline::{run_pipeline, PipelineRequest};
use ivac_core::project::{
    ContourParams, MachineConfig, Op, OpKind, OpParams, OpSource, PocketParams, PocketStrategy,
    Project, ToolEntry, ToolKind, ToolOffset, WorkOffset,
};
use ivac_core::schema::PostProcessorKind;
use ivac_core::ImportOptions;

/// 60 × 40 mm Platte mit 20 × 12 mm Fenster — klein genug, dass die
/// Sollfassung lesbar bleibt, groß genug für Kontur + Tasche.
const TEIL: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="40mm" viewBox="0 0 60 40">
  <rect x="0" y="0" width="60" height="40"/>
  <rect x="20" y="14" width="20" height="12"/>
</svg>
"#;

fn workspace_root() -> PathBuf {
    let mut dir = std::env::current_dir().expect("cwd");
    while !dir.join("Cargo.toml").is_file() {
        assert!(dir.pop(), "kein Arbeitsverzeichnis mit Cargo.toml gefunden");
    }
    dir
}

fn endmill(id: u32, diameter: f64) -> ToolEntry {
    ToolEntry {
        id,
        name: format!("{diameter} mm Schaftfräser"),
        kind: ToolKind::Endmill,
        diameter,
        flutes: 2,
        speed: 18_000,
        plunge_rate: 100,
        feed_rate: 800,
        ..ToolEntry::default()
    }
}

fn op(id: u32, name: &str, kind: OpKind, tool_id: u32, depth: f64) -> Op {
    Op {
        id,
        name: name.into(),
        enabled: true,
        kind,
        tool_id,
        finish_tool_id: None,
        source: OpSource::All,
        params: OpParams {
            depth,
            start_depth: 0.0,
            step: Some(-2.0),
            fast_move_z: 5.0,
            ..OpParams::default()
        },
        group: None,
        pin_order: false,
        side: ivac_core::project::WorkpieceSide::Front,
    }
}

/// Erzeugt den G-Code des Referenzteils.
fn referenz_gcode() -> String {
    let imported = ivac_core::input::import_bytes(
        "referenzteil.svg",
        TEIL.as_bytes(),
        &ImportOptions::default(),
    )
    .expect("SVG importieren");
    assert!(!imported.segments.is_empty(), "Import lieferte keine Segmente");

    let project = Project {
        segments: imported.segments,
        machine: MachineConfig::default(),
        tools: vec![endmill(1, 3.0)],
        operations: vec![
            op(
                1,
                "Kontur außen",
                OpKind::Profile {
                    offset: ToolOffset::Outside,
                    contour: ContourParams::default(),
                    profile: Default::default(),
                },
                1,
                -4.0,
            ),
            op(
                2,
                "Tasche (Ring)",
                OpKind::Pocket {
                    strategy: PocketStrategy::Cascade,
                    contour: ContourParams::default(),
                    pocket: PocketParams::default(),
                },
                1,
                -2.0,
            ),
        ],
        fixtures: Vec::new(),
        text_layers: Vec::new(),
        work_offset: WorkOffset::default(),
        stock: None,
        relief_sources: Vec::new(),
        group_ops_by_tool: false,
    };

    let response = run_pipeline(
        PipelineRequest {
            project,
            post_processor: Some(PostProcessorKind::Linuxcnc),
            cps_post: None,
        },
        |_, _, _| {},
    )
    .expect("Pipeline läuft");
    assert!(!response.gcode.is_empty(), "Pipeline lieferte keinen G-Code");
    response.gcode
}

fn soll_datei() -> PathBuf {
    workspace_root().join("tests/fixtures/referenzteil.ngc")
}

/// Nur die Zeilen vergleichen, die das Fräsergebnis bestimmen — der
/// Programmkopf trägt Datum/Name und wird ignoriert.
fn relevante_zeilen(gcode: &str) -> Vec<&str> {
    gcode
        .lines()
        .filter(|l| !l.trim_start().starts_with(';'))
        .filter(|l| !l.trim().is_empty())
        .collect()
}

#[test]
fn referenzteil_erzeugt_unveraenderten_gcode() {
    let ist = referenz_gcode();
    let path = soll_datei();

    if std::env::var("UPDATE_GOLDEN").is_ok() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, &ist).unwrap();
        eprintln!("referenzteil: Sollfassung neu geschrieben: {}", path.display());
        return;
    }

    let soll = std::fs::read_to_string(&path).unwrap_or_else(|_| {
        panic!(
            "Sollfassung fehlt: {}. Einmalig erzeugen mit UPDATE_GOLDEN=1 cargo test -p ivac-core --test referenzteil",
            path.display()
        )
    });

    let ist_zeilen = relevante_zeilen(&ist);
    let soll_zeilen = relevante_zeilen(&soll);
    if ist_zeilen != soll_zeilen {
        let ab = Path::new("/tmp/referenzteil-ist.ngc");
        std::fs::write(ab, &ist).ok();
        let mut diff = String::new();
        for (i, (a, b)) in ist_zeilen.iter().zip(soll_zeilen.iter()).enumerate() {
            if a != b {
                diff.push_str(&format!("Zeile {}:\n  soll: {b}\n  ist:  {a}\n", i + 1));
                if diff.lines().count() > 20 {
                    break;
                }
            }
        }
        panic!(
            "G-Code des Referenzteils weicht ab ({} statt {} Zeilen).\n{}\nIst-Fassung: {}",
            ist_zeilen.len(),
            soll_zeilen.len(),
            diff,
            ab.display()
        );
    }
}
