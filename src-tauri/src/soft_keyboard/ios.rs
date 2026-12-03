use std::cell::{Cell, RefCell};
use std::time::{SystemTime, UNIX_EPOCH};

use objc2::rc::{Retained, Weak};
use objc2::runtime::{NSObject, Sel};
use objc2::{
	define_class, msg_send, sel, DefinedClass, MainThreadMarker, MainThreadOnly,
};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_foundation::{
	NSArray, NSNotification, NSNotificationCenter, NSNotificationName,
	NSNumber, NSObjectNSDelayedPerforming, NSRunLoopCommonModes, NSString,
	NSValue,
};
use objc2_ui_kit::{
	NSValueUIGeometryExtensions, UICoordinateSpace, UIEdgeInsets,
	UIGestureRecognizer, UIGestureRecognizerState,
	UIKeyboardAnimationCurveUserInfoKey,
	UIKeyboardAnimationDurationUserInfoKey,
	UIKeyboardDidChangeFrameNotification, UIKeyboardDidShowNotification,
	UIKeyboardFrameEndUserInfoKey, UIKeyboardIsLocalUserInfoKey,
	UIKeyboardWillChangeFrameNotification, UIKeyboardWillHideNotification,
	UIKeyboardWillShowNotification, UIResponder, UIScrollView,
	UIScrollViewContentInsetAdjustmentBehavior,
	UIScrollViewKeyboardDismissMode, UIView, UIViewAutoresizing,
};
use tauri::{Manager, WebviewWindow};

use super::geometry::{
	self, Edges, KeyboardLayout, KeyboardMotion, MotionSpan, NativeInsets,
	Rect, Timing,
};
use crate::child_scroller::child_scroller_at;
use crate::page_point::PagePoint;
use crate::presenting::presenting;
use crate::uikit::{self, evaluate, on_main_thread, with_webview, Observer};

const OPEN_LEAD_MS: f64 = 20.0;
const CLOSE_LEAD_MS: f64 = 3.0;
const SHORTEST_CLOSE_SECONDS: f64 = 0.35;
const SNAP_BACK: Timing = Timing {
	seconds: 0.25,
	curve: 7,
};

thread_local! {
	static DRIVER: RefCell<Option<Driver>> = const { RefCell::new(None) };
}

struct Driver {
	frame: Retained<KeyboardFrame>,
	_observers: Vec<Observer>,
}

struct Placement {
	webview: Weak<UIView>,
	keyboard: Cell<CGRect>,
	page_follows: Cell<bool>,
	travelled: Cell<f64>,
	opening: Cell<Option<Timing>>,
	sent: Cell<Option<NativeInsets>>,
	drag_target: Cell<Option<CGPoint>>,
	drag_scroller: RefCell<Option<Weak<UIScrollView>>>,
	dragging: Cell<bool>,
	drag_rest: Cell<Option<CGRect>>,
}

struct KeyboardChange {
	end: CGRect,
	timing: Timing,
}

define_class!(
	#[unsafe(super(UIView, UIResponder, NSObject))]
	#[thread_kind = MainThreadOnly]
	#[name = "OpenGrindKeyboardFrame"]
	#[ivars = Placement]
	struct KeyboardFrame;

	impl KeyboardFrame {
		#[unsafe(method(layoutSubviews))]
		fn layout_subviews(&self) {
			let _: () = unsafe { msg_send![super(self), layoutSubviews] };
			self.place();
		}

		#[unsafe(method(safeAreaInsetsDidChange))]
		fn safe_area_insets_did_change(&self) {
			let _: () =
				unsafe { msg_send![super(self), safeAreaInsetsDidChange] };
			self.setNeedsLayout();
		}

		#[unsafe(method(startKeyboardOpening))]
		fn start_keyboard_opening(&self) {
			if let Some(timing) = self.ivars().opening.take() {
				self.ride(timing, OPEN_LEAD_MS);
			}
		}

		#[unsafe(method(keyboardDragged:))]
		fn keyboard_dragged(&self, pan: &UIGestureRecognizer) {
			match pan.state() {
				UIGestureRecognizerState::Began
				| UIGestureRecognizerState::Changed => self.track_drag(),
				_ => {
					if self.ivars().dragging.replace(false) {
						self.after_this_turn(sel!(keyboardDragSettled));
					}
				}
			}
		}

		#[unsafe(method(keyboardDragSettled))]
		fn keyboard_drag_settled(&self) {
			if self.ivars().dragging.get()
				|| !self.ivars().page_follows.get()
				|| self.ivars().opening.get().is_some()
			{
				return;
			}
			self.ivars().drag_rest.set(None);
			if self.keyboard_overlap() != self.ivars().travelled.get() {
				self.ride(SNAP_BACK, 0.0);
			}
		}
	}
);

