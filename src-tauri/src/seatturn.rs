


use std::sync::mpsc::Receiver;
use std::sync::Arc;

use dmux_pty::{SeatTurnEvent, SeatTurnManager, SeatTurnSay, SeatTurnSpec};
use tauri::{AppHandle, Emitter, State};

/// The channel the webview listens on. `src/lib/seatTurn.ts` holds the same
/// string; change them together or the chat goes silent.
pub const EVENT_SEAT_TURN: &str = "dmux://seat-turn";

pub struct SeatTurnState(pub Arc<SeatTurnManager>);

/// Drains the seat turn channel forever, one thread for the whole app.
pub fn forward_events(app: AppHandle, events: Receiver<SeatTurnEvent>) {
    std::thread::Builder::new()
        .name("dmux-seat-turn-fanout".to_string())
        .spawn(move || {
            for event in events {
                if app.emit(EVENT_SEAT_TURN, event).is_err() {
                    // The window is gone; so is the point of this thread.
                    break;
                }
            }
        })
        .expect("failed to start the seat turn fan-out thread");
}

/// Start one chat turn on a seat. Returns as soon as the transport is up.
#[tauri::command(async)]
pub fn seat_turn_start(
    state: State<'_, SeatTurnState>,
    spec: SeatTurnSpec,
) -> Result<u64, String> {
    state.0.start(spec)
}

/// Stop one chat turn, by the run's own token.
#[tauri::command(async)]
pub fn seat_turn_cancel(
    state: State<'_, SeatTurnState>,
    run: String,
    generation: Option<u64>,
) -> Result<(), String> {
    match generation {
        Some(generation) => state.0.cancel_generation(&run, generation),
        None => state.0.cancel(&run),
    }
}

/// Deliver a later user record into one exact live provider generation.
#[tauri::command(async)]
pub fn seat_turn_say(
    state: State<'_, SeatTurnState>,
    run: String,
    generation: u64,
    prompt: String,
) -> Result<SeatTurnSay, String> {
    state.0.say_generation(&run, generation, &prompt)
}

/// Close one exact generation's input after its provider result.
#[tauri::command(async)]
pub fn seat_turn_finish(
    state: State<'_, SeatTurnState>,
    run: String,
    generation: u64,
) -> Result<bool, String> {
    state.0.finish_generation(&run, generation)
}

/// Move one live generation's supervised silence deadline.
#[tauri::command(async)]
pub fn seat_turn_extend(
    state: State<'_, SeatTurnState>,
    run: String,
    generation: u64,
    after_ms: u64,
) -> Result<(), String> {
    state.0.extend_generation(&run, generation, after_ms)
}

/// Let go of a run that ended on its own, so a later cancel refuses honestly
/// rather than reaching for a pid that belongs to somebody else now.
#[tauri::command(async)]
pub fn seat_turn_forget(state: State<'_, SeatTurnState>, run: String, generation: u64) {
    state.0.forget(&run, generation);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seat_turn_manifest_names_every_native_door() {
        let manifest: serde_json::Value = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../tests/fixtures/seat-turn-wire/manifest.json"
        )))
        .expect("the seat turn wire manifest must be valid JSON");
        assert_eq!(manifest["commands"]["start"], stringify!(seat_turn_start));
        assert_eq!(manifest["commands"]["cancel"], stringify!(seat_turn_cancel));
        assert_eq!(manifest["commands"]["say"], stringify!(seat_turn_say));
        assert_eq!(manifest["commands"]["finish"], stringify!(seat_turn_finish));
        assert_eq!(manifest["commands"]["extend"], stringify!(seat_turn_extend));
        assert_eq!(manifest["commands"]["forget"], stringify!(seat_turn_forget));
        assert_eq!(manifest["eventChannel"], EVENT_SEAT_TURN);
    }
}
