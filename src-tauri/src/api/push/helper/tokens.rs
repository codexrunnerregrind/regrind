use std::future::Future;
use std::time::Duration;

use relay_protocol::{RelayAnswer, TokenRegistry};
use tokio::sync::oneshot;

use crate::api::push::token_calls::{TokenCall, TokenRequest};

pub(super) trait Spawner: Clone + Send + Sync + 'static {
	fn spawn(&self, task: impl Future<Output = ()> + Send + 'static);
}

pub(super) fn detached<T: Send + 'static>(
	spawner: &impl Spawner,
	task: impl Future<Output = T> + Send + 'static,
) -> oneshot::Receiver<T> {
	let (sender, receiver) = oneshot::channel();
	spawner.spawn(async move {
		sender.send(task.await).ok();
	});
	receiver
}

pub(super) async fn within<T>(
	limit: Duration,
	answer: oneshot::Receiver<T>,
) -> Option<T> {
	tokio::time::timeout(limit, answer).await.ok()?.ok()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Account {
	Paired,
	Changed,
	SignedOut,
	Unknown,
}

pub(super) trait GrindrCalls: Clone + Send + Sync + 'static {
	fn account(&self, profile_id: &str) -> Account;

	fn send(
		&self,
		request: TokenRequest,
		profile_id: &str,
	) -> impl Future<Output = Option<u16>> + Send;

	fn left(&self, profile_id: &str) -> impl Future<Output = ()> + Send;
}

pub(super) struct Answering<C, P> {
	pub(super) calls: C,
	pub(super) spawner: P,
}

impl<C: GrindrCalls, P: Spawner> Answering<C, P> {
	pub(super) async fn answered(
		self,
		call: TokenCall,
		token: String,
		profile_id: String,
	) -> RelayAnswer {
		let Answering { calls, spawner } = self;
		match calls.account(&profile_id) {
			Account::Paired => {}
			Account::Changed | Account::SignedOut => {
				return RelayAnswer::AccountChanged;
			}
			Account::Unknown => return RelayAnswer::Retryable,
		}
		let Some(request) = call.request(&token) else {
			return RelayAnswer::Retryable;
		};
		let status = match call {
			TokenCall::Register => {
				let status = calls.send(request, &profile_id).await;
				return registered(&calls, &token, &profile_id, status).await;
			}
			TokenCall::Unregister => {
				let sending = calls.clone();
				let sender = profile_id.clone();
				let answer = detached(&spawner, async move {
					sending.send(request, &sender).await
				});
				tokio::select! {
					biased;
					() = calls.left(&profile_id) => {
						return RelayAnswer::AccountChanged;
					}
					status = answer => status.ok().flatten(),
				}
			}
		};
		relay_answer(call, status)
	}
}

fn relay_answer(call: TokenCall, status: Option<u16>) -> RelayAnswer {
	if status.is_some_and(|status| call.accepts(status)) {
		RelayAnswer::Accepted
	} else {
		RelayAnswer::Retryable
	}
}

async fn registered<C: GrindrCalls>(
	calls: &C,
	token: &str,
	profile_id: &str,
	status: Option<u16>,
) -> RelayAnswer {
	let answer = relay_answer(TokenCall::Register, status);
	if answer != RelayAnswer::Accepted {
		return answer;
	}
	match calls.account(profile_id) {
		Account::Paired | Account::Unknown => RelayAnswer::Accepted,
		Account::SignedOut => RelayAnswer::AccountChanged,
		Account::Changed => {
			if let Some(withdrawal) = TokenCall::Unregister.request(token) {
				calls.send(withdrawal, profile_id).await;
			}
			RelayAnswer::AccountChanged
		}
	}
}

pub(super) struct GrindrRegistry<C, P> {
	pub(super) calls: C,
	pub(super) spawner: P,
}

impl<C: GrindrCalls, P: Spawner> GrindrRegistry<C, P> {
	fn answering(&self) -> Answering<C, P> {
		Answering {
			calls: self.calls.clone(),
			spawner: self.spawner.clone(),
		}
	}
}

impl<C: GrindrCalls, P: Spawner> TokenRegistry for GrindrRegistry<C, P> {
	fn register(
		&self,
		token: &str,
		profile_id: &str,
	) -> impl Future<Output = RelayAnswer> + Send {
		self.answering().answered(
			TokenCall::Register,
			token.to_owned(),
			profile_id.to_owned(),
		)
	}

	fn unregister(
		&self,
		token: &str,
		profile_id: &str,
	) -> impl Future<Output = RelayAnswer> + Send {
		self.answering().answered(
			TokenCall::Unregister,
			token.to_owned(),
			profile_id.to_owned(),
		)
	}

	fn unregister_within(
		&self,
		token: &str,
		profile_id: &str,
		limit_ms: i64,
	) -> impl Future<Output = Option<RelayAnswer>> + Send {
		let answer = detached(
			&self.spawner,
			self.answering().answered(
				TokenCall::Unregister,
				token.to_owned(),
				profile_id.to_owned(),
			),
		);
		let limit = Duration::from_millis(u64::try_from(limit_ms).unwrap_or(0));
		within(limit, answer)
	}
}

#[cfg(test)]
mod tests;