impl KeyboardFrame {
	fn new(
		mtm: MainThreadMarker,
		webview: &UIView,
		frame: CGRect,
	) -> Retained<Self> {
		let this = Self::alloc(mtm).set_ivars(Placement {
			webview: Weak::new(webview),
			keyboard: Cell::new(CGRect::ZERO),
			page_follows: Cell::new(false),
			travelled: Cell::new(0.0),
			opening: Cell::new(None),
			sent: Cell::new(None),
			drag_target: Cell::new(None),
			drag_scroller: RefCell::new(None),
			dragging: Cell::new(false),
			drag_rest: Cell::new(None),
		});
		unsafe { msg_send![super(this), initWithFrame: frame] }
	}

	fn place(&self) {
		let Some(webview) = self.ivars().webview.load() else {
			return;
		};
		let overlap = self.keyboard_overlap();
		let page_follows = self.ivars().page_follows.get();
		if page_follows {
			self.catch_up(overlap);
		}
		let layout = KeyboardLayout {
			safe: self.safeAreaInsets().into(),
			overlap,
			page_follows,
		};
		let insets = layout.insets();
		if self.ivars().sent.get() != Some(insets) {
			self.ivars().sent.set(Some(insets));
			evaluate(&webview, &geometry::insets_script(&insets));
		}
		let frame = self.frame();
		webview.setFrame(CGRect {
			origin: frame.origin,
			size: CGSize {
				width: frame.size.width,
				height: frame.size.height - layout.covered(),
			},
		});
		if page_follows && overlap > 0.0 {
			self.aim_drag_dismiss();
		}
	}

	fn keyboard_overlap(&self) -> f64 {
		self.overlap_of(self.ivars().keyboard.get())
	}

	fn overlap_of(&self, screen_rect: CGRect) -> f64 {
		let Some(window) = self.window() else {
			return 0.0;
		};
		if presenting(&window) {
			return 0.0;
		}
		let keyboard = self.convertRect_fromCoordinateSpace(
			screen_rect,
			&window.screen().coordinateSpace(),
		);
		geometry::keyboard_overlap(self.bounds().into(), keyboard.into())
	}

	// A keyboard springing back from a drag can announce an end frame shorter
	// than the one it returns to (seen with SwiftKey), and the layout guide
	// believes it too; it lands where the drag started.
	fn keyboard_will_change(&self, mut change: KeyboardChange) {
		if let Some(rest) = self.ivars().drag_rest.take() {
			if self.overlap_of(change.end) > 0.0 && self.overlap_of(rest) > 0.0
			{
				change.end = rest;
			}
		}
		self.ivars().keyboard.set(change.end);
		if !self.ivars().page_follows.get() {
			self.setNeedsLayout();
			self.layoutIfNeeded();
			return;
		}
		let overlap = self.keyboard_overlap();
		let travelled = self.ivars().travelled.get();
		if overlap < travelled {
			self.ivars().opening.set(None);
			let mut timing = change.timing;
			if overlap == 0.0 && timing.seconds > 0.0 {
				timing.seconds = timing.seconds.max(SHORTEST_CLOSE_SECONDS);
			}
			self.ride(timing, CLOSE_LEAD_MS);
		} else if overlap > travelled
			&& self.ivars().opening.replace(Some(change.timing)).is_none()
		{
			self.after_this_turn(sel!(startKeyboardOpening));
		}
	}

	fn ride(&self, timing: Timing, lead_ms: f64) {
		let from = self.ivars().travelled.get();
		let to = self.keyboard_overlap();
		self.ivars().travelled.set(to);
		if from != to {
			self.push_motion(timing.motion(MotionSpan {
				from,
				to,
				started_at: epoch_milliseconds() + lead_ms,
			}));
		}
		self.setNeedsLayout();
		self.layoutIfNeeded();
	}

	fn catch_up(&self, overlap: f64) {
		if !self.ivars().dragging.get()
			&& self.ivars().opening.get().is_none()
			&& overlap != self.ivars().travelled.get()
		{
			self.jump(overlap);
		}
	}

	fn jump(&self, to: f64) {
		let from = self.ivars().travelled.replace(to);
		self.push_motion(Timing::INSTANT.motion(MotionSpan {
			from,
			to,
			started_at: epoch_milliseconds(),
		}));
	}

	fn push_motion(&self, motion: KeyboardMotion) {
		if let Some(webview) = self.ivars().webview.load() {
			evaluate(&webview, &geometry::motion_script(&motion));
		}
	}

