//! Afrunding på lokale fakturakladder (web's #8): linjerne bruger de
//! afrundede timer efter hierarkiet projekt → kunde, som web's
//! generateFromTimeEntries.

mod common;

use common::*;
use futures_lite::future::block_on;
use tt_data::*;

#[test]
fn lokal_kladde_fakturerer_afrundede_timer() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("tt.db");
    let clock = FakeClock::new();
    let repo = LocalRepo::open(&path, device()).unwrap().with_clock(clock.clock());
    block_on(async {
        let client = repo
            .create_client(NewClient {
                name: "Afrundingskunde".into(),
                default_hourly_rate: Some(d("1000")),
                ..Default::default()
            })
            .await
            .unwrap();
        let raw_project = repo
            .create_project(NewProject {
                name: "Uden afrunding".into(),
                client_id: Some(client.id.clone()),
                ..Default::default()
            })
            .await
            .unwrap();
        // Afrunding sættes ved import eller sync; her direkte i databasen.
        let sql = rusqlite::Connection::open(&path).unwrap();
        sql.execute(
            "UPDATE clients SET rounding_enabled = 1, rounding_minutes = 15, rounding_method = 'up' WHERE id = ?1",
            [&client.id],
        )
        .unwrap();
        sql.execute("UPDATE projects SET rounding_enabled = 0 WHERE id = ?1", [&raw_project.id]).unwrap();

        let new_entry = |desc: &str, project: Option<&str>| NewTimeEntry {
            client_id: Some(client.id.clone()),
            project_id: project.map(str::to_owned),
            description: desc.into(),
            hours: d("1.1"),
            date: day(),
            ..Default::default()
        };
        let rounded = repo.create_entry(new_entry("Kundens afrunding", None)).await.unwrap();
        let raw = repo.create_entry(new_entry("Projektet slår fra", Some(&raw_project.id))).await.unwrap();

        let inv = repo
            .create_invoice_draft(NewInvoiceDraft {
                client_id: client.id.clone(),
                time_entry_ids: vec![rounded.entry.id.clone(), raw.entry.id.clone()],
                ..Default::default()
            })
            .await
            .unwrap();
        let lines = repo.invoice_lines(&inv.id).await.unwrap();
        let of = |id: &str| lines.iter().find(|l| l.time_entry_id.as_deref() == Some(id)).unwrap();

        // 1,1 t → 1,25 t med kundens 15 minutter op.
        assert_eq!(of(&rounded.entry.id).quantity, d("1.25"));
        assert_eq!(of(&rounded.entry.id).amount, d("1250"));
        // Projektets "ingen afrunding" vinder over kundens.
        assert_eq!(of(&raw.entry.id).quantity, d("1.1"));
        assert_eq!(of(&raw.entry.id).amount, d("1100"));
        assert_eq!(inv.amount, d("2350"));
    });
}
