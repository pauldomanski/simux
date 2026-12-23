//! Install a verified public update after the user is idle and every app page is ready.

use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use dmux_pty::idleinstall::{decide, Act, Holds, Ready};
use tauri::{AppHandle, Emitter, Listener, Manager};

pub const EVENT_ASK: &str = "dmux://idle-install-ask";
pub const EVENT_ANSWER: &str = "dmux://idle-install-answer";

const TICK: Duration = Duration::from_secs(60);
const ASK_TIMEOUT: Duration = Duration::from_secs(5);
#[derive(serde::Deserialize)]
struct Answer {
    token: String,
    label: String,
    held: bool,
    #[serde(default)]
    why: Option<String>,
}

/// Asks every SIMUX page (browser tabs do not answer and are not asked) and waits up to five seconds.
fn ask_pages(app: &AppHandle) -> Holds {
    let labels: Vec<String> = app
        .webviews()
        .keys()
        .filter(|label| !dmux_webtab::is_page_label(label))
        .cloned()
        .collect();
    if labels.is_empty() {
        return Holds::Unanswered;
    }
    let token = format!(
        "idle-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let seen: Arc<(Mutex<Vec<Answer>>, Condvar)> = Arc::new((Mutex::new(Vec::new()), Condvar::new()));
    let sink = Arc::clone(&seen);
    let mine = token.clone();
    let id = app.listen(EVENT_ANSWER, move |event| {
        if let Ok(answer) = serde_json::from_str::<Answer>(event.payload()) {
            if answer.token == mine {
                if let Ok(mut got) = sink.0.lock() {
                    got.push(answer);
                }
                sink.1.notify_all();
            }
        }
    });
    let _ = app.emit(EVENT_ASK, serde_json::json!({ "token": token }));
    let deadline = Instant::now() + ASK_TIMEOUT;
    let mut got = seen.0.lock().unwrap_or_else(|e| e.into_inner());
    loop {
        let all_in = labels.iter().all(|l| got.iter().any(|a| &a.label == l));
        let left = deadline.saturating_duration_since(Instant::now());
        if all_in || left.is_zero() {
            break;
        }
        got = seen.1.wait_timeout(got, left).unwrap_or_else(|e| e.into_inner()).0;
    }
    let result = if let Some(a) = got.iter().find(|a| a.held) {
        Holds::Held(a.why.clone().unwrap_or_else(|| "unsent or open".to_string()))
    } else if labels.iter().all(|l| got.iter().any(|a| &a.label == l)) {
        Holds::Clear
    } else {
        Holds::Unanswered
    };
    drop(got);
    app.unlisten(id);
    result
}

/// Starts the once a minute tick. Called once, from `setup`.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    let _ = std::thread::Builder::new().name("dmux-idle-install".to_string()).spawn(move || {
        let mut tried: Option<String> = None;
        loop {
            std::thread::sleep(TICK);
            tick(&app, &mut tried);
        }
    });
}

fn tick(app: &AppHandle, tried: &mut Option<String>) {
    let Some(version) = app.try_state::<crate::appupdate::AppUpdate>().and_then(|state| state.ready_version()) else {
        return;
    };
    let ready = Ready::Public { version: version.clone() };
    let was_tried = tried.as_deref() == Some(version.as_str());
    let idle = dmux_presence::idle_seconds();
    if let Act::Wait(_) = decide(&ready, idle, &Holds::Clear, was_tried) {
        return;
    }
    let holds = ask_pages(app);
    if decide(&ready, idle, &holds, was_tried) != Act::Install {
        return;
    }
    *tried = Some(version);
    crate::appupdate::install_ready_and_restart(app);
}