	fn let_page_follow(&self, page_follows: bool) {
		if self.ivars().page_follows.replace(page_follows) == page_follows {
			return;
		}
		self.ivars().opening.set(None);
		let overlap = self.keyboard_overlap();
		self.ivars().travelled.set(overlap);
		self.setNeedsLayout();
		self.layoutIfNeeded();
		if page_follows && overlap > 0.0 {
			self.jump(overlap);
		}
		if !page_follows {
			self.aim_drag_dismiss();
		}
	}

	fn let_drag_dismiss(&self, target: Option<CGPoint>) {
		self.ivars().drag_target.set(target);
		let page_follows = self.ivars().page_follows.get();
		if target.is_none() || (page_follows && self.keyboard_overlap() > 0.0) {
			self.aim_drag_dismiss();
		}
	}

	fn aim_drag_dismiss(&self) {
		let Some(webview) = self.ivars().webview.load() else {
			return;
		};
		let scroller = self
			.ivars()
			.drag_target
			.get()
			.filter(|_| self.ivars().page_follows.get())
			.and_then(|target| child_scroller_at(&webview, target));
		let previous = self
			.ivars()
			.drag_scroller
			.replace(scroller.as_deref().map(Weak::new))
			.and_then(|previous| previous.load());
		if let Some(previous) = previous {
			let kept = scroller
				.as_deref()
				.is_some_and(|scroller| std::ptr::eq(scroller, &*previous));
			if kept {
				return;
			}
			previous
				.setKeyboardDismissMode(UIScrollViewKeyboardDismissMode::None);
			unsafe {
				previous.panGestureRecognizer().removeTarget_action(
					Some(self),
					Some(sel!(keyboardDragged:)),
				)
			};
		}
		if let Some(scroller) = scroller {
			scroller.setKeyboardDismissMode(
				UIScrollViewKeyboardDismissMode::Interactive,
			);
			unsafe {
				scroller
					.panGestureRecognizer()
					.addTarget_action(self, sel!(keyboardDragged:))
			};
		}
	}

	// UIKit posts nothing while a scroller drags the keyboard down, but its
	// layout guide follows the keys, so read it on every pan step.
	fn track_drag(&self) {
		if !self.ivars().page_follows.get() {
			return;
		}
		let resting = self.keyboard_overlap();
		if resting <= 0.0 {
			return;
		}
		let overlap = geometry::dragged_overlap(
			self.bounds().into(),
			self.keyboard_guide().into(),
			resting,
		);
		self.ivars().dragging.set(true);
		if self.ivars().drag_rest.get().is_none() {
			self.ivars()
				.drag_rest
				.set(Some(self.ivars().keyboard.get()));
		}
		if self.ivars().opening.get().is_some()
			|| self.ivars().travelled.replace(overlap) == overlap
		{
			return;
		}
		if let Some(webview) = self.ivars().webview.load() {
			evaluate(&webview, &geometry::drag_script(overlap));
		}
	}

	fn forget_page(&self) {
		self.ivars().page_follows.set(false);
		self.ivars().opening.set(None);
		self.ivars().drag_target.set(None);
		self.aim_drag_dismiss();
		self.resend_insets();
	}

	fn resend_insets(&self) {
		self.ivars().sent.set(None);
		self.setNeedsLayout();
	}

	fn keyboard_guide(&self) -> CGRect {
		unsafe {
			let guide: Retained<NSObject> =
				msg_send![self, keyboardLayoutGuide];
			msg_send![&guide, layoutFrame]
		}
	}

	fn after_this_turn(&self, selector: Sel) {
		let modes = NSArray::from_slice(&[unsafe { NSRunLoopCommonModes }]);
		unsafe {
			self.performSelector_withObject_afterDelay_inModes(
				selector, None, 0.0, &modes,
			)
		};
	}
}

fn epoch_milliseconds() -> f64 {
	SystemTime::now()
		.duration_since(UNIX_EPOCH)
		.map_or(0.0, |elapsed| elapsed.as_secs_f64() * 1000.0)
}

impl From<CGRect> for Rect {
	fn from(rect: CGRect) -> Self {
		Self {
			x: rect.origin.x,
			y: rect.origin.y,
			width: rect.size.width,
			height: rect.size.height,
		}
	}
}

impl From<UIEdgeInsets> for Edges {
	fn from(insets: UIEdgeInsets) -> Self {
		Self {
			top: insets.top,
			bottom: insets.bottom,
			left: insets.left,
			right: insets.right,
		}
	}
}

