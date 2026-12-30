//! Trillen bij Zetten en de beurt in de iPhone-app (taak 159), met de haptiek van het systeem
//! (`UIImpactFeedbackGenerator`). Dat werkt ook als de telefoon op stil staat. De webview roept dit aan
//! met een rijtje tikken (zie `web/src/trillen.ts`); op andere platforms geeft het commando een fout en
//! gebruikt de webview `navigator.vibrate`.

/// Geeft de tikken ("licht", "stevig" of "duidelijk") na elkaar; het commando wacht er niet op.
#[tauri::command]
pub fn haptiek<R: tauri::Runtime>(app: tauri::AppHandle<R>, tikken: Vec<String>) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        let geef = move |soort: String| {
            let _ = app.run_on_main_thread(move || trillers::tik(&soort));
        };
        let mut tikken = tikken.into_iter();
        if let Some(eerste) = tikken.next() {
            geef(eerste);
        }
        // Alleen een patroon van meer tikken (terug, winst) moet wachten en krijgt daarvoor een eigen thread.
        if tikken.len() > 0 {
            std::thread::spawn(move || {
                for tik in tikken {
                    std::thread::sleep(trillers::TUSSENPOOS);
                    geef(tik);
                }
            });
        }
        Ok(())
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = (app, tikken);
        Err("Haptics are not available in this app".into())
    }
}

#[cfg(target_os = "ios")]
mod trillers {
    use std::cell::OnceCell;

    use objc2::{MainThreadMarker, rc::Retained};
    use objc2_ui_kit::{UIImpactFeedbackGenerator, UIImpactFeedbackStyle};

    /// Tijd tussen twee tikken van één patroon.
    pub const TUSSENPOOS: std::time::Duration = std::time::Duration::from_millis(90);

    struct Trillers {
        licht: Retained<UIImpactFeedbackGenerator>,
        stevig: Retained<UIImpactFeedbackGenerator>,
        duidelijk: Retained<UIImpactFeedbackGenerator>,
    }

    thread_local! {
        /// Eén generator per soort tik, op de hoofdthread (UIKit staat ze alleen daar toe) en zolang de app draait.
        static TRILLERS: OnceCell<Trillers> = const { OnceCell::new() };
    }

    /// Geeft één tik en houdt de trilmotor klaar voor de volgende. Doet niets buiten de hoofdthread.
    pub fn tik(soort: &str) {
        let Some(mtm) = MainThreadMarker::new() else { return };
        TRILLERS.with(|trillers| {
            let t = trillers.get_or_init(|| Trillers {
                licht: maak(mtm, UIImpactFeedbackStyle::Light),
                stevig: maak(mtm, UIImpactFeedbackStyle::Medium),
                duidelijk: maak(mtm, UIImpactFeedbackStyle::Heavy),
            });
            match soort {
                "stevig" => &t.stevig,
                "duidelijk" => &t.duidelijk,
                _ => &t.licht,
            }
            .impactOccurred();
            // Na het oppakken van een Steen volgt een Sprong (licht) of het neerzetten (stevig): die komen zo zonder vertraging.
            // `prepare` geldt maar kort (seconden); "duidelijk" komt pas na de Zet van een ander en heeft er niets aan.
            t.licht.prepare();
            t.stevig.prepare();
        });
    }

    fn maak(mtm: MainThreadMarker, stijl: UIImpactFeedbackStyle) -> Retained<UIImpactFeedbackGenerator> {
        // `initWithStyle:` is vanaf iOS 17.5 als verouderd gemarkeerd, maar werkt nog en hoeft geen weergave (view) te hebben.
        #[allow(deprecated)]
        UIImpactFeedbackGenerator::initWithStyle(mtm.alloc(), stijl)
    }
}
