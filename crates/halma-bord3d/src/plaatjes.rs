//! De plaatjes van de tafel en het actieve speelveld, en de post voor de voorwerpen.
use std::collections::HashMap;

const ALGEMEEN: [&str; 9] = [
    "tafel_kleur",
    "tafel_normaal",
    "tafel_ruw",
    "rand_kleur",
    "rand_normaal",
    "beslag_kleur",
    "beslag_normaal",
    "omgeving_glans",
    "omgeving_licht",
];
const VELDEN: [[&str; 3]; 2] = [
    ["ster_kleur", "ster_normaal", "ster_orm"],
    ["vierkant_kleur", "vierkant_normaal", "vierkant_orm"],
];

/// Ook een mislukt plaatje telt als ontvangen (`None`), zodat de camera er niet op wacht.
pub struct Plaatjes<T> {
    vierkant: bool,
    ontvangen: HashMap<String, Option<T>>,
}

impl<T> Plaatjes<T> {
    pub fn nieuw() -> Self {
        Self {
            vierkant: false,
            ontvangen: HashMap::new(),
        }
    }

    pub fn veld(&self) -> [&'static str; 3] {
        VELDEN[self.vierkant as usize]
    }

    /// Geeft aan of ook het materiaal van het veld terug moet naar effen lak.
    pub fn wissel(&mut self, vierkant: bool) -> bool {
        if vierkant == self.vierkant {
            return false;
        }
        for naam in self.veld() {
            self.ontvangen.remove(naam);
        }
        self.vierkant = vierkant;
        true
    }

    /// Maak geen mipmaps voor een laat plaatje van het vorige bord.
    pub fn ontvang(&mut self, naam: String, maak: impl FnOnce(&str) -> Option<T>) {
        if ALGEMEEN.contains(&naam.as_str()) || self.veld().contains(&naam.as_str()) {
            let plaatje = maak(&naam);
            self.ontvangen.insert(naam, plaatje);
        }
    }

    pub fn geef(&self, naam: &str) -> Option<&T> {
        self.ontvangen.get(naam)?.as_ref()
    }

    pub fn klaar(&self) -> bool {
        ALGEMEEN
            .into_iter()
            .chain(self.veld())
            .all(|n| self.ontvangen.contains_key(n))
    }
}

/// Nummer, breedte, hoogte en beeldpunten van een voorwerp.
pub type Plaat = (usize, u32, u32, Vec<u8>);

/// In een verborgen tab kan de Denktijd vaak veranderen tussen twee beelden.
pub fn zet_plaat(platen: &mut Vec<Plaat>, plaat: Plaat) {
    if let Some(oud) = platen.iter_mut().find(|p| p.0 == plaat.0) {
        *oud = plaat;
    } else {
        platen.push(plaat);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::rc::Rc;

    #[test]
    fn wisselen_laat_alleen_het_vorige_veld_los_en_wacht_op_nieuwe_plaatjes() {
        let mut p = Plaatjes::nieuw();
        let veld = Rc::new(());
        for naam in ALGEMEEN {
            p.ontvang(naam.into(), |_| Some(Rc::new(())));
        }
        for naam in VELDEN[0] {
            p.ontvang(naam.into(), |_| Some(veld.clone()));
        }
        assert!(!p.wissel(false));
        assert!(p.klaar());
        assert!(p.wissel(true));
        assert_eq!(Rc::strong_count(&veld), 1);
        p.ontvang("ster_kleur".into(), |_| panic!("te laat"));
        assert!(p.geef("tafel_kleur").is_some());
        assert!(!p.klaar());
        for naam in VELDEN[1] {
            p.ontvang(naam.into(), |_| None);
        }
        assert!(p.klaar());
        assert!(p.wissel(false));
        assert!(!p.klaar());
        for naam in VELDEN[0] {
            p.ontvang(naam.into(), |_| Some(veld.clone()));
        }
        assert!(p.klaar());
        assert!(p.wissel(true));
        assert!(!p.klaar());
    }

    #[test]
    fn alleen_de_laatste_plaat_per_voorwerp_gaat_naar_het_volgende_beeld() {
        let mut platen = Vec::new();
        zet_plaat(&mut platen, (2, 1, 1, vec![7; 4]));
        for tel in 0..60 {
            zet_plaat(&mut platen, (4, 2, 1, vec![tel; 8]));
        }
        assert_eq!(platen, [(2, 1, 1, vec![7; 4]), (4, 2, 1, vec![59; 8])]);
    }
}