fn keyboard_change(notification: &NSNotification) -> Option<KeyboardChange> {
	let info = notification.userInfo()?;
	let local = info
		.objectForKey(unsafe { UIKeyboardIsLocalUserInfoKey })
		.and_then(|local| local.downcast::<NSNumber>().ok())
		.is_none_or(|local| local.boolValue());
	if !local {
		return None;
	}
	let end = info
		.objectForKey(unsafe { UIKeyboardFrameEndUserInfoKey })?
		.downcast::<NSValue>()
		.ok()?;
	let number = |key: &NSString| {
		info.objectForKey(key)
			.and_then(|number| number.downcast::<NSNumber>().ok())
	};
	Some(KeyboardChange {
		end: unsafe { end.CGRectValue() },
		timing: Timing {
			seconds: number(unsafe { UIKeyboardAnimationDurationUserInfoKey })
				.map_or(0.0, |duration| duration.doubleValue()),
			curve: number(unsafe { UIKeyboardAnimationCurveUserInfoKey })
				.map_or(0, |curve| curve.unsignedIntegerValue()),
		},
	})
}

fn observe(
	name: &NSNotificationName,
	handle: impl Fn(&KeyboardFrame, &NSNotification) + 'static,
) -> Observer {
	uikit::observe(name, move |_, notification| {
		DRIVER.with_borrow(|driver| {
			if let Some(driver) = driver {
				handle(&driver.frame, notification);
			}
		});
	})
}

fn attach(mtm: MainThreadMarker, webview: Retained<UIView>) {
	let Some(host) = webview.superview() else {
		tracing::warn!("[keyboard] the webview has no superview");
		return;
	};
	let center = NSNotificationCenter::defaultCenter();
	for name in unsafe {
		[
			UIKeyboardWillShowNotification,
			UIKeyboardWillHideNotification,
			UIKeyboardWillChangeFrameNotification,
			UIKeyboardDidChangeFrameNotification,
		]
	} {
		unsafe {
			center.removeObserver_name_object(&webview, Some(name), None)
		};
	}
	webview.setAutoresizingMask(UIViewAutoresizing::empty());
	if let Some(scroller) = uikit::page_scroller(&webview) {
		scroller.setContentInsetAdjustmentBehavior(
			UIScrollViewContentInsetAdjustmentBehavior::Never,
		);
	}

	let frame = KeyboardFrame::new(mtm, &webview, host.bounds());
	frame.setAutoresizingMask(
		UIViewAutoresizing::FlexibleWidth | UIViewAutoresizing::FlexibleHeight,
	);
	frame.setUserInteractionEnabled(false);
	frame.setBackgroundColor(host.backgroundColor().as_deref());
	host.insertSubview_atIndex(&frame, 0);

	let observers = unsafe {
		vec![
			observe(UIKeyboardWillChangeFrameNotification, |frame, note| {
				if let Some(change) = keyboard_change(note) {
					frame.keyboard_will_change(change);
				}
			}),
			observe(UIKeyboardWillHideNotification, |frame, note| {
				if let Some(change) = keyboard_change(note) {
					frame.keyboard_will_change(KeyboardChange {
						end: CGRect::ZERO,
						..change
					});
				}
			}),
			observe(UIKeyboardDidShowNotification, |frame, _| {
				frame.setNeedsLayout();
			}),
			observe(UIKeyboardDidChangeFrameNotification, |frame, _| {
				frame.setNeedsLayout();
			}),
		]
	};
	frame.setNeedsLayout();
	DRIVER.with_borrow_mut(|driver| {
		*driver = Some(Driver {
			frame,
			_observers: observers,
		});
	});
}

pub fn install(window: &WebviewWindow) {
	with_webview(window, "keyboard", attach);
}

fn with_frame(
	window: &WebviewWindow,
	work: impl FnOnce(&KeyboardFrame) + Send + 'static,
) {
	on_main_thread(window.app_handle(), "keyboard", move |_| {
		DRIVER.with_borrow(|driver| {
			if let Some(driver) = driver {
				work(&driver.frame);
			}
		});
	});
}

#[tauri::command]
pub fn set_keyboard_follow(window: WebviewWindow, follow: bool) {
	with_frame(&window, move |frame| frame.let_page_follow(follow));
}

#[tauri::command]
pub fn set_keyboard_drag_dismiss(
	window: WebviewWindow,
	target: Option<PagePoint>,
) {
	let target = target.map(|point| CGPoint {
		x: point.x,
		y: point.y,
	});
	with_frame(&window, move |frame| frame.let_drag_dismiss(target));
}

pub fn forget_page(window: &WebviewWindow) {
	with_frame(window, KeyboardFrame::forget_page);
}

pub fn resend_insets(window: &WebviewWindow) {
	with_frame(window, KeyboardFrame::resend_insets);
}
