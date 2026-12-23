#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod appupdate;
mod assetguard;
mod chatdrag;
mod chatindex;
mod chromemirror;
mod clipboard;
mod cmux;
mod credentials;
mod idleinstall;
mod inboxsound;
mod launchmeter;
mod menu;
mod onboard;
mod paneshot;
mod project;
mod pty;
mod quarantine;
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
mod walkharness;
mod reveal;
mod seatturn;
mod shutdown;
mod thumbnail;
mod pagesave;
mod weblink;
mod webtab;

use std::sync::Arc;

use dmux_pty::{PtyManager, SeatTurnManager};
use tauri::Manager;

const REAL_WALK_ENV: &str = "DMUX_REAL_WALK";

#[cfg(target_os = "macos")]
const REAL_WALK_HEAD: &str = match option_env!("DMUX_BUILD_HEAD") {
    Some(head) => head,
    None => "unbound",
};

fn agent_window_fullscreen(agent_instance: bool, real_walk: bool) -> bool {
    agent_instance && !real_walk
}

/// Use the shared instance lock for normal app launches.
fn single_instance_wanted(bundle_id: Option<&str>, config_id: &str, real_walk: bool) -> bool {
    !real_walk && bundle_id == Some(config_id)
}

/// The running bundle's own CFBundleIdentifier, read from its Info.plist by
/// NSBundle (macOS 10.0 and later). None when there is no bundle identifier,
/// a bare binary for one, and always None off macOS, so the guard is off there.
#[cfg(target_os = "macos")]
fn running_bundle_id() -> Option<String> {
    objc2_foundation::NSBundle::mainBundle()
        .bundleIdentifier()
        .map(|id| id.to_string())
}

#[cfg(not(target_os = "macos"))]
fn running_bundle_id() -> Option<String> {
    None
}

/// What a second launch does to the first: bring its main window to the
/// front, shown, unminimised and focused. The second process then exits; the
/// plugin does that itself. SIMUX opens no files or URLs at launch, so the
/// second launch's argv carries nothing to hand on.
/// It finds main as a plain `Window`: a second launch can come long after the
/// first browser tab, when main no longer counts as a webview window
/// (tests/no_webview_window_lookup.rs).
fn bring_main_window_forward<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    let Some(window) = app.get_window("main") else {
        return;
    };
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

