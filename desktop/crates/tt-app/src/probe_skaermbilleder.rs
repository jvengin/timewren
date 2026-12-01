//! Skærmbilleder uden skærm og uden Mac: GPUI's `HeadlessAppContext` med
//! platformens headless renderer (wgpu på Linux, Metal på macOS).
//!
//! Bruges til at sammenligne før og efter en GPUI-opgradering (#105): kør
//! testen på begge commits og sammenlign billederne pixel for pixel.
//!
//! ```text
//! TT_SHOTS_DIR=/tmp/shots cargo test -p tt-app --features probe \
//!     probe_skaermbilleder -- --ignored --nocapture
//! ```
//!
//! På Linux uden GPU kører wgpu på Mesa's lavapipe (`mesa-vulkan-drivers`).
//! Testen er `#[ignore]`: den skal have en Vulkan- eller Metal-enhed og skriver
//! filer, så den hører ikke til i den almindelige suite.

use std::path::PathBuf;

use gpui_kit::test::TestWindowExt as _;
use gpui_kit::{
    AppContext as _, Bounds, HeadlessAppContext, Point, WindowBounds, WindowOptions, px, size,
};

use crate::app::{self, AppView};
use crate::brand;
use crate::screens::Screen;
use crate::testing;

/// Samme størrelse som appens standardvindue.
const SIZE: (f32, f32) = (1200., 800.);

#[test]
#[ignore = "kræver en Vulkan/Metal-enhed; kør med --ignored og TT_SHOTS_DIR"]
fn probe_skaermbilleder() {
    let dir = PathBuf::from(std::env::var("TT_SHOTS_DIR").expect("sæt TT_SHOTS_DIR"));
    std::fs::create_dir_all(&dir).expect("mappe");

    let text_system = gpui_kit::platform::current_platform(true).text_system();
    let mut cx = HeadlessAppContext::with_platform(
        text_system,
        std::sync::Arc::new(crate::ui::icons::Assets),
        gpui_kit::platform::current_headless_renderer,
    );
    cx.update(|cx| {
        gpui_kit::init(cx);
        brand::register_fonts(cx);
        app::bind_keys(cx);
    });
    let backend = testing::mock();
    let (handle, view) = cx.update(|cx| {
        gpui_kit::open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(Bounds {
                    origin: Point::default(),
                    size: size(px(SIZE.0), px(SIZE.1)),
                })),
                focus: false,
                show: false,
                ..Default::default()
            },
            cx,
            |window, cx| cx.new(|cx| AppView::new(backend, window, cx)),
        )
        .expect("vindue")
    });
    cx.run_until_parked();

    let mut written = 0;
    for (mode, dark) in [("lys", false), ("moerk", true)] {
        for screen in Screen::ALL {
            cx.update_window(handle, |_, window, cx| {
                brand::apply(dark, cx);
                view.update(cx, |a, cx| a.navigate(screen, window, cx));
                window.refresh();
            })
            .expect("navigér");
            // To runder: data hentes i baggrunden og tegnes i næste frame.
            for _ in 0..2 {
                cx.run_until_parked();
                cx.update_window(handle, |_, window, cx| window.render_frame(cx))
                    .expect("tegn");
            }
            let img = cx.capture_screenshot(handle).expect("render_to_image");
            let path = dir.join(format!("{}-{mode}.png", screen.key()));
            img.save(&path).expect("gem png");
            eprintln!("skrev {}", path.display());
            written += 1;
        }
    }
    assert_eq!(written, Screen::ALL.len() * 2);
}
