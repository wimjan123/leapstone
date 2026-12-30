//! Afgeleide gegevens. Altijd in dezelfde transactie als de Zet of de Dagelijkse puzzel.
use super::*;

pub(super) fn start_potje(db: &impl Db, id: i64, nu: i64) -> Result<(), Fout> {
    db.voer_uit(
        "UPDATE potje SET gestart_ms = ?2, zoek_tot_ms = NULL, aan_de_beurt_plek = 0,
         deadline_ms = ?2 + denktijd_s * 1000 WHERE id = ?1",
        p![id, nu],
    )
}

pub(super) fn spelerstatus(game: &Game, plek: u32) -> &'static str {
    match game.player_state(plek as usize) {
        Some(PlayerState::Finished) => "klaar",
        Some(PlayerState::Resigned) => "opgegeven",
        _ => "speelt",
    }
}

pub(super) fn vat_potje_samen(
    db: &impl Db,
    info: &PotjeInfo,
    game: &Game,
    nummer: u32,
    laatste_ms: Option<i64>,
    activiteit_s: Option<i64>,
) -> Result<(), Fout> {
    let einde = game.is_over();
    let beurt = (!einde).then(|| game.current_player() as u32);
    let winnaar = game.winner().map(|p| p as u32);
    let eind_ms = einde.then_some(laatste_ms.unwrap_or(0));
    db.voer_uit(
        "UPDATE potje SET afgelopen = ?2, aan_de_beurt_plek = ?3, winnaar_plek = ?4, eind_ms = ?5,
            laatste_activiteit_s = MAX(COALESCE(laatste_activiteit_s, ?6), ?6),
            deadline_ms = CASE WHEN NOT ?2 THEN COALESCE(?7, gestart_ms) + denktijd_s * 1000 END,
            bewaarde_stand = ?8, bewaarde_nummer = ?9
         WHERE id = ?1",
        p![info.potje_id, einde, beurt, winnaar, eind_ms, activiteit_s, laatste_ms, game.snapshot(), nummer],
    )?;
    let Some(ms) = eind_ms else { return Ok(()) };
    for s in &info.spelers {
        let plek = s.plek - 1;
        let winst = winnaar == Some(plek);
        // Wie opgaf staat niet in de eindvolgorde en krijgt de laatste plek.
        let eind_plek = game.ranking().iter().position(|&x| x == plek as usize).map_or(info.aantal_spelers, |i| i as u32 + 1);
        db.voer_uit(
            "UPDATE potje_speler SET eind_plek = ?3, status = ?4, gewonnen_ms = ?5 WHERE potje_id = ?1 AND plek = ?2",
            p![info.potje_id, plek, eind_plek, spelerstatus(game, plek), winst.then_some(ms)],
        )?;
        // Een verwijderde Speler blijft meetellen voor anderen, maar krijgt zelf geen Prestaties meer.
        if db
            .rij(
                "UPDATE speler SET gespeeld = gespeeld + 1, gewonnen = gewonnen + ?2
             WHERE id = ?1 AND verwijderd = 0 RETURNING id",
                p![s.speler_id, winst],
            )?
            .is_none()
        {
            continue;
        }
        if winst {
            // De volgorde van de Potjes bij de migratie hoeft niet de volgorde van de winst te zijn.
            // Hooguit de eerste honderd winsten uit de index, ook voor een gedeelde Computerspeler.
            db.voer_uit(
                "INSERT INTO speler_prestatie (speler_id, prestatie_id, behaald_ms)
                 SELECT ?1, CASE nr WHEN 1 THEN 'first_win' WHEN 10 THEN 'wins_10'
                             WHEN 50 THEN 'wins_50' WHEN 100 THEN 'wins_100' END, gewonnen_ms
                 FROM (SELECT ROW_NUMBER() OVER (ORDER BY gewonnen_ms) AS nr, gewonnen_ms
                       FROM potje_speler WHERE speler_id = ?1 AND gewonnen_ms IS NOT NULL
                       ORDER BY gewonnen_ms LIMIT 100)
                 WHERE nr IN (1, 10, 50, 100)
                 ON CONFLICT DO UPDATE SET behaald_ms = excluded.behaald_ms
                 WHERE excluded.behaald_ms < behaald_ms",
                p![s.speler_id],
            )?;
            if info.bord == "vierkant" {
                behaal(db, s.speler_id, "square_win", ms)?;
            }
            if info.aantal_spelers == 6 {
                behaal(db, s.speler_id, "six_players_win", ms)?;
            }
        }
        if !info.snel {
            db.voer_uit(
                "INSERT INTO eerste_potje_samen (speler_id, ander_id, eind_ms)
                 SELECT ?1, s.id, ?3 FROM potje_speler ps JOIN speler s ON s.id = ps.speler_id
                 WHERE ps.potje_id = ?2 AND s.id <> ?1 AND s.computer IS NULL
                 ON CONFLICT DO UPDATE SET eind_ms = excluded.eind_ms WHERE excluded.eind_ms < eind_ms",
                p![s.speler_id, info.potje_id, ms],
            )?;
            if let Some(vijfde) =
                db.rij("SELECT eind_ms FROM eerste_potje_samen WHERE speler_id = ?1 ORDER BY eind_ms LIMIT 1 OFFSET 4", p![s.speler_id])?
            {
                behaal(db, s.speler_id, "five_friends", vijfde.i64(0)?)?;
            }
        }
    }
    Ok(())
}

