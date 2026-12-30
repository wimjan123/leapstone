//! Het bord: vakken, buren en de punten waar stenen beginnen.
//!
//! De spelregels in `game.rs` kennen alleen vakken, richtingen en punten.
//! Het Vierkant bord (`Board::square()`) is een tweede constructor naast
//! `Board::star()`; de spelregels blijven dezelfde.

use std::sync::OnceLock;

/// De zes richtingen op een zeshoekig raster (axiale coördinaten).
const STAR_DIRECTIONS: [(i32, i32); 6] = [(1, 0), (-1, 0), (0, 1), (0, -1), (1, -1), (-1, 1)];

/// De acht richtingen op een vierkant raster (kolom, rij): recht en schuin.
const SQUARE_DIRECTIONS: [(i32, i32); 8] = [
    (1, 0),
    (-1, 0),
    (0, 1),
    (0, -1),
    (1, 1),
    (-1, -1),
    (1, -1),
    (-1, 1),
];

/// Zijde van het Vierkant bord.
const SQUARE_SIZE: i32 = 16;

/// Rijlengtes van een kamp: 19 stenen bij 2 Spelers, 13 bij 4 Spelers.
const CAMP_19: [i32; 5] = [5, 5, 4, 3, 2];
const CAMP_13: [i32; 4] = [4, 4, 3, 2];

/// Maximale aantal richtingen van een bord (8 voor het Vierkant bord, 6 voor het Sterbord).
pub(crate) const MAX_RICHTINGEN: usize = 8;

/// Merkteken voor een ontbrekend buurvak in de platte buurtabel.
pub(crate) const GEEN_BUUR: u16 = u16::MAX;

/// Welk bord het is, voor het vastzetten van tabellen per bordsoort.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BordSoort {
    Ster,
    Vierkant,
}

/// De vaste gegevens van een bord, eenmaal opgebouwd en daarna gedeeld.
#[derive(Debug)]
struct BoardData {
    soort: BordSoort,
    /// Plek van elk vak als (kolom, rij), voor het tekenen.
    coords: Vec<(i32, i32)>,
    /// `neighbors[vak][richting]`: het vak ernaast in die richting, of `GEEN_BUUR`.
    /// Een Sprong gaat twee keer in dezelfde richting.
    neighbors: Vec<[u16; MAX_RICHTINGEN]>,
    dir_count: usize,
    /// De punten waar stenen beginnen. Het tegenoverliggende punt is `opposite[i]`.
    points: Vec<Vec<usize>>,
    /// Per punt een bitmasker over de vakken (`0..256`), voor snelle controle.
    point_masks: Vec<[u64; 4]>,
    opposite: Vec<usize>,
    /// Welke punten bij welk aantal spelers horen: `(aantal spelers, punten)`.
    seatings: Vec<(usize, Vec<usize>)>,
}