fn main() {

    let _ = dmux_pty::fdlimit::raise_open_file_limit();
    // Install the shutdown hooks before creating windows.
    shutdown::arm_signals();

    launchmeter::mark_start();

    // A press build only (cargo feature `press`, never shipped): say so in the
    // app's log, with the tools it hides, before any screen is read.
    #[cfg(feature = "press")]
    eprintln!("{}", dmux_pty::press::announce());
    // And that its sign in waits 60 minutes rather than ten, with the marker
    // the release proof greps a shipped binary for (press_sign_in_wait_ms).
    #[cfg(feature = "press")]
    eprintln!("{}", dmux_pty::press::sign_in_wait_line());

    let (manager, events) = PtyManager::new();
    let manager = Arc::new(manager);

    // The chat's own transport, beside the terminal's. One manager for the
    // app, one channel, one fan-out thread, exactly as the PTYs have.
    let (seats, seat_events) = SeatTurnManager::new();
    let seats = Arc::new(seats);

    // The chat index's lease, one map for the whole process. Two webviews
    // write one index.json, and this is the only place in DMUX where a
    // comparison and a rename can be one act.
    let chat_index = Arc::new(chatindex::ChatIndexLeases::new());

    // The real app walk is the only path that may start a second DMUX while
    // the operator is using the installed one. Make its webview private and
    // hidden in the config itself, before WindowServer can paint a first frame.
    // The ordinary packaged app keeps the generated config byte for byte.
    let real_walk = std::env::var(REAL_WALK_ENV).as_deref() == Ok("1");
    let agent_instance = dmux_pty::agent_instance();
    let real_walk_control = walkharness::control_root(real_walk)
        .unwrap_or_else(|err| panic!("DMUX real walk refused: {err}"));
    let mut context = tauri::generate_context!();
    if real_walk {
        for window in &mut context.config_mut().app.windows {
            window.visible = false;
            window.center = false;
            window.incognito = true;
        }
    }

    let update_switch = appupdate::switch_for(context.config());

    // ONE SIMUX AT A TIME: decided here, and registered FIRST, before every
    // other plugin, as the plugin's own docs require. See single_instance_wanted.
    let bundle_id = running_bundle_id();
    let mut builder = tauri::Builder::default();
    if single_instance_wanted(bundle_id.as_deref(), &context.config().identifier, real_walk) {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            bring_main_window_forward(app);
        }));
    }

    #[cfg(target_os = "macos")]
    {
        builder = builder.plugin(
            tauri::plugin::Builder::<_, ()>::new("site-permissions")
                .on_navigation(webtab::may_load_site)
                .build(),
        );
    }

    let app = builder

        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // DMUX'S OWN ASSET PROTOCOL, under tauri's name, so tauri does not
        // register its own: the same files served the same way to DMUX's own
        // pages, and nothing at all to a browser tab's. See `assetguard`.
        .register_uri_scheme_protocol(assetguard::SCHEME, assetguard::handle)

        .manage(webtab::WebTabs::new(real_walk))
        .manage(pty::PtyState(Arc::clone(&manager)))
        .manage(seatturn::SeatTurnState(Arc::clone(&seats)))
        .manage(chatindex::ChatIndexState(Arc::clone(&chat_index)))
        .manage(walkharness::RealWalkState::new(real_walk_control.clone()))
        .manage(appupdate::AppUpdate::new(update_switch))
        // The coordinated quit holds the PTYs: they are children this process
        // started, and none may outlive it.
        .manage(Arc::new(shutdown::Shutdown::new(Arc::clone(&manager))))
        // A DESTROYED WINDOW HOLDS NOTHING. The chat index lease is the one
        // thing in DMUX a window can be holding when it goes, and a lease
        // nobody will ever release is a chat index nobody can write. The
        // runtime knows the moment a window is gone, so it is the runtime that
        // says so, rather than a threshold the next writer has to wait out.
        .on_window_event(move |window, event| {
            if real_walk && matches!(event, tauri::WindowEvent::Focused(true)) {
                println!("REAL_WALK_FOCUS_VIOLATION pid={}", std::process::id());
            }
            if matches!(event, tauri::WindowEvent::Destroyed) {
                chatindex::release_window(window);
            }

            webtab::window_event(window, event);
        })
        .setup(move |app| {

            dmux_pty::doccache::hold_connections_under(cmux::doc_cache_root(&app.handle().clone()));
            // THE MAIN WINDOW IS BUILT HERE, not by the config, so the one
            // handler a window can only be given at birth goes on it: a link a
            // page asks to open in a new window (an HTML document's link, which
            // the sealed frame now hands up as exactly that) is refused as a
            // window and handed to the webview's own router. See `weblink`.
            // Everything else about the window is still tauri.conf.json's,
            // including what the real walk changed in it above.
            weblink::build_main_window(app.handle())?;
            #[cfg(target_os = "macos")]
            webtab::install_site_permissions(app.handle());
            // Sample memory use periodically in the boot journal.
            launchmeter::start_footprint(app.handle().clone());
            if real_walk {
                // Prohibited activation plus a nonfocusable window is the
                // mechanical guard against taking the operator's keyboard.
                // Position while hidden, then show so WebKit keeps rendering
                // for native surface reads outside every display.
                #[cfg(target_os = "macos")]
                {
                    app.handle()
                        .set_activation_policy(tauri::ActivationPolicy::Prohibited)?;
                    let window = app
                        // runs before any browser tab exists
                        .get_webview_window("main")
                        .ok_or("the real walk has no main window")?;
                    window.eval("window.__DMUX_REAL_WALK__=true;")?;
                    walkharness::start(app.handle().clone(), real_walk_control.clone().unwrap())?;
                    window.set_focusable(false)?;
                    window.set_position(tauri::PhysicalPosition::new(-32_000, -32_000))?;
                    window.show()?;
                    println!(
                        "REAL_WALK_APP_READY pid={} head={} binary={} window=main x=-32000 y=-32000",
                        std::process::id(),
                        REAL_WALK_HEAD,
                        std::env::current_exe()
                            .map(|path| path.display().to_string())
                            .unwrap_or_else(|_| "unreadable".to_string()),
                    );
                }
                #[cfg(not(target_os = "macos"))]
                return Err("the real app walk runs only on macOS".into());
            }
            if agent_window_fullscreen(agent_instance, real_walk) {
                let window = app
                    // runs before any browser tab exists
                    .get_webview_window("main")
                    .ok_or("the agent instance has no main window")?;
                window.set_fullscreen(true)?;
            }
            // One fan-out thread drains the PTY channel into webview events, so
            // no reader ever touches the render thread.
            pty::forward_events(app.handle().clone(), events);
            // And one for the chat's seat turns, which stream the CLI's own
            // stream-json back a line at a time.
            seatturn::forward_events(app.handle().clone(), seat_events);
            // The menu carries the app's chords as macOS key equivalents, which
            // is what stops DMUX and xterm both claiming ⌘K, and the escape
            // hatch that sends one to the pane anyway.
            menu::install(app.handle())?;

            shutdown::install(app.handle());
            appupdate::register(app.handle(), update_switch)?;

            idleinstall::start(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            assetguard::asset_allow,
            chatdrag::native_primary_button_down,

            launchmeter::launch_t0,
            // View ▸ Chat view's tick, set by the webview to match its setting. See menu::CHAT_VIEW.
            menu::menu_chat_view,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_write_bytes,
            pty::pty_write_answer,
            pty::pty_resize,
            pty::pty_kill,
            pty::pty_status,
            pty::pty_statuses,
            // The capture instrument's third identity leg: which processes a
            // snapshot came from. See pty::ProcessIdentity.
            pty::pty_process_identity,
            // Its visual sample: a picture of DMUX's own window, never the
            // screen, written inside the app's own folder. See paneshot.
            paneshot::capture_window_shot,
            // The one thing the core cannot see for itself. macOS never tells
            // the Tauri side that the window went behind a locked screen or
            // another app; WebKit tells the PAGE, and the page forwards it here
            // so the PTY fan-out can stop pushing frames at a webview nobody is
            // looking at.
            pty::pty_visibility,

            pty::wire_front_lane,
            cmux::cmux_version,
            cmux::cmux_sessions_on,
            cmux::lane_status,
            cmux::resolve_lane,
            cmux::seat_usage,
            cmux::design_binding_get,
            cmux::design_binding_set,
            cmux::headroom_pick,
            cmux::lane_intel,
            cmux::lane_geometry,
            cmux::lane_folder,
            cmux::lane_reclaim_size,
            cmux::lane_release_window,
            cmux::lane_pane_processes,
            cmux::rename_lane_front,
            cmux::open_media_door_forward,
            cmux::cancel_media_door_forward,
            cmux::upload_file,
            cmux::upload_workspace_file,
            cmux::set_lane_model,
            cmux::switch_lane_lab,
            cmux::codex_models,
            cmux::codex_on_this_mac,
            cmux::probe_lane_config_dir,
            cmux::preserve_lane_composer,
            cmux::recent_files,
            cmux::usage_dashboard,
            cmux::questions_ledger,
            cmux::read_doc,
            thumbnail::file_thumbnail,
            cmux::transcript_tail,
            cmux::transcript_his_turns,

            cmux::transcript_open,
            cmux::codex_rollout_read,
            cmux::agy_record_read,
            cmux::chat_proofs,
            cmux::queen_thread_read,
            cmux::queen_thread_send,
            cmux::queen_media_fetch,
            cmux::lane_effort_set,
            cmux::doc_stamp,
            cmux::warm_docs,
            cmux::answers_index,
            cmux::answers_lane_index,
            cmux::answers_search,
            cmux::answers_search_index,
            cmux::answers_reply_write,
            cmux::send_record_write,
            cmux::send_record_mark_typed,
            cmux::app_presence_write,
            cmux::operator_ask_action,
            cmux::inbox_mark_write,
            cmux::failure_report_write,
            cmux::anvil_belt_mark,
            cmux::anvil_belt_check,
            cmux::anvil_belt_file,
            cmux::lane_map,
            cmux::operator_asks,
            cmux::dmux_agent_instance,
            cmux::dmux_press_copy,
            cmux::dmux_press_lane_names,

            cmux::phone_delivery_gate,
            cmux::phone_delivery_list,
            cmux::phone_delivery_claim,
            cmux::phone_delivery_release,
            cmux::phone_delivery_note_digest,
            cmux::phone_delivery_finish,
            cmux::lane_archive_mark,
            cmux::lane_start,
            cmux::lane_map_write,
            cmux::lane_faces_write,
            cmux::project_requests_list,
            cmux::project_request_read,
            cmux::project_request_picture,
            cmux::project_applied_write,
            cmux::attach_set_write,
            cmux::subagents_index,
            cmux::attention_index,
            cmux::create_lane,
            cmux::create_lane_now,
            cmux::lane_folder_check,
            cmux::lane_make_folder,
            cmux::read_lifecycle_receipt,
            cmux::revoke_lane,
            cmux::destroy_lane,
            project::prepare_project_repo,
            reveal::reveal_probe,
            reveal::reveal_definition,
            reveal::open_document_outside,

            reveal::outside_browser,
            reveal::open_in_chrome,

            reveal::media_file_present,
            reveal::media_file_copy,
            reveal::write_media_file,
            reveal::fetch_remote_file,
            reveal::fetch_progress,
            reveal::reveal_file,

            reveal::delivery_probe,
            reveal::copy_to_downloads,

            reveal::pdf_probe,
            // A terminal selection lives in xterm's buffer, not in the WebView,
            // so the webview has to hand it to the pasteboard itself.
            clipboard::clipboard_write,
            clipboard::clipboard_native_copy,
            // Chat's credential names resolve at the OS keychain and only
            // there; thin commands and no provider HTTP in Rust
            // (CHAT_WIRING C5). The secret crosses stdin, never argv.
            // Presence and remove are Settings' doors (RUNLAWS): presence
            // answers by exit status and never reads the secret out.
            credentials::credential_get,
            credentials::credential_set,
            credentials::credential_present,
            credentials::credential_remove,

            seatturn::seat_turn_start,
            seatturn::seat_turn_cancel,
            seatturn::seat_turn_say,
            seatturn::seat_turn_finish,
            seatturn::seat_turn_extend,
            seatturn::seat_turn_forget,

            chatindex::chat_index_lease_acquire,
            chatindex::chat_index_lease_release,
            chatindex::chat_index_publish,
            walkharness::real_walk_reply,
            // And a pasted SCREENSHOT is bytes with nowhere to go: the lane is
            // on another machine, so DMUX writes it where CMUX writes its own
            // and types the path at the prompt.
            clipboard::clipboard_save_image,
            clipboard::clipboard_save_lane_image,

            onboard::onboard_edition,

            appupdate::app_update_switch,
            appupdate::app_update_check,
            appupdate::app_update_download,
            appupdate::app_update_restart,
            onboard::onboard_runtime_exec,
            onboard::onboard_runtime_pty,
            onboard::onboard_journal_read,
            onboard::onboard_journal_write,
            onboard::machines::onboard_app_location,
            onboard::machines::onboard_move_to_applications,
            onboard::machines::onboard_mac_facts,
            onboard::machines::onboard_open_system_settings,
            onboard::machines::onboard_ssh_config_hosts,
            onboard::machines::onboard_server_reach,
            onboard::machines::onboard_host_key_scan,
            onboard::machines::onboard_known_hosts_add,
            onboard::machines::onboard_ssh_key_list,
            onboard::machines::onboard_ssh_key_create,
            onboard::machines::onboard_ssh_key_probe,
            onboard::accounts::onboard_seat_native_read,
            // A press build's sign in wait; every other build answers null,
            // and the webview keeps its ten minutes.
            onboard::accounts::press_sign_in_wait_ms,

            webtab::webtab_show,

            pagesave::save_data_url,
            webtab::webtab_hide,
            webtab::webtab_close,
            webtab::webtab_navigate,
            webtab::webtab_act,
            webtab::webtab_state,
            webtab::webtab_reach,
            webtab::webtab_still,

            webtab::webtab_find,
            webtab::webtab_focus,
            webtab::webtab_move_out,
            webtab::webtab_move_back,

            chromemirror::chrome_mirror_read,

            inboxsound::inbox_sound_play,
        ])
        .build(context)
        .expect("DMUX failed to start");

    // An exit initiated by SIMUX already passed through the shutdown sequence.
    app.run(|handle, event| {
        if let tauri::RunEvent::ExitRequested { code: None, api, .. } = &event {
            if shutdown::begin(handle, shutdown::Reason::ExitRequested) {
                api.prevent_exit();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{agent_window_fullscreen, single_instance_wanted};

    #[test]
    fn agent_marker_alone_selects_fullscreen() {
        assert!(agent_window_fullscreen(true, false));
        assert!(!agent_window_fullscreen(false, false));
        assert!(!agent_window_fullscreen(true, true));
    }

    #[test]
    fn single_instance_only_for_the_real_bundle_outside_a_walk() {
        let config = "si.domanski.dmux";
        // The installed app: its plist identifier is the config's.
        assert!(single_instance_wanted(Some(config), config, false));

        assert!(!single_instance_wanted(Some("si.domanski.dmux.hiscopy"), config, false));
        // An identifier that cannot be read never takes the lock.
        assert!(!single_instance_wanted(None, config, false));
        // A real walk never takes it either.
        assert!(!single_instance_wanted(Some(config), config, true));
    }
}
