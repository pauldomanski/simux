//! Exercise WebKit's delegate on the main thread with independent test classes.

#[cfg(not(target_os = "macos"))]
fn main() {
    println!("site_permissions: run on a Mac to exercise the delegate");
}

#[cfg(target_os = "macos")]
fn main() {
    use mac::*;
    objc2::rc::autoreleasepool(|_| unsafe { run() });
}

#[cfg(target_os = "macos")]
mod mac {
    use block2::{DynBlock, StackBlock};
    use dmux_webtab::mac::ask_per_site;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, ClassBuilder, NSObject};
    use objc2::{define_class, msg_send, sel, ClassType, DefinedClass, MainThreadMarker};
    use objc2_foundation::{NSRect, NSString};
    use objc2_web_kit::{
        WKMediaCaptureType, WKPermissionDecision, WKWebView, WKWebViewConfiguration,
    };
    use std::cell::Cell;
    use std::ffi::CStr;

    define_class!(
        #[unsafe(super(NSObject))]
        struct GrantDelegate;

        impl GrantDelegate {
            #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
            fn answer(&self, _view: &WKWebView, _origin: &AnyObject, _frame: *mut AnyObject,
                _kind: WKMediaCaptureType, handler: &DynBlock<dyn Fn(WKPermissionDecision)>) {
                handler.call((WKPermissionDecision::Grant,));
            }
        }
    );

    // WebKit creates its own frame information. These objects expose the same
    // getters so the asking frame and the top-level page can differ in the test.
    define_class!(
        #[unsafe(super(NSObject))]
        #[ivars = (&'static str, &'static str, isize)]
        struct Origin;
        impl Origin {
            #[unsafe(method_id(protocol))]
            fn scheme(&self) -> Retained<NSString> { NSString::from_str(self.ivars().0) }
            #[unsafe(method_id(host))]
            fn host(&self) -> Retained<NSString> { NSString::from_str(self.ivars().1) }
            #[unsafe(method(port))]
            fn port(&self) -> isize { self.ivars().2 }
        }
    );

    impl Origin {
        fn make(scheme: &'static str, host: &'static str, port: isize) -> Retained<Self> {
            use objc2::AnyThread;
            let obj = Self::alloc().set_ivars((scheme, host, port));
            unsafe { msg_send![super(obj), init] }
        }
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[ivars = Option<Retained<Origin>>]
        struct Frame;
        impl Frame {
            #[unsafe(method_id(securityOrigin))]
            fn origin(&self) -> Option<Retained<Origin>> { self.ivars().clone() }
        }
    );

    impl Frame {
        fn make(origin: Option<Retained<Origin>>) -> Retained<Self> {
            use objc2::AnyThread;
            let obj = Self::alloc().set_ivars(origin);
            unsafe { msg_send![super(obj), init] }
        }
    }

    unsafe fn answer(
        view: &WKWebView,
        top: &Origin,
        frame: Option<&Frame>,
        kind: WKMediaCaptureType,
        expected: WKPermissionDecision,
    ) {
        let calls = Cell::new(0);
        let decision = Cell::new(None);
        let handler = StackBlock::new(|result: WKPermissionDecision| {
            calls.set(calls.get() + 1);
            decision.set(Some(result));
        });
        let delegate: Retained<AnyObject> = msg_send![view, UIDelegate];
        let _: () = msg_send![&*delegate, webView: view, requestMediaCapturePermissionForOrigin: top,
            initiatedByFrame: frame, type: kind, decisionHandler: &*handler];
        assert_eq!(calls.get(), 1);
        assert_eq!(decision.get(), Some(expected));
    }

    fn subclass(name: &CStr, parent: &AnyClass) -> &'static AnyClass {
        ClassBuilder::new(name, parent).unwrap().register()
    }

    pub unsafe fn run() {
        let mtm = MainThreadMarker::new().expect("WebKit requires the main thread");
        let view = WKWebView::initWithFrame_configuration(
            mtm.alloc(),
            NSRect::default(),
            &WKWebViewConfiguration::new(mtm),
        );
        let raw = Retained::as_ptr(&view).cast_mut().cast();
        let top = Origin::make("tauri", "localhost", 0);
        let foreign = Frame::make(Some(Origin::make("https", "strange.example", 0)));
        let missing = Frame::make(None);
        let app = Frame::make(Some(top.clone()));
        let sel = sel!(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:);
        let base = GrantDelegate::class();
        let inherited = subclass(c"SimuxInheritedCaptureTest", base);
        let absent = subclass(c"SimuxMissingCaptureTest", NSObject::class());
        let original = base.instance_method(sel).unwrap().implementation() as usize;
        assert!(absent.instance_method(sel).is_none());
        assert!(ask_per_site(raw, None).is_err());

        for class in [inherited, base, absent] {
            let delegate: Retained<AnyObject> = msg_send![class, new];
            let _: () = msg_send![&*view, setUIDelegate: &*delegate];
            if class.instance_method(sel).is_some() {
                answer(
                    &view,
                    &top,
                    Some(&foreign),
                    WKMediaCaptureType::Microphone,
                    WKPermissionDecision::Grant,
                );
            }
            ask_per_site(raw, None).unwrap();
            let installed = class.instance_method(sel).unwrap().implementation() as usize;
            assert_ne!(installed, original);
            ask_per_site(raw, None).unwrap();
            assert_eq!(
                class.instance_method(sel).unwrap().implementation() as usize,
                installed
            );
            for kind in [
                WKMediaCaptureType::Microphone,
                WKMediaCaptureType::Camera,
                WKMediaCaptureType::CameraAndMicrophone,
            ] {
                answer(
                    &view,
                    &top,
                    Some(&foreign),
                    kind,
                    WKPermissionDecision::Prompt,
                );
                answer(&view, &top, None, kind, WKPermissionDecision::Prompt);
                answer(
                    &view,
                    &top,
                    Some(&missing),
                    kind,
                    WKPermissionDecision::Prompt,
                );
                answer(&view, &top, Some(&app), kind, WKPermissionDecision::Grant);
            }
            if std::ptr::eq(class, inherited) {
                assert_eq!(
                    base.instance_method(sel).unwrap().implementation() as usize,
                    original
                );
            }
        }
        println!("site_permissions: owned, inherited and absent methods passed");
    }
}