/// Een bord met vakken, buren en startpunten.
/// Wijst naar vaste, eenmalig opgebouwde gegevens: `star()`, `square()` en `clone()` kosten niets.
#[derive(Debug, Clone, Copy)]
pub struct Board(&'static BoardData);

fn maak_punt_maskers(points: &[Vec<usize>]) -> Vec<[u64; 4]> {
    points
        .iter()
        .map(|vakken| {
            let mut masker = [0u64; 4];
            for &v in vakken {
                masker[v >> 6] |= 1u64 << (v & 63);
            }
            masker
        })
        .collect()
}

fn bouw_ster() -> BoardData {
    // Zespuntige ster = twee driehoeken. Met s = -q-r zijn dat
    // alle vakken met q, r, s >= -4, plus alle vakken met q, r, s <= 4.
    let in_star = |q: i32, r: i32| {
        let s = -q - r;
        [q, r, s].iter().all(|&x| x >= -4) || [q, r, s].iter().all(|&x| x <= 4)
    };
    let mut coords = Vec::with_capacity(121);
    for r in -8..=8 {
        for q in -8..=8 {
            if in_star(q, r) {
                coords.push((q, r));
            }
        }
    }
    let index = |q: i32, r: i32| coords.iter().position(|&c| c == (q, r));
    let neighbors = coords
        .iter()
        .map(|&(q, r)| {
            let mut rij = [GEEN_BUUR; MAX_RICHTINGEN];
            for (d, &(dq, dr)) in STAR_DIRECTIONS.iter().enumerate() {
                if let Some(n) = index(q + dq, r + dr) {
                    rij[d] = n as u16;
                }
            }
            rij
        })
        .collect();

    // De zes punten, in volgorde rond de ster. Punt i staat tegenover punt i + 3.
    let point_tests: [fn(i32, i32, i32) -> bool; 6] = [
        |q, _, _| q >= 5,
        |_, _, s| s <= -5,
        |_, r, _| r >= 5,
        |q, _, _| q <= -5,
        |_, _, s| s >= 5,
        |_, r, _| r <= -5,
    ];
    let points: Vec<Vec<usize>> = point_tests
        .iter()
        .map(|test| {
            (0..coords.len())
                .filter(|&i| {
                    let (q, r) = coords[i];
                    test(q, r, -q - r)
                })
                .collect()
        })
        .collect();
    let point_masks = maak_punt_maskers(&points);

    BoardData {
        soort: BordSoort::Ster,
        coords,
        neighbors,
        dir_count: STAR_DIRECTIONS.len(),
        points,
        point_masks,
        opposite: vec![3, 4, 5, 0, 1, 2],
        seatings: vec![
            (2, vec![0, 3]),
            (3, vec![0, 2, 4]),
            (4, vec![0, 1, 3, 4]),
            (6, vec![0, 1, 2, 3, 4, 5]),
        ],
    }
}

fn bouw_vierkant() -> BoardData {
    let n = SQUARE_SIZE;
    let mut coords = Vec::with_capacity((n * n) as usize);
    for r in 0..n {
        for c in 0..n {
            coords.push((c, r));
        }
    }
    let neighbors = coords
        .iter()
        .map(|&(c, r)| {
            let mut rij = [GEEN_BUUR; MAX_RICHTINGEN];
            for (d, &(dc, dr)) in SQUARE_DIRECTIONS.iter().enumerate() {
                let (nc, nr) = (c + dc, r + dr);
                if (0..n).contains(&nc) && (0..n).contains(&nr) {
                    rij[d] = (nr * n + nc) as u16;
                }
            }
            rij
        })
        .collect();

    // Een kamp in een hoek: rij `i` heeft `rows[i]` vakken, vanaf de hoek.
    let camp = |rows: &[i32], flip_c: bool, flip_r: bool| -> Vec<usize> {
        let mut cells = Vec::new();
        for (r, &len) in rows.iter().enumerate() {
            for c in 0..len {
                let col = if flip_c { n - 1 - c } else { c };
                let row = if flip_r { n - 1 - r as i32 } else { r as i32 };
                cells.push((row * n + col) as usize);
            }
        }
        cells.sort_unstable();
        cells
    };
    let corners = [(false, false), (true, false), (true, true), (false, true)];
    let mut points: Vec<Vec<usize>> = corners
        .iter()
        .map(|&(fc, fr)| camp(&CAMP_19, fc, fr))
        .collect();
    points.extend(corners.iter().map(|&(fc, fr)| camp(&CAMP_13, fc, fr)));
    let point_masks = maak_punt_maskers(&points);

    BoardData {
        soort: BordSoort::Vierkant,
        coords,
        neighbors,
        dir_count: SQUARE_DIRECTIONS.len(),
        points,
        point_masks,
        opposite: vec![2, 3, 0, 1, 6, 7, 4, 5],
        seatings: vec![(2, vec![0, 2]), (4, vec![4, 5, 6, 7])],
    }
}

impl Board {
    /// Het Sterbord: 121 vakken, zes punten van 10 vakken.
    #[inline]
    pub fn star() -> Board {
        static STER: OnceLock<BoardData> = OnceLock::new();
        Board(STER.get_or_init(bouw_ster))
    }

    /// Het Vierkant bord: 16 bij 16 vakken, acht richtingen.
    /// Punten 0 tot 3 zijn de grote kampen (19 vakken) linksboven, rechtsboven,
    /// rechtsonder en linksonder, voor 2 Spelers. Punten 4 tot 7 zijn de kleine
    /// kampen (13 vakken) op dezelfde hoeken, voor 4 Spelers.
    /// Het tegenoverliggende punt ligt in de diagonaal tegenoverliggende hoek.
    #[inline]
    pub fn square() -> Board {
        static VIERKANT: OnceLock<BoardData> = OnceLock::new();
        Board(VIERKANT.get_or_init(bouw_vierkant))
    }

    /// Welk bord dit is (Sterbord of Vierkant bord).
    #[inline]
    pub(crate) fn soort(&self) -> BordSoort {
        self.0.soort
    }

    /// Aantal vakken.
    #[inline]
    pub fn len(&self) -> usize {
        self.0.coords.len()
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.0.coords.is_empty()
    }

    /// Plek van een vak als (kolom, rij).
    #[inline]
    pub fn coords(&self, cell: usize) -> (i32, i32) {
        self.0.coords[cell]
    }

    /// Aantal richtingen waarin een vak buren kan hebben.
    #[inline]
    pub fn directions(&self) -> usize {
        self.0.dir_count
    }

    /// De platte rij buren van `cell` (`GEEN_BUUR` als er geen buur is).
    #[inline]
    pub(crate) fn buren(&self, cell: usize) -> &[u16; MAX_RICHTINGEN] {
        &self.0.neighbors[cell]
    }

    /// Het vak naast `cell` in richting `dir`, als dat bestaat.
    #[inline]
    pub fn neighbor(&self, cell: usize, dir: usize) -> Option<usize> {
        let n = self.0.neighbors[cell][dir];
        (n != GEEN_BUUR).then_some(n as usize)
    }

    /// De vakken van een punt.
    #[inline]
    pub fn point(&self, point: usize) -> &[usize] {
        &self.0.points[point]
    }

    /// Bitmasker van de vakken van een punt.
    #[inline]
    pub(crate) fn point_mask(&self, point: usize) -> &[u64; 4] {
        &self.0.point_masks[point]
    }

    /// Het punt tegenover `point`: het doel van de Speler die daar begint.
    #[inline]
    pub fn opposite_point(&self, point: usize) -> usize {
        self.0.opposite[point]
    }

    /// De startpunten voor dit aantal spelers, als het aantal bestaat.
    #[inline]
    pub fn start_points(&self, players: usize) -> Option<&[usize]> {
        self.0
            .seatings
            .iter()
            .find(|(n, _)| *n == players)
            .map(|(_, p)| p.as_slice())
    }
}
