use super::*;
use crate::Waarde;
use std::cell::{Cell, RefCell};
use std::time::Instant;

struct Teller {
    db: rusqlite::Connection,
    aantal: Cell<usize>,
    plannen: RefCell<Option<Vec<String>>>,
}

impl Db for Teller {
    fn rijen(&self, sql: &str, params: &[Waarde]) -> Result<Vec<Rij>, Fout> {
        self.aantal.set(self.aantal.get() + 1);
        if let Some(plannen) = self.plannen.borrow_mut().as_mut() {
            for rij in self.db.rijen(&format!("EXPLAIN QUERY PLAN {sql}"), params)? {
                let plan = rij.tekst(3)?;
                if !plannen.contains(&plan) {
                    plannen.push(plan);
                }
            }
        }
        self.db.rijen(sql, params)
    }

    fn script(&self, sql: &str) -> Result<(), Fout> {
        self.db.script(sql)
    }

    fn transactie<T>(&self, f: impl FnOnce() -> Result<T, Fout>) -> Result<T, Fout> {
        self.db.transactie(f)
    }

    fn schema_versie(&self) -> Result<i64, Fout> {
        self.db.schema_versie()
    }

    fn zet_schema_versie(&self, versie: i64) -> Result<(), Fout> {
        self.db.zet_schema_versie(versie)
    }
}

fn meet(teller: &Teller, naam: &str, lees: impl Fn()) {
    teller.plannen.replace(Some(Vec::new()));
    lees();
    let plannen = teller.plannen.take().unwrap();
    for plan in &plannen {
        assert!(!plan.starts_with("SCAN "), "{naam}: {plan}");
        assert!(!plan.starts_with("SEARCH zet "), "{naam} leest de geschiedenis: {plan}");
    }
    let indexen: &[&str] = match naam {
        "volgende_deadline" => &["potje_deadline", "potje_computer", "potje_zoek"],
        "statistieken" => &["rating_wijziging_speler", "potje_speler_speler"],
        "prestaties" => &["speler_prestatie"],
        _ => &["potje_speler_speler"],
    };
    for index in indexen {
        assert!(plannen.iter().any(|p| p.contains(index)), "{naam} mist {index}: {plannen:?}");
    }
    let mut tijden = [0.; 11];
    for tijd in &mut tijden {
        teller.aantal.set(0);
        let begin = Instant::now();
        lees();
        *tijd = begin.elapsed().as_secs_f64() * 1000.;
    }
    assert_eq!(teller.aantal.get(), if naam == "statistieken" { 3 } else { 1 }, "{naam}");
    tijden.sort_by(f64::total_cmp);
    println!("{naam}: {} SQL, mediaan {:.6} ms\n{}", teller.aantal.get(), tijden[5], plannen.join("\n"));
}

#[test]
fn driehonderd_snelle_potjes() {
    let (mut opslag, klok) = met_klok();
    let ids = ["Ann", "Bob", "Cas"].map(|naam| opslag.maak_speler(naam).unwrap().speler_id);
    let mut computers = std::collections::HashSet::new();
    let (van, naar) = choose_move(&Game::new_star(2).unwrap(), Level::Normal, &mut Rng::new(1)).unwrap();
    for i in 0..300 {
        let speler = ids[i % ids.len()];
        let id = opslag.zoek_snel_potje(speler).unwrap().potje_id;
        let stand = tik(&mut opslag, &klok, SNEL_ZOEKTIJD_MS).pop().unwrap();
        let computer = stand.spelers[1].speler.speler_id;
        computers.insert(computer);
        opslag.doe_zet(speler, id, van, naar).unwrap();
        assert!(opslag.geef_op(if i % 2 == 0 { computer } else { speler }, id).unwrap().afgelopen);
    }
    assert_eq!(computers.len(), 1);
    for _ in 0..10 {
        snel_paar(&mut opslag, ids[0], ids[1]);
    }
    opslag.zoek_snel_potje(ids[0]).unwrap();
    let teller = Teller { db: opslag.db, aantal: Cell::new(0), plannen: RefCell::default() };
    let o = Opslag::nieuw(teller, klok).unwrap();
    let ik = ids[0];
    meet(&o.db, "ranglijst", || {
        let lijst = o.ranglijst(ik).unwrap();
        assert_eq!(lijst.len(), 3);
        assert!(lijst.iter().any(|s| s.gespeeld == 300 && s.gewonnen == 150));
    });
    meet(&o.db, "prestaties", || {
        assert_eq!(o.prestaties(ik).unwrap().iter().filter(|p| p.behaald_ms.is_some()).count(), 3);
    });
    meet(&o.db, "statistieken", || {
        let s = o.statistieken(ik).unwrap();
        assert_eq!((s.gespeeld, s.gewonnen, s.rating_verloop.len()), (100, 50, 50));
    });
    meet(&o.db, "mijn_potjes", || assert_eq!(o.mijn_potjes(ik).unwrap().len(), 110));
    meet(&o.db, "volgende_deadline", || assert_eq!(o.volgende_deadline().unwrap(), Some(o.nu_ms() + SNEL_ZOEKTIJD_MS)));
}

