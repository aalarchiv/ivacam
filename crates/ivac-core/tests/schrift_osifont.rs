//! Die mitgelieferte OSIFont muss als Einlinien-Schrift erkannt werden
//! (O-320). Sonst landet der Gravur-Stil wieder in der Warnung
//! „Konturschrift" und die Schrift wäre nutzlos beigelegt.
//!
//! Der Test liest die Datei direkt aus `frontend/public/fonts/` — so bleibt
//! genau die ausgelieferte Fassung geprüft, ohne eine zweite Kopie im Repo.

use ivac_core::input::text::{is_single_line_font, render_text};

fn osifont() -> Vec<u8> {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../frontend/public/fonts/osifont-lgpl3fe.ttf"
    );
    std::fs::read(path).expect("osifont-lgpl3fe.ttf fehlt unter frontend/public/fonts")
}

#[test]
fn osifont_gilt_als_einlinien_schrift() {
    assert!(
        is_single_line_font(&osifont()),
        "OSIFont muss als Einlinien-Schrift erkannt werden (Konturfläche je Zeichen ~0)"
    );
}

#[test]
fn osifont_rendert_gravursegmente() {
    let segments = render_text(
        &osifont(),
        "Test 42",
        ivac_core::geometry::Point2::new(0.0, 0.0),
        10.0,
        "TEXT",
        7,
    )
    .expect("OSIFont rendert");

    assert!(
        segments.len() > 20,
        "zu wenige Segmente für 'Test 42': {}",
        segments.len()
    );
}