fn behaal(db: &impl Db, speler: i64, id: &str, ms: i64) -> Result<(), Fout> {
    db.voer_uit(
        "INSERT INTO speler_prestatie (speler_id, prestatie_id, behaald_ms) VALUES (?1, ?2, ?3)
         ON CONFLICT DO UPDATE SET behaald_ms = ?3 WHERE ?3 < behaald_ms",
        p![speler, id, ms],
    )
}

pub(super) fn sprongprestaties(db: &impl Db, speler: i64, sprongen: u32, ms: i64) -> Result<(), Fout> {
    if sprongen >= 6 {
        behaal(db, speler, "jumps_6", ms)?;
    }
    if sprongen >= 10 {
        behaal(db, speler, "jumps_10", ms)?;
    }
    Ok(())
}

pub(super) fn werk_reeks_bij(db: &impl Db, speler: i64, datum: Option<&str>) -> Result<(), Fout> {
    // Alleen de zes dagen aan weerszijden van de nieuwe dag kunnen meedoen aan een nieuwe Reeks.
    let dagen = match datum {
        Some(d) => db.rijen(
            "SELECT datum FROM puzzeldag WHERE speler_id = ?1 AND datum BETWEEN date(?2, '-6 days') AND date(?2, '+6 days') ORDER BY datum",
            p![speler, d],
        )?,
        None => db.rijen("SELECT datum FROM puzzeldag WHERE speler_id = ?1 ORDER BY datum", p![speler])?,
    };
    let mut reeks = 0;
    let mut vorige = None;
    for r in dagen {
        let Some(dag) = datum_naar_dag(&r.tekst(0)?) else { continue };
        reeks = if vorige == Some(dag - 1) { reeks + 1 } else { 1 };
        vorige = Some(dag);
        if reeks == 7 {
            // 12:00 UTC op de zevende dag.
            return behaal(db, speler, "puzzle_streak_7", dag * 86_400_000 + 43_200_000);
        }
    }
    Ok(())
}

/// Eén keer, in de transactie die ook het versienummer opslaat. Oude Zetten zonder Sprongen
/// moeten vanaf het begin afgespeeld worden, ook als er al een bewaarde stand is.
pub(super) fn vul_samenvattingen(db: &impl Db) -> Result<(), Fout> {
    db.voer_uit(
        "UPDATE potje SET bewaarde_stand = NULL, bewaarde_nummer = NULL
         WHERE id IN (SELECT potje_id FROM zet WHERE sprongen IS NULL)",
        &[],
    )?;
    for r in db.rijen("SELECT id FROM potje", &[])? {
        let id = r.i64(0)?;
        let info = potje_info(db, id)?;
        if !info.vol {
            continue;
        }
        let Afgespeeld { game, versie, .. } = speel_af(db, &info)?;
        let tijd = een(db.rij(
            "SELECT MAX(tijd), (SELECT COALESCE(tijd_ms, tijd * 1000) FROM zet WHERE potje_id = ?1 ORDER BY nummer DESC LIMIT 1)
             FROM zet WHERE potje_id = ?1",
            p![id],
        )?)?;
        vat_potje_samen(db, &info, &game, versie, tijd.optie_i64(1)?, tijd.optie_i64(0)?)?;
        if !game.is_over() {
            for s in &info.spelers {
                db.voer_uit(
                    "UPDATE potje_speler SET status = ?3 WHERE potje_id = ?1 AND plek = ?2",
                    p![id, s.plek - 1, spelerstatus(&game, s.plek - 1)],
                )?;
            }
        }
    }
    db.voer_uit(
        "UPDATE potje_speler SET (eigen_zetten, max_sprongen) = (
            SELECT COUNT(*), COALESCE(MAX(sprongen), 0) FROM zet
            WHERE potje_id = potje_speler.potje_id AND speler_plek = potje_speler.plek AND soort = 'zet'
         )",
        &[],
    )?;
    for (grens, id) in [(6u32, "jumps_6"), (10, "jumps_10")] {
        db.voer_uit(
            "INSERT INTO speler_prestatie (speler_id, prestatie_id, behaald_ms)
             SELECT ps.speler_id, ?1, MIN(COALESCE(z.tijd_ms, z.tijd * 1000))
             FROM zet z JOIN potje_speler ps ON ps.potje_id = z.potje_id AND ps.plek = z.speler_plek
             JOIN speler s ON s.id = ps.speler_id
             WHERE z.soort = 'zet' AND z.sprongen >= ?2 AND s.verwijderd = 0
             GROUP BY ps.speler_id HAVING MIN(COALESCE(z.tijd_ms, z.tijd * 1000)) IS NOT NULL",
            p![id, grens],
        )?;
    }
    for r in db.rijen("SELECT DISTINCT speler_id FROM puzzeldag", &[])? {
        werk_reeks_bij(db, r.i64(0)?, None)?;
    }
    Ok(())
}
