//! Gestufte Fase (O-319): prüft, dass `stock_to_leave_mm` die Kontur-Bahn
//! wirklich um den erwarteten Betrag verschiebt.
//!
//! Die Rechnung im Dialog (`cam/miter.ts`) setzt die Fräsermitte auf die
//! Streifenmitte des freiliegenden Materials; der wirksame Bahnabstand ist
//! `Fräserradius + stock_to_leave_mm`. Dieser Test hält die Semantik des
//! Kerns fest, auf der die Stufen aufbauen — ohne ihn wäre ein
//! Vorzeichenfehler erst am Werkstück zu sehen.

use ivac_core::pipeline::{run_pipeline, PipelineRequest};
use ivac_core::project::{
    ContourParams, MachineConfig, Op, OpKind, OpParams, OpSource, Project, ToolEntry, ToolKind,
    ToolOffset, WorkOffset,
};
use ivac_core::schema::PostProcessorKind;
use ivac_core::ImportOptions;

fn quadrat_40() -> Vec<ivac_core::geometry::Segment> {
    let svg = br#"<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="40mm" viewBox="0 0 40 40">
      <rect x="0" y="0" width="40" height="40"/>
    </svg>"#;
    ivac_core::input::import_bytes("quadrat.svg", svg, &ImportOptions::default())
        .expect("SVG importieren")
        .segments
}

fn endmill() -> ToolEntry {
    ToolEntry {
        id: 1,
        name: "3 mm Schaftfräser".into(),
        kind: ToolKind::Endmill,
        diameter: 3.0,
        flutes: 2,
        speed: 18_000,
        plunge_rate: 100,
        feed_rate: 800,
        ..ToolEntry::default()
    }
}

/// Schneidet innen mit dem gegebenen Aufmaß und liefert die kleinste
/// X-Koordinate aller Schneidbewegungen (linke Wand des Quadrats liegt bei
/// X = 0).
fn kleinste_schneid_x(stock_to_leave_mm: f64) -> f64 {
    let op = Op {
        id: 1,
        name: "Fase".into(),
        enabled: true,
        kind: OpKind::Profile {
            offset: ToolOffset::Inside,
            contour: ContourParams::default(),
            profile: Default::default(),
        },
        tool_id: 1,
        finish_tool_id: None,
        source: OpSource::All,
        params: OpParams {
            depth: -2.0,
            start_depth: 0.0,
            step: Some(-2.0),
            fast_move_z: 5.0,
            stock_to_leave_mm,
            ..OpParams::default()
        },
        group: None,
        pin_order: false,
        side: ivac_core::project::WorkpieceSide::Front,
    };

    let project = Project {
        segments: quadrat_40(),
        machine: MachineConfig::default(),
        tools: vec![endmill()],
        operations: vec![op],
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

    response
        .toolpath
        .iter()
        .filter(|t| matches!(t.kind, ivac_core::gcode::preview::MoveKind::Cut))
        .flat_map(|t| [t.from.x, t.to.x])
        .fold(f64::INFINITY, f64::min)
}

#[test]
fn aufmass_verschiebt_die_bahn_um_genau_diesen_betrag() {
    // Ohne Aufmaß: Bahn bei Fräserradius 1,5 mm.
    let ohne = kleinste_schneid_x(0.0);
    assert!((ohne - 1.5).abs() < 0.01, "ohne Aufmaß: X = {ohne}");

    // Positives Aufmaß 1 mm: 2,5 mm von der Wand.
    let plus = kleinste_schneid_x(1.0);
    assert!((plus - 2.5).abs() < 0.01, "Aufmaß +1: X = {plus}");

    // Negatives Aufmaß −1 mm (Fase): 0,5 mm von der Wand, Fräser ragt
    // über die Kante hinaus — genau das braucht die gestufte Fase.
    let minus = kleinste_schneid_x(-1.0);
    assert!((minus - 0.5).abs() < 0.01, "Aufmaß −1: X = {minus}");
}
