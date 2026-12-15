//! The native menus: the page hands over its menu bar and right-click menus as plain items
//! (packages/ui/src/platform/app-menu.ts) and is told the id of the item picked. The bar gets the app menu and Window
//! menu macOS expects around it. While a text field has the focus, items marked `text` do the field's own edit (undo, copy,
//! paste…) instead, and items marked `field` drop their shortcut, so the key reaches the field: the bar is built again as
//! the focus moves in and out.

use serde::Deserialize;
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::menu::{
    AboutMetadata, CheckMenuItem, CheckMenuItemBuilder, IsMenuItem, Menu, MenuItemBuilder,
    PredefinedMenuItem, SubmenuBuilder,
};
use tauri::{AppHandle, Wry};

use crate::lock;

/// Items the app handles itself rather than sending to the page, which has no ids starting with `app:`.
pub const QUIT: &str = "app:quit";
pub const FULL_SCREEN: &str = "app:full-screen";
pub const RELOAD: &str = "app:reload";
pub const DEV_TOOLS: &str = "app:dev-tools";
pub const MINIMIZE: &str = "app:minimize";
pub const MAXIMIZE: &str = "app:maximize";
pub const CLOSE: &str = "app:close";

/// A menu item as the page hands it over.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct PageItem {
    r#type: Option<String>,
    role: Option<String>,
    id: Option<String>,
    label: String,
    enabled: Option<bool>,
    checked: Option<bool>,
    accelerator: Option<String>,
    /// A shortcut shown but not registered: the page handles the key.
    shown: Option<String>,
    /// Drops its shortcut while a text field has the focus.
    field: bool,
    /// The text field's own edit, done instead while typing (or always, with `native`).
    text: Option<String>,
    native: bool,
    submenu: Option<Vec<PageItem>>,
}

/// A text field's own edits.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Edit {
    Undo,
    Redo,
    Cut,
    Copy,
    Paste,
    SelectAll,
}

