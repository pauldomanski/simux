use dmux_pty::thumbnail::{file_thumbnail, route, Location, Thumbnail};
use std::fs;

#[test]
fn rejects_oversized_sizes_and_non_files() {
    let root = std::env::temp_dir().join(format!("dmux-thumb-test-{}", std::process::id()));
    fs::create_dir_all(&root).unwrap();
    let local = Location::Local {
        path: root.to_string_lossy().into_owned(),
    };
    assert!(matches!(
        file_thumbnail(&root, &local, 481, false, None),
        Thumbnail::Failed { .. }
    ));
    assert!(
        matches!(file_thumbnail(&root, &local, 480, false, None), Thumbnail::Unsupported { reason } if reason == "directory")
    );
    #[cfg(unix)]
    {
        use std::os::unix::net::UnixListener;
        let path = root.join("socket.png");
        let _listener = UnixListener::bind(&path).unwrap();
        let local = Location::Local {
            path: path.to_string_lossy().into_owned(),
        };
        assert!(matches!(
            file_thumbnail(&root, &local, 480, false, None),
            Thumbnail::Unsupported { .. }
        ));
    }
    fs::remove_dir_all(root).unwrap();
}
#[test]
fn routes_by_location_and_validates_remote_host() {
    assert!(route(&Location::Local {
        path: "/tmp/a.png".into()
    })
    .unwrap()
    .is_none());
    let remote = Location::Remote {
        host: "hub".into(),
        path: "/Users/tester/a.png".into(),
    };
    assert_eq!(route(&remote).unwrap().unwrap().target, "hub");
    assert!(route(&Location::Remote {
        host: "bad;host".into(),
        path: "/tmp/a.png".into()
    })
    .is_err());
    assert!(route(&Location::Local {
        path: "https://example.com/a.png".into()
    })
    .is_err());
}

#[test]
fn local_real_png_is_decoded_cached_and_refreshed() {
    let root = std::env::temp_dir().join(format!("dmux-thumb-real-{}", std::process::id()));
    fs::create_dir_all(&root).unwrap();
    let source = root.join("quote ' $(touch forbidden).png");
    let write = |pixel: [u8; 3]| {
        let mut encoder = png::Encoder::new(fs::File::create(&source).unwrap(), 2, 1);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        encoder
            .write_header()
            .unwrap()
            .write_image_data(&pixel.repeat(2))
            .unwrap();
    };
    write([255, 0, 0]);
    let location = Location::Local {
        path: source.to_string_lossy().into_owned(),
    };
    let cache = root.join("thumbnails/v1");
    let first = file_thumbnail(&cache, &location, 480, false, None);

    let (first_path, revision) = match first {
        Thumbnail::Ready {
            path,
            revision,
            width,
            height,
            ..
        } if (width, height) == (2, 1) || (width, height) == (480, 240) => (path, revision),
        other => panic!("real PNG failed: {other:?}"),
    };
    fs::write(&first_path, b"broken cache").unwrap();
    assert!(
        matches!(file_thumbnail(&cache, &location, 480, false, None), Thumbnail::Ready { path, .. } if fs::read(&path).unwrap().starts_with(b"\x89PNG"))
    );
    write([0, 0, 255]);
    assert!(
        matches!(file_thumbnail(&cache, &location, 480, false, None), Thumbnail::Ready { path, revision: changed, .. } if path != first_path && changed != revision)
    );
    fs::remove_dir_all(root).unwrap();
}
