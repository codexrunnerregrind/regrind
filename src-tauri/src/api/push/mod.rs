//! Fast Mode on iOS through the Open Grind Notifications helper. The rest of
//! upstream's push stack is replaced by ReGrind's own notifications.
mod error;
pub mod helper;

pub use error::PushError;
