-- Plekken op het bord tellen vanaf 0, de eindplek vanaf 1.
ALTER TABLE potje ADD COLUMN aan_de_beurt_plek INTEGER;
ALTER TABLE potje ADD COLUMN winnaar_plek INTEGER;
ALTER TABLE potje ADD COLUMN eind_ms INTEGER;
ALTER TABLE potje ADD COLUMN laatste_activiteit_s INTEGER;
ALTER TABLE potje ADD COLUMN deadline_ms INTEGER;

ALTER TABLE potje_speler ADD COLUMN eind_plek INTEGER;
ALTER TABLE potje_speler ADD COLUMN status TEXT NOT NULL DEFAULT 'speelt';
ALTER TABLE potje_speler ADD COLUMN eigen_zetten INTEGER NOT NULL DEFAULT 0;
ALTER TABLE potje_speler ADD COLUMN max_sprongen INTEGER NOT NULL DEFAULT 0;
ALTER TABLE potje_speler ADD COLUMN gewonnen_ms INTEGER;

-- Ook voor een Computerspeler die in duizenden andere Potjes zit, leest de Ranglijst één rij.
ALTER TABLE speler ADD COLUMN gespeeld INTEGER NOT NULL DEFAULT 0;
ALTER TABLE speler ADD COLUMN gewonnen INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS speler_prestatie (
    speler_id INTEGER NOT NULL REFERENCES speler(id),
    prestatie_id TEXT NOT NULL,
    behaald_ms INTEGER NOT NULL,
    PRIMARY KEY (speler_id, prestatie_id)
);
-- De Vriendenlijst zelf kan later veranderen. Voor five_friends telt het eerste afgelopen Potje samen.
CREATE TABLE IF NOT EXISTS eerste_potje_samen (
    speler_id INTEGER NOT NULL REFERENCES speler(id),
    ander_id INTEGER NOT NULL REFERENCES speler(id),
    eind_ms INTEGER NOT NULL,
    PRIMARY KEY (speler_id, ander_id)
);
CREATE INDEX IF NOT EXISTS eerste_vrienden ON eerste_potje_samen(speler_id, eind_ms);
CREATE INDEX IF NOT EXISTS eerste_winsten ON potje_speler(speler_id, gewonnen_ms) WHERE gewonnen_ms IS NOT NULL;
CREATE INDEX IF NOT EXISTS potje_deadline ON potje(deadline_ms) WHERE afgelopen = 0 AND deadline_ms IS NOT NULL;
CREATE INDEX IF NOT EXISTS potje_computer ON potje(computer_zet_ms) WHERE afgelopen = 0 AND computer_zet_ms IS NOT NULL;
CREATE INDEX IF NOT EXISTS potje_zoek ON potje(zoek_tot_ms) WHERE snel = 1 AND zoek_tot_ms IS NOT NULL;
CREATE INDEX IF NOT EXISTS speler_computer ON speler(computer, rating) WHERE computer IS NOT NULL AND verwijderd = 0;
CREATE INDEX IF NOT EXISTS rating_wijziging_speler ON rating_wijziging(speler_id, potje_id DESC);
