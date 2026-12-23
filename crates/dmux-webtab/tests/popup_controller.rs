//! THE POP UP CONTROLLER (the pop up crash, 22 Nov 2026), on the Mac's main thread.
//!
//! A release SIMUX closed on the first sized pop up: the configuration WebKit hands a new window request shares the
//! opener's user content controller, wry adds its "ipc" script message handler to it, the opener's already holds one,
//! and WebKit's exception cannot be held under `panic = "abort"`. This test shows that fault with WebKit's own objects
//! (a copy of a configuration shares its controller, and a second "ipc" handler on it throws), then shows that
//! `mac::give_popup_own_controller` gives the copy a controller of its own that takes the handler, while the opener's
//! keeps its own. A test build unwinds, so the exception is caught here and named, where a release build would abort.
//!
//! WebKit wants its objects on the main thread, and the test harness runs tests on worker threads, so this test has
//! its own main (harness = false in Cargo.toml). Off the Mac there is nothing to run.
//!
//! What it cannot show: that a pop up built this way still reads window.opener and the opener's cookies in a real
//! window. That is the release press copy's job (the SIMUX lead, 22 Nov 05:17Z).

#[cfg(target_os = "macos")]
fn main() {
    mac::run();
}

#[cfg(not(target_os = "macos"))]
fn main() {
    println!("popup_controller: the pop up controller is the Mac's; nothing to run here");
}

#[cfg(target_os = "macos")]
mod mac {
    use std::panic::AssertUnwindSafe;

    use objc2::rc::Retained;
    use objc2::runtime::NSObject;
    use objc2::{msg_send, MainThreadMarker};
    use objc2_foundation::ns_string;
    use objc2_web_kit::{WKUserContentController, WKWebViewConfiguration};

    /// Add a script message handler named "ipc" to `controller`, as wry does; false when WebKit throws.
    fn add_ipc(controller: &WKUserContentController, handler: &NSObject) -> bool {
        objc2::exception::catch(AssertUnwindSafe(|| unsafe {
            let _: () = msg_send![controller, addScriptMessageHandler: handler, name: ns_string!("ipc")];
        }))
        .is_ok()
    }

    fn same(a: &WKUserContentController, b: &WKUserContentController) -> bool {
        std::ptr::eq(a, b)
    }

    pub fn run() {
        let mtm = MainThreadMarker::new().expect("a harness = false test runs its main on the main thread");
        let handler = NSObject::new();
        let mut checks = 0;

        // THE OPENER: a tab's configuration, whose controller holds wry's "ipc" handler.
        let opener = unsafe { WKWebViewConfiguration::new(mtm) };
        let opener_controller = unsafe { opener.userContentController() };
        assert!(add_ipc(&opener_controller, &handler), "the opener's controller takes its first ipc handler");
        checks += 1;

        // WHAT WEBKIT HANDS A NEW WINDOW REQUEST: a copy of the opener's configuration.
        let handed: Retained<WKWebViewConfiguration> = unsafe { msg_send![&*opener, copy] };
        let shared = unsafe { handed.userContentController() };
        assert!(
            same(&shared, &opener_controller),
            "THE FAULT'S FIRST HALF: the copy shares the opener's user content controller"
        );
        checks += 1;
        assert!(
            !add_ipc(&shared, &handler),
            "THE FAULT: a second ipc handler on the shared controller throws, which a release build cannot hold"
        );
        checks += 1;

        // THE FIX: the handed configuration gets a controller of its own.
        dmux_webtab::mac::give_popup_own_controller(&handed).expect("on the main thread");
        let own = unsafe { handed.userContentController() };
        assert!(!same(&own, &opener_controller), "the pop up's controller is not the opener's");
        checks += 1;
        assert!(add_ipc(&own, &handler), "THE FIX: wry's ipc handler goes on the pop up's own controller without a throw");
        checks += 1;

        // THE OPENER IS UNTOUCHED: its controller is still its own and still holds its handler.
        let still = unsafe { opener.userContentController() };
        assert!(same(&still, &opener_controller), "the opener keeps its own controller");
        checks += 1;
        assert!(!add_ipc(&still, &handler), "the opener's controller still holds its ipc handler");
        checks += 1;

        println!("popup_controller: {checks} checks passed");
    }
}
