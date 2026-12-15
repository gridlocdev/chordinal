//! Shortcuts the menu bar shows and the page answers (Space, the arrows, M…). A menu item with a key equivalent takes the
//! key, even from a text field, so these items have theirs only while a menu is open.

use objc2::MainThreadMarker;
use objc2::rc::Retained;
use objc2_app_kit::{
    NSApplication, NSEventModifierFlags, NSMenu, NSMenuDidBeginTrackingNotification,
    NSMenuDidEndTrackingNotification, NSMenuItem,
};
use objc2_foundation::{NSNotification, NSNotificationCenter, NSString, ns_string};
use std::cell::RefCell;
use std::ptr::NonNull;
use tauri::AppHandle;

use crate::menu::Item;

/// An item whose shortcut is only shown.
struct Shown {
    item: Retained<NSMenuItem>,
    key: Retained<NSString>,
    modifiers: NSEventModifierFlags,
}

#[derive(Default)]
struct Open {
    shown: Vec<Shown>,
    /// How many menus are open.
    menus: u32,
}

thread_local! {
    /// The main thread's.
    static OPEN: RefCell<Open> = RefCell::default();
}

/// Whether a menu is open. The bar isn't rebuilt under it.
pub fn is_open() -> bool {
    OPEN.with_borrow(|open| open.menus > 0)
}

impl Open {
    fn show(&self, on: bool) {
        for Shown { item, key, modifiers } in &self.shown {
            item.setKeyEquivalent(if on { key } else { ns_string!("") });
            item.setKeyEquivalentModifierMask(*modifiers);
        }
    }
}

/// Takes the shortcuts that are only shown off the items of the bar that was just built from `menus`.
pub fn hide_shown_keys(menus: &[Item]) {
    let Some(main_thread) = MainThreadMarker::new() else { return };
    let Some(bar) = NSApplication::sharedApplication(main_thread).mainMenu() else { return };
    let mut shown = Vec::new();
    collect(&bar, menus, &mut shown);
    OPEN.with_borrow_mut(|open| {
        open.shown = shown;
        open.show(open.menus > 0);
    });
}

fn collect(menu: &NSMenu, items: &[Item], shown: &mut Vec<Shown>) {
    // The bar's items are in its order: what the system adds of its own comes later, and at the end.
    for (at, item) in items.iter().enumerate() {
        let Some(native) = isize::try_from(at).ok().and_then(|at| menu.itemAtIndex(at)) else { return };
        match item {
            Item::Menu { items, .. } => {
                if let Some(submenu) = native.submenu() {
                    collect(&submenu, items, shown);
                }
            }
            Item::Command(command) if command.shown_only && command.accelerator.is_some() => {
                let (key, modifiers) = (native.keyEquivalent(), native.keyEquivalentModifierMask());
                shown.push(Shown { item: native, key, modifiers });
            }
            _ => {}
        }
    }
}

/// Follows the menus as they open and close.
pub fn follow(app: &AppHandle) {
    let center = NSNotificationCenter::defaultCenter();
    let app = app.clone();
    let opened = block2::RcBlock::new(move |_: NonNull<NSNotification>| {
        OPEN.with_borrow_mut(|open| {
            open.menus += 1;
            open.show(true);
        });
    });
    let closed = block2::RcBlock::new(move |_: NonNull<NSNotification>| {
        OPEN.with_borrow_mut(|open| {
            open.menus = open.menus.saturating_sub(1);
            open.show(open.menus > 0);
        });
        // What changed meanwhile, once the item picked has been heard.
        let app = app.clone();
        std::thread::spawn(move || {
            let for_bar = app.clone();
            let _ = app.run_on_main_thread(move || crate::show_menu_bar(&for_bar));
        });
    });
    // SAFETY: both are posted on the main thread, and the blocks take the notification they are sent.
    unsafe {
        let began = NSMenuDidBeginTrackingNotification;
        let ended = NSMenuDidEndTrackingNotification;
        // The centre keeps them for as long as the app runs.
        std::mem::forget(center.addObserverForName_object_queue_usingBlock(Some(began), None, None, &opened));
        std::mem::forget(center.addObserverForName_object_queue_usingBlock(Some(ended), None, None, &closed));
    }
}

/// The bar as the system has it: each item's title, key equivalent and whether it can be picked, for the checks.
#[cfg(debug_assertions)]
pub fn bar() -> serde_json::Value {
    fn read(menu: &NSMenu) -> Vec<serde_json::Value> {
        let items = menu.itemArray();
        let read_item = |item: Retained<NSMenuItem>| {
            let mut key = item.keyEquivalent().to_string();
            let modifiers = item.keyEquivalentModifierMask();
            for (flag, name) in [
                (NSEventModifierFlags::Command, "cmd+"),
                (NSEventModifierFlags::Shift, "shift+"),
                (NSEventModifierFlags::Option, "alt+"),
                (NSEventModifierFlags::Control, "ctrl+"),
            ] {
                if !key.is_empty() && modifiers.contains(flag) {
                    key.insert_str(0, name);
                }
            }
            serde_json::json!({
                "title": item.title().to_string(),
                "key": key,
                "enabled": item.isEnabled(),
                "checked": item.state() != 0,
                "items": item.submenu().map(|menu| read(&menu)),
            })
        };
        items.iter().map(read_item).collect()
    }
    let bar = MainThreadMarker::new().and_then(|m| NSApplication::sharedApplication(m).mainMenu());
    bar.map(|bar| read(&bar)).into()
}

/// Says that a menu opened or closed, as the system does, without opening one.
#[cfg(debug_assertions)]
pub fn pretend(open: bool) {
    // SAFETY: the names are the system's own, and neither notification needs an object.
    unsafe {
        let name = if open { NSMenuDidBeginTrackingNotification } else { NSMenuDidEndTrackingNotification };
        NSNotificationCenter::defaultCenter().postNotificationName_object(name, None);
    }
}
