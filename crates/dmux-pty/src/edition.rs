//! Public release behavior shared by the app and its host tools.

pub const CHOOSE_A_MACHINE: &str = "Choose a machine for this project first.";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blank_host_refused_in_public() {
        for blank in ["", "   ", "\t"] {
            assert_eq!(crate::host_spec(blank), Err(CHOOSE_A_MACHINE.to_string()));
        }
        assert_eq!(crate::host_spec("dev@server.example.com").unwrap().target, "dev@server.example.com");
    }
}