/// Kopieer alleen de kolommen van de vorige versie, zonder afgeleide gegevens.
fn oude_databank(o: &TestOpslag) -> rusqlite::Connection {
    let oud = rusqlite::Connection::open_in_memory().unwrap();
    let versie = MIGRATIES.iter().position(|&sql| sql == SAMENVATTING).unwrap();
    for sql in &MIGRATIES[..versie] {
        oud.script(sql).unwrap();
    }
    oud.zet_schema_versie(versie as i64).unwrap();
    for tabel in ["speler", "potje", "potje_speler", "zet", "rating_wijziging", "puzzeldag"] {
        let velden =
            oud.rijen(&format!("PRAGMA table_info({tabel})"), &[]).unwrap().iter().map(|r| r.tekst(1).unwrap()).collect::<Vec<_>>();
        let waarden = vec!["?"; velden.len()].join(",");
        let sql = format!("INSERT INTO {tabel} VALUES ({waarden})");
        for r in o.db.rijen(&format!("SELECT {} FROM {tabel}", velden.join(",")), &[]).unwrap() {
            oud.voer_uit(&sql, &r.0).unwrap();
        }
    }
    oud
}

#[test]
fn eerdere_potjes_geven_dezelfde_overzichten_ook_na_opnieuw_openen() {
    let (mut o, klok) = met_klok();
    let ids = ["Ann", "Bob", "Cas", "Dan", "Eva", "Fie"].map(|naam| o.maak_speler(naam).unwrap().speler_id);
    let [ann, bob, cas, ..] = ids;
    let groep = vrienden_potje(&mut o, &ids);
    for &ander in &ids[1..] {
        o.geef_op(ander, groep).unwrap();
    }
    let p = vrienden_potje(&mut o, &[ann, bob]);
    speel_uit(&mut o, p, [ann, bob], 7);
    let snel = snel_paar(&mut o, ann, cas);
    o.geef_op(cas, snel).unwrap();
    o.verwijder_speler(cas).unwrap();
    o.maak_potje(ann, "vierkant", 2, None).unwrap();
    for dag in [1, 2, 4, 5, 6, 7, 8, 3] {
        o.bewaar_puzzeldag(ann, &format!("2023-01-{dag:02}")).unwrap();
    }
    assert_eq!(prestatie(&o, ann, "puzzle_streak_7"), Some(datum_naar_dag("2023-01-07").unwrap() * 86_400_000 + 43_200_000));
    let lopend = snel_paar(&mut o, ann, bob);
    let (van, naar) = choose_move(&Game::new_star(2).unwrap(), Level::Normal, &mut Rng::new(1)).unwrap();
    o.doe_zet(ann, lopend, van, naar).unwrap();
    o.zoek_snel_potje(ann).unwrap();
    let oud = oude_databank(&o);
    oud.voer_uit("UPDATE zet SET sprongen = NULL WHERE potje_id = ?1", p![p]).unwrap();
    oud.voer_uit("UPDATE potje SET bewaarde_stand = NULL WHERE id = ?1", p![groep]).unwrap();
    let mut nieuw = Opslag::nieuw(oud, klok.clone()).unwrap();
    for _ in 0..2 {
        for id in ids {
            assert_eq!(nieuw.ranglijst(id).unwrap(), o.ranglijst(id).unwrap());
            assert_eq!(nieuw.statistieken(id).unwrap(), o.statistieken(id).unwrap());
            assert_eq!(nieuw.prestaties(id).unwrap(), o.prestaties(id).unwrap());
            assert_eq!(nieuw.mijn_potjes(id).unwrap(), o.mijn_potjes(id).unwrap());
        }
        assert_eq!(nieuw.volgende_deadline().unwrap(), o.volgende_deadline().unwrap());
        nieuw = Opslag::nieuw(nieuw.db, klok.clone()).unwrap();
    }
    nieuw.geef_op(bob, lopend).unwrap();
    o.geef_op(bob, lopend).unwrap();
    assert_eq!(nieuw.statistieken(ann).unwrap(), o.statistieken(ann).unwrap());
}

#[test]
fn honderdste_winst_volgt_de_eindtijd_ook_bij_een_eerder_moment() {
    let (mut o, klok) = met_klok();
    let [ann, bob] = ["Ann", "Bob"].map(|naam| o.maak_speler(naam).unwrap().speler_id);
    for ms in (1..=101).rev() {
        zet_tijd(&klok, ms);
        let id = snel_paar(&mut o, ann, bob);
        o.geef_op(bob, id).unwrap();
    }
    for (id, ms) in [("first_win", 1), ("wins_10", 10), ("wins_50", 50), ("wins_100", 100)] {
        assert_eq!(prestatie(&o, ann, id), Some(ms));
    }
}
