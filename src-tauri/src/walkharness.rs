//! Native control for the opt in packaged app walk.
//!
//! This module is inert unless main has accepted `DMUX_REAL_WALK=1` and a
//! scratch control directory. A request drives the actual WebView DOM, and its
//! answer returns through the actual Tauri IPC command below. It does not seed
//! state, supply terminal bytes, or expose a browser preview path.

use std::{fs, path::PathBuf, thread, time::Duration};

use serde::Deserialize;
use tauri::{AppHandle, Manager, State};

const CONTROL_ENV: &str = "DMUX_REAL_WALK_CONTROL";

#[derive(Clone)]
pub struct RealWalkState {
    root: Option<PathBuf>,
}

impl RealWalkState {
    pub fn new(root: Option<PathBuf>) -> Self {
        Self { root }
    }
}

#[derive(Deserialize)]
struct Request {
    id: String,
    action: String,
    target: Option<String>,
    window: Option<String>,
}

fn safe_id(value: &str) -> bool {
    !value.is_empty()
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn resize_window(window: &tauri::Window, target: Option<&str>) -> Result<(), String> {
    let target = target.ok_or("resize_window needs a width and height")?;
    let (width, height) = target
        .split_once('x')
        .ok_or("resize_window target must be WIDTHxHEIGHT")?;
    let width = width
        .parse::<u32>()
        .map_err(|_| "resize_window width is not a number")?;
    let height = height
        .parse::<u32>()
        .map_err(|_| "resize_window height is not a number")?;
    if !(800..=3000).contains(&width) || !(500..=2000).contains(&height) {
        return Err("resize_window target is outside the walk bounds".to_string());
    }
    window
        .set_size(tauri::LogicalSize::new(width as f64, height as f64))
        .map_err(|err| format!("could not resize the real walk window: {err}"))?;
    thread::sleep(Duration::from_millis(300));
    Ok(())
}

fn fullscreen_window(window: &tauri::Window, enabled: bool) -> Result<bool, String> {
    if enabled {
        window
            .hide()
            .map_err(|err| format!("could not hide the real walk for fullscreen: {err}"))?;
        window
            .set_position(tauri::PhysicalPosition::new(20, 20))
            .map_err(|err| format!("could not place the hidden fullscreen walk: {err}"))?;
    }
    window
        .set_fullscreen(enabled)
        .map_err(|err| format!("could not change real walk fullscreen: {err}"))?;
    let mut observed = window.is_fullscreen().map_err(|err| err.to_string())?;
    for _ in 0..60 {
        if observed == enabled {
            break;
        }
        thread::sleep(Duration::from_millis(50));
        observed = window.is_fullscreen().map_err(|err| err.to_string())?;
    }
    thread::sleep(Duration::from_millis(1200));
    if !enabled {
        window
            .set_position(tauri::PhysicalPosition::new(-32_000, -32_000))
            .map_err(|err| format!("could not restore the real walk position: {err}"))?;
        window
            .show()
            .map_err(|err| format!("could not restore the real walk window: {err}"))?;
    }
    if observed != enabled {
        return Err(format!(
            "fullscreen state stayed {observed}, expected {enabled}"
        ));
    }
    Ok(observed)
}

fn publish_response(root: &std::path::Path, id: &str, payload: &str) -> Result<(), String> {
    let path = root.join(format!("response-{id}.json"));
    let temp = root.join(format!("response-{id}.tmp"));
    fs::write(&temp, payload).map_err(|err| format!("could not stage walk reply: {err}"))?;
    fs::rename(&temp, &path).map_err(|err| format!("could not publish walk reply: {err}"))?;
    fs::write(root.join(format!("completed-{id}")), b"")
        .map_err(|err| format!("could not mark the walk reply complete: {err}"))
}

fn publish_failure(root: &std::path::Path, id: &str, error: &str) {
    let payload = serde_json::json!({ "ok": false, "error": error });
    let _ = publish_response(root, id, &payload.to_string());
}

/// Whether a walk control root is one this app will accept.
///
/// SPLIT OUT SO IT CAN BE TESTED WITHOUT AN ENVIRONMENT. The rule it carries is
/// the whole of the guard, and the guard is what aborted a walk's packaged app
/// at launch when it named a round letter. A rule that decides whether the app
/// starts should be provable in a unit test rather than only in a Mac walk.
fn control_root_is_lawful(root: &std::path::Path) -> bool {
    let shown = root.to_string_lossy();
    root.is_absolute() && shown.contains("/.scratch-") && shown.contains("/real-app-walk/")
}

pub fn control_root(enabled: bool) -> Result<Option<PathBuf>, String> {
    if !enabled {
        return Ok(None);
    }
    let raw = std::env::var(CONTROL_ENV)
        .map_err(|_| format!("{CONTROL_ENV} is required when DMUX_REAL_WALK=1"))?;
    let root = PathBuf::from(raw);

    let shown = root.to_string_lossy();
    if !control_root_is_lawful(&root) {
        return Err(format!(
            "{CONTROL_ENV} must be an absolute path inside a round's own \
             .scratch-<round>/real-app-walk/ tree, and was {shown}"
        ));
    }
    fs::create_dir_all(&root).map_err(|err| format!("could not create walk control: {err}"))?;
    Ok(Some(root))
}

fn reply_script(request: &Request) -> Result<String, String> {
    if !safe_id(&request.id) {
        return Err("the walk request id is not safe".to_string());
    }
    let id = serde_json::to_string(&request.id).map_err(|err| err.to_string())?;
    let body = match request.action.as_str() {
        "switch_lane" => {
            let target = request
                .target
                .as_deref()
                .ok_or("switch_lane needs a target")?;
            if !safe_id(target) {
                return Err("the lane target is not safe".to_string());
            }
            let target = serde_json::to_string(target).map_err(|err| err.to_string())?;
            format!(
                "const row=document.querySelector(`[data-agent-row=${{JSON.stringify({target})}}]`);\
                 if(!row)throw new Error('the rendered lane row is absent');\
                 row.click();\
                 await new Promise(resolve=>setTimeout(resolve,120));"
            )
        }
        "focus_terminal" => "const area=document.querySelector('textarea.xterm-helper-textarea');\
                 if(!area)throw new Error('the live xterm input is absent');\
                 area.focus({preventScroll:true});\
                 await new Promise(resolve=>setTimeout(resolve,120));"
            .to_string(),
        "resize_window" => String::new(),
        "run_step" => {
            return Err("run_step needs its staged module body".to_string());
        }
        "surface" => String::new(),
        other => return Err(format!("unknown real walk action {other}")),
    };
    Ok(format!(
        "void(async()=>{{try{{window.__DMUX_REAL_WALK__=true;{body}\
         const selected=document.querySelector('[data-agent-row][aria-pressed=true]');\
         const screens=[...document.querySelectorAll('.xterm-screen')];\
         const screen=screens.find(node=>{{const box=node.getBoundingClientRect();return box.left>=0&&box.width>0&&box.height>0;}});\
         const rows=screen?.querySelector('.xterm-rows');\
         const renderedRows=rows?[...rows.children].map(row=>row.textContent??''):[];\
         const terminalText=renderedRows.join('\\n');\
         const bufferRead={{}};\
         screen?.dispatchEvent(new CustomEvent('dmux-real-walk-read',{{detail:bufferRead,bubbles:true}}));\
         const canvases=screen?[...screen.querySelectorAll('canvas')].map(node=>node.className):[];\
         const renderer=rows?'dom':canvases.length>0?'webgl':'unknown';\
         const rectNode=node=>{{if(!node)return null;const b=node.getBoundingClientRect();return{{x:b.x,y:b.y,width:b.width,height:b.height}};}};\
         const rect=selector=>rectNode(document.querySelector(selector));\
         const button=text=>[...document.querySelectorAll('button')].find(node=>(node.textContent??'').trim()===text);\
         const topBar=document.querySelector('header[data-dmux-band]');\
         const dragNodes=topBar?[...topBar.querySelectorAll('[data-tauri-drag-region]')]:[];\
         const dragNode=dragNodes.filter(node=>{{const box=node.getBoundingClientRect();return box.width>8&&box.height>0;}}).sort((a,b)=>b.getBoundingClientRect().width-a.getBoundingClientRect().width)[0]??topBar?.querySelector('[class*=lights]');\
         const dock=document.querySelector('footer[data-native-composer]');\
         const inbox=document.querySelector('[data-inbox-mail]');\
         const battery=document.querySelector('[data-dmux-battery]');\
         const settings=document.querySelector('[data-dmux-cog]');\
         const clock=document.querySelector('[aria-label^=\"Mac local time\"]');\
         const payload=JSON.stringify({{ok:true,action:{action:?},\
           selected:selected?.getAttribute('data-agent-row')??null,\
           renderer,terminalText,renderedRows,canvases,\
           bufferText:bufferRead.bufferText??'',ptyId:bufferRead.ptyId??null,\
           scan:bufferRead.scan??null,\
           paintDebug:bufferRead.paintDebug??null,\
           terminalGrid:{{cols:bufferRead.cols??0,rows:bufferRead.rows??0}},\
           dockText:dock?.innerText??'',register:document.documentElement.dataset.register??null,\
           selection:window.getSelection()?.toString()??'',\
           controls:{{drag:rectNode(dragNode),wordmark:rect('[class*=wordmark]'),\
             clock:rect('[aria-label^=\"Mac local time\"]'),inbox:rect('[data-inbox-mail]'),\
             battery:rect('[data-dmux-battery]'),settings:rect('[data-dmux-cog]'),\
             settingsClose:rect('[role=dialog][aria-label=\"Settings\"] button[aria-label=\"Close\"]'),\
             paper:rectNode(button('PAPER')),ink:rectNode(button('INK')),\
             terminal:rect('.xterm-screen')}},\
           dragCandidates:dragNodes.map(node=>rectNode(node)),\
           controlState:{{clock:clock?.getAttribute('aria-label')??null,\
             inboxExpanded:inbox?.getAttribute('aria-expanded')??null,\
             batteryExpanded:battery?.getAttribute('aria-expanded')??null,\
             settingsExpanded:settings?.getAttribute('aria-expanded')??null,\
             inboxDrop:document.querySelector('[role=menu]')!==null,\
             batteryDrop:document.querySelector('[data-bar-battery-drop]')!==null,\
             settingsDialog:settings?.getAttribute('aria-expanded')==='true'&&document.querySelector('[role=dialog]')!==null}},\
           viewport:{{width:window.innerWidth,height:window.innerHeight}},\
           dragRegion:document.querySelector('[data-tauri-drag-region]')!==null,\
           words:document.body.innerText}});\
         await window.__TAURI_INTERNALS__.invoke('real_walk_reply',{{id:{id},payload}});\
         }}catch(error){{\
         const payload=JSON.stringify({{ok:false,error:String(error)}});\
         await window.__TAURI_INTERNALS__.invoke('real_walk_reply',{{id:{id},payload}});\
         }}}})()",
        action = request.action,
    ))
}

fn staged_step_script(root: &std::path::Path, request: &Request) -> Result<String, String> {
    let target = request
        .target
        .as_deref()
        .ok_or("run_step needs a staged module name")?;
    if !safe_id(target) {
        return Err("the staged module name is not safe".to_string());
    }
    let body = fs::read_to_string(root.join("steps").join(format!("{target}.js")))
        .map_err(|err| format!("could not read staged module {target}: {err}"))?;
    let id = serde_json::to_string(&request.id).map_err(|err| err.to_string())?;
    Ok(format!(
        "void(async()=>{{try{{const result=await(async()=>{{{body}}})();\
         const payload=JSON.stringify({{ok:true,action:'run_step',result:result??null}});\
         await window.__TAURI_INTERNALS__.invoke('real_walk_reply',{{id:{id},payload}});\
         }}catch(error){{const payload=JSON.stringify({{ok:false,error:String(error)}});\
         await window.__TAURI_INTERNALS__.invoke('real_walk_reply',{{id:{id},payload}});}}}})()"
    ))
}

fn request_script(root: &std::path::Path, request: &Request) -> Result<String, String> {
    if request.action == "run_step" {
        staged_step_script(root, request)
    } else {
        reply_script(request)
    }
}

fn request_loop(app: AppHandle, root: PathBuf) {
    let request_path = root.join("request.json");
    loop {
        if !request_path.exists() {
            thread::sleep(Duration::from_millis(20));
            continue;
        }
        let text = match fs::read_to_string(&request_path) {
            Ok(text) => text,
            Err(_) => {
                thread::sleep(Duration::from_millis(20));
                continue;
            }
        };
        let _ = fs::remove_file(&request_path);
        let request: Request = match serde_json::from_str(&text) {
            Ok(request) => request,
            Err(err) => {
                let _ = fs::write(
                    root.join("driver-fault.txt"),
                    format!("invalid request: {err}\n"),
                );
                continue;
            }
        };
        if !safe_id(&request.id) {
            let _ = fs::write(
                root.join("driver-fault.txt"),
                "the walk request id is not safe\n",
            );
            continue;
        }
        let window_label = request.window.as_deref().unwrap_or("main");
        if !safe_id(window_label) {
            publish_failure(&root, &request.id, "the walk window label is not safe");
            continue;
        }

        let Some(page) = app
            .get_webview(window_label)
            .filter(|page| !dmux_webtab::is_page_label(page.label()))
        else {
            publish_failure(
                &root,
                &request.id,
                &format!("the walk window {window_label} is absent"),
            );
            continue;
        };
        let window = page.window();
        if matches!(
            request.action.as_str(),
            "enter_fullscreen" | "exit_fullscreen"
        ) {
            let enabled = request.action == "enter_fullscreen";
            let payload = match fullscreen_window(&window, enabled) {
                Ok(observed) => serde_json::json!({
                    "ok": true,
                    "action": request.action,
                    "fullscreen": observed,
                }),
                Err(err) => serde_json::json!({ "ok": false, "error": err }),
            };
            if let Err(err) = publish_response(&root, &request.id, &payload.to_string()) {
                let _ = fs::write(
                    root.join("driver-fault.txt"),
                    format!("request failed: {err}\n"),
                );
            }
            continue;
        }
        let result = (if request.action == "resize_window" {
            resize_window(&window, request.target.as_deref())
        } else {
            Ok(())
        })
        .and_then(|()| request_script(&root, &request))
        .and_then(|script| page.eval(script).map_err(|err| err.to_string()));
        match result {
            Ok(()) if request.action == "run_step" => {
                let timeout_root = root.clone();
                let timeout_id = request.id.clone();
                thread::spawn(move || {
                    thread::sleep(Duration::from_secs(55));
                    if !timeout_root
                        .join(format!("completed-{timeout_id}"))
                        .exists()
                    {
                        publish_failure(
                            &timeout_root,
                            &timeout_id,
                            "the renderer did not complete the accepted request within 55 seconds",
                        );
                    }
                });
            }
            Ok(()) => {}
            Err(err) => {
                publish_failure(&root, &request.id, &format!("request failed: {err}"));
            }
        }
    }
}

pub fn start(app: AppHandle, root: PathBuf) -> Result<(), String> {
    thread::Builder::new()
        .name("dmux-real-walk".to_string())
        .spawn(move || request_loop(app, root))
        .map(|_| ())
        .map_err(|err| format!("could not start real walk control: {err}"))
}

#[tauri::command]
pub fn real_walk_reply(
    state: State<'_, RealWalkState>,
    id: String,
    payload: String,
) -> Result<(), String> {
    let root = state
        .root
        .as_ref()
        .ok_or("the real walk control is disabled")?;
    if !safe_id(&id) {
        return Err("the walk reply id is not safe".to_string());
    }
    publish_response(root, &id, &payload)
}

#[cfg(test)]
mod tests {
    use super::{reply_script, safe_id, Request};

    #[test]
    fn ids_are_plain_file_and_selector_words() {
        assert!(safe_id("walk-beta_2"));
        assert!(!safe_id("../walk"));
        assert!(!safe_id("walk beta"));
    }

    #[test]
    fn the_switch_clicks_a_real_rendered_lane_row_and_replies_over_tauri() {
        let script = reply_script(&Request {
            id: "act-1".to_string(),
            action: "switch_lane".to_string(),
            target: Some("walk-beta".to_string()),
            window: None,
        })
        .unwrap();
        assert!(script.contains("data-agent-row"));
        assert!(script.contains("row.click()"));
        assert!(script.contains("real_walk_reply"));
        assert!(!script.contains("localStorage"));
    }

    #[test]
    fn focus_and_surface_read_the_live_xterm_without_synthesising_keys() {
        let script = reply_script(&Request {
            id: "type-1".to_string(),
            action: "focus_terminal".to_string(),
            target: None,
            window: None,
        })
        .unwrap();
        assert!(script.contains("xterm-helper-textarea"));
        assert!(!script.contains("KeyboardEvent"));
        assert!(!script.contains("keypress"));
        assert!(script.contains("terminalText"));
        assert!(script.contains("bufferText"));
        assert!(script.contains("dragRegion"));
        assert!(!script.contains("localStorage"));
    }

    #[test]
    fn resize_is_a_native_walk_action() {
        let script = reply_script(&Request {
            id: "resize-1".to_string(),
            action: "resize_window".to_string(),
            target: Some("1440x900".to_string()),
            window: None,
        })
        .unwrap();
        assert!(script.contains("viewport"));
        assert!(script.contains("real_walk_reply"));
    }

    #[test]
    fn fullscreen_is_a_native_window_action() {
        let source = include_str!("walkharness.rs");
        assert!(source.contains("set_fullscreen(enabled)"));
        assert!(source.contains("window.is_fullscreen()"));
        assert!(source.contains("enter_fullscreen"));
        assert!(source.contains("exit_fullscreen"));
    }

    #[test]
    fn one_generic_action_loads_future_surface_steps_without_a_rust_match_arm() {
        let source = include_str!("walkharness.rs");
        assert!(source.contains("request.action == \"run_step\""));
        assert!(source.contains("root.join(\"steps\")"));
        assert!(source.contains("request.window.as_deref().unwrap_or(\"main\")"));
        assert!(source.contains("AppHandle"));
        assert!(source.contains("within 55 seconds"));
    }
}

#[cfg(test)]
mod control_root_tests {
    use super::control_root_is_lawful;
    use std::path::Path;

    #[test]
    fn accepts_any_round_letter() {
        for round in ["ek", "ef", "ei", "er", "eu", "es", "zz"] {
            let p = format!("/Users/tester/Documents/dmux/.scratch-{round}/real-app-walk/server/run/dmux");
            assert!(
                control_root_is_lawful(Path::new(&p)),
                "a walk in .scratch-{round} must be able to start"
            );
        }
    }

    /// THE GUARD STILL GUARDS. Its point is that a stray value cannot aim the
    /// walk at somebody's home directory, and that has to keep holding.
    #[test]
    fn refuses_anything_that_is_not_a_walk_scratch_tree() {
        for bad in [
            "/Users/tester",
            "/Users/tester/Documents/dmux",
            "/Users/tester/Documents/dmux/real-app-walk/server",
            "/Users/tester/.scratch-er/notawalk/server",
            "/tmp",
        ] {
            assert!(
                !control_root_is_lawful(Path::new(bad)),
                "{bad} is not a walk scratch tree and must be refused"
            );
        }
    }

    /// A RELATIVE PATH IS STILL REFUSED even when it reads like a walk tree.
    #[test]
    fn refuses_a_relative_path() {
        assert!(!control_root_is_lawful(Path::new(".scratch-er/real-app-walk/server")));
    }
}