impl Edit {
    fn named(name: &str) -> Option<Self> {
        Some(match name {
            "undo" => Self::Undo,
            "redo" => Self::Redo,
            "cut" => Self::Cut,
            "copy" => Self::Copy,
            "paste" => Self::Paste,
            "selectAll" => Self::SelectAll,
            _ => return None,
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Role {
    About,
    Services,
    Hide,
    HideOthers,
    ShowAll,
    Minimize,
    Zoom,
    BringAllToFront,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Command {
    pub id: String,
    pub label: String,
    pub accelerator: Option<String>,
    /// The accelerator is only shown: the page answers the key.
    pub shown_only: bool,
    pub enabled: bool,
    pub checked: Option<bool>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Item {
    Separator,
    Role(Role),
    Command(Command),
    Menu { label: String, items: Vec<Item> },
}

fn own(id: &str, label: &str, accelerator: Option<&str>) -> Item {
    Item::Command(Command {
        id: id.into(),
        label: label.into(),
        accelerator: accelerator.map(Into::into),
        shown_only: false,
        enabled: true,
        checked: None,
    })
}

/// The page writes shortcuts with Electron's key names; two of them are called something else here.
fn accelerator(page: &str) -> String {
    let (modifiers, key) = page.rsplit_once('+').unwrap_or(("", page));
    let key = match key {
        "Return" => "Enter",
        "Plus" => "=",
        key => key,
    };
    if modifiers.is_empty() { key.into() } else { format!("{modifiers}+{key}") }
}

/// The shortcuts of the window's own items, which the page only names.
fn role(name: &str) -> Option<Item> {
    let mac = cfg!(target_os = "macos");
    Some(match name {
        "togglefullscreen" => {
            own(FULL_SCREEN, "Toggle Full Screen", Some(if mac { "Ctrl+Cmd+F" } else { "F11" }))
        }
        "reload" => own(RELOAD, "Reload", Some("CmdOrCtrl+R")),
        "toggleDevTools" => {
            own(DEV_TOOLS, "Toggle Developer Tools", Some(if mac { "Alt+Cmd+I" } else { "Ctrl+Shift+I" }))
        }
        _ => return None,
    })
}

/// The page's items as the menu shows them; `typing` while a text field has the focus.
pub fn items(page: &[PageItem], typing: bool) -> Vec<Item> {
    page.iter().filter_map(|item| one(item, typing)).collect()
}

fn one(item: &PageItem, typing: bool) -> Option<Item> {
    if item.r#type.as_deref() == Some("separator") {
        return Some(Item::Separator);
    }
    if let Some(name) = &item.role {
        return role(name);
    }
    let label = item.label.clone();
    if let Some(submenu) = &item.submenu {
        return Some(Item::Menu { label, items: items(submenu, typing) });
    }
    let shown_only = item.shown.is_some() || (typing && item.field);
    Some(Item::Command(Command {
        id: item.id.clone().filter(|id| !id.starts_with("app:")).unwrap_or_default(),
        label,
        accelerator: item.shown.as_deref().or(item.accelerator.as_deref()).map(accelerator),
        shown_only,
        enabled: item.enabled.unwrap_or(true),
        checked: item.checked,
    }))
}

/// The ids of the items that stand for a text field's own edit, and whether each always does.
fn edits(page: &[PageItem], found: &mut HashMap<String, (Edit, bool)>) {
    for item in page {
        if let (Some(id), Some(edit)) = (&item.id, item.text.as_deref().and_then(Edit::named)) {
            found.insert(id.clone(), (edit, item.native));
        }
        edits(item.submenu.as_deref().unwrap_or_default(), found);
    }
}

/// The page's menus with the platform's own around them: the app menu on macOS, and a Window menu before Help.
pub fn with_standard_menus(mut menus: Vec<Item>, mac: bool) -> Vec<Item> {
    use Item::{Role as R, Separator};
    let window = if mac {
        vec![R(Role::Minimize), R(Role::Zoom), Separator, R(Role::BringAllToFront)]
    } else {
        vec![
            own(MINIMIZE, "Minimize", Some("Ctrl+M")),
            own(MAXIMIZE, "Zoom", None),
            own(CLOSE, "Close", Some("Ctrl+W")),
        ]
    };
    let help = menus.iter().position(|m| matches!(m, Item::Menu { label, .. } if label == "Help"));
    menus.insert(help.unwrap_or(menus.len()), Item::Menu { label: "Window".into(), items: window });
    if mac {
        let items = vec![
            R(Role::About),
            Separator,
            R(Role::Services),
            Separator,
            R(Role::Hide),
            R(Role::HideOthers),
            R(Role::ShowAll),
            Separator,
            own(QUIT, "Quit Chordinal", Some("CmdOrCtrl+Q")),
        ];
        menus.insert(0, Item::Menu { label: "Chordinal".into(), items });
    }
    menus
}

/// What the page last handed over, and what the menus show of it.
#[derive(Default)]
pub struct Menus {
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    page: Vec<PageItem>,
    popup: Vec<PageItem>,
    typing: bool,
    /// The bar as it was last built.
    built: Vec<Item>,
}

impl Menus {
    pub fn set_page(&self, page: Vec<PageItem>) {
        lock(&self.state).page = page;
    }

    pub fn set_typing(&self, on: bool) {
        lock(&self.state).typing = on;
    }

    pub fn set_popup(&self, popup: Vec<PageItem>) -> Vec<Item> {
        let mut state = lock(&self.state);
        state.popup = popup;
        items(&state.popup, state.typing)
    }

    /// The bar to build now, or None when the one there is right.
    pub fn changed(&self) -> Option<Vec<Item>> {
        let mut state = lock(&self.state);
        let bar = with_standard_menus(items(&state.page, state.typing), cfg!(target_os = "macos"));
        (bar != state.built).then(|| {
            state.built.clone_from(&bar);
            bar
        })
    }

    /// The edit a picked item does in the text field, if that is what it does now.
    pub fn edit(&self, id: &str) -> Option<Edit> {
        let state = lock(&self.state);
        let mut found = HashMap::new();
        edits(&state.page, &mut found);
        edits(&state.popup, &mut found);
        found.get(id).filter(|(_, always)| *always || state.typing).map(|(edit, _)| *edit)
    }
}

/// A label as the system's menus want it, where a single `&` marks the next letter as the key to press.
fn escaped(label: &str) -> String {
    label.replace('&', "&&")
}

fn build_role(app: &AppHandle, role: Role) -> tauri::Result<PredefinedMenuItem<Wry>> {
    let about = AboutMetadata {
        name: Some("Chordinal".into()),
        version: Some(app.package_info().version.to_string()),
        ..Default::default()
    };
    match role {
        Role::About => PredefinedMenuItem::about(app, Some("About Chordinal"), Some(about)),
        Role::Services => PredefinedMenuItem::services(app, None),
        Role::Hide => PredefinedMenuItem::hide(app, Some("Hide Chordinal")),
        Role::HideOthers => PredefinedMenuItem::hide_others(app, None),
        Role::ShowAll => PredefinedMenuItem::show_all(app, None),
        Role::Minimize => PredefinedMenuItem::minimize(app, None),
        Role::Zoom => PredefinedMenuItem::maximize(app, Some("Zoom")),
        Role::BringAllToFront => PredefinedMenuItem::bring_all_to_front(app, None),
    }
}

/// The label and the shortcut the menu registers. One that is only shown goes in the label where the system would
/// otherwise answer the key; macOS has a way to show it (`mac_menu.rs`).
fn label_and_keys(command: &Command) -> (String, Option<&str>) {
    let label = escaped(&command.label);
    match &command.accelerator {
        Some(keys) if command.shown_only && !cfg!(target_os = "macos") => (format!("{label}\t{keys}"), None),
        keys => (label, keys.as_deref()),
    }
}

fn build_command(app: &AppHandle, command: &Command) -> tauri::Result<Box<dyn IsMenuItem<Wry>>> {
    let (label, keys) = label_and_keys(command);
    let build = |keys: Option<&str>| -> tauri::Result<Box<dyn IsMenuItem<Wry>>> {
        Ok(match command.checked {
            None => {
                let item = MenuItemBuilder::with_id(&command.id, &label).enabled(command.enabled);
                Box::new(
                    match keys {
                        Some(keys) => item.accelerator(keys),
                        None => item,
                    }
                    .build(app)?,
                )
            }
            Some(on) => {
                let item =
                    CheckMenuItemBuilder::with_id(&command.id, &label).enabled(command.enabled).checked(on);
                Box::new(
                    match keys {
                        Some(keys) => item.accelerator(keys),
                        None => item,
                    }
                    .build(app)?,
                )
            }
        })
    };
    // A shortcut the system can't write costs the item its shortcut, not the app its menus.
    build(keys).or_else(|e| {
        eprintln!("{}: {e}", command.label);
        build(None)
    })
}

fn build_item(app: &AppHandle, item: &Item) -> tauri::Result<Box<dyn IsMenuItem<Wry>>> {
    Ok(match item {
        Item::Separator => Box::new(PredefinedMenuItem::separator(app)?),
        Item::Role(role) => Box::new(build_role(app, *role)?),
        Item::Command(command) => build_command(app, command)?,
        Item::Menu { label, items } => {
            let built = items.iter().map(|i| build_item(app, i)).collect::<tauri::Result<Vec<_>>>()?;
            let refs: Vec<&dyn IsMenuItem<Wry>> = built.iter().map(AsRef::as_ref).collect();
            let menu = SubmenuBuilder::new(app, escaped(label)).items(&refs).build()?;
            #[cfg(target_os = "macos")]
            if label == "Window" {
                menu.set_as_windows_menu_for_nsapp()?;
            }
            Box::new(menu)
        }
    })
}

pub fn build(app: &AppHandle, menus: &[Item]) -> tauri::Result<Menu<Wry>> {
    let built = menus.iter().map(|i| build_item(app, i)).collect::<tauri::Result<Vec<_>>>()?;
    let refs: Vec<&dyn IsMenuItem<Wry>> = built.iter().map(AsRef::as_ref).collect();
    Menu::with_items(app, &refs)
}

/// The item with a tick that runs `id`, if the menu bar has one, at any depth.
pub fn checkbox(app: &AppHandle, id: &str) -> Option<CheckMenuItem<Wry>> {
    fn find(items: Vec<tauri::menu::MenuItemKind<Wry>>, id: &str) -> Option<CheckMenuItem<Wry>> {
        items.into_iter().find_map(|item| match item {
            tauri::menu::MenuItemKind::Check(item) if item.id().as_ref() == id => Some(item),
            tauri::menu::MenuItemKind::Submenu(menu) => find(menu.items().ok()?, id),
            _ => None,
        })
    }
    find(app.menu()?.items().ok()?, id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn page(items: serde_json::Value) -> Vec<PageItem> {
        serde_json::from_value(items).unwrap()
    }

    fn labels(items: &[Item]) -> Vec<String> {
        let label = |i: &Item| match i {
            Item::Separator => "-".into(),
            Item::Role(role) => format!("{role:?}"),
            Item::Command(Command { label, .. }) | Item::Menu { label, .. } => label.clone(),
        };
        items.iter().map(label).collect()
    }

    fn bar() -> Vec<PageItem> {
        page(json!([
            { "label": "Edit", "id": "bar1", "submenu": [
                { "id": "undo", "label": "Undo", "accelerator": "CmdOrCtrl+Z", "text": "undo", "enabled": false },
                { "type": "separator" },
                { "id": "delete", "label": "Delete", "shown": "Backspace" },
                { "id": "deleteTrack", "label": "Delete Track", "accelerator": "CmdOrCtrl+Backspace", "field": true },
                { "id": "loop", "label": "Loop", "checked": true, "radio": true },
            ] },
            { "label": "View", "submenu": [
                { "role": "togglefullscreen" },
                { "label": "Developer", "submenu": [{ "role": "reload" }, { "role": "toggleDevTools" }, { "role": "quit" }] },
            ] },
            { "label": "Help", "submenu": [] },
        ]))
    }

    fn command<'a>(items: &'a [Item], id: &str) -> &'a Command {
        let found = items.iter().find_map(|i| match i {
            Item::Command(c) if c.id == id => Some(c),
            Item::Menu { items, .. } => items.iter().find_map(|i| match i {
                Item::Command(c) if c.id == id => Some(c),
                _ => None,
            }),
            _ => None,
        });
        found.unwrap()
    }

    #[test]
    fn the_mac_menu_bar_has_the_app_menu_and_the_window_menu() {
        let menus = with_standard_menus(items(&bar(), false), true);
        assert_eq!(labels(&menus), ["Chordinal", "Edit", "View", "Window", "Help"]);
        let Item::Menu { items, .. } = &menus[0] else { panic!() };
        let app = ["About", "-", "Services", "-", "Hide", "HideOthers", "ShowAll", "-", "Quit Chordinal"];
        assert_eq!(labels(items), app);
        let Item::Menu { items, .. } = &menus[3] else { panic!() };
        assert_eq!(labels(items), ["Minimize", "Zoom", "-", "BringAllToFront"]);
    }

    #[test]
    fn elsewhere_there_is_no_app_menu_and_the_window_menu_is_the_apps_own() {
        let menus = with_standard_menus(items(&bar(), false), false);
        assert_eq!(labels(&menus), ["Edit", "View", "Window", "Help"]);
        let Item::Menu { items, .. } = &menus[2] else { panic!() };
        assert_eq!(labels(items), ["Minimize", "Zoom", "Close"]);
    }

    #[test]
    fn items_keep_what_the_page_says_of_them() {
        let menus = items(&bar(), false);
        assert!(!command(&menus, "undo").enabled);
        assert_eq!(command(&menus, "loop").checked, Some(true));
        let delete = command(&menus, "delete");
        assert_eq!((delete.accelerator.as_deref(), delete.shown_only), (Some("Backspace"), true));
        let Item::Menu { items, .. } = &menus[1] else { panic!() };
        let Item::Menu { items, .. } = &items[1] else { panic!() };
        assert_eq!(labels(items), ["Reload", "Toggle Developer Tools"], "other roles are left out");
    }

    #[test]
    fn a_text_field_gets_its_keys_and_its_own_edits_while_it_has_the_focus() {
        let menus = Menus::default();
        menus.set_page(bar());
        assert!(!command(&menus.changed().unwrap(), "deleteTrack").shown_only);
        assert_eq!(menus.changed(), None, "nothing changed");
        assert_eq!(menus.edit("undo"), None);
        menus.set_typing(true);
        assert!(command(&menus.changed().unwrap(), "deleteTrack").shown_only);
        assert_eq!(menus.edit("undo"), Some(Edit::Undo));
        assert_eq!(menus.edit("delete"), None);
        menus.set_typing(false);
        menus.set_popup(page(json!([{ "id": "pop1", "label": "Copy", "text": "copy", "native": true }])));
        assert_eq!(menus.edit("pop1"), Some(Edit::Copy));
    }

    #[test]
    fn the_page_cannot_name_the_apps_own_items() {
        let items = items(&page(json!([{ "id": "app:quit", "label": "Quit" }])), false);
        assert_eq!(command(&items, "").label, "Quit");
    }

    #[test]
    fn key_names_are_translated() {
        assert_eq!(accelerator("CmdOrCtrl+Shift+Return"), "CmdOrCtrl+Shift+Enter");
        assert_eq!(accelerator("Return"), "Enter");
        assert_eq!(accelerator("CmdOrCtrl+Plus"), "CmdOrCtrl+=");
        assert_eq!(accelerator("CmdOrCtrl+,"), "CmdOrCtrl+,");
        assert_eq!(accelerator("A"), "A");
    }
}
